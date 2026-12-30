//! The kernel lifecycle shared by the CLI and embedders. No desktop dependencies.
//!
//! One kernel serves one instance at one address: its database, its accounts' sign-in, and
//! its workspaces, each under `/w/{id}` with a folder of files of its own.
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    net::{IpAddr, SocketAddr},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use anyhow::{Context, Result, bail};
use tokio::{net::TcpListener, sync::watch, task::JoinHandle};

use crate::{
    api,
    chat_runtime::ChatRuntime,
    db::Location,
    lease::Lease,
    livekit::{LiveKit, LiveKitConfig},
    model::WorkspaceInfo,
    store::Instance,
};

mod serving;
#[cfg(test)]
mod tests;

#[derive(Clone)]
pub struct ServerOptions {
    pub address: SocketAddr,
    /// One more address of this computer, served whatever its networks do.
    pub expose: Option<IpAddr>,
    /// Whether every network of this computer is served, and who keeps that.
    pub network: crate::network::Start,
    /// Where this kernel keeps its LiveKit assets, and the folders of the workspaces made
    /// without one, in `workspaces/<id>`.
    pub data_dir: PathBuf,
    /// The instance's data: a SQLite file (usually in `data_dir`) or a PostgreSQL server.
    pub database: Location,
    pub web_dir: PathBuf,
    /// An explicit configuration avoids inheriting service credentials in embedders/tests.
    /// `None` retains the CLI's LIVEKIT_* environment configuration.
    pub livekit: Option<LiveKitConfig>,
    /// The origin a reverse proxy serves this kernel at, with the LiveKit address clients
    /// reach from there. `None`: this computer and the exposed address only.
    pub public: Option<Arc<api::PublicOrigin>>,
    pub runner: Option<crate::claude_runner::RunnerProgram>,
    /// Human sign-in through the authentication service started from here. `None` (tests,
    /// embedders) runs the kernel without accounts: each workspace's owner is implicit.
    pub auth: Option<crate::auth::AuthEntry>,
}

/// How long a kernel handed an address with its database waits for the address to be free.
const HANDED_ADDRESS: std::time::Duration = std::time::Duration::from_secs(5);

/// Dropping requests shutdown; `shutdown`/`run_until` also wait for cleanup.
/// Shutdown releases kernel links, never Stops or restarts native agents.
pub struct Server {
    address: SocketAddr,
    stop: watch::Sender<bool>,
    task: Option<JoinHandle<Result<()>>>,
    shared: Arc<Shared>,
}

/// A running kernel's workspaces, for whoever keeps it while `run_until` waits on it.
#[derive(Clone)]
pub struct ServerHandle {
    shared: Arc<Shared>,
}

/// What every workspace of a kernel shares: its instance, addresses, services and programs.
struct Shared {
    address: SocketAddr,
    expose: Option<IpAddr>,
    exposed: Option<Arc<api::Exposed>>,
    /// The kernel on this computer's networks.
    serving: Arc<serving::Serving>,
    public: Option<Arc<api::PublicOrigin>>,
    web_dir: PathBuf,
    data_dir: PathBuf,
    database: Location,
    runner: Option<crate::claude_runner::RunnerProgram>,
    instance: Instance,
    auth: Option<Arc<api::Auth>>,
    livekit: Arc<LiveKit>,
    livekit_config: LiveKitConfig,
    workspaces: Arc<api::Workspaces>,
    running: tokio::sync::Mutex<HashMap<String, Running>>,
    /// Workspaces this kernel stopped serving: served again when it starts again.
    removed: std::sync::Mutex<HashSet<String>>,
    stopped: watch::Receiver<bool>,
}

/// A workspace being served, until it is asked to stop.
struct Running {
    stop: watch::Sender<bool>,
    task: JoinHandle<Result<()>>,
}

impl Server {
    pub async fn start(options: ServerOptions) -> Result<Self> {
        Self::start_inner(options, None, None).await
    }

