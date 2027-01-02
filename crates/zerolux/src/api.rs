use std::{
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    sync::Arc,
};

use axum::{
    Extension, Json, Router,
    body::Body,
    extract::{
        ConnectInfo, DefaultBodyLimit, FromRef, FromRequest, Path, Query, Request, State,
        rejection::QueryRejection,
    },
    http::{HeaderMap, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use tower_http::{
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};

use crate::{
    auth::{AuthService, HumanSession},
    chat::Access,
    chat_runtime::ChatRuntime,
    codex::CodexStartFailure,
    model::*,
    store::{Error, Membership, Store},
};

/// The addresses of this computer's networks the kernel serves now, all at one port, and
/// the name the computer answers to there. They change while the kernel runs.
pub struct Exposed {
    port: u16,
    addresses: std::sync::RwLock<std::collections::HashSet<IpAddr>>,
    name: std::sync::RwLock<Option<String>>,
    changed: tokio::sync::watch::Sender<()>,
}

/// How a request from the network named this computer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Named {
    Address(IpAddr),
    Name(String),
}

/// The public origin a reverse proxy serves this kernel at, e.g. `https://company.example`.
/// Requests arriving under that authority are public, whatever address they came from: same
/// rules as an exposed address, no agent credentials. Forwarded headers are never trusted.
pub struct PublicOrigin {
    origin: String,
    authority: String,
    /// The LiveKit address clients reach from the public origin, when the kernel runs its
    /// own LiveKit behind the proxy. An external LIVEKIT_URL stays authoritative.
    livekit_url: Option<String>,
}

impl PublicOrigin {
    pub fn new(origin: &str, livekit_url: Option<String>) -> anyhow::Result<Arc<Self>> {
        let uri: axum::http::Uri = origin
            .trim()
            .parse()
            .map_err(|_| anyhow::anyhow!("The public origin must be a URL like https://host"))?;
        let scheme = uri.scheme_str().unwrap_or_default();
        let authority = uri
            .authority()
            .ok_or_else(|| anyhow::anyhow!("The public origin must name a host"))?;
        anyhow::ensure!(
            matches!(scheme, "http" | "https")
                && uri.query().is_none()
                && matches!(uri.path(), "" | "/")
                && !authority.as_str().contains('@'),
            "The public origin must be scheme://host[:port], without path, query or credentials"
        );
        if let Some(url) = &livekit_url {
            let parsed = reqwest::Url::parse(url).map_err(|_| {
                anyhow::anyhow!("The public LiveKit URL must be a ws:// or wss:// URL")
            })?;
            anyhow::ensure!(
                matches!(parsed.scheme(), "ws" | "wss"),
                "The public LiveKit URL must be a ws:// or wss:// URL"
            );
        }
        let authority = authority.as_str().to_ascii_lowercase();
        Ok(Arc::new(Self {
            origin: format!("{scheme}://{authority}"),
            authority,
            livekit_url,
        }))
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub fn livekit_url(&self) -> Option<&str> {
        self.livekit_url.as_deref()
    }

    fn serves(&self, host: Option<&str>) -> bool {
        host.is_some_and(|h| h.eq_ignore_ascii_case(&self.authority))
    }
}

impl Exposed {
    /// One address, served from the start.
    pub fn new(address: SocketAddr) -> Arc<Self> {
        let exposed = Self::at(address.port());
        exposed.serve([address.ip()]);
        exposed
    }

    /// No address yet, at `port`.
    pub fn at(port: u16) -> Arc<Self> {
        Arc::new(Self {
            port,
            addresses: Default::default(),
            name: Default::default(),
            changed: tokio::sync::watch::channel(()).0,
        })
    }

    /// The addresses served from now on, and no others.
    pub fn serve(&self, addresses: impl IntoIterator<Item = IpAddr>) {
        *self.addresses.write().expect("addresses") = addresses.into_iter().collect();
        self.changed.send_replace(());
    }

    /// The name this computer answers to on its networks, e.g. `studio.local`; none when
    /// nothing there resolves it.
    pub fn answer_to(&self, name: Option<String>) {
        *self.name.write().expect("name") = name.map(|name| name.to_ascii_lowercase());
        self.changed.send_replace(());
    }

    pub fn name(&self) -> Option<String> {
        self.name.read().expect("name").clone()
    }

    pub fn addresses(&self) -> Vec<IpAddr> {
        let mut addresses: Vec<IpAddr> = self
            .addresses
            .read()
            .expect("addresses")
            .iter()
            .copied()
            .collect();
        addresses.sort_by_key(|ip| (ip.is_ipv6(), *ip));
        addresses
    }

    /// How `host`, the Host of a request, names this computer: by an address served now or
    /// by its name, at the port served. Anything else is not this kernel's.
    fn named(&self, host: Option<&str>) -> Option<Named> {
        let authority = host?.parse::<axum::http::uri::Authority>().ok()?;
        if authority.port_u16() != Some(self.port) {
            return None;
        }
        let host = authority.host();
        let address = host
            .strip_prefix('[')
            .and_then(|host| host.strip_suffix(']'))
            .unwrap_or(host);
        if let Ok(ip) = address.parse::<IpAddr>() {
            return self
                .addresses
                .read()
                .expect("addresses")
                .contains(&ip)
                .then_some(Named::Address(ip));
        }
        let name = host.to_ascii_lowercase();
        (self.name.read().expect("name").as_deref() == Some(name.as_str())
            && !self.addresses.read().expect("addresses").is_empty())
        .then_some(Named::Name(name))
    }

    /// Waits until this computer is no longer served as a request named it.
    async fn left(&self, named: &Named) {
        let mut changed = self.changed.subscribe();
        loop {
            let addresses = self.addresses.read().expect("addresses").clone();
            let served = match named {
                Named::Address(ip) => addresses.contains(ip),
                Named::Name(_) => !addresses.is_empty(),
            };
            if !served || changed.changed().await.is_err() {
                return;
            }
        }
    }
}

/// Human sign-in: the instance's authentication service. Without it (tests, embedders)
/// requests without credentials are each workspace's owner's.
pub struct Auth {
    pub service: Arc<AuthService>,
    /// The first account signs up alone: until it exists, signing up needs no invitation.
    first: tokio::sync::Mutex<()>,
}

impl Auth {
    pub fn new(service: AuthService) -> Self {
        Self {
            service: Arc::new(service),
            first: tokio::sync::Mutex::default(),
        }
    }
}

/// Who a request is from, as the middleware established it.
#[derive(Clone)]
enum Identity {
    /// An agent's session, by its kernel-issued token; or a person of the workspace, with the
    /// sign-in behind them when there is an authentication service.
    Known(ChatIdentity, Option<HumanSession>),
    /// A signed-in account that is not a person of the workspace: may ask who it is and claim
    /// with an invitation, nothing else.
    Unbound(HumanSession),
    /// No credentials: the health endpoint and the sign-in endpoints only.
    Anonymous,
}

#[derive(Clone)]
struct AppState {
    store: Store,
    runtime: Option<Arc<ChatRuntime>>,
    exposed: Option<Arc<Exposed>>,
    public: Option<Arc<PublicOrigin>>,
    auth: Option<Arc<Auth>>,
    /// The kernel on its computer's networks; none for a router served on its own.
    network: Option<Arc<dyn crate::network::Control>>,
}

impl FromRef<AppState> for Store {
    fn from_ref(state: &AppState) -> Self {
        state.store.clone()
    }
}

/// Who may reach this kernel at all, whatever the workspace: its addresses' rules.
#[derive(Clone)]
struct Gate {
    exposed: Option<Arc<Exposed>>,
    public: Option<Arc<PublicOrigin>>,
}

impl FromRef<AppState> for Gate {
    fn from_ref(state: &AppState) -> Self {
        Self {
            exposed: state.exposed.clone(),
            public: state.public.clone(),
        }
    }
}

/// A workspace this kernel serves, under `/w/{id}`.
pub struct Hosted {
    pub store: Store,
    pub runtime: Arc<ChatRuntime>,
    pub router: Router,
}

/// The workspaces this kernel serves, by ID; they come and go while it runs.
pub type Workspaces = std::sync::RwLock<std::collections::HashMap<String, Arc<Hosted>>>;

#[derive(Clone)]
struct InstanceState {
    kernel: crate::server::ServerHandle,
    gate: Gate,
    web_dir: Arc<PathBuf>,
}

impl FromRef<InstanceState> for Gate {
    fn from_ref(state: &InstanceState) -> Self {
        state.gate.clone()
    }
}

/// The kernel's own addresses: what the instance is, its accounts' sign-in and workspaces,
/// each workspace's API under `/w/{id}/api`, and the web app.
pub(crate) fn instance_router(
    kernel: crate::server::ServerHandle,
    web_dir: PathBuf,
    exposed: Option<Arc<Exposed>>,
    public: Option<Arc<PublicOrigin>>,
) -> Router {
    let state = InstanceState {
        kernel,
        gate: Gate { exposed, public },
        web_dir: Arc::new(web_dir),
    };
    let api = Router::new()
        .route("/health", get(instance_health))
        .route("/auth/identity", get(account_identity))
        .route("/auth/{*rest}", axum::routing::any(account_auth))
        .route(
            "/workspaces",
            get(account_workspaces).post(create_workspace),
        )
        .route(
            "/marketplaces",
            get(instance_marketplaces)
                .post(add_marketplace)
                .delete(remove_marketplace),
        )
        // A computer joins with its code alone, whichever workspace made it.
        .route("/hosts/join", post(instance_join_host))
        // A service comes back here from a sign-in, whichever workspace started it.
        .route("/extensions/oauth/callback", get(instance_signed_in))
        .fallback(|| async {
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": "Unknown API endpoint" })),
            )
        })
        .layer(middleware::from_fn(no_store));
    Router::new()
        .nest("/api", api)
        // Matched by hand: the workspace's own routes must not see this router's parameters.
        .fallback(workspace_or_web)
        .layer(middleware::from_fn(web_cache))
        // What a person or an agent sends is as large as it is.
        .layer(DefaultBodyLimit::disable())
        .layer(middleware::from_fn_with_state(state.clone(), access))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

/// Whether the instance has no account yet. Without sign-in it never needs one.
async fn setup_required(auth: Option<&Auth>) -> Result<bool, ApiFailure> {
    match auth {
        None => Ok(false),
        Some(auth) => match auth.service.has_accounts().await {
            Ok(exists) => Ok(!exists),
            Err(error) => {
                tracing::error!(error = format!("{error:#}"), "Accounts check failed");
                Err(failure(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Sign-in is unavailable right now",
                ))
            }
        },
    }
}

/// What this kernel is: its instance, and whether its first account is still to be made.
/// Its workspaces are listed to their people only.
async fn instance_health(State(state): State<InstanceState>) -> Result<Json<Value>, ApiFailure> {
    Ok(Json(json!({
        "name": "zerolux",
        "version": crate::build::version(),
        "build": crate::build::info(),
        "api_version": API_VERSION,
        "capabilities": ["workspaces-v1", "instance-auth-v1"],
        "instance": { "id": state.kernel.instance().id() },
        "computer": crate::hosts::computer_name(),
        "auth": { "setup_required": setup_required(state.kernel.auth().as_deref()).await? },
    })))
}

/// The signed-in account behind a request's cookie or signed bearer token, at the instance.
async fn account(
    state: &InstanceState,
    headers: &HeaderMap,
    peer: Option<IpAddr>,
) -> Result<HumanSession, ApiFailure> {
    let auth = state
        .kernel
        .auth()
        .ok_or_else(|| failure(StatusCode::NOT_FOUND, "This kernel runs without sign-in"))?;
    let token = bearer(headers)?;
    if token.as_deref().is_some_and(|token| {
        is_agent_token(token) || token.starts_with(crate::host_link::SECRET_PREFIX)
    }) {
        return Err(Error::Unauthorized.into());
    }
    match auth.service.session(headers, peer).await {
        Ok(Some(session)) => Ok(session),
        Ok(None) => Err(Error::Unauthorized.into()),
        Err(error) => {
            tracing::error!(error = format!("{error:#}"), "Session check failed");
            Err(failure(
                StatusCode::SERVICE_UNAVAILABLE,
                "Sign-in is unavailable right now",
            ))
        }
    }
}

/// The signed-in account, at the instance.
async fn account_identity(
    State(state): State<InstanceState>,
    request: Request,
) -> Result<Json<Value>, ApiFailure> {
    let session = account(&state, request.headers(), peer(&request)).await?;
    Ok(Json(json!({
        "user": { "id": session.subject, "name": session.name, "email": session.email },
        // The account exists: the instance has one.
        "setup_required": false,
    })))
}

/// The workspaces the account is a person of, among those this kernel serves, oldest first.
/// Without sign-in, every one: they are all the local owner's.
async fn account_workspaces(
    State(state): State<InstanceState>,
    request: Request,
) -> Result<Json<Value>, ApiFailure> {
    let instance = state.kernel.instance();
    let mut workspaces = match state.kernel.auth() {
        Some(_) => {
            let session = account(&state, request.headers(), peer(&request)).await?;
            instance.memberships(&session.subject).await?
        }
        None => instance
            .workspaces()
            .await?
            .into_iter()
            .map(|workspace| Membership {
                id: workspace.id,
                name: workspace.name,
                created_at: workspace.created_at,
                owner: true,
            })
            .collect(),
    };
    let served = state.kernel.all_hosted();
    workspaces.retain(|workspace| {
        served
            .iter()
            .any(|hosted| hosted.store.workspace_id() == workspace.id)
    });
    Ok(Json(json!({ "workspaces": workspaces })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewWorkspace {
    name: String,
    /// On the kernel's computer; by default in the kernel's data directory.
    #[serde(default)]
    folder: Option<PathBuf>,
}

/// A new workspace, served at once, the signed-in account its owner.
async fn create_workspace(
    State(state): State<InstanceState>,
    request: Request,
) -> Result<Json<Value>, ApiFailure> {
    let session = account(&state, request.headers(), peer(&request)).await?;
    let ChatJson(input) = ChatJson::<NewWorkspace>::from_request(request, &state)
        .await
        .map_err(|response| ApiFailure(Box::new(response)))?;
    if input
        .folder
        .as_deref()
        .is_some_and(|folder| !folder.is_absolute())
    {
        return Err(Error::Invalid("The folder must be an absolute path".into()).into());
    }
    let workspace = state
        .kernel
        .create_workspace(
            &session.subject,
            &session.name,
            &input.name,
            input.folder.as_deref(),
        )
        .await
        .map_err(said)?;
    Ok(Json(json!({
        "workspace": Membership {
            id: workspace.id,
            name: workspace.name,
            created_at: workspace.created_at,
            owner: true,
        },
    })))
}

/// The marketplaces every workspace of the instance installs from: this computer's own, which
/// stay, and those the instance added. `administers` says whether the account changes them.
async fn instance_marketplaces(
    State(state): State<InstanceState>,
    request: Request,
) -> Result<Json<Value>, ApiFailure> {
    let instance = state.kernel.instance();
    let administers = match state.kernel.auth() {
        Some(_) => {
            let session = account(&state, request.headers(), peer(&request)).await?;
            instance.administers(&session.subject).await?
        }
        None => false,
    };
    let mut marketplaces: Vec<Value> =
        crate::extensions::marketplace::indexes(state.kernel.data_dir())
            .into_iter()
            .map(|url| json!({ "url": url, "name": null, "added_at": null, "computer": true }))
            .collect();
    for added in instance.marketplaces().await? {
        if marketplaces
            .iter()
            .all(|known| known["url"] != added.url.as_str())
        {
            marketplaces.push(json!({
                "url": added.url,
                "name": added.name,
                "added_at": added.added_at,
                "computer": false,
            }));
        }
    }
    Ok(Json(
        json!({ "marketplaces": marketplaces, "administers": administers }),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MarketplaceAddress {
    url: String,
}

/// The account that administers the instance, or a refusal.
async fn administrator(
    state: &InstanceState,
    headers: &HeaderMap,
    peer: Option<IpAddr>,
) -> Result<(), ApiFailure> {
    let session = account(state, headers, peer).await?;
    if !state
        .kernel
        .instance()
        .administers(&session.subject)
        .await?
    {
        return Err(Error::Forbidden.into());
    }
    Ok(())
}

/// Adds a marketplace for every workspace of the instance, once its index is read: an HTTPS
/// address, or a file on the kernel's computer.
async fn add_marketplace(
    State(state): State<InstanceState>,
    request: Request,
) -> Result<Json<Value>, ApiFailure> {
    administrator(&state, request.headers(), peer(&request)).await?;
    let ChatJson(input) = ChatJson::<MarketplaceAddress>::from_request(request, &state)
        .await
        .map_err(|response| ApiFailure(Box::new(response)))?;
    let url = reqwest::Url::parse(input.url.trim())
        .ok()
        .filter(|url| matches!(url.scheme(), "https" | "file"))
        .ok_or_else(|| Error::Invalid("A marketplace's address is https:// or file://".into()))?;
    let index = crate::extensions::marketplace::read(url.as_str())
        .await
        .map_err(|error| Error::Invalid(format!("{error:#}")))?;
    let added = state
        .kernel
        .instance()
        .add_marketplace(url.as_str(), &index.name)
        .await?;
    Ok(Json(json!({ "marketplace": {
        "url": added.url,
        "name": added.name,
        "added_at": added.added_at,
        "computer": false,
    }})))
}

/// Removes a marketplace the instance added; what was installed from it stays.
async fn remove_marketplace(
    State(state): State<InstanceState>,
    request: Request,
) -> Result<Json<Value>, ApiFailure> {
    administrator(&state, request.headers(), peer(&request)).await?;
    let ChatJson(input) = ChatJson::<MarketplaceAddress>::from_request(request, &state)
        .await
        .map_err(|response| ApiFailure(Box::new(response)))?;
    state
        .kernel
        .instance()
        .remove_marketplace(&input.url)
        .await?;
    Ok(Json(json!({ "removed": true })))
}

/// `/w/{id}/…` goes to that workspace, as it receives it: without `/w/{id}`; its sign-in
/// endpoints are the instance's, but for who the account is there and joining it. Any other
/// address is the web app's.
async fn workspace_or_web(State(state): State<InstanceState>, mut request: Request) -> Response {
    use tower::ServiceExt;
    let path = request.uri().path().to_owned();
    let Some(rest) = path.strip_prefix("/w/") else {
        return match web_files(&state.web_dir).oneshot(request).await {
            Ok(response) => response.into_response(),
            Err(never) => match never {},
        };
    };
    let (id, rest) = rest.split_once('/').unwrap_or((rest, ""));
    let hosted = state.kernel.hosted(id);
    let Some(hosted) = hosted else {
        return refused(
            StatusCode::NOT_FOUND,
            "This kernel serves no such workspace",
        );
    };
    let mut uri = format!("/{rest}");
    if let Some(query) = request.uri().query() {
        uri = format!("{uri}?{query}");
    }
    match uri.parse::<axum::http::Uri>() {
        // The workspace sees its own addresses, as if it were served alone.
        Ok(uri) => {
            request
                .extensions_mut()
                .insert(axum::extract::OriginalUri(uri.clone()));
            *request.uri_mut() = uri;
        }
        Err(_) => return refused(StatusCode::BAD_REQUEST, "Invalid address"),
    }
    let own = rest
        .strip_prefix("api/auth/")
        .map(|auth| auth.split('/').next().unwrap_or_default());
    if own.is_some_and(|own| !matches!(own, "identity" | "claim" | "invites")) {
        return account_auth(State(state), request).await;
    }
    match hosted.router.clone().oneshot(request).await {
        Ok(response) => response,
        Err(never) => match never {},
    }
}

/// A computer joins the workspace whose person made its code: that workspace, its host there
/// and the secret it connects with.
async fn instance_join_host(
    State(state): State<InstanceState>,
    ChatJson(input): ChatJson<JoinHost>,
) -> Result<Json<Value>, ApiFailure> {
    for hosted in state.kernel.all_hosted() {
        match hosted.store.join_host(input.code.trim(), &input.name).await {
            Ok((host_id, secret)) => {
                return Ok(Json(json!({
                    "workspace_id": hosted.store.workspace_id(),
                    "host_id": host_id,
                    "secret": secret,
                })));
            }
            Err(Error::NotFound) => {}
            Err(error) => return Err(error.into()),
        }
    }
    Err(failure(
        StatusCode::GONE,
        "This code was used or has expired; make a new one",
    ))
}

/// A service sent the person back from signing in: to the workspace whose sign-in it was.
async fn instance_signed_in(
    State(state): State<InstanceState>,
    Query(query): Query<SignedIn>,
) -> Response {
    let runtime = state
        .kernel
        .all_hosted()
        .into_iter()
        .map(|hosted| hosted.runtime.clone())
        .find(|runtime| runtime.extensions.waits_for(&query.state));
    let page = match runtime {
        Some(runtime) => {
            runtime
                .extensions
                .signed_in(&query.state, query.code.as_deref(), query.error.as_deref())
                .await
        }
        None => crate::extensions::oauth::page(Err("this sign-in expired; start it again".into())),
    };
    axum::response::Html(page).into_response()
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let status = match self {
            Self::Invalid(_) => StatusCode::BAD_REQUEST,
            Self::RecordUnavailable(_) => StatusCode::SERVICE_UNAVAILABLE,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::Forbidden => StatusCode::FORBIDDEN,
            Self::Conflict | Self::Exists(_) | Self::OnboardingRequired | Self::StoppedByOwner => {
                StatusCode::CONFLICT
            }
            Self::Database(_) | Self::Schema(_) => StatusCode::INTERNAL_SERVER_ERROR,
        };
        let message = if status.is_server_error() && !matches!(self, Self::RecordUnavailable(_)) {
            tracing::error!(error = %self, "API failure");
            "Internal storage error".to_owned()
        } else {
            self.to_string()
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}

pub fn router(store: Store, web_dir: PathBuf) -> Router {
    app_router(
        AppState {
            store,
            runtime: None,
            exposed: None,
            public: None,
            auth: None,
            network: None,
        },
        web_dir,
    )
}

pub fn router_with_runtime(store: Store, web_dir: PathBuf, runtime: Arc<ChatRuntime>) -> Router {
    router_exposed(store, web_dir, Some(runtime), None)
}

/// Serve it with connection info: without the peer address an exposed kernel refuses everything.
pub fn router_exposed(
    store: Store,
    web_dir: PathBuf,
    runtime: Option<Arc<ChatRuntime>>,
    exposed: Option<Arc<Exposed>>,
) -> Router {
    router_public(store, web_dir, runtime, exposed, None, None, None)
}

/// Also serve a public origin, as a reverse proxy presents this kernel; with human sign-in
/// when `auth` is given.
pub fn router_public(
    store: Store,
    web_dir: PathBuf,
    runtime: Option<Arc<ChatRuntime>>,
    exposed: Option<Arc<Exposed>>,
    public: Option<Arc<PublicOrigin>>,
    auth: Option<Arc<Auth>>,
    network: Option<Arc<dyn crate::network::Control>>,
) -> Router {
    app_router(
        AppState {
            store,
            runtime,
            exposed,
            public,
            auth,
            network,
        },
        web_dir,
    )
}

fn app_router(state: AppState, web_dir: PathBuf) -> Router {
    let legacy = Router::new()
        .route("/workspace", get(workspace).post(set_workspace_name))
        .route("/onboarding/owner", post(set_owner_name))
        .route("/actors", post(create_agent))
        .route_layer(middleware::from_fn(owner_only));
    let domain = legacy
        .route("/sessions", get(list_sessions).post(create_session))
        .route("/sessions/discover", get(discover_sessions))
        .route("/sessions/native", get(native_sessions))
        .route("/sessions/native/{id}/events", get(native_events))
        .route("/sessions/native/{id}/events/{at}", get(native_events_at))
        .route("/sessions/native/{id}/output", get(native_output))
        .route("/sessions/search", get(search_sessions))
        .route("/sessions/attach", post(attach_session))
        .route("/sessions/catalog", get(settings_catalog))
        .route("/sessions/{id}", get(read_session).patch(change_session))
        .route("/sessions/{id}/seen", post(session_seen))
        .route(
            "/sessions/{id}/settings",
            get(read_session_settings).patch(change_session_settings),
        )
        .route("/sessions/{id}/resume", post(resume_session))
        .route("/sessions/{id}/fork", post(fork_session))
        .route(
            "/sessions/{id}/schedules",
            get(session_schedules).post(create_schedule),
        )
        .route("/schedules", get(all_schedules))
        .route(
            "/sessions/{id}/triggers",
            get(session_triggers).post(create_trigger),
        )
        .route(
            "/sessions/{id}/background-commands",
            get(session_background).post(start_background),
        )
        .route("/background-commands/{command}", get(read_background))
        .route("/background-commands/{command}/stop", post(stop_background))
        .route(
            "/triggers/{trigger}",
            axum::routing::patch(change_trigger).delete(delete_trigger),
        )
        .route(
            "/schedules/{schedule}",
            axum::routing::patch(change_schedule).delete(delete_schedule),
        )
        .route("/sessions/{id}/rewind-files", post(rewind_files))
        .route("/sessions/{id}/edit-input", post(edit_input))
        .route("/sessions/{id}/takeover", post(takeover_pi_session))
        .route("/sessions/{id}/stop", post(stop_session))
        .route("/sessions/{id}/output", get(session_output))
        .route("/sessions/{id}/live", get(session_live))
        .route("/sessions/{id}/events", get(session_events))
        .route("/sessions/{id}/events/{at}", get(session_events_at))
        .route("/sessions/{id}/turns", get(session_turns))
        .route("/sessions/{id}/subagents", get(session_subagents))
        .route(
            "/sessions/{id}/terminal-command",
            get(session_terminal_command),
        )
        .route(
            "/sessions/{id}/subagents/{agent}/events",
            get(subagent_events),
        )
        .route("/sessions/{id}/interrupt", post(interrupt_session))
        .route("/sessions/{id}/input", post(session_input))
        .route("/sessions/{id}/commands", get(session_commands))
        .route(
            "/sessions/{id}/harness",
            get(session_harness).post(change_session_harness),
        )
        .route("/sessions/{id}/harness/page", post(session_harness_page))
        .route(
            "/sessions/{id}/queue",
            get(session_queue).delete(clear_queue),
        )
        .route(
            "/sessions/{id}/queue/order",
            axum::routing::put(reorder_queue),
        )
        .route(
            "/sessions/{id}/queue/{item}",
            axum::routing::patch(requeue).delete(unqueue),
        )
        .route("/sessions/{id}/queue/{item}/send", post(send_queued))
        .route(
            "/sessions/{id}/goal",
            get(session_goal)
                .put(set_session_goal)
                .delete(clear_session_goal),
        )
        .route("/sessions/{id}/produced", get(session_produced))
        .route("/sessions/{id}/files", get(session_files))
        .route("/sessions/{id}/file", get(session_file))
        .route("/sessions/{id}/media", get(session_media))
        .route(
            "/sessions/{id}/terminals",
            get(session_terminals).post(open_terminal),
        )
        .route(
            "/terminals/{terminal}",
            get(terminal_output).delete(close_terminal),
        )
        .route("/terminals/{terminal}/input", post(terminal_input))
        .route("/terminals/{terminal}/resize", post(resize_terminal))
        .route("/sessions/{id}/compact", post(compact_session))
        .route("/actors/{id}/name", post(rename_agent))
        .route("/actors/{id}/folder", axum::routing::put(set_agent_folder))
        .route(
            "/actors/{id}/main-session",
            axum::routing::put(set_main_session),
        )
        .route("/actors/{id}/input", post(agent_input))
        .route("/actors/{id}/thread", get(agent_thread))
        .route("/actors/{id}/produced", get(agent_produced))
        .route(
            "/actors/{id}/settings",
            get(read_agent_settings).post(agent_settings),
        )
        .route("/chat/sessions/{id}/status", post(session_status))
        .route("/chat/sessions/{id}/activity", post(session_activity))
        .route("/chat/sessions/{id}/live", post(session_live_changes))
        .route("/chat/sessions/{id}/harness", post(session_harness_changed))
        .route(
            "/conversations",
            get(conversations).post(create_conversation),
        )
        .route("/conversations/{id}/members", post(add_conversation_member))
        .route("/conversations/{id}/read", post(conversation_read))
        .route("/conversations/{id}/threads", post(open_thread))
        .route("/conversations/{id}/close", post(close_thread))
        .route("/conversations/{id}/pause", post(pause_conversation))
        .route(
            "/conversations/{id}/messages",
            get(messages).post(send_message),
        )
        .route("/livekit/token", get(livekit_token))
        .route("/shift", get(read_shift))
        .route("/home", get(read_home).put(change_home))
        .route("/meetings", get(list_meetings).post(start_meeting))
        .route("/meetings/{id}/join", post(join_meeting))
        .route("/meetings/{id}/invite", post(invite_to_meeting))
        .route("/meetings/{id}/end", post(end_meeting))
        .route("/chat/inbox", get(chat_inbox))
        .route("/chat/deliveries/{id}/dispatch", post(dispatch_delivery))
        .route("/chat/deliveries/{id}/receipt", post(delivery_receipt))
        .route("/hosts", get(list_hosts))
        .route("/folders", get(list_folders))
        .route("/subscriptions", get(list_subscriptions))
        .route("/subscriptions/{id}/details", get(subscription_details))
        .route("/subscriptions/{id}/reset", post(reset_subscription))
        .route("/hosts/link", post(link_host))
        .route(
            "/hosts/{id}",
            axum::routing::patch(change_host).delete(remove_host),
        )
        .route(
            "/hosts/{id}/network",
            get(host_network).put(change_host_network),
        )
        .route("/hosts/{id}/accounts", get(host_accounts))
        .route(
            "/hosts/{id}/accounts/claude-code",
            axum::routing::put(set_claude_account),
        )
        .route(
            "/hosts/{id}/accounts/claude-code/login",
            post(start_claude_login),
        )
        .route(
            "/hosts/{id}/accounts/claude-code/login/code",
            post(claude_login_code),
        )
        .route(
            "/hosts/{id}/accounts/codex",
            post(set_codex_account).delete(clear_codex_account),
        )
        .route(
            "/hosts/{id}/accounts/pi",
            axum::routing::put(set_pi_account),
        )
        .route(
            "/hosts/{id}/accounts/pi/{provider}/login",
            post(start_pi_login)
                .get(read_pi_login)
                .delete(cancel_pi_login),
        )
        .route(
            "/hosts/{id}/accounts/pi/{provider}/login/answer",
            post(answer_pi_login),
        )
        .route("/extensions", get(list_extensions))
        .route("/extensions/folder", post(install_extension_folder))
        .route("/extensions/new", post(create_extension))
        .route("/extensions/draft", post(draft_extension))
        .route("/extensions/shares", get(extension_shares))
        .route("/extensions/{id}/share", post(share_extension))
        .route("/extensions/marketplace", get(marketplace_offers))
        .route(
            "/extensions/marketplace/install",
            post(install_from_marketplace),
        )
        .route(
            "/extensions/marketplace/update",
            post(update_from_marketplace),
        )
        .route("/extensions/{id}", axum::routing::delete(remove_extension))
        .route("/extensions/{id}/enable", post(enable_extension))
        .route("/extensions/{id}/disable", post(disable_extension))
        .route(
            "/extensions/{id}/settings",
            axum::routing::patch(extension_settings),
        )
        .route("/extensions/{id}/ui", post(extension_ui_address))
        .route("/actions", get(list_actions))
        .route(
            "/ext/{extension}/{action}",
            post(run_action).get(read_action),
        )
        .route("/ext/{extension}/{action}/file", post(run_action_on_file))
        .route("/invites", get(list_invites).post(create_invite))
        .route("/invites/{id}", axum::routing::delete(revoke_invite))
        .route("/chat/approvals", get(approvals).post(create_approval))
        .route("/chat/approvals/{id}/decision", post(decide_approval))
        .route("/chat/approvals/{id}/answer", post(answer_approval))
        .route("/chat/approvals/{id}/dispatch", post(dispatch_approval))
        .route("/chat/approvals/{id}/receipt", post(approval_receipt))
        .route_layer(middleware::from_fn(require_identity));
    // Reachable before one is signed in: what this kernel is, and how to sign in.
    let open = Router::new()
        .route("/health", get(health))
        .route("/auth/identity", get(auth_identity))
        .route("/auth/claim", post(auth_claim))
        .route("/auth/invites/{token}", get(invitation))
        .route("/hosts/join", post(join_host))
        .route("/hosts/channel", get(host_channel))
        // An extension's own page, opened by the key its address carries.
        .route("/extension-ui/{key}/{*path}", get(extension_ui_file))
        // Where another service sends a person back from signing in for an extension.
        .route("/extensions/oauth/callback", get(extension_signed_in))
        // A file an extension's card shows, by its digest: what is there cannot change.
        .route("/extensions/assets/{sha256}", get(extension_asset));
    let api = open
        .merge(domain)
        .fallback(|| async {
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": "Unknown API endpoint" })),
            )
        })
        .layer(middleware::from_fn_with_state(state.clone(), identify))
        .layer(middleware::from_fn(no_store));
    Router::new()
        .nest("/api", api)
        .fallback_service(web_files(&web_dir))
        .layer(middleware::from_fn(web_cache))
        // What a person or an agent sends is as large as it is.
        .layer(DefaultBodyLimit::disable())
        .layer(middleware::from_fn_with_state(state.clone(), access))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

/// The web app owns its addresses: any page address gets the app, which shows the page.
/// The build writes `.br` and `.gz` next to each file; a client that accepts them gets
/// the smaller one, the original is always there for the others.
fn web_files(web_dir: &std::path::Path) -> ServeDir<ServeFile> {
    ServeDir::new(web_dir)
        .precompressed_br()
        .precompressed_gzip()
        .fallback(
            ServeFile::new(web_dir.join("index.html"))
                .precompressed_br()
                .precompressed_gzip(),
        )
}

/// The web app's files with a hash in their names never change: a browser keeps them. Every
/// other address, the app's page first, is asked again, so a new build reaches it at once.
async fn web_cache(request: Request, next: Next) -> Response {
    let path = request.uri().path().to_owned();
    let mut response = next.run(request).await;
    // A workspace's own router decides for what it serves.
    if path.starts_with("/api/") || path.starts_with("/w/") || !response.status().is_success() {
        return response;
    }
    let file = path.rsplit('/').next().unwrap_or_default();
    let hashed = file.split_once('.').is_some_and(|(stem, _)| {
        stem.rsplit_once('-').is_some_and(|(_, hash)| {
            hash.len() == 8
                && hash
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
    });
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static(if hashed {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        }),
    );
    response
}

/// Nothing of the API is cached by a browser or a device: discovery, identity and
/// revocation take effect on the next request.
/// Nothing the API gives is kept, unless what it gives says otherwise: a file named by its digest.
async fn no_store(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    if !response.headers().contains_key(header::CACHE_CONTROL) {
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("no-store"),
        );
    }
    response
}

/// Who the request is from. A bearer token is an agent's (kernel-issued) or a signed-in
/// account's (signed by the authentication service); a cookie is an account's, the person it
/// is in this workspace. Without the authentication service, a request without credentials is
/// the workspace owner's.
async fn identify(State(state): State<AppState>, mut request: Request, next: Next) -> Response {
    let token = match bearer(request.headers()) {
        Ok(token) => token,
        Err(failure) => return failure.into_response(),
    };
    let identity = match (&state.auth, token.as_deref()) {
        // A joined computer's secret: its channel checks it, and it is nobody else.
        (_, Some(token)) if token.starts_with(crate::host_link::SECRET_PREFIX) => {
            Identity::Anonymous
        }
        (None, token) => match state.store.chat_identity(token).await {
            Ok(identity) => Identity::Known(identity, None),
            Err(error) => return error.into_response(),
        },
        (Some(_), Some(token)) if is_agent_token(token) => {
            match state.store.chat_identity(Some(token)).await {
                Ok(identity) => Identity::Known(identity, None),
                Err(error) => return error.into_response(),
            }
        }
        (Some(auth), token) => {
            if token.is_none() && !request.headers().contains_key(header::COOKIE) {
                Identity::Anonymous
            } else {
                match auth
                    .service
                    .session(request.headers(), peer(&request))
                    .await
                {
                    Err(error) => {
                        tracing::error!(error = format!("{error:#}"), "Session check failed");
                        return refused(
                            StatusCode::SERVICE_UNAVAILABLE,
                            "Sign-in is unavailable right now",
                        );
                    }
                    Ok(None) => Identity::Anonymous,
                    Ok(Some(session)) => {
                        match state.store.actor_for_subject(&session.subject).await {
                            Err(error) => return error.into_response(),
                            Ok(Some(actor)) => Identity::Known(
                                ChatIdentity {
                                    actor_id: Some(actor.id),
                                    session_id: None,
                                },
                                Some(session),
                            ),
                            Ok(None) => Identity::Unbound(session),
                        }
                    }
                }
            }
        }
    };
    request.extensions_mut().insert(identity);
    let mutation = !matches!(
        *request.method(),
        Method::GET | Method::HEAD | Method::OPTIONS
    );
    let response = next.run(request).await;
    if mutation
        && response.status().is_success()
        && let Some(runtime) = &state.runtime
    {
        runtime.changed();
    }
    response
}

/// The request's one bearer token, if any; anything else in `Authorization` is refused.
fn bearer(headers: &HeaderMap) -> Result<Option<String>, ApiFailure> {
    let headers = headers.get_all(header::AUTHORIZATION);
    if headers.iter().count() > 1 {
        return Err(Error::Unauthorized.into());
    }
    let Some(header) = headers.iter().next() else {
        return Ok(None);
    };
    match header.to_str().ok().and_then(|value| value.split_once(' ')) {
        Some((scheme, token))
            if scheme.eq_ignore_ascii_case("bearer")
                && !token.is_empty()
                && !token.chars().any(char::is_whitespace) =>
        {
            Ok(Some(token.to_owned()))
        }
        _ => Err(Error::Unauthorized.into()),
    }
}

/// An agent's token is 64 hex digits of the kernel's; a signed session token is not.
fn is_agent_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The domain: someone known. An account that is not a person of the workspace is told so;
/// no one is told anything.
async fn require_identity(
    Extension(identity): Extension<Identity>,
    mut request: Request,
    next: Next,
) -> Response {
    match identity {
        Identity::Known(who, session) => {
            request.extensions_mut().insert(who);
            if let Some(session) = session {
                request.extensions_mut().insert(session);
            }
            next.run(request).await
        }
        Identity::Unbound(_) => refused(
            StatusCode::FORBIDDEN,
            "This account is not a person of this workspace",
        ),
        Identity::Anonymous => Error::Unauthorized.into_response(),
    }
}

/// The native sessions already on this kernel's computer are its person's: only they find
/// and open them.
async fn host_person(state: &AppState, who: &ChatIdentity) -> Result<(), ApiFailure> {
    match state.store.host_use(who).await? {
        Some(crate::hosts::HostUse::Own) => Ok(()),
        _ => Err(failure(
            StatusCode::FORBIDDEN,
            "The sessions on this computer are its person's",
        )),
    }
}

#[derive(Deserialize)]
struct SubscriptionsQuery {
    #[serde(default)]
    refresh: bool,
}

/// What the person's harness subscriptions have left, read now with `refresh`.
async fn list_subscriptions(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Query(query): Query<SubscriptionsQuery>,
) -> Result<Json<Value>, ApiFailure> {
    let plans = runtime(&state)?
        .subscriptions(&who, query.refresh)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "subscriptions": plans })))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ResetInput {
    #[serde(default)]
    credit_id: Option<String>,
}

/// What used a plan, and how much each day.
async fn subscription_details(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let details = runtime(&state)?
        .subscription_details(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!(details)))
}

/// Uses one of a plan's earned resets.
async fn reset_subscription(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<ResetInput>,
) -> Result<Json<Value>, ApiFailure> {
    let outcome = runtime(&state)?
        .reset_subscription(&who, &id, input.credit_id.as_deref())
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "outcome": outcome })))
}

#[derive(Deserialize)]
struct FoldersQuery {
    #[serde(default)]
    path: Option<String>,
}

/// The folders of this kernel's computer, for its person to choose one: inside `path`, or the
/// home.
async fn list_folders(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Query(query): Query<FoldersQuery>,
) -> Result<Json<Value>, ApiFailure> {
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    host_person(&state, &who).await?;
    let listed = tokio::task::spawn_blocking(move || crate::folders::list(query.path.as_deref()))
        .await
        .map_err(|error| said(error.into()))??;
    Ok(Json(listed))
}

/// New sessions on this kernel's computer: its person's, and those of the people it is open
/// to, who run them with their own harness accounts.
async fn host_open(state: &AppState, who: &ChatIdentity) -> Result<(), ApiFailure> {
    match state.store.host_use(who).await? {
        Some(_) => Ok(()),
        None => Err(failure(
            StatusCode::FORBIDDEN,
            "This computer is not open to you",
        )),
    }
}

async fn owner_only(
    Extension(who): Extension<ChatIdentity>,
    request: Request,
    next: Next,
) -> Response {
    if !who.is_person() {
        return Error::Forbidden.into_response();
    }
    next.run(request).await
}

struct ChatJson<T>(T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for ChatJson<T> {
    type Rejection = Response;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        Json::<T>::from_request(request, state)
            .await
            .map(|Json(value)| Self(value))
            .map_err(|error| {
                let status = match error.status() {
                    StatusCode::UNPROCESSABLE_ENTITY => StatusCode::BAD_REQUEST,
                    status => status,
                };
                (status, Json(json!({ "error": error.body_text() }))).into_response()
            })
    }
}

struct ApiFailure(Box<Response>);

impl IntoResponse for ApiFailure {
    fn into_response(self) -> Response {
        *self.0
    }
}

impl From<Error> for ApiFailure {
    fn from(error: Error) -> Self {
        Self(Box::new(error.into_response()))
    }
}

fn runtime(state: &AppState) -> Result<Arc<ChatRuntime>, ApiFailure> {
    state.runtime.clone().ok_or_else(|| {
        ApiFailure(Box::new((StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": "Native session and LiveKit services are not running in this kernel" }))).into_response()))
    })
}

/// What could not be done, said as it is.
fn said(error: anyhow::Error) -> ApiFailure {
    match error.downcast::<Error>() {
        Ok(error) => error.into(),
        Err(error) => Error::Invalid(format!("{error:#}")).into(),
    }
}

/// What is said when a session's runtime fails and nothing the kernel wrote says why.
const UNSAID: &str = "The operation failed; its reason is in the kernel's log";

/// What a session's runtime could not do; the same request may succeed later. Why is said
/// when the kernel wrote it itself: an error of its own that is told as it is, or a sentence
/// of its code, which carries nothing of a harness's. What a harness or the system said
/// stays in the log: its tokens and stacks reach no client.
fn runtime_error(error: anyhow::Error) -> ApiFailure {
    if let Some(failure) = error.downcast_ref::<crate::pi_runner::PiFailure>() {
        // With why: the person at their computer is the one who can do something about it.
        return ApiFailure(Box::new(
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "error": format!("{error:#}"), "code": failure.code() })),
            )
                .into_response(),
        ));
    }
    if let Some(failure) = error.downcast_ref::<crate::agent_settings::SettingsFailure>() {
        return ApiFailure(Box::new(
            (
                StatusCode::GATEWAY_TIMEOUT,
                Json(json!({ "error": failure.to_string(), "code": failure.code() })),
            )
                .into_response(),
        ));
    }
    ApiFailure(Box::new(match error.downcast::<Error>() {
        Ok(error) => error.into_response(),
        Err(error) => {
            tracing::error!(
                error = format!("{error:#}"),
                "Chat runtime operation failed"
            );
            // A sentence written in the kernel's code is the error's own message, or the
            // outermost thing said of it; words put together at run time are not.
            let why = error
                .downcast_ref::<&'static str>()
                .copied()
                .unwrap_or(UNSAID);
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "error": why })),
            )
                .into_response()
        }
    }))
}

async fn discover_sessions(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    host_person(&state, &who).await?;
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    Ok(Json(json!(
        runtime(&state)?.discover().await.map_err(runtime_error)?
    )))
}

/// The harnesses' own sessions in the workspace's project folder, not in the workspace yet.
async fn native_sessions(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    host_person(&state, &who).await?;
    Ok(Json(json!(
        runtime(&state)?
            .native_sessions()
            .await
            .map_err(runtime_error)?
    )))
}

/// Such a session's record in the Agent Console's common model, read without opening it.
async fn native_events(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    query: Result<Query<crate::native_output::EventQuery>, QueryRejection>,
) -> Result<Json<Value>, ApiFailure> {
    host_person(&state, &who).await?;
    let Query(query) = query.map_err(|error| Error::Invalid(error.body_text()))?;
    let events = runtime(&state)?
        .native_record(&id, "events", &json!({ "query": query }))
        .await
        .map_err(said)?;
    Ok(Json(events))
}

/// The events of one record of such a session, whole.
async fn native_events_at(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, at)): Path<(String, u64)>,
) -> Result<Json<Value>, ApiFailure> {
    host_person(&state, &who).await?;
    let events = runtime(&state)?
        .native_record(&id, "events_at", &json!({ "at": at }))
        .await
        .map_err(said)?;
    Ok(Json(events))
}