    /// Continue ownership without releasing the lease between an offline backup and start.
    pub async fn start_with_lease(options: ServerOptions, lease: Lease) -> Result<Self> {
        lease.ensure_for(&options.database)?;
        Self::start_inner(options, Some(lease), None).await
    }

    async fn start_inner(
        options: ServerOptions,
        lease: Option<Lease>,
        handoff: Option<tokio::sync::mpsc::Sender<crate::handoff::Request>>,
    ) -> Result<Self> {
        if !options.address.ip().is_loopback() {
            bail!("The kernel listens on this computer; use --expose for other devices");
        }
        if options
            .expose
            .is_some_and(|ip| ip.is_loopback() || ip.is_unspecified())
        {
            bail!("--expose takes one address of this computer on a private network");
        }
        // Bind before opening storage: a busy port must not recover another kernel's sessions.
        // Handed the address with its database's lease, the previous kernel has closed it, but a
        // process it was starting may still hold it until that process runs: a few moments.
        let mut waited = std::time::Duration::ZERO;
        let listener = loop {
            match TcpListener::bind(options.address).await {
                Err(error)
                    if error.kind() == std::io::ErrorKind::AddrInUse
                        && lease.is_some()
                        && waited < HANDED_ADDRESS =>
                {
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                    waited += std::time::Duration::from_millis(50);
                }
                bound => {
                    break bound.with_context(|| {
                        format!(
                            "Cannot listen on {}: another program uses this address",
                            options.address
                        )
                    })?;
                }
            }
        };
        let address = listener.local_addr()?;
        tokio::fs::create_dir_all(&options.data_dir)
            .await
            .context("Create the data directory")?;
        // One running kernel per SQLite database: the lease comes before migrations and
        // before anything is started for its workspaces. Held until cleanup ends.
        let lease = match lease {
            Some(lease) => lease,
            None => Lease::acquire(&options.database)?,
        };
        let instance = Instance::open(&options.database)
            .await
            .context("Open the database")?;
        // What a kernel on this computer left running when it ended without stopping it.
        tokio::spawn(crate::owned::end_left_behind());
        let livekit_config = options
            .livekit
            .clone()
            .unwrap_or_else(|| LiveKitConfig::from_env(options.data_dir.clone()));
        // The addresses of this computer's networks served from the start, before LiveKit
        // and sign-in learn of them.
        let serving = serving::Serving::new(
            address.port(),
            options.expose,
            options.network.clone(),
            crate::announce::Kernel {
                id: instance.id().to_owned(),
                computer: crate::hosts::computer_name(),
                host: None,
                port: address.port(),
            },
            options.public.clone(),
        );
        let open = serving.open().await;
        if options.expose.is_some() && open.is_empty() {
            bail!("Cannot listen on the exposed address");
        }
        let livekit = Arc::new(
            LiveKit::start_serving(
                livekit_config.clone(),
                &open.iter().map(|(ip, _)| *ip).collect::<Vec<_>>(),
            )
            .await?,
        );
        let auth = match &options.auth {
            Some(entry) => {
                match sign_in(entry, &instance, &options, address, serving.origins()).await {
                    Ok(auth) => Some(Arc::new(auth)),
                    Err(error) => {
                        if let Err(cleanup) = livekit.shutdown().await {
                            tracing::error!(%cleanup, "LiveKit cleanup failed after startup error");
                        }
                        return Err(error);
                    }
                }
            }
            None => None,
        };
        let (stop, stopped) = watch::channel(false);
        let shared = Arc::new(Shared {
            address,
            expose: options.expose,
            exposed: Some(serving.exposed.clone()),
            serving: serving.clone(),
            public: options.public.clone(),
            web_dir: options.web_dir.clone(),
            data_dir: options.data_dir.clone(),
            database: options.database.clone(),
            runner: options.runner.clone(),
            instance,
            auth,
            livekit,
            livekit_config,
            workspaces: Arc::default(),
            running: tokio::sync::Mutex::default(),
            removed: std::sync::Mutex::default(),
            stopped: stopped.clone(),
        });
        if let Err(error) = shared.serve_all(handoff).await {
            shared.stop_everything().await.ok();
            return Err(error);
        }
        let request_stop = stop.clone();
        let app = api::instance_router(
            ServerHandle {
                shared: shared.clone(),
            },
            shared.web_dir.clone(),
            shared.exposed.clone(),
            shared.public.clone(),
        )
        .into_make_service_with_connect_info::<SocketAddr>();
        // The first look at this computer's sessions takes seconds: it starts now, not when
        // someone first opens the Console.
        tokio::spawn(crate::sessions::discover_sessions());
        tracing::info!(%address, "ZeroLux kernel ready");
        let instance = shared.clone();
        let task = tokio::spawn(async move {
            // Kernels sharing a PostgreSQL database serve the workspaces the others make.
            let joined = instance.database.is_postgres().then(|| {
                let instance = instance.clone();
                tokio::spawn(async move {
                    let mut interval = tokio::time::interval(Duration::from_secs(10));
                    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                    loop {
                        interval.tick().await;
                        if let Err(error) = instance.serve_all(None).await {
                            tracing::warn!(
                                error = format!("{error:#}"),
                                "A workspace is not served"
                            );
                        }
                    }
                })
            });
            let mut servers = tokio::task::JoinSet::new();
            // This computer's networks, as they come and go; this computer itself below.
            let networks = tokio::spawn(serving.run(
                app.clone(),
                open,
                instance.livekit.clone(),
                instance.auth.clone(),
                stopped.clone(),
            ));
            servers.spawn(
                axum::serve(listener, app)
                    .with_graceful_shutdown(stopping(stopped))
                    .into_future(),
            );
            let mut result = Ok(());
            while let Some(completed) = servers.join_next().await {
                // Any listener ending (including failure) shuts down the whole host.
                request_stop.send_replace(true);
                if let Err(error) = completed
                    .context("Kernel HTTP task failed")
                    .and_then(|r| r.context("Kernel HTTP server failed"))
                {
                    result = Err(error);
                }
            }
            if let Some(joined) = joined {
                joined.abort();
                let _ = joined.await;
            }
            let _ = networks.await;
            let stopped = instance.stop_everything().await;
            // Released last, once everything else has stopped.
            drop(lease);
            result?;
            stopped
        });
        Ok(Self {
            address,
            stop,
            task: Some(task),
            shared,
        })
    }