/// Such a session's native records, from `after`.
async fn native_output(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    query: Result<Query<OutputQuery>, QueryRejection>,
) -> Result<Json<Value>, ApiFailure> {
    host_person(&state, &who).await?;
    let Query(query) = query.map_err(|error| Error::Invalid(error.body_text()))?;
    let output = runtime(&state)?
        .native_record(&id, "output", &json!({ "after": query.after }))
        .await
        .map_err(said)?;
    Ok(Json(output))
}

#[derive(Deserialize)]
struct AttachRequest {
    discovered_session_id: String,
    /// A new agent's name; with neither a name nor `actor_id` the session has no agent.
    #[serde(default)]
    name: String,
    actor_id: Option<String>,
}

async fn attach_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(input): ChatJson<AttachRequest>,
) -> Result<Json<Value>, ApiFailure> {
    host_person(&state, &who).await?;
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    let (actor, session) = runtime(&state)?
        .attach(
            &who,
            &input.discovered_session_id,
            &input.name,
            input.actor_id,
        )
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "actor": actor, "session": session })))
}

/// A new session of one of the harnesses, with or without an agent.
#[derive(Deserialize)]
#[serde(tag = "harness")]
enum NewSession {
    #[serde(rename = "claude-code")]
    Claude(CreateClaudeSession),
    #[serde(rename = "codex")]
    Codex(CreateCodexSession),
    #[serde(rename = "pi")]
    Pi(CreatePiSession),
}

/// A new session: the owner's, or one a session starts to delegate work to it, which the owner
/// owns and that session may follow and steer. A delegated session has no agent.
async fn create_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(mut input): ChatJson<NewSession>,
) -> Result<Json<Value>, ApiFailure> {
    let parent = who.session_id.clone();
    let acting = if let Some(parent) = &parent {
        match &mut input {
            NewSession::Claude(input)
                if input.permission_mode == Some(ClaudePermissionMode::BypassPermissions) =>
            {
                return Err(Error::Forbidden.into());
            }
            NewSession::Claude(input) => (input.name.clear(), input.actor_id = None),
            NewSession::Codex(input) => (input.name.clear(), input.actor_id = None),
            NewSession::Pi(input) => (input.name.clear(), input.actor_id = None),
        };
        state.store.session_person(parent).await?
    } else {
        who
    };
    // On this kernel's computer, if it is open to them; on a joined computer, if it is theirs.
    let host = match &input {
        NewSession::Codex(input) => input.host.as_deref(),
        NewSession::Pi(input) => input.host.as_deref(),
        NewSession::Claude(input) => input.host.as_deref(),
    };
    let elsewhere = host.is_some_and(|host| Some(host) != state.store.host());
    if !elsewhere {
        host_open(&state, &acting).await?;
    }
    let created = match input {
        NewSession::Claude(input) => {
            create_claude_session(State(state.clone()), Extension(acting), input).await
        }
        NewSession::Codex(input) => {
            create_codex_session(State(state.clone()), Extension(acting), input).await
        }
        NewSession::Pi(input) => {
            create_pi_session(State(state.clone()), Extension(acting), input).await
        }
    }?;
    let Some(parent) = parent else {
        return Ok(created);
    };
    let child = created.0["session"]["id"]
        .as_str()
        .ok_or_else(|| runtime_error(anyhow::anyhow!("The new session has no ID")))?;
    let session = state.store.delegate(child, &parent).await?;
    if let Some(runtime) = &state.runtime {
        runtime.changed();
    }
    Ok(Json(json!({ "actor": null, "session": session })))
}

async fn create_codex_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    input: CreateCodexSession,
) -> Result<Json<Value>, ApiFailure> {
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    let runtime = runtime(&state)?;
    let created = match input.host.clone() {
        Some(host) if Some(host.as_str()) != state.store.host() => {
            runtime.create_codex_on(&who, input, &host).await
        }
        _ => runtime.create_codex(&who, input).await,
    };
    let (actor, session) = created.map_err(|error| {
        // What Codex did, or may have done, is the owner's to know: a thread it started
        // is named, an unanswered start is called uncertain. Nothing else is exposed.
        match error.downcast_ref::<CodexStartFailure>() {
            Some(failure) => {
                tracing::error!(
                    error = format!("{error:#}"),
                    "Codex session was not started"
                );
                let thread_id = match failure {
                    CodexStartFailure::Unlinked { thread_id } => Some(thread_id.as_str()),
                    CodexStartFailure::Uncertain => None,
                };
                ApiFailure(Box::new(
                    (
                        StatusCode::BAD_GATEWAY,
                        Json(json!({ "error": failure.to_string(), "thread_id": thread_id })),
                    )
                        .into_response(),
                ))
            }
            None => runtime_error(error),
        }
    })?;
    let mut session = session;
    state.store.mark_created(&mut session).await?;
    Ok(Json(json!({"actor":actor,"session":session})))
}

async fn create_pi_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    input: CreatePiSession,
) -> Result<Json<Value>, ApiFailure> {
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    {
        use crate::chat_runtime::PiStartFailure;
        let runtime = runtime(&state)?;
        let created = match input.host.clone() {
            Some(host) if Some(host.as_str()) != state.store.host() => {
                runtime.create_pi_on(&who, input, &host).await
            }
            _ => runtime.create_pi(&who, input).await,
        };
        let (actor, session) = created.map_err(|error| {
            if let Some(failure) = error.downcast_ref::<PiStartFailure>() {
                tracing::error!(
                    error = format!("{error:#}"),
                    "Pi session creation was not confirmed"
                );
                let id = match failure {
                    PiStartFailure::Unlinked { native_session_id } => {
                        Some(native_session_id.as_str())
                    }
                    PiStartFailure::Uncertain => None,
                };
                ApiFailure(Box::new(
                    (
                        StatusCode::BAD_GATEWAY,
                        Json(json!({"error":failure.to_string(),"native_session_id":id})),
                    )
                        .into_response(),
                ))
            } else {
                runtime_error(error)
            }
        })?;
        let mut session = session;
        state.store.mark_created(&mut session).await?;
        Ok(Json(json!({"actor":actor,"session":session})))
    }
}

async fn create_claude_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    input: CreateClaudeSession,
) -> Result<Json<Value>, ApiFailure> {
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    {
        let runtime = runtime(&state)?;
        let (actor, session) = match input.host.clone() {
            Some(host) if Some(host.as_str()) != state.store.host() => runtime
                .create_claude_on(&who, input, &host)
                .await
                .map_err(said)?,
            _ => runtime
                .create_claude(&who, input)
                .await
                .map_err(runtime_error)?,
        };
        let mut session = session;
        state.store.mark_created(&mut session).await?;
        Ok(Json(json!({"actor":actor,"session":session})))
    }
}

async fn takeover_pi_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Own).await?;
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    {
        let session = runtime(&state)?
            .takeover_pi(&who, &id)
            .await
            .map_err(runtime_error)?;
        Ok(Json(json!({"session": session})))
    }
}