    pub fn address(&self) -> SocketAddr {
        self.address
    }

    /// The kernel's own address; each workspace is under `/w/{id}` there.
    pub fn url(&self) -> String {
        format!("http://{}", self.address)
    }

    /// Creates, removes and lists its workspaces, even while `run_until` holds the server.
    pub fn handle(&self) -> ServerHandle {
        ServerHandle {
            shared: self.shared.clone(),
        }
    }

    pub async fn run_until(mut self, shutdown: impl Future<Output = ()>) -> Result<()> {
        let mut task = self.task.take().expect("server task is owned");
        tokio::select! {
            result = &mut task => result.context("Kernel lifecycle task failed")?,
            () = shutdown => {
                self.stop.send_replace(true);
                task.await.context("Kernel lifecycle task failed")?
            }
        }
    }

    pub async fn shutdown(self) -> Result<()> {
        self.run_until(async {}).await
    }
}

/// The instance's sign-in: its one authentication service, on its database, with its secret,
/// for the exact origins clients sign in from: this computer, the exposed address, the public
/// origin and the desktop app. Cookies are set for the public origin when there is one.
async fn sign_in(
    entry: &crate::auth::AuthEntry,
    instance: &Instance,
    options: &ServerOptions,
    address: SocketAddr,
    network: Vec<String>,
) -> Result<api::Auth> {
    let origin = format!("http://{address}");
    let origins = vec![
        origin.clone(),
        format!("http://localhost:{}", address.port()),
        "tauri://localhost".to_owned(),
        "http://tauri.localhost".to_owned(),
    ];
    let canonical = match &options.public {
        Some(public) => public.origin().to_owned(),
        None => origin,
    };
    // Kernels of one instance start their services one at a time: the service migrates its
    // own tables on start. PostgreSQL only; SQLite has one kernel.
    let turn = match &options.database {
        Location::Postgres(_) => Some(instance.write().await?),
        Location::Sqlite(_) => None,
    };
    let service = crate::auth::AuthService::start(
        entry,
        instance.id(),
        &options.database,
        instance.auth_secret(),
        &canonical,
        &origins,
    )
    .await?;
    if let Some(turn) = turn {
        turn.commit().await?;
    }
    // Those of this computer's networks now; they follow its addresses from here on.
    service.trust(&network).await?;
    Ok(api::Auth::new(service))
}