async fn resume_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    let (actor, session) = runtime(&state)?
        .resume(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({"actor":actor,"session":session})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ForkRequest {
    /// The offset, in the session's `/events`, of the input to fork before; none: all of it.
    #[serde(default)]
    at: Option<u64>,
    #[serde(default)]
    name: String,
    actor_id: Option<String>,
}

/// A new session that goes on from all of this one's history, or from before one of its
/// inputs, with the harness's own fork.
async fn fork_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<ForkRequest>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Own).await?;
    let (actor, session) = runtime(&state)?
        .fork(&who, &id, input.at, &input.name, input.actor_id)
        .await
        .map_err(runtime_error)?;
    let mut session = session;
    state.store.mark_created(&mut session).await?;
    Ok(Json(json!({ "actor": actor, "session": session })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EditInput {
    at: u64,
    text: String,
}

async fn edit_input(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<EditInput>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    runtime(&state)?
        .edit_input(&who, &id, input.at, &input.text)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RewindFiles {
    /// The offset, in the session's `/events`, of the input to go back to before.
    at: u64,
    #[serde(default)]
    dry_run: bool,
}

/// The files as they were before one of the session's inputs, from the harness's checkpoints.
async fn rewind_files(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<RewindFiles>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let result = runtime(&state)?
        .rewind_files(&who, &id, input.at, input.dry_run)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "result": result })))
}

async fn all_schedules(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "schedules": store.schedules(&who, None).await? }),
    ))
}

async fn session_schedules(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "schedules": store.schedules(&who, Some(&id)).await? }),
    ))
}

/// Words the session receives on a schedule, as the owner's input.
async fn create_schedule(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<crate::schedules::NewSchedule>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "schedule": store.create_schedule(&who, &id, input).await? }),
    ))
}

async fn change_schedule(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(schedule): Path<String>,
    ChatJson(input): ChatJson<crate::schedules::ScheduleChange>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "schedule": store.change_schedule(&who, &schedule, input).await? }),
    ))
}

async fn delete_schedule(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(schedule): Path<String>,
) -> Result<Json<Value>, Error> {
    store.delete_schedule(&who, &schedule).await?;
    Ok(Json(json!({ "deleted": true })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewBackgroundCommand {
    command: String,
}

/// Runs a command in the background, in the session's folder; the session is told how it ends.
async fn start_background(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<NewBackgroundCommand>,
) -> Result<Json<Value>, ApiFailure> {
    let started = runtime(&state)?
        .start_background(&who, &id, &input.command)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "background_command": started })))
}

async fn session_background(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let commands = runtime(&state)?
        .background_commands(&who, &id)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "background_commands": commands })))
}

#[derive(Deserialize)]
struct OutputRead {
    #[serde(default)]
    after: u64,
}

/// A background command, and its output from `after`.
async fn read_background(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(command): Path<String>,
    Query(read): Query<OutputRead>,
) -> Result<Json<Value>, ApiFailure> {
    let (command, output) = runtime(&state)?
        .background_command(&who, &command, read.after)
        .await
        .map_err(said)?;
    Ok(Json(
        json!({ "background_command": command, "output": output }),
    ))
}

async fn stop_background(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(command): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let stopped = runtime(&state)?
        .stop_background(&who, &command)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "background_command": stopped })))
}

async fn session_triggers(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "triggers": store.triggers(&who, &id).await? }),
    ))
}

async fn create_trigger(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<crate::triggers::NewTrigger>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "trigger": store.create_trigger(&who, &id, input).await? }),
    ))
}

async fn change_trigger(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(trigger): Path<String>,
    ChatJson(input): ChatJson<crate::triggers::TriggerChange>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "trigger": store.change_trigger(&who, &trigger, input).await? }),
    ))
}

async fn delete_trigger(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(trigger): Path<String>,
) -> Result<Json<Value>, Error> {
    store.delete_trigger(&who, &trigger).await?;
    Ok(Json(json!({ "deleted": true })))
}

async fn list_sessions(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, Error> {
    let sessions = crate::native_output::with_tails(store.sessions(&who).await?);
    let read = store.read_positions(&who).await?;
    let mut sessions = json!(sessions);
    // How far the person saw each, the same on all their devices.
    for session in sessions.as_array_mut().into_iter().flatten() {
        let id = session["id"].as_str().unwrap_or_default().to_owned();
        session["seen_at"] = json!(read.get(&("session".to_owned(), id)));
    }
    Ok(Json(json!({ "sessions": sessions })))
}

#[derive(Deserialize)]
struct Seen {
    at: i64,
}

/// A person saw a session's work up to `at`, on one of their devices.
async fn session_seen(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<Seen>,
) -> Result<Json<Value>, Error> {
    let at = store.mark_read(&who, "session", &id, input.at).await?;
    Ok(Json(json!({ "seen_at": at })))
}

#[derive(Deserialize)]
struct Read {
    seq: i64,
}

/// A person read a chat up to `seq`, on one of their devices.
async fn conversation_read(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<Read>,
) -> Result<Json<Value>, Error> {
    let seq = store
        .mark_read(&who, "conversation", &id, input.seq)
        .await?;
    Ok(Json(json!({ "read_seq": seq })))
}

async fn read_session(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, Error> {
    if who.session_id.as_deref() != Some(&id) {
        store.acting_for(&who, &id, Access::Read).await?;
    }
    let session = crate::native_output::with_tails(store.sessions(&who).await?)
        .into_iter()
        .find(|session| session.id == id)
        .ok_or(Error::NotFound)?;
    Ok(Json(json!({ "session": session })))
}

async fn change_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<SessionChange>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Own).await?;
    let budget = input.budget_usd.is_some();
    let mut session = state.store.change_session(&who, &id, input).await?;
    if let Some(runtime) = &state.runtime {
        if budget {
            runtime
                .budget_changed(&who, &session)
                .await
                .map_err(runtime_error)?;
            session = state.store.chat_session(&who, &id).await?;
        }
        runtime.changed();
    }
    Ok(Json(json!({ "session": session })))
}

async fn read_session_settings(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    let settings = runtime(&state)?
        .session_settings(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!(settings)))
}

async fn change_session_settings(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<AgentSettings>,
) -> Result<Json<Value>, ApiFailure> {
    // A session token isn't a person selecting bypass. Check before acting_for maps a
    // delegate to its person; keep the existing write grant for people collaborating.
    if !who.is_person()
        && input.permission_mode.as_deref().map(str::trim) == Some("bypassPermissions")
    {
        return Err(Error::Forbidden.into());
    }
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let settings = runtime(&state)?
        .change_session_settings(&who, &id, input)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!(settings)))
}

async fn stop_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let (mut session, was_already_stopped) =
        state.store.stop_chat_session_with_state(&who, &id).await?;
    let note = if was_already_stopped {
        None
    } else if let Some(runtime) = &state.runtime {
        // The stop is stored before contacting the runner.
        runtime.changed();
        match runtime.stop_session(&id).await {
            Ok(note) => note,
            Err(error) => {
                let error = if session.harness == "pi" {
                    crate::pi_runner::PiFailure::StopUnconfirmed.context(error)
                } else {
                    error
                };
                let note = error
                    .downcast_ref::<crate::pi_runner::PiFailure>()
                    .map(ToString::to_string)
                    .unwrap_or_else(|| {
                        "Stopped. Its harness did not confirm it stopped working.".into()
                    });
                state.store.note_chat_stop(&who, &id, &note).await?;
                runtime.changed();
                return Err(runtime_error(error));
            }
        }
    } else {
        Some("Stopped. Its harness did not confirm it stopped working.")
    };
    let note = if session.harness == "claude-code" && session.origin != ChatSessionOrigin::Owned {
        Some("Stopped. Claude Code may go on in its terminal.")
    } else {
        note
    };
    if !was_already_stopped
        && session.attention_reason.is_none()
        && let Some(note) = note
    {
        session = state.store.note_chat_stop(&who, &id, note).await?;
        if let Some(runtime) = &state.runtime {
            runtime.changed();
        }
    }
    Ok(Json(json!({ "session": session })))
}

async fn session_status(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<ChatSessionStatus>,
) -> Result<Json<Value>, Error> {
    if who.session_id.as_deref() != Some(&id) {
        return Err(Error::Forbidden);
    }
    let input = match &state.runtime {
        Some(runtime) => runtime.link_status(&id, input).await,
        None => input,
    };
    let session = state
        .store
        .set_chat_session_status(&who, &id, input)
        .await?;
    // Prime the menu even when nobody opens it before Stop. Let the adapter
    // finish linking before it has to answer a control request.
    if session.status == "connected"
        && let Some(runtime) = state.runtime
    {
        let owner = ChatIdentity::person(&session.owner_id);
        tokio::spawn(async move {
            let _ = runtime.commands(&owner, &id).await;
        });
    }
    Ok(Json(json!({ "session": session })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LiveChanges {
    changes: Vec<crate::live::Change>,
}

/// The integration's report of what its session is producing right now.
async fn session_live_changes(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<LiveChanges>,
) -> Result<Json<Value>, ApiFailure> {
    if who.session_id.as_deref() != Some(&id) {
        return Err(Error::Forbidden.into());
    }
    let seq = runtime(&state)?
        .live_changes(&id, input.changes)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "seq": seq })))
}

/// What the session is producing right now, before its native record has it.
async fn session_live(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let row = state.store.observed_session(&who, &id).await?;
    let runtime = runtime(&state)?;
    let mut live = runtime.live_state(&id);
    if live.usage.is_none() {
        live.usage = runtime.last_used(&id);
    }
    // At rest and on reconnect there may be no runner to report the goal.
    // An older or offline host must not prevent reading the rest of the state.
    if row.harness == "claude-code"
        && let Ok(status) = runtime.recorded_goal(&row).await
    {
        live.goal = status.goal;
    }
    Ok(Json(json!(live)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OutputQuery {
    #[serde(default)]
    after: u64,
}

/// The agent's native session record, as the harness wrote it.
async fn session_output(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    query: Result<Query<OutputQuery>, QueryRejection>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let Query(query) = query.map_err(|error| Error::Invalid(error.body_text()))?;
    on_record(&state, &who, &id, "output", json!({ "after": query.after })).await
}

/// What a session's native record says, read where it is: on this kernel's host, or on the
/// joined computer the session runs on.
async fn on_record(
    state: &AppState,
    who: &ChatIdentity,
    id: &str,
    op: &str,
    params: Value,
) -> Result<Json<Value>, ApiFailure> {
    let row = state.store.observed_session(who, id).await?;
    let record = crate::host_ops::RecordRef::of(&row);
    let result = match row.host_id.as_deref() {
        host if host == state.store.host() => crate::host_ops::record(op, &record, &params).await,
        Some(host) => {
            runtime(state)?
                .hosts
                .call(
                    host,
                    "record",
                    json!({"op": op, "record": record, "params": params}),
                )
                .await
        }
        None => Err(Error::NotFound.into()),
    };
    Ok(Json(result.map_err(said)?))
}

/// What a session's folder holds, read or done where it is.
async fn on_folder(
    state: &AppState,
    who: &ChatIdentity,
    id: &str,
    op: &str,
    params: Value,
) -> Result<Json<Value>, ApiFailure> {
    let session = state.store.chat_session(who, id).await?;
    let folder = std::path::Path::new(&session.workspace);
    let result = match session.host_id.as_deref() {
        host if host == state.store.host() => crate::host_ops::folder(op, folder, &params).await,
        Some(host) => {
            runtime(state)?
                .hosts
                .call(
                    host,
                    "folder",
                    json!({"op": op, "folder": session.workspace, "params": params}),
                )
                .await
        }
        None => Err(Error::NotFound.into()),
    };
    Ok(Json(result.map_err(said)?))
}

/// The agent's native record in the Agent Console's common model.
async fn session_events(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    query: Result<Query<crate::native_output::EventQuery>, QueryRejection>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let Query(query) = query.map_err(|error| Error::Invalid(error.body_text()))?;
    on_record(&state, &who, &id, "events", json!({ "query": query })).await
}

/// Everything asked of the session, from the beginning of its record.
async fn session_turns(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    on_record(&state, &who, &id, "turns", json!({})).await
}

/// The events of the one record at `at`, whole: a tool output a page carried cut.
async fn session_events_at(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, at)): Path<(String, u64)>,
) -> Result<Json<Value>, ApiFailure> {
    // A picture named by path has the same scope here as in session_media.
    let anywhere = state
        .store
        .acting_for(&who, &id, Access::Write)
        .await
        .is_ok();
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    on_record(
        &state,
        &who,
        &id,
        "events_at",
        json!({ "at": at, "anywhere": anywhere }),
    )
    .await
}

/// Stops the native turn in progress; the session stays linked.
async fn interrupt_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let interrupted = runtime(&state)?
        .interrupt(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "interrupted": interrupted })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CompactRequest {
    /// What the summary should keep, as `/compact <instructions>`.
    instructions: Option<String>,
}

/// Starts the harness's own compaction of the session's history; the record shows the result.
async fn compact_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(request): ChatJson<CompactRequest>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    runtime(&state)?
        .compact(&who, &id, request.instructions.as_deref())
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "started": true })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InputRequest {
    #[serde(default)]
    text: String,
    #[serde(default)]
    mode: InputMode,
    #[serde(default)]
    images: Vec<InputImage>,
}

/// The owner's own input, straight into the native session; not a chat message.
async fn session_input(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<InputRequest>,
) -> Result<Json<Value>, ApiFailure> {
    // A person's `!` runs a command of theirs. A session writing to one it delegates work to
    // only writes words: checked before acting_for maps it to its person.
    let theirs = who.is_person();
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let runtime = runtime(&state)?;
    let taken = if theirs {
        runtime
            .write(&who, &id, &input.text, input.mode, &input.images)
            .await
    } else {
        runtime
            .write_words(&who, &id, &input.text, input.mode, &input.images)
            .await
    }
    .map_err(runtime_error)?;
    Ok(Json(taken_json(taken)))
}

/// Where what a person wrote is: `queued` in the session's queue, or handed to its harness
/// and `kept` by ZeroLux under that id until the session has it.
fn taken_json(taken: crate::chat_runtime::Taken) -> Value {
    let mut said = json!({});
    if let Some(queued) = taken.queued {
        said["queued"] = json!(queued);
    }
    if let Some(kept) = taken.kept {
        said["kept"] = json!(kept);
    }
    if taken.ran {
        said["ran"] = json!(true);
    }
    said
}

/// The inputs waiting in the session's queue, first first.
async fn session_queue(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let mut said = json!({
        "queue": state.store.queue(&who, &id).await?,
        "handing": state.store.handing(&who, &id).await?,
    });
    // Why its harness did not take what waits, the last time it was handed over.
    if let Some(error) = runtime(&state)
        .ok()
        .and_then(|runtime| runtime.queue_error(&id))
        .filter(|_| {
            said["queue"]
                .as_array()
                .is_some_and(|queue| !queue.is_empty())
        })
    {
        said["error"] = json!(error);
    }
    Ok(Json(said))
}

/// Sends one waiting input at once: into the running turn, or as a new one.
async fn send_queued(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, item)): Path<(String, String)>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    runtime(&state)?
        .send_queued(&who, &id, &item)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QueueOrder {
    ids: Vec<String>,
}

/// The queue in another order: every waiting input, each once.
async fn reorder_queue(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<QueueOrder>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    state.store.reorder_queue(&who, &id, &input.ids).await?;
    Ok(Json(
        json!({ "queue": state.store.queue(&who, &id).await? }),
    ))
}

/// Takes everything out of the session's queue.
async fn clear_queue(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    state.store.clear_queue(&who, &id).await?;
    Ok(Json(json!({ "queue": [] })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FilesQuery {
    #[serde(default)]
    query: String,
    #[serde(default = "files_limit")]
    limit: usize,
}

fn files_limit() -> usize {
    50
}

/// The folder of a session that runs on this kernel host, for the owner.
async fn session_folder(
    state: &AppState,
    who: &ChatIdentity,
    id: &str,
) -> Result<std::path::PathBuf, ApiFailure> {
    let session = state.store.chat_session(who, id).await?;
    if session.host_id.as_deref() != state.store.host() {
        return Err(Error::Invalid(
            "This session runs on another kernel host; read its folder there".into(),
        )
        .into());
    }
    Ok(std::path::PathBuf::from(session.workspace))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PathQuery {
    path: String,
}

/// A file of the session's folder, as it is now.
async fn session_file(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    Query(input): Query<PathQuery>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    on_folder(&state, &who, &id, "file", json!({ "path": input.path })).await
}

/// An image the session's agent names, as `/tmp/run/browser.png`, read where the session runs.
async fn session_media(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    Query(input): Query<PathQuery>,
    headers: HeaderMap,
) -> Result<Response, ApiFailure> {
    // Whoever can give the session work can have its agent read any file there.
    let anywhere = state
        .store
        .acting_for(&who, &id, Access::Write)
        .await
        .is_ok();
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let session = state.store.chat_session(&who, &id).await?;
    let folder = std::path::Path::new(&session.workspace);
    let media = match session.host_id.as_deref() {
        host if host == state.store.host() => {
            crate::session_media::read(folder, &input.path, anywhere).await
        }
        Some(host) => runtime(&state)?
            .hosts
            .call(
                host,
                "folder",
                json!({"op": "media", "folder": session.workspace,
                    "params": {"path": input.path, "anywhere": anywhere}}),
            )
            .await
            .and_then(|found| crate::session_media::from_json(&found)),
        None => Err(Error::NotFound.into()),
    }
    .map_err(said)?;
    let unchanged = headers
        .get(header::IF_NONE_MATCH)
        .is_some_and(|tag| tag.as_bytes() == media.tag.as_bytes());
    let headers = [
        (header::ETAG, media.tag),
        (header::CACHE_CONTROL, "private, no-cache".to_owned()),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
    ];
    if unchanged {
        return Ok((StatusCode::NOT_MODIFIED, headers).into_response());
    }
    Ok((
        [(header::CONTENT_TYPE, media.media_type.to_owned())],
        headers,
        media.bytes,
    )
        .into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerminalSize {
    cols: u16,
    rows: u16,
}

async fn session_terminals(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let session = state.store.chat_session(&who, &id).await?;
    let runtime = runtime(&state)?;
    // On a joined computer: its terminals there, remembered here by ID.
    if let Some(host) = remote(&state, &session) {
        let terminals = runtime
            .hosts
            .call(&host, "terminal.list", json!({ "session_id": id }))
            .await
            .map_err(said)?;
        let mut known = runtime.remote_terminals.lock().expect("terminals");
        for terminal in terminals.as_array().into_iter().flatten() {
            if let Some(terminal) = terminal["id"].as_str() {
                known.insert(terminal.to_owned(), (host.clone(), id.clone()));
            }
        }
        return Ok(Json(json!({ "terminals": terminals })));
    }
    session_folder(&state, &who, &id).await?;
    Ok(Json(json!({ "terminals": runtime.terminals.of(&id) })))
}

/// The joined computer a session runs on, if it is not this kernel's.
fn remote(state: &AppState, session: &ChatSession) -> Option<String> {
    session
        .host_id
        .clone()
        .filter(|host| Some(host.as_str()) != state.store.host())
}

/// A terminal on a joined computer that `who` may use as `need` asks: its computer.
async fn remote_terminal(
    state: &AppState,
    who: &ChatIdentity,
    terminal: &str,
    need: Access,
) -> Result<Option<String>, ApiFailure> {
    let runtime = runtime(state)?;
    let known = runtime
        .remote_terminals
        .lock()
        .expect("terminals")
        .get(terminal)
        .cloned();
    let Some((host, session)) = known else {
        return Ok(None);
    };
    state.store.acting_for(who, &session, need).await?;
    Ok(Some(host))
}

/// A shell in the session's folder, on the kernel host.
async fn open_terminal(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(size): ChatJson<TerminalSize>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let session = state.store.chat_session(&who, &id).await?;
    if let Some(host) = remote(&state, &session) {
        let runtime = runtime(&state)?;
        let terminal = runtime
            .hosts
            .call(
                &host,
                "terminal.open",
                json!({"session_id": id, "folder": session.workspace,
                    "cols": size.cols, "rows": size.rows}),
            )
            .await
            .map_err(said)?;
        if let Some(terminal) = terminal["id"].as_str() {
            runtime
                .remote_terminals
                .lock()
                .expect("terminals")
                .insert(terminal.to_owned(), (host, id.clone()));
        }
        return Ok(Json(json!({ "terminal": terminal })));
    }
    let folder = session_folder(&state, &who, &id).await?;
    let terminal = runtime(&state)?
        .terminals
        .open(&id, &folder.to_string_lossy(), size.cols, size.rows)
        .map_err(runtime_error)?;
    Ok(Json(json!({ "terminal": terminal })))
}

/// The terminal of a session the owner may see.
/// A terminal of a session `who` may read, or for `Write` also type into, resize and close.
async fn owned_terminal(
    state: &AppState,
    who: &ChatIdentity,
    terminal: &str,
    need: Access,
) -> Result<crate::terminals::Info, ApiFailure> {
    let info = runtime(state)?.terminals.info(terminal)?;
    state.store.acting_for(who, &info.session_id, need).await?;
    Ok(info)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerminalRead {
    #[serde(default)]
    after: u64,
}

/// The terminal's output after an offset, base64-encoded; `next` is where to read on.
async fn terminal_output(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(terminal): Path<String>,
    Query(input): Query<TerminalRead>,
) -> Result<Json<Value>, ApiFailure> {
    if let Some(host) = remote_terminal(&state, &who, &terminal, Access::Read).await? {
        let read = runtime(&state)?
            .hosts
            .call(
                &host,
                "terminal.output",
                json!({"id": terminal, "after": input.after}),
            )
            .await
            .map_err(said)?;
        return Ok(Json(read));
    }
    let info = owned_terminal(&state, &who, &terminal, Access::Read).await?;
    let output = runtime(&state)?.terminals.output(&terminal, input.after)?;
    Ok(Json(json!({ "terminal": info, "output": output })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TerminalInput {
    data: String,
}

/// What the owner types, as the terminal receives it.
async fn terminal_input(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(terminal): Path<String>,
    ChatJson(input): ChatJson<TerminalInput>,
) -> Result<Json<Value>, ApiFailure> {
    if let Some(host) = remote_terminal(&state, &who, &terminal, Access::Write).await? {
        runtime(&state)?
            .hosts
            .call(
                &host,
                "terminal.input",
                json!({"id": terminal, "data": input.data}),
            )
            .await
            .map_err(said)?;
        return Ok(Json(json!({ "sent": true })));
    }
    owned_terminal(&state, &who, &terminal, Access::Write).await?;
    runtime(&state)?
        .terminals
        .write(&terminal, &input.data)
        .map_err(runtime_error)?;
    Ok(Json(json!({ "sent": true })))
}

async fn resize_terminal(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(terminal): Path<String>,
    ChatJson(size): ChatJson<TerminalSize>,
) -> Result<Json<Value>, ApiFailure> {
    if let Some(host) = remote_terminal(&state, &who, &terminal, Access::Write).await? {
        let info = runtime(&state)?
            .hosts
            .call(
                &host,
                "terminal.resize",
                json!({"id": terminal, "cols": size.cols, "rows": size.rows}),
            )
            .await
            .map_err(said)?;
        return Ok(Json(json!({ "terminal": info })));
    }
    owned_terminal(&state, &who, &terminal, Access::Write).await?;
    let info = runtime(&state)?
        .terminals
        .resize(&terminal, size.cols, size.rows)
        .map_err(runtime_error)?;
    Ok(Json(json!({ "terminal": info })))
}

/// Ends the terminal's shell, if it still runs, and closes it.
async fn close_terminal(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(terminal): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    if let Some(host) = remote_terminal(&state, &who, &terminal, Access::Write).await? {
        let runtime = runtime(&state)?;
        runtime
            .hosts
            .call(&host, "terminal.close", json!({ "id": terminal }))
            .await
            .map_err(said)?;
        runtime
            .remote_terminals
            .lock()
            .expect("terminals")
            .remove(&terminal);
        return Ok(Json(json!({ "closed": true })));
    }
    owned_terminal(&state, &who, &terminal, Access::Write).await?;
    runtime(&state)?.terminals.close(&terminal)?;
    Ok(Json(json!({ "closed": true })))
}

/// Files of the session's folder matching what the owner is typing, to mention them.
async fn session_files(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    Query(input): Query<FilesQuery>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    on_folder(
        &state,
        &who,
        &id,
        "files",
        json!({ "query": input.query, "limit": input.limit }),
    )
    .await
}

/// The command that opens the session in its harness's own terminal, in its folder, on the
/// computer it runs on: to go on there. A session ZeroLux runs is stopped here first.
async fn session_terminal_command(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Own).await?;
    let session = state.store.chat_session(&who, &id).await?;
    let locator = state.store.chat_session_locator(&who, &id).await?;
    if crate::homes::Homes::of_locator(&locator).is_guest() {
        return Err(Error::Invalid(
            "This session runs on another person's computer; continue it in ZeroLux".into(),
        )
        .into());
    }
    let quoted = |value: &str| format!("'{}'", value.replace('\'', "'\\''"));
    let command = match session.harness.as_str() {
        "claude-code" => format!("claude --resume {}", quoted(&session.native_session_id)),
        "codex" => format!("codex resume {}", quoted(&session.native_session_id)),
        _ => match locator["session_file"].as_str() {
            Some(file) => format!("pi --session {}", quoted(file)),
            None => format!("pi --session {}", quoted(&session.native_session_id)),
        },
    };
    Ok(Json(json!({
        "command": format!("cd {} && {command}", quoted(&session.workspace)),
        "host_id": session.host_id,
        // Two processes never run one native session: it is stopped in ZeroLux first.
        "stop_first": session.stopped_at.is_none(),
    })))
}

/// The subagents the session's harness started, newest first.
async fn session_subagents(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    on_record(&state, &who, &id, "subagents", json!({})).await
}

/// A subagent's events, paged like the session's own.
async fn subagent_events(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, agent)): Path<(String, String)>,
    query: Result<Query<crate::native_output::EventQuery>, QueryRejection>,
) -> Result<Json<Value>, ApiFailure> {
    let Query(query) = query.map_err(|error| Error::Invalid(error.body_text()))?;
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    on_record(
        &state,
        &who,
        &id,
        "subagent_events",
        json!({ "agent": agent, "query": query }),
    )
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SearchQuery {
    q: String,
    /// How many a page holds.
    #[serde(default = "search_limit")]
    limit: usize,
    /// Where the page starts: the `next` of the one before.
    cursor: Option<String>,
}

fn search_limit() -> usize {
    50
}

/// What the sessions one may read said and did, newest first: their words, reasoning and
/// tool calls that contain the text looked for.
async fn search_sessions(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    query: Result<Query<SearchQuery>, QueryRejection>,
) -> Result<Json<crate::history::Results>, Error> {
    let Query(query) = query.map_err(|error| Error::Invalid(error.body_text()))?;
    let mut found = state.store.search_sessions(&who, &query.q).await?;
    let mut truncated = false;
    // The sessions on joined computers, searched there, as long as it takes; one offline is
    // left out.
    if let Some(runtime) = &state.runtime {
        for session in state.store.sessions(&who).await? {
            let Some(host) = remote(&state, &session) else {
                continue;
            };
            let row = state.store.observed_session(&who, &session.id).await?;
            let Ok(answer) = runtime
                .hosts
                .call_within(
                    &host,
                    "record",
                    json!({"op": "search", "record": crate::host_ops::RecordRef::of(&row),
                        "params": {"query": query.q}}),
                    std::time::Duration::MAX,
                )
                .await
            else {
                truncated = true;
                continue;
            };
            truncated |= answer["truncated"] == true;
            for hit in answer["found"].as_array().into_iter().flatten() {
                found.push(crate::history::Found {
                    session_id: session.id.clone(),
                    title: session.title.clone(),
                    harness: session.harness.clone(),
                    at: hit["at"].as_u64().unwrap_or_default(),
                    time: hit["time"].as_str().map(str::to_owned),
                    kind: hit["kind"].as_str().unwrap_or_default().to_owned(),
                    snippet: hit["snippet"].as_str().unwrap_or_default().to_owned(),
                });
            }
        }
    }
    let (results, next) = crate::history::page(found, query.cursor.as_deref(), query.limit)?;
    Ok(Json(crate::history::Results {
        results,
        next,
        truncated,
    }))
}

/// The goal the session works toward on its own, as its harness keeps it.
async fn session_goal(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<crate::chat_runtime::GoalReply>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let goal = runtime(&state)?
        .goal(&who, &id, None, false)
        .await
        .map_err(runtime_error)?;
    Ok(Json(goal))
}

async fn set_session_goal(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(change): ChatJson<GoalChange>,
) -> Result<Json<crate::chat_runtime::GoalReply>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let goal = runtime(&state)?
        .goal(&who, &id, Some(change), false)
        .await
        .map_err(runtime_error)?;
    Ok(Json(goal))
}

async fn clear_session_goal(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<crate::chat_runtime::GoalReply>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let goal = runtime(&state)?
        .goal(&who, &id, None, true)
        .await
        .map_err(runtime_error)?;
    Ok(Json(goal))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QueuedChange {
    text: String,
}

/// Rewrites one of the owner's inputs waiting in the session's queue.
async fn requeue(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, item)): Path<(String, String)>,
    ChatJson(input): ChatJson<QueuedChange>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    runtime(&state)?
        .change_queued(&who, &id, &item, Some(&input.text))
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "changed": true })))
}

/// Takes one of the owner's inputs out of the session's queue.
async fn unqueue(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, item)): Path<(String, String)>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    runtime(&state)?
        .change_queued(&who, &id, &item, None)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "removed": true })))
}

/// The commands and skills the session's harness offers, and those ZeroLux does for it.
async fn session_commands(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let commands = runtime(&state)?
        .offered(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!(commands)))
}

/// What the session's harness holds besides its words: for whoever may read the session.
async fn session_harness(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    let holds = runtime(&state)?
        .harness(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(holds))
}

/// One change to what the session's harness holds, by whoever may write to the session: what
/// it holds after it.
async fn change_session_harness(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(change): ChatJson<Value>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let holds = runtime(&state)?
        .change_harness(&who, &id, change)
        .await
        .map_err(runtime_error)?;
    Ok(Json(holds))
}

/// The session as a page of its harness's own making, for whoever may write to the session.
async fn session_harness_page(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Write).await?;
    let text = runtime(&state)?
        .harness_page(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "text": text })))
}

/// The integration's word that its session's harness holds something else now, by itself.
async fn session_harness_changed(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    if who.session_id.as_deref() != Some(&id) {
        return Err(Error::Forbidden.into());
    }
    runtime(&state)?.harness_changed(&id).await;
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
struct ActivityRequest {
    activity: Option<String>,
    #[serde(default)]
    conversation_id: Option<String>,
}

async fn open_thread(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<OpenThread>,
) -> Result<Json<Value>, Error> {
    let opened = state.store.open_thread(&who, &id, input).await?;
    if let Some(runtime) = &state.runtime {
        runtime.changed();
    }
    Ok(Json(
        json!({ "conversation": opened.conversation, "created": opened.created }),
    ))
}

async fn close_thread(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, Error> {
    let conversation = state.store.close_thread(&who, &id).await?;
    if let Some(runtime) = &state.runtime {
        runtime.changed();
    }
    Ok(Json(json!({ "conversation": conversation })))
}

async fn session_activity(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<ActivityRequest>,
) -> Result<Json<Value>, Error> {
    if who.session_id.as_deref() != Some(&id) {
        return Err(Error::Forbidden);
    }
    let working = input.activity.as_deref() == Some("working");
    let session = state
        .store
        .set_chat_session_activity(&who, &id, input.activity, input.conversation_id)
        .await?;
    if working && let Some(runtime) = &state.runtime {
        runtime.turn_shown(&id);
    }
    Ok(Json(json!({ "session": session })))
}

async fn conversations(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, Error> {
    let read = store.read_positions(&who).await?;
    let mut conversations = json!(store.conversations(&who).await?);
    // How far the person read each, the same on all their devices.
    for conversation in conversations.as_array_mut().into_iter().flatten() {
        let id = conversation["id"].as_str().unwrap_or_default().to_owned();
        conversation["read_seq"] = json!(read.get(&("conversation".to_owned(), id)).unwrap_or(&0));
    }
    Ok(Json(json!({ "conversations": conversations })))
}

async fn create_conversation(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(input): ChatJson<CreateConversation>,
) -> Result<impl IntoResponse, Error> {
    Ok((
        StatusCode::CREATED,
        Json(json!({ "conversation": store.create_conversation(&who, input).await? })),
    ))
}

#[derive(Deserialize)]
struct RenameRequest {
    name: String,
}

async fn rename_agent(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<RenameRequest>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "actor": store.rename_agent(&who, &id, &input.name).await? }),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentFolder {
    folder: String,
}

/// The folder one's agent works in when it is written to, from now on.
async fn set_agent_folder(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<AgentFolder>,
) -> Result<Json<Value>, ApiFailure> {
    let actor = runtime(&state)?
        .set_agent_folder(&who, &id, &input.folder)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "actor": actor })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MainSession {
    session_id: String,
}

/// The session one's agent's chats and the words written to it go to, from now on.
async fn set_main_session(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<MainSession>,
) -> Result<Json<Value>, ApiFailure> {
    let actor = runtime(&state)?
        .set_main_session(&who, &id, &input.session_id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "actor": actor })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentInput {
    #[serde(default)]
    text: String,
    #[serde(default)]
    mode: InputMode,
    #[serde(default)]
    images: Vec<InputImage>,
    /// Where it works from now on; its own folder when omitted.
    folder: Option<String>,
    /// A session of its own for these words, rather than its last one in the folder.
    #[serde(default)]
    new: bool,
}

/// The person's words to one of their agents, wherever its work is: its last session in its
/// folder takes them, started again if it was stopped, or a new one when it has none there.
async fn agent_input(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<AgentInput>,
) -> Result<Json<Value>, ApiFailure> {
    // Its sessions run on this kernel's computer, if it is open to the person.
    host_open(&state, &who).await?;
    let written = runtime(&state)?
        .write_to_agent(
            &who,
            &id,
            &input.text,
            input.mode,
            &input.images,
            input.folder.as_deref(),
            input.new,
        )
        .await
        .map_err(runtime_error)?;
    let mut answer = json!({ "session": written.session, "created": written.created });
    if let Some(queued) = written.queued {
        answer["queued"] = json!(queued);
    }
    if let Some(kept) = written.kept {
        answer["kept"] = json!(kept);
    }
    Ok(Json(answer))
}

/// The files a session's tools wrote, as its native record names them.
async fn session_produced(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let who = state.store.acting_for(&who, &id, Access::Read).await?;
    on_record(&state, &who, &id, "produced", json!({})).await
}

/// The files one's agent wrote in all its sessions on this computer: each once, as its latest
/// session left it, the latest first.
async fn agent_produced(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let (chapters, _) = runtime(&state)?
        .agent_thread(&who, &id)
        .await
        .map_err(runtime_error)?;
    let mut files: Vec<Value> = Vec::new();
    let mut complete = true;
    // From the oldest session on: a later one's word on a file replaces an earlier one's.
    for chapter in chapters {
        let read = on_record(&state, &who, &chapter.session_id, "produced", json!({}))
            .await?
            .0;
        complete &= read["complete"] != false;
        for file in read["files"].as_array().into_iter().flatten() {
            files.retain(|kept| kept["path"] != file["path"]);
            files.push(file.clone());
        }
    }
    files.sort_by_key(|file| std::cmp::Reverse(file["at"].as_i64()));
    Ok(Json(json!({ "files": files, "complete": complete })))
}

/// One's agent's sessions as the chapters of its thread, oldest first, and the one writing to
/// it now would reach.
async fn agent_thread(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let (chapters, current) = runtime(&state)?
        .agent_thread(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "chapters": chapters, "current": current })))
}