impl ServerHandle {
    /// The kernel's own address; each workspace is under `/w/{id}` there.
    pub fn url(&self) -> String {
        format!("http://{}", self.shared.address)
    }

    /// Where a workspace of this kernel answers: what its clients and agents call.
    pub fn workspace_url(&self, id: &str) -> String {
        format!("{}/w/{id}", self.url())
    }

    /// The instance this kernel serves.
    pub fn instance(&self) -> &Instance {
        &self.shared.instance
    }

    /// The kernel's data folder on this computer.
    pub fn data_dir(&self) -> &std::path::Path {
        &self.shared.data_dir
    }

    /// The workspaces this kernel serves, oldest first.
    pub async fn workspaces(&self) -> Result<Vec<WorkspaceInfo>> {
        let mut infos = Vec::new();
        for hosted in self.all_hosted() {
            infos.push(hosted.store.workspace_info().await?);
        }
        infos.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
        Ok(infos)
    }

    /// A new workspace, served at once: its owner is the account `subject`, named
    /// `account_name`. Its `folder` is on this computer; by default `workspaces/<id>` in the
    /// kernel's data directory.
    pub async fn create_workspace(
        &self,
        subject: &str,
        account_name: &str,
        name: &str,
        folder: Option<&Path>,
    ) -> Result<WorkspaceInfo> {
        if *self.shared.stopped.borrow() {
            bail!("The kernel is stopping");
        }
        if let Some(folder) = folder {
            tokio::fs::create_dir_all(folder)
                .await
                .context("Create the workspace's folder")?;
        }
        let workspace = self
            .shared
            .instance
            .create_workspace(subject, account_name, name, folder)
            .await?;
        self.shared.serve(&workspace, None).await?;
        Ok(workspace)
    }

    /// Stops serving a workspace until the kernel starts again. Its data and folder stay as
    /// they are.
    pub async fn remove_workspace(&self, id: &str) -> Result<()> {
        self.shared.stop_one(id).await?;
        self.shared
            .removed
            .lock()
            .expect("removed")
            .insert(id.to_owned());
        Ok(())
    }

    /// The instance's sign-in, when it has one.
    pub fn auth(&self) -> Option<Arc<api::Auth>> {
        self.shared.auth.clone()
    }

    pub(crate) fn hosted(&self, id: &str) -> Option<Arc<api::Hosted>> {
        self.shared
            .workspaces
            .read()
            .expect("workspaces")
            .get(id)
            .cloned()
    }

    pub(crate) fn all_hosted(&self) -> Vec<Arc<api::Hosted>> {
        self.shared
            .workspaces
            .read()
            .expect("workspaces")
            .values()
            .cloned()
            .collect()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.send_replace(true);
    }
}

async fn stopping(mut stopped: watch::Receiver<bool>) {
    let _ = stopped.wait_for(|stop| *stop).await;
}