async fn agent_settings(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<Value>,
) -> Result<Json<Value>, ApiFailure> {
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    Ok(Json(
        json!({ "actor": runtime(&state)?.change_agent_settings(&who, &id, crate::agent_settings::patch(input)?).await.map_err(runtime_error)? }),
    ))
}

async fn read_agent_settings(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    Ok(Json(json!(
        runtime(&state)?
            .agent_settings(&who, &id)
            .await
            .map_err(runtime_error)?
    )))
}

#[derive(Deserialize)]
struct CatalogQuery {
    harness: crate::harness::Harness,
    host: Option<String>,
    workspace: Option<String>,
}

async fn settings_catalog(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Query(input): Query<CatalogQuery>,
) -> Result<Json<Value>, ApiFailure> {
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    Ok(Json(
        json!({ "models": runtime(&state)?.settings_catalog_at(&who, input.harness.id(), input.host.as_deref(), input.workspace.as_deref()).await.map_err(runtime_error)? }),
    ))
}

async fn add_conversation_member(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<ConversationMemberInput>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "conversation": store.add_conversation_member(&who, &id, input).await? }),
    ))
}

#[derive(Deserialize)]
struct PauseRequest {
    paused: bool,
}

async fn pause_conversation(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<PauseRequest>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "conversation": store.pause_conversation(&who, &id, input.paused).await? }),
    ))
}

#[derive(Deserialize)]
struct MessageQuery {
    #[serde(default)]
    after: i64,
    #[serde(default = "message_limit")]
    limit: u64,
}
fn message_limit() -> u64 {
    100
}

async fn messages(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    query: Result<Query<MessageQuery>, QueryRejection>,
) -> Result<Json<MessagePage>, Error> {
    let Query(query) = query.map_err(|error| Error::Invalid(error.body_text()))?;
    Ok(Json(
        store
            .chat_messages(&who, &id, query.after, query.limit)
            .await?,
    ))
}

async fn send_message(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<SendChatMessage>,
) -> Result<impl IntoResponse, Error> {
    let saved = state.store.send_chat_message(&who, &id, input).await?;
    // What follows the chats in the kernel hears of it now: a meeting says an agent's answer.
    if saved.created
        && let Ok(runtime) = runtime(&state)
    {
        runtime.changed();
    }
    // Written to in a chat, a stopped session goes on: beside the answer, never before it.
    if saved.created
        && who.is_person()
        && let Ok(runtime) = runtime(&state)
    {
        tokio::spawn(async move { runtime.wake_members(&who, &id).await });
    }
    Ok((
        if saved.created {
            StatusCode::CREATED
        } else {
            StatusCode::OK
        },
        Json(saved.message),
    ))
}

async fn livekit_token(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    request: Request,
) -> Result<Json<Value>, ApiFailure> {
    let runtime = runtime(&state)?;
    let ticket = runtime
        .client_token(who.addressee())
        .map_err(runtime_error)?;
    reachable(&state, &request, ticket)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StartMeeting {
    /// None to call from `conversation_id`: the meeting it is of, or had, goes on.
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    conversation_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MeetingInvite {
    actor_id: String,
}

#[derive(Deserialize)]
struct ShiftQuery {
    from: i64,
    to: i64,
}

/// What each person and agent did over a time, from the sessions one may read.
async fn read_shift(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    query: Result<Query<ShiftQuery>, QueryRejection>,
) -> Result<Json<Value>, ApiFailure> {
    let Query(query) = query.map_err(|error| Error::Invalid(error.body_text()))?;
    Ok(Json(json!(
        state.store.shift(&who, query.from, query.to).await?
    )))
}

async fn read_home(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    Ok(Json(json!(state.store.home(&who).await?)))
}

async fn change_home(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(home): ChatJson<crate::home::Home>,
) -> Result<Json<Value>, ApiFailure> {
    Ok(Json(json!(state.store.set_home(&who, home).await?)))
}

async fn list_meetings(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    let meetings = runtime(&state)?
        .meetings
        .list(&who)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "meetings": meetings })))
}

async fn start_meeting(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(input): ChatJson<StartMeeting>,
) -> Result<impl IntoResponse, ApiFailure> {
    let meetings = &runtime(&state)?.meetings;
    let meeting = match (input.title, input.conversation_id) {
        (None, Some(chat)) => meetings.call(&who, &chat).await,
        (title, from) => {
            let title = title.unwrap_or_default();
            meetings.start(&who, &title, from.as_deref()).await
        }
    }
    .map_err(runtime_error)?;
    Ok((StatusCode::CREATED, Json(json!({ "meeting": meeting }))))
}

/// A person's way into a meeting's room, at the address they reach LiveKit by.
async fn join_meeting(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    request: Request,
) -> Result<Json<Value>, ApiFailure> {
    let ticket = runtime(&state)?
        .meetings
        .join(&who, &id)
        .await
        .map_err(runtime_error)?;
    reachable(&state, &request, ticket)
}

async fn invite_to_meeting(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<MeetingInvite>,
) -> Result<Json<Value>, ApiFailure> {
    let meeting = runtime(&state)?
        .meetings
        .invite(&who, &id, &input.actor_id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "meeting": meeting })))
}

async fn end_meeting(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let meeting = runtime(&state)?
        .meetings
        .end(&who, &id)
        .await
        .map_err(runtime_error)?;
    Ok(Json(json!({ "meeting": meeting })))
}

/// A LiveKit ticket at the address the client reaches the server by: behind the public
/// origin as its operator says, from the network as the client named this computer.
fn reachable(
    state: &AppState,
    request: &Request,
    mut ticket: crate::livekit::ClientToken,
) -> Result<Json<Value>, ApiFailure> {
    let host = request.headers().get("host").and_then(|h| h.to_str().ok());
    if let Some(public) = state.public.as_ref().filter(|p| p.serves(host)) {
        // Behind the proxy, the kernel's own LiveKit is reachable only where the operator
        // says; an external server's URL is already the one clients use.
        if ticket.managed {
            match &public.livekit_url {
                Some(url) => ticket.url = url.clone(),
                None => {
                    return Err(ApiFailure(Box::new(refused(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "Realtime is not configured for the public origin: set the public LiveKit URL",
                    ))));
                }
            }
        }
        return Ok(Json(json!(ticket)));
    }
    // A device that reached the kernel from the network reaches LiveKit as it named this
    // computer: at the same address, or by the same name.
    if let Some(exposed) = &state.exposed
        && peer(request).is_some_and(|peer| !peer.is_loopback())
        && let Some(named) = exposed.named(host)
        && let Ok(mut url) = reqwest::Url::parse(&ticket.url)
        && url.host_str().is_some_and(|host| host == "127.0.0.1")
        && match &named {
            Named::Address(ip) => url.set_ip_host(*ip).is_ok(),
            Named::Name(name) => url.set_host(Some(name)).is_ok(),
        }
    {
        ticket.url = url.to_string().trim_end_matches('/').to_owned();
    }
    Ok(Json(json!(ticket)))
}

async fn chat_inbox(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<ChatInbox>, Error> {
    Ok(Json(store.chat_inbox(&who).await?))
}

async fn dispatch_delivery(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<DeliveryDispatch>, Error> {
    Ok(Json(store.dispatch_chat_delivery(&who, &id).await?))
}

async fn delivery_receipt(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<DeliveryReceipt>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "delivery": store.chat_delivery_receipt(&who, &id, input).await? }),
    ))
}

async fn approvals(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "approvals": store.chat_approvals(&who).await? }),
    ))
}

async fn create_approval(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(input): ChatJson<CreateChatApproval>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "approval": store.create_chat_approval(&who, input).await? }),
    ))
}

async fn decide_approval(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<ApprovalDecision>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "approval": store.decide_chat_approval(&who, &id, input).await? }),
    ))
}

/// The owner's answer to a question or a form, checked against what was asked.
async fn answer_approval(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(answer): ChatJson<Value>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "approval": store.answer_chat_approval(&who, &id, answer).await? }),
    ))
}

async fn dispatch_approval(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "approval": store.dispatch_chat_approval(&who, &id).await? }),
    ))
}

async fn approval_receipt(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<ApprovalReceipt>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "approval": store.chat_approval_receipt(&who, &id, input).await? }),
    ))
}

fn refused(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn same_origin(request: &Request, host: Option<&str>) -> bool {
    request
        .headers()
        .get("origin")
        .map(|origin| {
            origin
                .to_str()
                .ok()
                .and_then(|v| v.parse::<axum::http::Uri>().ok())
                .is_some_and(|uri| {
                    uri.scheme_str() == Some("http") && uri.authority().map(|a| a.as_str()) == host
                })
        })
        .unwrap_or(true)
}

/// The origins of the packaged desktop app, as Tauri 2 presents them: its pages call the
/// kernel's API from here. Accepted wherever a same-origin request would be, as the same
/// class of request (local, exposed or public): the desktop never gains a privilege by it.
const DESKTOP_ORIGINS: [&str; 2] = ["tauri://localhost", "http://tauri.localhost"];

fn desktop_origin(request: &Request) -> Option<&'static str> {
    let origin = request.headers().get("origin")?.to_str().ok()?;
    DESKTOP_ORIGINS
        .into_iter()
        .find(|known| known.eq_ignore_ascii_case(origin))
}

/// CORS for the desktop app only: the exact origin, no credentials, no wildcard.
fn with_desktop_cors(mut response: Response, origin: &str) -> Response {
    let headers = response.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        header::HeaderValue::from_str(origin).expect("known origin"),
    );
    headers.insert(header::VARY, header::HeaderValue::from_static("Origin"));
    // The signed session token of a sign-in, for the app to keep, and the name of a file the
    // kernel gives.
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        header::HeaderValue::from_static("set-auth-token, content-disposition"),
    );
    response
}

/// Every method the API answers: the desktop app changes and removes things as the web does.
fn desktop_preflight(origin: &str) -> Response {
    let mut response = StatusCode::NO_CONTENT.into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        header::HeaderValue::from_static("GET, POST, PUT, PATCH, DELETE"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        header::HeaderValue::from_static("content-type, authorization, x-zerolux-invite"),
    );
    headers.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        header::HeaderValue::from_static("600"),
    );
    with_desktop_cors(response, origin)
}

/// The Origin header, when present, must be exactly the configured public origin.
fn same_origin_as(request: &Request, origin: &str) -> bool {
    request
        .headers()
        .get("origin")
        .map(|value| {
            value
                .to_str()
                .is_ok_and(|v| v.trim_end_matches('/').eq_ignore_ascii_case(origin))
        })
        .unwrap_or(true)
}

fn peer(request: &Request) -> Option<IpAddr> {
    request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ConnectInfo(address)| address.ip())
}

/// Match the request's Host and Origin to a served address.
async fn access(State(state): State<Gate>, request: Request, next: Next) -> Response {
    // The desktop app's pages are cross-origin to every kernel they talk to: answer the
    // browser's preflight, then let the request through the same checks as any other, with
    // its Origin accepted, and tag the response for the browser.
    let desktop = desktop_origin(&request);
    if let Some(origin) = desktop
        && request.method() == axum::http::Method::OPTIONS
        && request
            .headers()
            .contains_key(header::ACCESS_CONTROL_REQUEST_METHOD)
    {
        return desktop_preflight(origin);
    }
    let response = classify(state, request, next).await;
    match desktop {
        Some(origin) => with_desktop_cors(response, origin),
        None => response,
    }
}

async fn classify(state: Gate, mut request: Request, next: Next) -> Response {
    let desktop = desktop_origin(&request).is_some();
    let host = request.headers().get("host").and_then(|h| h.to_str().ok());
    // Public by authority, even when the proxy connects from loopback: never a local privilege.
    if let Some(public) = state.public.as_ref().filter(|p| p.serves(host)) {
        if !desktop && !same_origin_as(&request, &public.origin) {
            return refused(
                StatusCode::FORBIDDEN,
                "Only same-origin requests to the public origin are allowed",
            );
        }
        return next.run(request).await;
    }
    let remote = match (&state.exposed, peer(&request)) {
        (None, _) => false,
        (Some(_), Some(peer)) => !peer.is_loopback(),
        (Some(_), None) => {
            return refused(
                StatusCode::FORBIDDEN,
                "The origin of this request is unknown",
            );
        }
    };
    if !remote {
        // This computer reaching its own kernel: at loopback, or as its networks name it,
        // which its own system resolves to itself.
        let local = host
            .and_then(|h| h.parse::<axum::http::uri::Authority>().ok())
            .is_some_and(|h| matches!(h.host(), "localhost" | "127.0.0.1" | "[::1]"))
            || state
                .exposed
                .as_ref()
                .is_some_and(|exposed| exposed.named(host).is_some());
        if !local || !(desktop || same_origin(&request, host)) {
            return refused(
                StatusCode::FORBIDDEN,
                "Only same-origin, loopback requests are allowed",
            );
        }
        return next.run(request).await;
    }
    let exposed = state.exposed.as_ref().expect("remote implies exposed");
    let Some(named) = exposed
        .named(host)
        .filter(|_| desktop || same_origin(&request, host))
    else {
        return refused(
            StatusCode::FORBIDDEN,
            "Only same-origin requests to an address this kernel serves are allowed",
        );
    };
    // What stays connected learns from this when the address it came by is served no more.
    request.extensions_mut().insert(named);
    next.run(request).await
}

async fn workspace(State(store): State<Store>) -> Result<Json<Workspace>, Error> {
    Ok(Json(store.workspace().await?))
}
/// The HTTP API's generation, for information: clients decide by `capabilities`, never by
/// refusing a number. 3: one sign-in for the instance and all its workspaces
/// (`instance-auth-v1`).
pub const API_VERSION: u32 = 3;

/// The invitation a signup comes with, once the instance has its first account.
const INVITE_HEADER: &str = "x-zerolux-invite";

/// Reachable without credentials: what this kernel is, the company it runs, and whether the
/// instance still has to make its first account.
async fn health(State(state): State<AppState>) -> Result<Json<Value>, ApiFailure> {
    let workspace = state.store.workspace_info().await?;
    let mut capabilities = vec!["byoh-v1", "owner-onboarding-v1", "chat-v1", "people-v1"];
    // Meetings need the kernel's LiveKit.
    if state.runtime.is_some() {
        capabilities.push("meetings-v1");
    }
    let auth = match &state.auth {
        Some(auth) => {
            capabilities.push("auth-v1");
            Some(json!({ "setup_required": setup_required(Some(auth)).await? }))
        }
        None => None,
    };
    Ok(Json(json!({
        "name": "zerolux",
        "version": crate::build::version(),
        "build": crate::build::info(),
        "api_version": API_VERSION,
        "capabilities": capabilities,
        "workspace": workspace,
        "auth": auth,
    })))
}

fn auth_of(state: &AppState) -> Result<&Arc<Auth>, ApiFailure> {
    state
        .auth
        .as_ref()
        .ok_or_else(|| failure(StatusCode::NOT_FOUND, "This kernel runs without sign-in"))
}

fn failure(status: StatusCode, message: &str) -> ApiFailure {
    ApiFailure(Box::new(refused(status, message)))
}

/// `owner`: whether the account is the workspace's owner, rather than a member. Signed in,
/// the instance has an account: its setup is done.
fn identity_json(session: &HumanSession, actor_id: Option<&str>, owner: bool) -> Value {
    json!({
        "user": { "id": session.subject, "name": session.name, "email": session.email },
        "actor_id": actor_id,
        "owner": owner,
        "setup_required": false,
    })
}

/// Who the signed-in account is in this workspace: its owner, a member, or not a person of it.
async fn auth_identity(
    State(state): State<AppState>,
    Extension(identity): Extension<Identity>,
) -> Result<Json<Value>, ApiFailure> {
    auth_of(&state)?;
    match identity {
        Identity::Unbound(session) => Ok(Json(identity_json(&session, None, false))),
        Identity::Known(who, Some(session)) if who.is_person() => Ok(Json(identity_json(
            &session,
            who.actor_id.as_deref(),
            state.store.is_workspace_owner(&who).await?,
        ))),
        Identity::Known(..) => Err(Error::Forbidden.into()),
        Identity::Anonymous => Err(Error::Unauthorized.into()),
    }
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Claim {
    invite: Option<String>,
}

/// Makes the signed-in account a member of this workspace, with an invitation.
async fn auth_claim(
    State(state): State<AppState>,
    Extension(identity): Extension<Identity>,
    body: axum::body::Bytes,
) -> Result<Json<Value>, ApiFailure> {
    auth_of(&state)?;
    let claim: Claim = if body.iter().all(u8::is_ascii_whitespace) {
        Claim::default()
    } else {
        serde_json::from_slice(&body)
            .map_err(|_| failure(StatusCode::BAD_REQUEST, "Send an invitation"))?
    };
    let session = match identity {
        Identity::Unbound(session) => session,
        Identity::Known(who, _) if who.is_person() => {
            return Err(failure(
                StatusCode::CONFLICT,
                "This account is already a person of this workspace",
            ));
        }
        Identity::Known(..) => return Err(Error::Forbidden.into()),
        Identity::Anonymous => return Err(Error::Unauthorized.into()),
    };
    let Some(invite) = claim.invite else {
        return Err(failure(
            StatusCode::FORBIDDEN,
            "Join this workspace with an invitation",
        ));
    };
    let person = state
        .store
        .join(&invite, &session.subject, &session.name)
        .await
        .map_err(|error| match error {
            Error::NotFound => invitation_gone(),
            other => other.into(),
        })?;
    Ok(Json(identity_json(&session, Some(&person.id), false)))
}

/// Better Auth's own endpoints, through the kernel, at the instance and at each workspace's
/// base: sign-in, sign-out, sessions, password. Signing up is open until the instance has its
/// first account; after it, for a person with an invitation to one of its workspaces. What
/// ends or may end sessions also disconnects the account's realtime clients in every
/// workspace: the ones still signed in come back on their own.
async fn account_auth(State(state): State<InstanceState>, mut request: Request) -> Response {
    let Some(auth) = state.kernel.auth() else {
        return refused(StatusCode::NOT_FOUND, "This kernel runs without sign-in");
    };
    // The path as the service will see it: normalized, so nothing dodges the signup check.
    let path = request
        .extensions()
        .get::<axum::extract::OriginalUri>()
        .map_or_else(
            || request.uri().path().to_owned(),
            |o| o.0.path().to_owned(),
        );
    let path = match reqwest::Url::parse(&format!("http://kernel{path}")) {
        Ok(url) => url.path().to_owned(),
        Err(_) => return refused(StatusCode::BAD_REQUEST, "Invalid path"),
    };
    let signup = path == "/api/auth/sign-up/email";
    let revokes = matches!(
        path.rsplit('/').next(),
        Some(
            "sign-out"
                | "revoke-session"
                | "revoke-sessions"
                | "revoke-other-sessions"
                | "change-password"
        )
    );
    let peer = peer(&request);
    // Whose sessions may end, asked before they do.
    let revoking = match revokes {
        true => auth
            .service
            .session(request.headers(), peer)
            .await
            .ok()
            .flatten(),
        false => None,
    };
    let mut first = None;
    if signup {
        let invite = request
            .headers()
            .get(INVITE_HEADER)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let held = auth.first.lock().await;
        let workspace = match setup_required(Some(&auth)).await {
            Err(failure) => return failure.into_response(),
            Ok(true) => {
                first = Some(held);
                None
            }
            Ok(false) => {
                let Some(invite) = &invite else {
                    return refused(
                        StatusCode::FORBIDDEN,
                        "This kernel already has its accounts; sign in, or join with an invitation",
                    );
                };
                match state.kernel.instance().invited_to(invite).await {
                    Ok(Some(workspace)) => Some(workspace),
                    Ok(None) => return invitation_gone().into_response(),
                    Err(error) => return error.into_response(),
                }
            }
        };
        // The name, as the kernel checks it: a signup the claim would refuse is refused
        // here, before an account exists.
        let (parts, body) = request.into_parts();
        let bytes = match axum::body::to_bytes(body, usize::MAX).await {
            Ok(bytes) => bytes,
            Err(_) => return refused(StatusCode::BAD_REQUEST, "Invalid signup"),
        };
        let name = serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.get("name").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_default();
        let checked = match &workspace {
            Some(workspace) => {
                state
                    .kernel
                    .instance()
                    .store(workspace)
                    .person_name(&name)
                    .await
            }
            None => crate::store::owner_name(&name),
        };
        if let Err(error) = checked {
            return error.into_response();
        }
        request = Request::from_parts(parts, Body::from(bytes));
    }
    let proxied = auth.service.proxy(request, signup, peer).await;
    drop(first);
    match proxied {
        Ok(response) => {
            if response.status().is_success()
                && let Some(session) = revoking
            {
                for hosted in state.kernel.all_hosted() {
                    let person = match hosted.store.actor_for_subject(&session.subject).await {
                        Ok(Some(person)) => person,
                        Ok(None) => continue,
                        Err(error) => {
                            tracing::error!(error = %error, "Finding the person to disconnect failed");
                            continue;
                        }
                    };
                    if let Err(error) = hosted.runtime.disconnect_clients(&person.id).await {
                        tracing::error!(
                            error = format!("{error:#}"),
                            "Disconnecting realtime clients failed"
                        );
                    }
                }
            }
            response
        }
        Err(error) => {
            tracing::error!(error = format!("{error:#}"), "Authentication proxy failed");
            refused(
                StatusCode::SERVICE_UNAVAILABLE,
                "Sign-in is unavailable right now",
            )
        }
    }
}

async fn set_owner_name(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Json(input): Json<SetOwnerName>,
) -> Result<Json<Actor>, Error> {
    if !store.is_workspace_owner(&who).await? {
        return Err(Error::Forbidden);
    }
    Ok(Json(store.set_owner_name(input).await?))
}
async fn set_workspace_name(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Json(input): Json<SetWorkspaceName>,
) -> Result<Json<Value>, Error> {
    if !store.is_workspace_owner(&who).await? {
        return Err(Error::Forbidden);
    }
    Ok(Json(
        json!({ "workspace": store.set_workspace_name(input).await? }),
    ))
}
/// A person's own new agent.
async fn create_agent(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Json(input): Json<CreateAgent>,
) -> Result<impl IntoResponse, Error> {
    if who.actor_id.as_deref() != Some(input.owner_id.as_str()) {
        return Err(Error::Forbidden);
    }
    Ok((StatusCode::CREATED, Json(store.create_agent(input).await?)))
}

/// The workspace's extensions, as they are now.
async fn list_extensions(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    if !who.is_person() {
        return Err(Error::Forbidden.into());
    }
    let extensions = runtime(&state)?.extensions.list().await.map_err(said)?;
    Ok(Json(json!({ "extensions": extensions })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExtensionFolder {
    folder: String,
}

/// An extension being worked on, from a folder on the kernel's computer: installed, or
/// installed again, and enabled.
async fn install_extension_folder(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(input): ChatJson<ExtensionFolder>,
) -> Result<Json<Value>, ApiFailure> {
    let extension = runtime(&state)?
        .extensions
        .install_folder(&who, &input.folder)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "extension": extension })))
}

/// A new extension, written with what it brings and installed as one being worked on.
async fn create_extension(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(new): ChatJson<crate::extensions::NewExtension>,
) -> Result<Json<Value>, ApiFailure> {
    let extension = runtime(&state)?
        .extensions
        .create(&who, new)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "extension": extension })))
}

/// A folder with the start of an extension, for an agent to make one in.
async fn draft_extension(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    let folder = runtime(&state)?
        .extensions
        .draft(&who)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "folder": folder })))
}

async fn extension_shares(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    let places = runtime(&state)?
        .extensions
        .shares(&who)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "places": places })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SharePlace {
    index: String,
}

/// Shares an extension made here, as it is now, in a marketplace.
async fn share_extension(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(place): ChatJson<SharePlace>,
) -> Result<Json<Value>, ApiFailure> {
    let version = runtime(&state)?
        .extensions
        .share(&who, &id, &place.index)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "version": version })))
}

#[derive(Deserialize)]
struct UiEntry {
    entry: String,
}

/// Where to open one of an extension's pages.
async fn extension_ui_address(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<UiEntry>,
) -> Result<Json<Value>, ApiFailure> {
    let url = runtime(&state)?
        .extensions
        .ui_address(&who, &id, &input.entry)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "url": url })))
}

/// One of an extension's page files, isolated: it runs its scripts, apart from the app.
async fn extension_asset(
    State(state): State<AppState>,
    Path(sha256): Path<String>,
    request: Request,
) -> Result<Response, ApiFailure> {
    let (path, kind) = runtime(&state)?
        .extensions
        .asset(&sha256)
        .await
        .map_err(said)?;
    let mime: mime::Mime = kind.parse().unwrap_or(mime::APPLICATION_OCTET_STREAM);
    // Served in ranges too, as players ask for a video.
    let mut response = ServeFile::new_with_mime(&path, &mime)
        .try_call(request)
        .await
        .map_err(|error| said(error.into()))?
        .map(axum::body::Body::new);
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        axum::http::HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}

#[derive(Deserialize)]
struct SignedIn {
    #[serde(default)]
    state: String,
    code: Option<String>,
    error: Option<String>,
}

async fn extension_signed_in(
    State(state): State<AppState>,
    Query(query): Query<SignedIn>,
) -> Result<Response, ApiFailure> {
    let page = runtime(&state)?
        .extensions
        .signed_in(&query.state, query.code.as_deref(), query.error.as_deref())
        .await;
    Ok(axum::response::Html(page).into_response())
}

/// The kernel's address as a person's device reached it.
fn origin(headers: &axum::http::HeaderMap) -> Option<String> {
    let host = headers.get(axum::http::header::HOST)?.to_str().ok()?;
    let scheme = headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .filter(|scheme| *scheme == "https")
        .unwrap_or("http");
    Some(format!("{scheme}://{host}"))
}

async fn extension_ui_file(
    State(state): State<AppState>,
    Path((key, path)): Path<(String, String)>,
    headers: axum::http::HeaderMap,
) -> Result<Response, ApiFailure> {
    let file = runtime(&state)?
        .extensions
        .ui_file(&key, &path)
        .await
        .map_err(said)?;
    let bytes = tokio::fs::read(&file)
        .await
        .map_err(|_| ApiFailure::from(Error::NotFound))?;
    let kind = match file.extension().and_then(|kind| kind.to_str()) {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("wasm") => "application/wasm",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };
    // A sandboxed page's own origin is opaque: WebKit matches `'self'` against that, not the
    // kernel's, so the page's files are allowed by the kernel's origin, named.
    let host = headers
        .get(axum::http::header::HOST)
        .and_then(|host| host.to_str().ok());
    let origin = match state.public.as_ref().filter(|public| public.serves(host)) {
        Some(public) => public.origin.clone(),
        None => host
            .filter(|host| {
                host.bytes().all(|b| {
                    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':' | b'[' | b']')
                })
            })
            .map(|host| format!("http://{host}"))
            .unwrap_or_else(|| "'self'".into()),
    };
    let policy = format!(
        "sandbox allow-scripts allow-forms; default-src {origin} 'unsafe-inline' data: blob:"
    );
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, kind.to_owned()),
            (axum::http::header::CONTENT_SECURITY_POLICY, policy),
            (
                axum::http::header::X_CONTENT_TYPE_OPTIONS,
                "nosniff".to_owned(),
            ),
        ],
        bytes,
    )
        .into_response())
}

/// What the extension indexes offer.
async fn marketplace_offers(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    Ok(Json(
        runtime(&state)?
            .extensions
            .offers(&who)
            .await
            .map_err(said)?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Offer {
    index: String,
    id: String,
    version: Option<String>,
}

/// Installs an extension from an index, and enables it.
async fn install_from_marketplace(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(input): ChatJson<Offer>,
) -> Result<Json<Value>, ApiFailure> {
    let extension = runtime(&state)?
        .extensions
        .install_offer(&who, &input.index, &input.id, input.version.as_deref())
        .await
        .map_err(said)?;
    Ok(Json(json!({ "extension": extension })))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Updates {
    #[serde(default)]
    ids: Option<Vec<String>>,
}

/// Updates every installed extension the indexes offer anew, or only those named.
async fn update_from_marketplace(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(input): ChatJson<Updates>,
) -> Result<Json<Value>, ApiFailure> {
    Ok(Json(
        runtime(&state)?
            .extensions
            .update_all(&who, input.ids.as_deref())
            .await
            .map_err(said)?,
    ))
}

async fn enable_extension(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let extension = runtime(&state)?
        .extensions
        .enable(&who, &id)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "extension": extension })))
}

async fn disable_extension(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let extension = runtime(&state)?
        .extensions
        .disable(&who, &id)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "extension": extension })))
}

async fn remove_extension(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    runtime(&state)?
        .extensions
        .remove(&who, &id)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "removed": true })))
}

async fn extension_settings(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(changes): ChatJson<serde_json::Map<String, Value>>,
) -> Result<Json<Value>, ApiFailure> {
    let extension = runtime(&state)?
        .extensions
        .set_settings(&who, &id, changes)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "extension": extension })))
}

/// The enabled extensions' actions, for people's clients and agents alike.
async fn list_actions(State(state): State<AppState>) -> Result<Json<Value>, ApiFailure> {
    Ok(Json(
        json!({ "actions": runtime(&state)?.extensions.actions().await }),
    ))
}

/// Runs an action, for a person or an agent's session: its input is the body.
async fn run_action(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((extension, action)): Path<(String, String)>,
    headers: axum::http::HeaderMap,
    ChatJson(input): ChatJson<Value>,
) -> Result<Json<Value>, ApiFailure> {
    let result = runtime(&state)?
        .extensions
        .run(
            crate::extensions::Caller::of(&who).at(origin(&headers)),
            &extension,
            &action,
            input,
        )
        .await
        .map_err(said)?;
    Ok(Json(json!({ "result": result })))
}

#[derive(Deserialize)]
struct ActionQuery {
    /// The action's input, as JSON.
    #[serde(default)]
    input: Option<String>,
    /// The file's name, for one sent with the action.
    #[serde(default)]
    name: Option<String>,
}

fn query_input(query: &ActionQuery) -> Result<Value, ApiFailure> {
    match query.input.as_deref() {
        None | Some("") => Ok(json!({})),
        Some(text) => serde_json::from_str(text)
            .map_err(|_| ApiFailure::from(Error::Invalid("The input is not JSON".into()))),
    }
}

/// The largest file sent with an action.
const ACTION_FILE: u64 = 2 * 1024 * 1024 * 1024;

/// Runs an action with a file: the body, kept in the extension's folder while it runs, given
/// to it as `file {path, size, name, content_type}` beside the input.
async fn run_action_on_file(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((extension, action)): Path<(String, String)>,
    Query(query): Query<ActionQuery>,
    headers: axum::http::HeaderMap,
    body: axum::body::Body,
) -> Result<Json<Value>, ApiFailure> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;
    let mut input = query_input(&query)?;
    ensure_object(&input)?;
    let runtime = runtime(&state)?;
    let path = runtime.extensions.incoming(&extension).map_err(said)?;
    let mut file = tokio::fs::File::create(&path)
        .await
        .map_err(|error| said(error.into()))?;
    let mut size = 0u64;
    let mut stream = body.into_data_stream();
    let written: Result<(), ApiFailure> = async {
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|error| said(anyhow::anyhow!(error)))?;
            size += chunk.len() as u64;
            if size > ACTION_FILE {
                return Err(Error::Invalid("The file is larger than 2 GiB".into()).into());
            }
            file.write_all(&chunk)
                .await
                .map_err(|error| said(error.into()))?;
        }
        file.flush().await.map_err(|error| said(error.into()))?;
        Ok(())
    }
    .await;
    drop(file);
    if let Err(error) = written {
        let _ = tokio::fs::remove_file(&path).await;
        return Err(error);
    }
    let content_type = headers
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/octet-stream");
    input["file"] = json!({"path": path, "size": size,
        "name": query.name.clone().unwrap_or_default(), "content_type": content_type});
    let result = runtime
        .extensions
        .run(
            crate::extensions::Caller::of(&who).at(origin(&headers)),
            &extension,
            &action,
            input,
        )
        .await;
    // What the action did not move is let go.
    let _ = tokio::fs::remove_file(&path).await;
    Ok(Json(json!({ "result": result.map_err(said)? })))
}

fn ensure_object(input: &Value) -> Result<(), ApiFailure> {
    if input.is_object() {
        Ok(())
    } else {
        Err(Error::Invalid("The input is a JSON object".into()).into())
    }
}

/// Runs an action that reads, its input in the address: its result, or the file it gives,
/// `{"$file": {path, name?, content_type?, temporary?}}`, sent as the response.
async fn read_action(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((extension, action)): Path<(String, String)>,
    Query(query): Query<ActionQuery>,
    headers: axum::http::HeaderMap,
) -> Result<Response, ApiFailure> {
    let input = query_input(&query)?;
    ensure_object(&input)?;
    let runtime = runtime(&state)?;
    let result = runtime
        .extensions
        .run(
            crate::extensions::Caller::of(&who).at(origin(&headers)),
            &extension,
            &action,
            input,
        )
        .await
        .map_err(said)?;
    let Some(given) = result.get("$file") else {
        return Ok(Json(json!({ "result": result })).into_response());
    };
    let path = runtime
        .extensions
        .outgoing(given["path"].as_str().unwrap_or_default())
        .map_err(said)?;
    let file = tokio::fs::File::open(&path)
        .await
        .map_err(|_| ApiFailure::from(Error::NotFound))?;
    let size = file
        .metadata()
        .await
        .map_err(|error| said(error.into()))?
        .len();
    // A temporary file goes once it is open: what is read stays readable until sent.
    if given["temporary"] == true {
        let _ = tokio::fs::remove_file(&path).await;
    }
    let name = given["name"]
        .as_str()
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            path.file_name()
                .map(|name| name.to_string_lossy().into_owned())
        })
        .unwrap_or_default();
    let kind = given["content_type"]
        .as_str()
        .unwrap_or("application/octet-stream")
        .to_owned();
    let disposition = format!(
        "inline; filename*=UTF-8''{}",
        name.bytes()
            .map(|byte| match byte {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'.' | b'-' | b'_' => {
                    (byte as char).to_string()
                }
                other => format!("%{other:02X}"),
            })
            .collect::<String>()
    );
    let body = axum::body::Body::from_stream(tokio_util::io::ReaderStream::new(file));
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, kind),
            (axum::http::header::CONTENT_DISPOSITION, disposition),
            (axum::http::header::CONTENT_LENGTH, size.to_string()),
            (
                axum::http::header::X_CONTENT_TYPE_OPTIONS,
                "nosniff".to_owned(),
            ),
        ],
        body,
    )
        .into_response())
}