impl Shared {
    /// Serves every workspace of the instance this kernel does not serve yet, but those it was
    /// asked to stop serving. The workspace kept in the data directory itself may be handed
    /// over to another kernel through `handoff`.
    async fn serve_all(
        &self,
        handoff: Option<tokio::sync::mpsc::Sender<crate::handoff::Request>>,
    ) -> Result<()> {
        let home = dunce::canonicalize(&self.data_dir)?;
        for workspace in self.instance.workspaces().await? {
            if self
                .removed
                .lock()
                .expect("removed")
                .contains(&workspace.id)
            {
                continue;
            }
            let folder = self.data_dir.join(&workspace.folder);
            let handoff = handoff
                .clone()
                .filter(|_| dunce::canonicalize(&folder).is_ok_and(|folder| folder == home));
            self.serve(&workspace, handoff)
                .await
                .with_context(|| format!("Serve the workspace {}", workspace.name))?;
        }
        Ok(())
    }

    /// Starts serving a workspace, in its folder: until it is removed or the kernel stops.
    async fn serve(
        &self,
        workspace: &WorkspaceInfo,
        handoff: Option<tokio::sync::mpsc::Sender<crate::handoff::Request>>,
    ) -> Result<()> {
        // One start at a time: a workspace is served once.
        let mut running = self.running.lock().await;
        if *self.stopped.borrow() {
            bail!("The kernel is stopping");
        }
        if running.contains_key(&workspace.id) {
            return Ok(());
        }
        let folder = std::path::absolute(self.data_dir.join(&workspace.folder))?;
        tokio::fs::create_dir_all(&folder)
            .await
            .context("Create the workspace's folder")?;
        let new = !folder.join("host-id").exists();
        // This kernel's host: the agent sessions it starts live here, and only it links them.
        let host_id = host_id(&folder).await?;
        let store = self
            .instance
            .store(&workspace.id)
            .hosted(host_id.clone())
            .with_people(folder.join("people"));
        store.register_host().await?;
        store.adopt_read_positions().await?;
        if new {
            exclude_from_git(&folder);
        }
        // Surviving harness integrations may accept only an origin, without `/w/{id}`.
        // Each workspace owns its own loopback listener; its authenticated rebind supplies
        // this address again after a restart. No workspace is selected by a global default.
        let harness_listener = TcpListener::bind(SocketAddr::new(self.address.ip(), 0))
            .await
            .context("Listen for this workspace's harnesses")?;
        let harness_url = format!("http://{}", harness_listener.local_addr()?);
        let handoff = match (handoff, &self.database) {
            (Some(send), Location::Sqlite(database)) => Some(crate::handoff::Control {
                configuration: crate::handoff::Configuration {
                    info: crate::handoff::Info {
                        instance: uuid::Uuid::new_v4().to_string(),
                        workspace_id: workspace.id.clone(),
                        workspace_name: workspace.name.clone(),
                        host_id,
                        version: crate::build::version().to_owned(),
                        schema: crate::build::schema().to_owned(),
                        directory: dunce::canonicalize(&folder)?,
                        database: dunce::canonicalize(database)?,
                        network: crate::handoff::Network {
                            listen: self.address.ip(),
                            port: self.address.port(),
                            expose: self.expose,
                            public_origin: self
                                .public
                                .as_ref()
                                .map(|public| public.origin().to_owned()),
                            public_livekit_url: self
                                .public
                                .as_ref()
                                .and_then(|public| public.livekit_url().map(str::to_owned)),
                        },
                        external_livekit: self.livekit_config.url.is_some(),
                        authenticated: self.auth.is_some(),
                    },
                    livekit: self.livekit_config.clone(),
                },
                send,
                busy: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            }),
            _ => None,
        };
        let livekit = Arc::new(self.livekit.scoped(&workspace.id));
        let base_url = format!("http://{}/w/{}", self.address, workspace.id);
        let runtime = ChatRuntime::start_hosted(
            store.clone(),
            livekit,
            base_url,
            harness_url,
            folder.join("links"),
            self.runner.clone(),
            Some(self.data_dir.clone()),
        )
        .await?;
        let router = api::router_public(
            store.clone(),
            self.web_dir.clone(),
            Some(runtime.clone()),
            self.exposed.clone(),
            self.public.clone(),
            self.auth.clone(),
            Some(self.serving.clone()),
        );
        let (stop, stopped) = watch::channel(false);
        // Its people hear when the kernel's computer changes on its networks, while the
        // workspace is served.
        {
            use crate::network::Control;
            let (runtime, mut changes, ended) = (
                runtime.clone(),
                self.serving.changes(),
                stopping(stopped.clone()),
            );
            tokio::spawn(async move {
                tokio::pin!(ended);
                loop {
                    tokio::select! {
                        changed = changes.changed() => {
                            if changed.is_err() {
                                break;
                            }
                            runtime.network_changed().await;
                        }
                        () = &mut ended => break,
                    }
                }
            });
        }
        let task = tokio::spawn(run_workspace(
            runtime.clone(),
            folder,
            handoff,
            stopped,
            (harness_listener, router.clone()),
        ));
        self.workspaces.write().expect("workspaces").insert(
            workspace.id.clone(),
            Arc::new(api::Hosted {
                store,
                runtime,
                router,
            }),
        );
        running.insert(workspace.id.clone(), Running { stop, task });
        tracing::info!(workspace = workspace.id, "Serving the workspace");
        Ok(())
    }