/// The computers that run the workspace's sessions, and which joined ones are connected now.
async fn list_hosts(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, ApiFailure> {
    let mut hosts = state.store.hosts(&who).await?;
    if let Some(runtime) = &state.runtime {
        for host in &mut hosts {
            host.online = host.here || runtime.hosts.online(&host.id).await;
        }
    }
    Ok(Json(json!({ "hosts": hosts })))
}

/// The kernel on the networks of its computer, for the host that computer is.
async fn network_of(
    state: &AppState,
    who: &ChatIdentity,
    id: &str,
) -> Result<(crate::hosts::Host, Arc<dyn crate::network::Control>), ApiFailure> {
    let host = state
        .store
        .hosts(who)
        .await?
        .into_iter()
        .find(|host| host.id == id && host.here)
        .ok_or(Error::NotFound)?;
    let network = state.network.clone().ok_or(Error::NotFound)?;
    Ok((host, network))
}

/// How the kernel's computer is on its networks: whether they are served, its interfaces,
/// the name it answers to there, its port and public addresses.
async fn host_network(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let (_, network) = network_of(&state, &who, &id).await?;
    Ok(Json(json!(network.shown())))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NetworkChange {
    #[serde(default)]
    access: Option<bool>,
    #[serde(default)]
    port: Option<u16>,
    /// Given, also as null: the public addresses to have from now on.
    #[serde(default, deserialize_with = "given")]
    public_origin: Option<Option<String>>,
    #[serde(default, deserialize_with = "given")]
    public_livekit_url: Option<Option<String>>,
}

/// A field that was given, whatever it holds: null takes away what there was.
fn given<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(deserializer).map(Some)
}

/// How long a change waits after its answer was given, for the answer to leave first: it
/// may close the very address the answer goes out by.
const AFTER_ANSWER: std::time::Duration = std::time::Duration::from_millis(300);

/// Its person turns the computer's network access on or off, at once, or has the kernel
/// start again at another port or public addresses. The answer says how it will be.
async fn change_host_network(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(change): ChatJson<NetworkChange>,
) -> Result<Json<Value>, ApiFailure> {
    let (host, network) = network_of(&state, &who, &id).await?;
    if !who.is_person() || who.actor_id.as_ref() != Some(&host.person_id) {
        return Err(Error::Forbidden.into());
    }
    let mut shown = network.shown();
    if !shown.changeable {
        return Err(failure(
            StatusCode::CONFLICT,
            "This kernel's network is as it was started",
        ));
    }
    let port = change.port.filter(|port| *port != shown.port);
    let origin = change
        .public_origin
        .filter(|origin| *origin != shown.public_origin);
    let livekit = change
        .public_livekit_url
        .filter(|url| *url != shown.public_livekit_url);
    let again = port.is_some() || origin.is_some() || livekit.is_some();
    if again {
        if port == Some(0) {
            return Err(Error::Invalid("Choose a port from 1 to 65535".into()).into());
        }
        shown.port = port.unwrap_or(shown.port);
        shown.public_origin = origin.unwrap_or(shown.public_origin);
        shown.public_livekit_url = livekit.unwrap_or(shown.public_livekit_url);
        if shown.public_livekit_url.is_some() && shown.public_origin.is_none() {
            return Err(
                Error::Invalid("A public LiveKit URL requires a public origin".into()).into(),
            );
        }
        if let Some(origin) = &shown.public_origin {
            PublicOrigin::new(origin, shown.public_livekit_url.clone())
                .map_err(|error| Error::Invalid(error.to_string()))?;
        }
    }
    let access = change.access.filter(|access| *access != shown.access);
    shown.access = access.unwrap_or(shown.access);
    if access.is_some() || again {
        let after = shown.clone();
        tokio::spawn(async move {
            tokio::time::sleep(AFTER_ANSWER).await;
            if let Some(access) = access {
                network.set_access(access);
            }
            if again {
                network.restart(after.port, after.public_origin, after.public_livekit_url);
            }
        });
    }
    Ok(Json(json!(shown)))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct LinkHost {
    name: Option<String>,
}

/// A host for one of one's computers, with the one-time code it joins with: shown only here.
async fn link_host(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    ChatJson(input): ChatJson<LinkHost>,
) -> Result<Json<Value>, Error> {
    let (host, code) = store.link_host(&who, input.name.as_deref()).await?;
    Ok(Json(json!({ "host": host, "code": code })))
}

async fn remove_host(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    state.store.remove_host(&who, &id).await?;
    if let Some(runtime) = &state.runtime {
        runtime.hosts.disconnect(&id).await;
    }
    Ok(Json(json!({ "removed": true })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct JoinHost {
    code: String,
    #[serde(default)]
    name: String,
}

/// A computer joins with the code its person made: its host and the secret it connects with.
async fn join_host(
    State(store): State<Store>,
    ChatJson(input): ChatJson<JoinHost>,
) -> Result<Json<Value>, ApiFailure> {
    match store.join_host(input.code.trim(), &input.name).await {
        Ok((host_id, secret)) => Ok(Json(json!({ "host_id": host_id, "secret": secret }))),
        Err(Error::NotFound) => Err(failure(
            StatusCode::GONE,
            "This code was used or has expired; make a new one",
        )),
        Err(error) => Err(error.into()),
    }
}

/// A joined computer's channel to this kernel, with its secret.
async fn host_channel(
    State(state): State<AppState>,
    headers: HeaderMap,
    named: Option<Extension<Named>>,
    upgrade: axum::extract::ws::WebSocketUpgrade,
) -> Result<Response, ApiFailure> {
    let secret = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|secret| secret.starts_with(crate::host_link::SECRET_PREFIX))
        .ok_or(Error::Unauthorized)?;
    let host = state
        .store
        .host_by_secret(secret)
        .await?
        .ok_or(Error::Unauthorized)?;
    let runtime = runtime(&state)?.clone();
    state.store.host_seen(&host).await?;
    // Whatever a message carries, an image or a file, it arrives whole.
    let upgrade = upgrade
        .max_message_size(usize::MAX)
        .max_frame_size(usize::MAX);
    Ok(upgrade.on_upgrade(move |socket| async move {
        let links = runtime.hosts.clone();
        // Once connected, the computer continues its sessions with new tokens.
        let relink = {
            let (runtime, host) = (runtime.clone(), host.clone());
            tokio::spawn(async move {
                for _ in 0..50 {
                    if runtime.hosts.online(&host).await {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                }
                runtime.host_changed(&host).await;
                if let Err(error) = runtime.relink_host(&host).await {
                    tracing::warn!(
                        host,
                        error = format!("{error:#}"),
                        "Relinking a computer failed"
                    );
                }
            })
        };
        // A computer that came from the network stays while the address it came by is
        // served: network access turned off closes its channel.
        let left = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let leave = match (state.exposed.clone(), named) {
            (Some(exposed), Some(Extension(named))) => {
                let (links, host, left) = (links.clone(), host.clone(), left.clone());
                Some(tokio::spawn(async move {
                    exposed.left(&named).await;
                    left.store(true, std::sync::atomic::Ordering::Relaxed);
                    links.disconnect(&host).await;
                }))
            }
            _ => None,
        };
        let gone = links
            .serve(host.clone(), socket, runtime.host_notices.clone())
            .await;
        relink.abort();
        if let Some(leave) = leave {
            leave.abort();
        }
        if gone || left.load(std::sync::atomic::Ordering::Relaxed) {
            runtime.host_gone(&host).await;
            runtime.host_changed(&host).await;
        }
    }))
}

/// Its person names a host, or opens it to the others.
async fn change_host(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(change): ChatJson<crate::hosts::HostChange>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({ "host": store.change_host(&who, &id, change).await? }),
    ))
}

/// A person's harness folders on this kernel's host, where their accounts are: the
/// computer's own for its person, a guest's own on a host open to them.
async fn person_homes(
    state: &AppState,
    who: &ChatIdentity,
    host: &str,
) -> Result<crate::homes::Homes, ApiFailure> {
    if state.store.host() != Some(host) {
        return Err(Error::Invalid("Sign in on that host, through its own kernel".into()).into());
    }
    host_open(state, who).await?;
    Ok(state.store.homes(who).await?)
}

/// One's own harness accounts on one's computer, or on a host open to one.
async fn host_accounts(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    let mut accounts = crate::accounts::read(&homes).await.map_err(said)?;
    if let Some(runtime) = &state.runtime {
        accounts.claude.plan_name = runtime.claude_plan_name(&who);
        // Each provider as pi itself resolves it; a pi that cannot say leaves the names.
        if !accounts.pi.providers.is_empty() {
            match runtime.pi_accounts(&who).await {
                Ok(resolved) => accounts.pi.accounts = resolved,
                Err(error) => accounts.pi.error = Some(format!("{error:#}")),
            }
        }
    }
    Ok(Json(json!({ "accounts": accounts })))
}

async fn set_claude_account(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(account): ChatJson<crate::accounts::ClaudeAccount>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    crate::accounts::set_claude(&homes, account).map_err(said)?;
    Ok(Json(json!({ "saved": true })))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ClaudeLogin {
    /// Also open this computer's browser, for a person at it.
    #[serde(default)]
    browser: bool,
}

/// Starts Claude Code's sign-in on the host, answering the address to sign in at. When it ends
/// its person hears `accounts.changed`.
async fn start_claude_login(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(login): ChatJson<ClaudeLogin>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    let runtime = runtime(&state)?;
    let weak = Arc::downgrade(&runtime);
    let (person, host) = (who.clone(), id.clone());
    let url = crate::accounts::start_claude_login(
        &crate::platform::executable("claude"),
        &homes,
        login.browser,
        move |signed_in| {
            tokio::spawn(async move {
                if let Some(runtime) = weak.upgrade() {
                    runtime
                        .account_changed(&person, &host, "claude-code", None, signed_in)
                        .await;
                }
            });
        },
    )
    .await
    .map_err(said)?;
    Ok(Json(json!({ "url": url })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ClaudeLoginCode {
    code: String,
}

/// The code the browser showed, for the sign-in waiting on the host.
async fn claude_login_code(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(input): ChatJson<ClaudeLoginCode>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    crate::accounts::claude_login_code(&homes, &input.code)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "sent": true })))
}

async fn set_codex_account(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(account): ChatJson<crate::accounts::CodexAccount>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    let started = crate::accounts::set_codex(&homes, account)
        .await
        .map_err(said)?;
    Ok(Json(started))
}

async fn clear_codex_account(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    crate::accounts::clear_codex(&homes).await.map_err(said)?;
    Ok(Json(json!({ "signed_out": true })))
}

async fn set_pi_account(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
    ChatJson(account): ChatJson<crate::accounts::PiAccount>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    crate::accounts::set_pi(&homes, account).map_err(said)?;
    Ok(Json(json!({ "saved": true })))
}

/// Starts pi's own sign-in to one of its providers on the host, or joins the one waiting, and
/// answers how far it has come. Its person hears `accounts.changed` at every step.
async fn start_pi_login(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, provider)): Path<(String, String)>,
) -> Result<Json<Value>, ApiFailure> {
    person_homes(&state, &who, &id).await?;
    let login = runtime(&state)?
        .start_pi_login(&who, &id, &provider)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "login": login })))
}

/// The sign-in to the provider as far as it has come; none when there is none.
async fn read_pi_login(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, provider)): Path<(String, String)>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    let login = crate::accounts::pi_login(&homes, &provider).map_err(said)?;
    Ok(Json(json!({ "login": login })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PiLoginAnswer {
    value: String,
}

/// What the person answers to what the sign-in asks.
async fn answer_pi_login(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, provider)): Path<(String, String)>,
    ChatJson(answer): ChatJson<PiLoginAnswer>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    let login = crate::accounts::answer_pi_login(&homes, &provider, &answer.value)
        .await
        .map_err(said)?;
    Ok(Json(json!({ "login": login })))
}

/// Ends the sign-in to the provider, if one runs.
async fn cancel_pi_login(
    State(state): State<AppState>,
    Extension(who): Extension<ChatIdentity>,
    Path((id, provider)): Path<(String, String)>,
) -> Result<Json<Value>, ApiFailure> {
    let homes = person_homes(&state, &who, &id).await?;
    crate::accounts::cancel_pi_login(&homes, &provider).map_err(said)?;
    Ok(Json(json!({ "login": null })))
}

/// A new invitation to join the workspace: its token is in the answer only.
async fn create_invite(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, Error> {
    let (invite, token) = store.create_invite(&who).await?;
    Ok(Json(json!({ "invite": invite, "token": token })))
}

async fn list_invites(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
) -> Result<Json<Value>, Error> {
    Ok(Json(json!({ "invites": store.invites(&who).await? })))
}

async fn revoke_invite(
    State(store): State<Store>,
    Extension(who): Extension<ChatIdentity>,
    Path(id): Path<String>,
) -> Result<Json<Value>, Error> {
    store.revoke_invite(&who, &id).await?;
    Ok(Json(json!({ "revoked": true })))
}

/// What an invitation is to, before one signs up with it.
async fn invitation(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Json<Value>, ApiFailure> {
    auth_of(&state)?;
    match state.store.invitation(&token).await {
        Ok(invitation) => Ok(Json(json!({ "invitation": invitation }))),
        Err(Error::NotFound) => Err(invitation_gone()),
        Err(error) => Err(error.into()),
    }
}

fn invitation_gone() -> ApiFailure {
    failure(
        StatusCode::GONE,
        "This invitation was used or withdrawn; ask for a new one",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_settings::SettingsFailure;

    #[tokio::test]
    async fn pi_lifecycle_failures_have_codes_and_say_why() {
        use crate::pi_runner::PiFailure;
        for (failure, status, code) in [
            (
                PiFailure::RuntimeUnavailable,
                StatusCode::SERVICE_UNAVAILABLE,
                "pi_runtime_unavailable",
            ),
            (
                PiFailure::StartUnconfirmed,
                StatusCode::SERVICE_UNAVAILABLE,
                "pi_start_unconfirmed",
            ),
            (
                PiFailure::StopUnconfirmed,
                StatusCode::SERVICE_UNAVAILABLE,
                "pi_stop_unconfirmed",
            ),
        ] {
            let why = "fixture: env: node: No such file or directory";
            let error = failure.context(anyhow::anyhow!(why));
            let response = runtime_error(error).into_response();
            assert_eq!(response.status(), status);
            let bytes = axum::body::to_bytes(response.into_body(), 4096)
                .await
                .unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(body["code"], code);
            assert!(
                body["error"]
                    .as_str()
                    .is_some_and(|said| said.contains(why))
            );
        }
    }

    #[tokio::test]
    async fn unconfirmed_settings_have_a_code_without_exposing_error_context() {
        let private = "fixture-private-token-and-native-stack";
        let error = anyhow::Error::new(SettingsFailure::Unconfirmed).context(private);
        let response = runtime_error(error).into_response();
        assert_eq!(response.status(), StatusCode::GATEWAY_TIMEOUT);
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["code"], "session_settings_unconfirmed");
        assert!(
            body["error"]
                .as_str()
                .is_some_and(|message| !message.is_empty())
        );
        assert!(!body.to_string().contains(private));
    }

    /// What `runtime_error` answers: its status and its body.
    async fn answered(error: anyhow::Error) -> (StatusCode, Value) {
        let response = runtime_error(error).into_response();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }

    #[tokio::test]
    async fn unexpected_runtime_errors_keep_native_diagnostics_private() {
        // What a harness or the system said, as it reaches the kernel: words read at run time.
        let private = format!("fixture-private-token-{}", uuid::Uuid::new_v4());
        for error in [
            anyhow::anyhow!(private.clone()),
            anyhow::anyhow!("The harness said: {private}"),
            // Even under a sentence of the kernel's own put together with it.
            anyhow::anyhow!(private.clone()).context(format!("Failed: {private}")),
        ] {
            let (status, body) = answered(error).await;
            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
            assert!(body["code"].is_null());
            assert!(
                body["error"]
                    .as_str()
                    .is_some_and(|message| !message.is_empty())
            );
            assert!(!body.to_string().contains(&private));
        }
    }

    #[tokio::test]
    async fn a_runtime_failure_says_why_in_the_kernels_own_sentence_and_nothing_a_harness_said() {
        const WHY: &str = "fixture: goals belong to another kind of session";
        let private = format!("fixture-private-token-{}", uuid::Uuid::new_v4());
        let unsaid = answered(anyhow::anyhow!(private.clone())).await.1;
        // The kernel's own sentence, alone or said of what a harness answered.
        let stopping =
            || -> anyhow::Result<()> { anyhow::bail!("fixture: the kernel is stopping") };
        for (error, why) in [
            (anyhow::anyhow!(WHY), WHY),
            (anyhow::anyhow!(private.clone()).context(WHY), WHY),
            (stopping().unwrap_err(), "fixture: the kernel is stopping"),
        ] {
            let (status, body) = answered(error).await;
            // As before: the same request may succeed later.
            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
            assert_eq!(body["error"], why);
            assert_ne!(body["error"], unsaid["error"]);
            assert!(!body.to_string().contains(&private));
        }
    }
}