    async fn stop_one(&self, id: &str) -> Result<()> {
        let running = self
            .running
            .lock()
            .await
            .remove(id)
            .context("This kernel serves no such workspace")?;
        self.workspaces.write().expect("workspaces").remove(id);
        running.stop.send_replace(true);
        running.task.await.context("Workspace task failed")?
    }

    /// Stops every workspace, then the instance's sign-in and LiveKit.
    async fn stop_everything(&self) -> Result<()> {
        let running: Vec<_> = self.running.lock().await.drain().collect();
        self.workspaces.write().expect("workspaces").clear();
        let mut result = Ok(());
        for (_, running) in &running {
            running.stop.send_replace(true);
        }
        for (_, running) in running {
            let stopped = running.task.await.context("Workspace task failed");
            if let Err(error) = stopped.and_then(|stopped| stopped) {
                result = Err(error);
            }
        }
        // In-flight requests are finished by now.
        if let Some(auth) = &self.auth {
            auth.service.shutdown().await;
        }
        let livekit = self.livekit.shutdown().await;
        result?;
        livekit
    }
}

/// A workspace's own work while it is served: its agents' links, schedules, extensions and
/// local channel.
async fn run_workspace(
    runtime: Arc<ChatRuntime>,
    data_dir: PathBuf,
    handoff: Option<crate::handoff::Control>,
    mut stopped: watch::Receiver<bool>,
    http: (TcpListener, axum::Router),
) -> Result<()> {
    // The exact same router as `/w/{id}`, with the same bearer and origin checks.
    let mut http = tokio::spawn(
        axum::serve(
            http.0,
            http.1.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(stopping(stopped.clone()))
        .into_future(),
    );
    let relink = runtime.clone();
    let relinker = tokio::spawn(async move {
        // A link lost is noticed when the workspace changes, as when its session goes to
        // attention, at most a second later; the interval catches what no change announced.
        let mut changes = relink.changes();
        let mut interval = tokio::time::interval(Duration::from_secs(10));
        loop {
            tokio::select! {
                _ = interval.tick() => {}
                _ = changes.recv() => {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    changes = changes.resubscribe();
                }
            }
            if let Err(error) = relink.reconnect_due().await {
                tracing::error!(error = format!("{error:#}"), "Relinking sessions failed");
            }
        }
    });
    // Sessions still for a while let their processes go; what reaches one starts it again.
    let still = runtime.clone();
    let rester = tokio::spawn(async move {
        let mut changes = still.changes();
        let mut interval = tokio::time::interval(Duration::from_secs(10));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            let ticked = tokio::select! {
                _ = interval.tick() => true,
                _ = changes.recv() => {
                    changes = changes.resubscribe();
                    false
                }
            };
            if let Err(error) = still.wake_awaited().await {
                tracing::warn!(
                    error = format!("{error:#}"),
                    "Sessions at rest were not looked at"
                );
            }
            if ticked && let Err(error) = still.rest_idle().await {
                tracing::warn!(
                    error = format!("{error:#}"),
                    "Still sessions were not put to rest"
                );
            }
        }
    });
    let settings = runtime.clone();
    let settings_observer = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(10));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            if let Err(error) = settings.refresh_settings().await {
                tracing::warn!(error = %error, "Native settings observation failed");
            }
        }
    });
    // The owner's schedules: each one's input reaches its session when its time comes.
    let schedule = runtime.clone();
    let scheduler = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(20));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            if let Err(error) = schedule.run_schedules().await {
                tracing::warn!(error = format!("{error:#}"), "Schedules did not run");
            }
        }
    });
    // Sessions hear how the commands they run in the background end.
    let background = tokio::spawn(crate::chat_runtime::background::watch(Arc::downgrade(
        &runtime,
    )));
    // The workspace's extensions, enabled as they were; their schedule triggers.
    // Extensions being worked on start again as their folders change, and any extension
    // whose process ended.
    let watched = runtime.extensions.clone();
    let extension_reloads = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(1));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            watched.reload_changed().await;
            watched.restart_ended().await;
        }
    });
    let extensions = runtime.extensions.clone();
    let extension_schedules = tokio::spawn(async move {
        extensions.start_enabled().await;
        let mut interval = tokio::time::interval(Duration::from_secs(20));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            extensions.run_schedules().await;
        }
    });
    // The local channel: the owner's commands from this computer, such as `zerolux ext dev`.
    let control = {
        let (data_dir, runtime) = (std::path::absolute(&data_dir)?, runtime.clone());
        tokio::spawn(async move {
            if let Err(error) =
                crate::local_control::serve_with_handoff(&data_dir, runtime, handoff).await
            {
                tracing::warn!(error = format!("{error:#}"), "Local channel stopped");
            }
        })
    };
    // Queues: a session whose turn ended gets the next input of its queue.
    let queues = runtime.clone();
    let queuer = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(1));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            if let Err(error) = queues.run_queues().await {
                tracing::warn!(error = format!("{error:#}"), "Queues did not run");
            }
        }
    });
    // Triggers: a session hears when the CI runs of its commit end.
    let watch = runtime.clone();
    let watcher = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            if let Err(error) = watch.run_triggers().await {
                tracing::warn!(error = format!("{error:#}"), "Triggers did not run");
            }
        }
    });
    let served = tokio::select! {
        result = &mut http => Some(result),
        _ = stopped.wait_for(|stop| *stop) => None,
    };
    for task in [
        queuer,
        relinker,
        rester,
        scheduler,
        watcher,
        extension_schedules,
        extension_reloads,
        control,
        background,
        settings_observer,
    ] {
        task.abort();
        let _ = task.await;
    }
    let runtime_stopped = runtime.shutdown().await;
    let served = match served {
        Some(result) => result,
        None => http.await,
    };
    runtime_stopped?;
    served
        .context("Workspace harness HTTP task failed")?
        .context("Workspace harness HTTP server failed")
}

/// A new workspace in a git repository stays out of its commits: `.git/info/exclude` is the
/// repository's own, never committed.
fn exclude_from_git(data_dir: &std::path::Path) {
    let (Some(folder), Some(name)) = (data_dir.parent(), data_dir.file_name()) else {
        return;
    };
    let info = folder.join(".git/info");
    if !info.is_dir() {
        return;
    }
    let line = format!("/{}/", name.to_string_lossy());
    let exclude = info.join("exclude");
    let existing = std::fs::read_to_string(&exclude).unwrap_or_default();
    if existing.lines().any(|known| known.trim() == line) {
        return;
    }
    let separator = if existing.is_empty() || existing.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    if let Err(error) = std::fs::write(&exclude, format!("{existing}{separator}{line}\n")) {
        tracing::warn!(%error, "The workspace folder could not be kept out of git");
    }
}

/// The terminal remains the recovery owner until an embedder commits the handoff.
/// A lost acknowledgement never authorizes killing the new owner or restoring a database.
pub async fn serve_cli(options: ServerOptions) -> Result<()> {
    use std::io::IsTerminal;
    // An interactive CLI may relinquish its workspace. A service manager may restart a
    // non-interactive process after it exits, so it gets no adoption capability.
    if !std::io::stdin().is_terminal() {
        return Server::start(options)
            .await?
            .run_until(shutdown_signal())
            .await;
    }
    serve_cli_until(options, shutdown_signal()).await
}

/// The same supervisor with an explicit shutdown request, including temporary tests.
pub async fn serve_cli_until(
    mut options: ServerOptions,
    signal: impl Future<Output = ()>,
) -> Result<()> {
    options.data_dir = std::path::absolute(&options.data_dir)?;
    if let Location::Sqlite(path) = &mut options.database {
        *path = std::path::absolute(&*path)?;
    }
    options.livekit = Some(
        options
            .livekit
            .take()
            .unwrap_or_else(|| LiveKitConfig::from_env(options.data_dir.clone())),
    );
    let (send, mut requests) = tokio::sync::mpsc::channel::<crate::handoff::Request>(1);
    tokio::pin!(signal);
    let mut recovering = false;
    loop {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(60);
        let mut server = loop {
            match Server::start_inner(options.clone(), None, Some(send.clone())).await {
                Ok(server) => break server,
                Err(error)
                    if recovering
                        && tokio::time::Instant::now() < deadline
                        && (error.chain().any(|cause| {
                            cause
                                .downcast_ref::<std::io::Error>()
                                .is_some_and(|error| error.kind() == std::io::ErrorKind::AddrInUse)
                        }) || format!("{error:#}")
                            .contains("Another ZeroLux kernel already serves")) =>
                {
                    tokio::select! { _ = &mut signal => return Ok(()), _ = tokio::time::sleep(Duration::from_millis(250)) => {} }
                }
                Err(error) => {
                    return Err(error.context(
                        "The CLI could not resume; another owner is never stopped automatically",
                    ));
                }
            }
        };
        // `--port 0` chooses once; a cancelled transfer resumes the same origin.
        options.address = server.address();
        let mut task = server.task.take().expect("CLI owns the lifecycle");
        let request = tokio::select! {
            result = &mut task => return result.context("Kernel lifecycle task failed")?,
            _ = &mut signal => { server.stop.send_replace(true); return task.await.context("Kernel lifecycle task failed")?; },
            request = requests.recv() => request.context("The handoff channel closed")?,
        };
        server.stop.send_replace(true);
        let stopped = task.await.context("Kernel lifecycle task failed")?;
        if let Err(error) = stopped {
            let message = format!("The kernel could not finish stopping: {error:#}");
            let _ = request.ready.send(Err(message));
            recovering = true;
            continue;
        }
        let ready = request.ready.send(Ok(request.configuration));
        let committed = ready.is_ok()
            && matches!(
                tokio::time::timeout(Duration::from_secs(610), request.decision).await,
                Ok(Ok(true))
            );
        if committed {
            return Ok(());
        }
        recovering = true;
    }
}

/// The identity of this kernel host, made once in its data directory.
async fn host_id(data_dir: &std::path::Path) -> Result<String> {
    let path = data_dir.join("host-id");
    match tokio::fs::read_to_string(&path).await {
        Ok(existing) if !existing.trim().is_empty() => Ok(existing.trim().to_owned()),
        Ok(_) => bail!("The host identity file {} is empty", path.display()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let id = uuid::Uuid::new_v4().to_string();
            crate::auth::write_private(&path, &id).await?;
            Ok(id)
        }
        Err(error) => Err(error).with_context(|| format!("Read {}", path.display())),
    }
}

/// Ctrl-C or SIGTERM: the kernel's request to stop.
pub async fn shutdown_signal() {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                .expect("install SIGTERM handler");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = terminate.recv() => {} }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
