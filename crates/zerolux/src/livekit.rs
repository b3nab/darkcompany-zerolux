//! LiveKit realtime: a managed local server or an external one, client tokens, targeted notices.
//! External I/O and process lifecycle only. The store owns the outbox; no SQL lives here.

use std::{
    fs::OpenOptions,
    io::ErrorKind,
    net::{IpAddr, Ipv4Addr, TcpListener, UdpSocket},
    path::PathBuf,
    process::Stdio,
    sync::{Arc, Weak},
    time::Duration,
};

use anyhow::{Context, bail};
use livekit_api::{
    access_token::{AccessToken, VideoGrants},
    services::{
        ServerError, ServerErrorCode, ServiceError,
        room::{CreateRoomOptions, RoomClient, SendDataOptions},
    },
};
use tokio::sync::{Mutex, Notify, watch};
use uuid::Uuid;

use crate::store::{Store, now_ms};

/// The notice room of a kernel that was not told its workspace (tests, older callers).
pub const ROOM: &str = "zerolux";
/// The kernel's own identity in a meeting's room, before its connection: never an actor's.
pub const LISTENER: &str = "zerolux";

/// The notice room of one workspace: with a shared LiveKit server, kernels stay apart.
/// Lossless: a UUID keeps its hyphenated form, anything else is hex-encoded.
pub fn workspace_room(workspace_id: &str) -> String {
    match Uuid::parse_str(workspace_id) {
        Ok(uuid) => format!("{ROOM}-{}", uuid.hyphenated()),
        Err(_) => format!(
            "{ROOM}-x{}",
            workspace_id
                .bytes()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        ),
    }
}
pub const TOPIC: &str = "chat";

/// A meeting's own room, beside its workspace's notice room; no personal data in the name.
pub fn meeting_room(workspace_id: &str, meeting_id: &str) -> String {
    format!("{}-m-{meeting_id}", workspace_room(workspace_id))
}

/// What a person may share in a meeting.
const MEETING_SOURCES: [&str; 4] = ["microphone", "camera", "screen_share", "screen_share_audio"];
/// The kernel decides when a meeting ends; the server never closes its room before.
const MEETING_ROOM_TIMEOUT: u32 = 120;

const TOKEN_TTL: Duration = Duration::from_secs(6 * 60 * 60);
/// A meeting's token is used once, to join, and only while the meeting is live.
const MEETING_TOKEN_TTL: Duration = Duration::from_secs(60);
const MANAGED_KEY: &str = "zerolux";
const READY_TIMEOUT: Duration = Duration::from_secs(10);
/// How many times the managed server may stop as it starts, with its ports free, before that
/// start has failed: whoever held one of its ports a moment ago may be gone by the time the
/// kernel looks.
const STARTS: u32 = 5;
/// Where the managed server writes, in the kernel's data.
const MANAGED_LOG: &str = "livekit.log";
// The server drains for longer than eight seconds on SIGTERM; bound the wait, then force.
const STOP_TIMEOUT: Duration = Duration::from_secs(3);
/// How often the kernel looks whether its managed server still runs.
const CHECK: Duration = Duration::from_secs(1);
const RETRY: Duration = Duration::from_secs(5);
const OUTBOX_BATCH: i64 = 100;

/// `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`: all three select an external
/// server or LiveKit Cloud, none lets ZeroLux run LiveKit itself, anything else is an error.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct LiveKitConfig {
    pub url: Option<String>,
    pub api_key: Option<String>,
    pub api_secret: Option<String>,
    /// Receives the managed server's log. Secrets are never written here.
    pub data_dir: PathBuf,
}

impl LiveKitConfig {
    pub fn from_env(data_dir: PathBuf) -> Self {
        // A variable that is set but empty stays `Some("")`: it is a broken external
        // configuration, never a request for the managed server.
        let var = |name| std::env::var(name).ok();
        Self {
            url: var("LIVEKIT_URL"),
            api_key: var("LIVEKIT_API_KEY"),
            api_secret: var("LIVEKIT_API_SECRET"),
            data_dir,
        }
    }
}

#[derive(Debug, serde::Serialize)]
pub struct ClientToken {
    pub url: String,
    pub token: String,
    pub expires_at: i64,
    /// Whether `url` is the server this kernel runs itself; never sent to clients.
    #[serde(skip)]
    pub managed: bool,
}

pub struct LiveKit {
    url: String,
    api_key: String,
    api_secret: String,
    /// Where this kernel's notices go; clients only ever hold a token for it.
    room: String,
    rooms: Arc<RoomClient>,
    /// Started by this kernel (as opposed to an external server), whatever its URL says.
    owns_server: bool,
    /// Shared by every workspace's view of the same server.
    managed: Arc<Mutex<Option<Managed>>>,
}

/// The server this kernel runs: its process, none while it could not start again, and what
/// a start of it again keeps.
struct Managed {
    child: Option<crate::owned::Owned>,
    ports: (u16, u16),
    data_dir: PathBuf,
    /// The addresses of this computer it is served at besides loopback.
    addresses: Vec<IpAddr>,
}

impl Managed {
    /// Starts it again, at its ports, with `secret` as its key's, reachable from its
    /// addresses. An address that left as the server started: this computer keeps its
    /// realtime, and the next change of its addresses serves the others again.
    async fn start(&mut self, secret: &str) -> anyhow::Result<()> {
        let again = |addresses| start_managed(&self.data_dir, addresses, secret, Some(self.ports));
        match again(&self.addresses).await {
            Ok((_, child)) => {
                self.child = Some(child);
                Ok(())
            }
            Err(error) => {
                if !self.addresses.is_empty()
                    && let Ok((_, child)) = again(&[]).await
                {
                    self.child = Some(child);
                }
                Err(error)
            }
        }
    }
}

/// Starts the managed server again whenever it ends, until it is shut down: at its ports and
/// with its key, so that its clients connect again by themselves. A start that fails is
/// tried again, less often each time.
async fn keep(managed: Weak<Mutex<Option<Managed>>>, secret: String) {
    let mut failures = 0;
    loop {
        tokio::time::sleep(CHECK * 2u32.pow(failures.min(5))).await;
        let Some(managed) = managed.upgrade() else {
            return;
        };
        let mut managed = managed.lock().await;
        let Some(managed) = managed.as_mut() else {
            return;
        };
        if let Some(child) = managed.child.as_mut() {
            match child.try_wait() {
                Ok(None) => continue,
                Ok(Some(status)) => {
                    tracing::warn!(%status, "The LiveKit server ended; starting it again");
                }
                Err(error) => {
                    tracing::warn!(%error, "The LiveKit server is lost; starting it again");
                }
            }
            managed.child = None;
        }
        if let Err(error) = managed.start(&secret).await {
            tracing::error!(
                error = format!("{error:#}"),
                "The LiveKit server did not start again"
            );
        }
        failures = if managed.child.is_some() {
            tracing::info!("The LiveKit server runs again");
            0
        } else {
            failures + 1
        };
    }
}

impl LiveKit {
    pub async fn start(config: LiveKitConfig) -> anyhow::Result<Self> {
        Self::start_serving(config, &[]).await
    }

    /// `addresses` makes the managed server reachable from those addresses of this computer
    /// too. An external server is already reachable wherever its URL says.
    pub async fn start_serving(
        config: LiveKitConfig,
        addresses: &[IpAddr],
    ) -> anyhow::Result<Self> {
        let (url, api_key, api_secret, managed) = match (
            config.url,
            config.api_key,
            config.api_secret,
        ) {
            (None, None, None) => {
                // Generated on every start of the kernel and handed over in the environment:
                // never on disk or in argv.
                let secret = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
                // What the server writes is of this run of the kernel, with the run before
                // kept beside it: its log does not grow from a run to the next.
                let _ = std::fs::rename(
                    config.data_dir.join(MANAGED_LOG),
                    config.data_dir.join("livekit.previous.log"),
                );
                let (ports, child) =
                    start_managed(&config.data_dir, addresses, &secret, None).await?;
                (
                    format!("ws://127.0.0.1:{}", ports.0),
                    MANAGED_KEY.to_owned(),
                    secret,
                    Some(Managed {
                        child: Some(child),
                        ports,
                        data_dir: config.data_dir,
                        addresses: addresses.to_vec(),
                    }),
                )
            }
            (Some(url), Some(key), Some(secret))
                if [&url, &key, &secret].iter().all(|v| !v.trim().is_empty()) =>
            {
                (client_url(&url)?, key, secret, None)
            }
            // Never fall back to the local server: the owner would believe the external one is in use.
            _ => bail!(
                "LiveKit configuration is incomplete. Set LIVEKIT_URL, LIVEKIT_API_KEY and \
                     LIVEKIT_API_SECRET together, or none of them to let ZeroLux run LiveKit itself."
            ),
        };
        let owns_server = managed.is_some();
        let managed = Arc::new(Mutex::new(managed));
        if owns_server {
            tokio::spawn(keep(Arc::downgrade(&managed), api_secret.clone()));
        }
        Ok(Self {
            rooms: Arc::new(RoomClient::with_api_key(&url, &api_key, &api_secret)),
            url,
            api_key,
            api_secret,
            room: ROOM.to_owned(),
            owns_server,
            managed,
        })
    }

    /// Makes the managed server reachable from these addresses of this computer, and no
    /// others. LiveKit reads the computer's addresses once, as it starts: it is started again,
    /// at the same ports and with the same key, and its clients connect again by themselves.
    /// An external server is left as it is.
    pub async fn serve(&self, addresses: &[IpAddr]) -> anyhow::Result<()> {
        let mut managed = self.managed.lock().await;
        let Some(managed) = managed.as_mut() else {
            return Ok(());
        };
        if let Some(mut child) = managed.child.take() {
            child.stop(STOP_TIMEOUT).await;
        }
        managed.addresses = addresses.to_vec();
        managed.start(&self.api_secret).await
    }

    /// The managed server's process ID now.
    #[cfg(test)]
    async fn process_id(&self) -> Option<u32> {
        self.managed.lock().await.as_ref()?.child.as_ref()?.id()
    }

    /// The same server, seen from one workspace: its notices go to that workspace's room.
    pub fn scoped(&self, workspace_id: &str) -> Self {
        Self {
            url: self.url.clone(),
            api_key: self.api_key.clone(),
            api_secret: self.api_secret.clone(),
            room: workspace_room(workspace_id),
            rooms: self.rooms.clone(),
            owns_server: self.owns_server,
            managed: self.managed.clone(),
        }
    }

    /// Scopes the notices to one workspace's room. Call before any token is issued.
    pub fn for_workspace(mut self, workspace_id: &str) -> Self {
        self.room = workspace_room(workspace_id);
        self
    }

    pub fn room(&self) -> &str {
        &self.room
    }

    /// The managed server is a child of this kernel; an external one has its own URL.
    pub fn managed(&self) -> bool {
        self.owns_server
    }

    /// A receive-only token for the single notice room. The identity is unique per connection,
    /// so several tabs or devices of the same actor coexist instead of evicting each other.
    pub fn client_token(&self, actor_id: &str) -> anyhow::Result<ClientToken> {
        self.token(&format!("{actor_id}:{}", Uuid::new_v4()), TOKEN_TTL)
    }

    fn token(&self, identity: &str, ttl: Duration) -> anyhow::Result<ClientToken> {
        self.signed(
            identity,
            ttl,
            VideoGrants {
                room_join: true,
                room: self.room.clone(),
                can_subscribe: Some(true),
                can_publish: Some(false),
                can_publish_data: Some(false),
                ..Default::default()
            },
        )
    }

    /// A person's token for a meeting's room: they hear and see the others, share their
    /// microphone, camera and screen, and set their own attributes; no data.
    pub fn meeting_token(&self, actor_id: &str, room: &str) -> anyhow::Result<ClientToken> {
        self.signed(
            &format!("{actor_id}:{}", Uuid::new_v4()),
            MEETING_TOKEN_TTL,
            VideoGrants {
                room_join: true,
                room: room.to_owned(),
                can_subscribe: Some(true),
                can_publish: Some(true),
                can_publish_sources: MEETING_SOURCES.map(String::from).to_vec(),
                can_update_own_metadata: Some(true),
                can_publish_data: Some(false),
                ..Default::default()
            },
        )
    }

    /// The kernel's own token in a meeting's room: hidden, it follows who is there, hears
    /// the people and sends only subtitles.
    pub fn listener_token(&self, room: &str) -> anyhow::Result<ClientToken> {
        self.signed(
            &format!("{LISTENER}:{}", Uuid::new_v4()),
            MEETING_TOKEN_TTL,
            VideoGrants {
                room_join: true,
                room: room.to_owned(),
                hidden: true,
                can_subscribe: Some(true),
                can_publish: Some(false),
                // The subtitles of what people say.
                can_publish_data: Some(true),
                ..Default::default()
            },
        )
    }

    /// An invited agent's token in a meeting's room: it speaks, with its subtitles, and
    /// hears nothing.
    pub fn voice_token(&self, actor_id: &str, room: &str) -> anyhow::Result<ClientToken> {
        self.signed(
            &format!("{actor_id}:{}", Uuid::new_v4()),
            MEETING_TOKEN_TTL,
            VideoGrants {
                room_join: true,
                room: room.to_owned(),
                can_subscribe: Some(false),
                can_publish: Some(true),
                can_publish_sources: vec!["microphone".into()],
                can_publish_data: Some(true),
                ..Default::default()
            },
        )
    }

    fn signed(
        &self,
        identity: &str,
        ttl: Duration,
        grants: VideoGrants,
    ) -> anyhow::Result<ClientToken> {
        let token = AccessToken::with_api_key(&self.api_key, &self.api_secret)
            .with_identity(identity)
            .with_ttl(ttl)
            .with_grants(grants)
            .to_jwt()
            .context("Sign LiveKit client token")?;
        Ok(ClientToken {
            url: self.url.clone(),
            token,
            expires_at: now_ms() + ttl.as_millis() as i64,
            managed: self.managed(),
        })
    }

    /// Opens a meeting's room. Its timeouts outlast the kernel's own rule for its end.
    pub async fn create_room(&self, room: &str) -> anyhow::Result<()> {
        self.rooms
            .create_room(
                room,
                CreateRoomOptions {
                    empty_timeout: MEETING_ROOM_TIMEOUT,
                    departure_timeout: MEETING_ROOM_TIMEOUT,
                    ..Default::default()
                },
            )
            .await
            .context("Open the LiveKit room")?;
        Ok(())
    }

    /// Closes a room, disconnecting everyone in it; a room already gone is closed.
    pub async fn delete_room(&self, room: &str) -> anyhow::Result<()> {
        match self.rooms.delete_room(room).await {
            Err(error) if !room_missing(&error) => Err(error).context("Close the LiveKit room"),
            _ => Ok(()),
        }
    }

    /// Whether a room is open now.
    pub async fn is_open(&self, room: &str) -> anyhow::Result<bool> {
        let rooms = self
            .rooms
            .list_rooms(vec![room.to_owned()])
            .await
            .context("List LiveKit rooms")?;
        Ok(rooms.iter().any(|open| open.name == room))
    }

    /// The identities connected to a room now; none when it is not open.
    pub async fn identities(&self, room: &str) -> anyhow::Result<Vec<String>> {
        match self.rooms.list_participants(room).await {
            Ok(participants) => Ok(participants.into_iter().map(|p| p.identity).collect()),
            Err(error) if room_missing(&error) => Ok(Vec::new()),
            Err(error) => Err(error).context("List LiveKit participants"),
        }
    }

    /// Disconnects every client of `actor_id`. Each reconnects by asking the kernel for a
    /// new token: after a sign-out or a revocation, only the devices still signed in get one.
    pub async fn disconnect_clients(&self, actor_id: &str) -> anyhow::Result<()> {
        let participants = match self.rooms.list_participants(&self.room).await {
            Ok(participants) => participants,
            Err(error) if room_missing(&error) => return Ok(()),
            Err(error) => return Err(error).context("List LiveKit participants"),
        };
        for identity in recipients(
            participants.into_iter().map(|p| p.identity),
            &[actor_id.to_owned()],
        ) {
            match self.rooms.remove_participant(&self.room, &identity).await {
                Ok(()) => {}
                Err(error) if room_missing(&error) => {}
                Err(error) => return Err(error).context("Disconnect a LiveKit participant"),
            }
        }
        Ok(())
    }

    /// Sends a short event to the connected clients of `actor_ids`. Absent actors recover from
    /// the kernel on their next connection. A transport or server failure stays an error, so
    /// the caller keeps the outbox row pending.
    pub async fn notify(
        &self,
        event: &serde_json::Value,
        actor_ids: &[String],
    ) -> anyhow::Result<()> {
        if actor_ids.is_empty() {
            return Ok(());
        }
        let participants = match self.rooms.list_participants(&self.room).await {
            Ok(participants) => participants,
            Err(error) if room_missing(&error) => return Ok(()),
            Err(error) => return Err(error).context("List LiveKit participants"),
        };
        let destination_identities =
            recipients(participants.into_iter().map(|p| p.identity), actor_ids);
        // LiveKit treats an empty destination list as a broadcast to the whole room.
        if destination_identities.is_empty() {
            return Ok(());
        }
        let options = SendDataOptions {
            topic: Some(TOPIC.to_owned()),
            destination_identities,
            ..Default::default()
        };
        let (rooms, room, payload) = (
            self.rooms.clone(),
            self.room.clone(),
            serde_json::to_vec(event)?,
        );
        let runtime = tokio::runtime::Handle::current();
        // `send_data` holds a thread-local RNG across an await, so its future is not `Send`.
        // Driving it on a blocking thread keeps `notify` usable from any spawned task.
        tokio::task::spawn_blocking(move || {
            runtime.block_on(rooms.send_data(&room, payload, options))
        })
        .await?
        .context("Publish LiveKit notice")
    }

    /// Stops the managed server. An external server is never stopped by ZeroLux.
    pub async fn shutdown(&self) -> anyhow::Result<()> {
        let Some(mut child) = self
            .managed
            .lock()
            .await
            .take()
            .and_then(|managed| managed.child)
        else {
            return Ok(());
        };
        child.stop(STOP_TIMEOUT).await;
        Ok(())
    }
}

/// Publishes the outbox until `stop` turns true: once at startup, at once after every `changed`
/// signal, and every `RETRY` regardless. The timer recovers a failed publication and a row whose
/// commit never reached `changed`. Only the notice is repeated, with the same event ID; native
/// dispatch never happens here.
pub async fn run_publisher(
    store: Store,
    livekit: Arc<LiveKit>,
    changed: Arc<Notify>,
    wake: tokio::sync::broadcast::Sender<()>,
    mut stop: watch::Receiver<bool>,
) {
    while !*stop.borrow() {
        if let Err(error) = publish_pending(&store, &livekit, &wake).await {
            tracing::warn!(
                error = format!("{error:#}"),
                "LiveKit publication failed; notices stay pending"
            );
        }
        tokio::select! {
            _ = changed.notified() => {}
            _ = tokio::time::sleep(RETRY) => {}
            _ = stop.wait_for(|stopped| *stopped) => break,
        }
    }
}

/// One failing notice never blocks the ones queued behind it.
async fn publish_pending(
    store: &Store,
    livekit: &LiveKit,
    wake: &tokio::sync::broadcast::Sender<()>,
) -> anyhow::Result<()> {
    loop {
        let events = store.pending_chat_events(OUTBOX_BATCH).await?;
        if events.is_empty() {
            return Ok(());
        }
        // Whatever LiveKit does with these notices, the adapters in this process hear about
        // the pending work now: they read the store, not the room. Each batch wakes them,
        // so a batch that arrives while an earlier one is published is never missed.
        let _ = wake.send(());
        let mut failure = None;
        for event in events {
            match livekit.notify(&event.payload, &event.actor_ids).await {
                Ok(()) => store.mark_chat_event_published(&event.event_id).await?,
                Err(error) => drop(failure.get_or_insert(error)),
            }
        }
        if let Some(error) = failure {
            return Err(error);
        }
    }
}

/// Connected identities (`<actor>:<connection>`) that belong to one of `actor_ids`.
fn recipients(identities: impl Iterator<Item = String>, actor_ids: &[String]) -> Vec<String> {
    identities
        .filter(|identity| {
            identity
                .split_once(':')
                .is_some_and(|(actor, _)| actor_ids.iter().any(|id| id == actor))
        })
        .collect()
}

/// The room exists only while someone is connected. Every other failure is a real one.
fn room_missing(error: &ServiceError) -> bool {
    matches!(error, ServiceError::Twirp(ServerError::Twirp(code)) if code.code == ServerErrorCode::NOT_FOUND)
}

/// Browsers connect over WebSocket; accept the HTTP spelling of the same endpoint too.
/// This URL reaches every client, so it carries no credentials; errors never echo the value.
fn client_url(value: &str) -> anyhow::Result<String> {
    let mut url = reqwest::Url::parse(value.trim()).context("LIVEKIT_URL is not a valid URL")?;
    let scheme = match url.scheme() {
        "ws" | "http" => "ws",
        "wss" | "https" => "wss",
        _ => bail!("LIVEKIT_URL must start with ws://, wss://, http:// or https://"),
    };
    if url.host_str().is_none() {
        bail!("LIVEKIT_URL must include a host");
    }
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        bail!("LIVEKIT_URL must not contain credentials, a query or a fragment");
    }
    url.set_scheme(scheme)
        .map_err(|_| anyhow::anyhow!("LIVEKIT_URL has an unsupported scheme"))?;
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

/// Loopback only, on every socket: `bind_addresses` covers signaling, the `ips` filter covers
/// RTC over UDP, and RTC over TCP is disabled because it binds every interface. A kernel
/// that serves its networks adds those addresses of this computer, and no others.
/// `media` is one more address of this computer offered for media only, not for signalling:
/// on Windows a client on this computer cannot reach the server's loopback address from its
/// own network address, as WebRTC does there.
/// The server writes a line for every request of its API, and the kernel makes two for each
/// notice it sends: those are left out of its log, which keeps who joins and leaves and
/// what goes wrong.
fn managed_config(
    port: u16,
    udp_port: u16,
    secret: &str,
    addresses: &[IpAddr],
    media: Option<IpAddr>,
) -> String {
    let included = |ip: &IpAddr| format!("\n      - {ip}/{}", if ip.is_ipv4() { 32 } else { 128 });
    let bind: String = addresses.iter().map(|ip| format!("\n  - {ip}")).collect();
    let include: String = addresses.iter().chain(&media).map(included).collect();
    // A node address would be the only one offered to clients. Without it LiveKit offers
    // every address that passes the filter: loopback for this computer, the others for the rest.
    let node = if include.is_empty() {
        "node_ip: 127.0.0.1\n  "
    } else {
        ""
    };
    format!(
        "port: {port}\n\
         bind_addresses:\n  - 127.0.0.1{bind}\n\
         rtc:\n  tcp_port: 0\n  udp_port: {udp_port}\n  use_external_ip: false\n  \
         {node}enable_loopback_candidate: true\n  \
         ips:\n    includes:\n      - 127.0.0.1/32{include}\n\
         logging:\n  component_levels:\n    api: warn\n\
         keys:\n  {MANAGED_KEY}: {secret}\n"
    )
}

/// This computer's own network address, the one it would reach others from; none offline.
fn this_computer() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    // Connecting a UDP socket sends nothing: it only picks the route and its address.
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    Some(socket.local_addr().ok()?.ip()).filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
}

/// Starts the managed server with `secret` as its key's, at `ports` (signalling and media)
/// when it had them before, at free ones otherwise: the ports it runs at, and its process.
async fn start_managed(
    data_dir: &PathBuf,
    addresses: &[IpAddr],
    secret: &str,
    ports: Option<(u16, u16)>,
) -> anyhow::Result<((u16, u16), crate::owned::Owned)> {
    let server = crate::platform::executable("livekit-server");
    start_server(&server, data_dir, addresses, secret, ports).await
}

/// The same, with the program that is the server.
async fn start_server(
    server: &std::path::Path,
    data_dir: &PathBuf,
    addresses: &[IpAddr],
    secret: &str,
    ports: Option<(u16, u16)>,
) -> anyhow::Result<((u16, u16), crate::owned::Owned)> {
    tokio::fs::create_dir_all(data_dir).await?;
    let log_path = data_dir.join(MANAGED_LOG);
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)?;
    let media = if cfg!(windows) && addresses.is_empty() {
        this_computer()
    } else {
        None
    };
    let loopback = IpAddr::V4(Ipv4Addr::LOCALHOST);
    let http_ips: Vec<IpAddr> = std::iter::once(loopback)
        .chain(addresses.iter().copied())
        .collect();
    let udp_ips: Vec<IpAddr> = http_ips.iter().copied().chain(media).collect();
    let ready = async {
        let mut stopped = 0;
        loop {
            let (port, udp_port) = match ports {
                Some(ports) => ports,
                None => {
                    // Keep the ports reserved until the child can take them over.
                    let tcp = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
                    let udp = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0))?;
                    (tcp.local_addr()?.port(), udp.local_addr()?.port())
                }
            };
            let mut command = crate::platform::command(server);
            command
                .env(
                    "LIVEKIT_CONFIG",
                    managed_config(port, udp_port, secret, addresses, media),
                )
                .stdin(Stdio::null())
                .stdout(log.try_clone()?)
                .stderr(log.try_clone()?);
            let mut child = crate::owned::Owned::spawn(command).context("Cannot start the LiveKit server. Install `livekit-server`, or set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET to use an external one")?;
            let url = format!("ws://127.0.0.1:{port}");
            let rooms = RoomClient::with_api_key(&url, MANAGED_KEY, secret);
            let status = loop {
                let result = tokio::select! {
                    status = child.wait() => break status?,
                    result = rooms.list_rooms(Vec::new()) => result,
                };
                if result.is_ok() {
                    if let Some(status) = child.try_wait()? {
                        break status;
                    }
                    tracing::info!(
                        port,
                        udp_port,
                        addresses = addresses.len(),
                        "Managed LiveKit server ready"
                    );
                    return Ok(((port, udp_port), child));
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            };
            // Another process can win the gap between release and spawn. Only an OS
            // bind conflict after the child has exited permits a fresh allocation; and one
            // that held a port as the child started may be gone by now, so a server that
            // stopped with its ports free is started a few times more before that counts.
            if !managed_ports_in_use(port, udp_port, &http_ips, &udp_ips) {
                stopped += 1;
                if stopped >= STARTS {
                    bail!(
                        "The LiveKit server stopped during startup ({status}); see {}",
                        log_path.display()
                    );
                }
            }
            tracing::warn!(port, udp_port, %status, "The managed LiveKit server stopped as it started; starting it again");
            // The ports it had are its own: whoever holds them is on its way out.
            if ports.is_some() {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(READY_TIMEOUT, ready)
        .await
        .with_context(|| {
            format!(
                "The LiveKit server did not start in time; see {}",
                log_path.display()
            )
        })?
}

fn managed_ports_in_use(port: u16, udp_port: u16, http_ips: &[IpAddr], udp_ips: &[IpAddr]) -> bool {
    let tcp = http_ips
        .iter()
        .map(|ip| TcpListener::bind((*ip, port)).map(drop));
    let udp = udp_ips
        .iter()
        .map(|ip| UdpSocket::bind((*ip, udp_port)).map(drop));
    let mut occupied = false;
    for result in tcp.chain(udp) {
        match result {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::AddrInUse => occupied = true,
            Err(_) => return false,
        }
    }
    occupied
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A notice in the outbox, as a chat transaction would leave it.
    async fn outbox(store: &Store, event_id: &str, payload: &str, recipients: &str) {
        use sea_orm::{ActiveModelTrait, Set};
        crate::entity::chat_outbox::ActiveModel {
            workspace_id: Set(store.workspace_id().into()),
            event_id: Set(event_id.into()),
            payload_json: Set(payload.into()),
            recipient_actor_ids_json: Set(recipients.into()),
            created_at: Set(now_ms()),
            published_at: Set(None),
        }
        .insert(store.db())
        .await
        .unwrap();
    }

    fn config(url: Option<&str>, key: Option<&str>, secret: Option<&str>) -> LiveKitConfig {
        LiveKitConfig {
            url: url.map(Into::into),
            api_key: key.map(Into::into),
            api_secret: secret.map(Into::into),
            data_dir: std::env::temp_dir(),
        }
    }

    #[test]
    fn notices_reach_every_connection_of_the_addressed_actors_only() {
        let connected = [
            "owner:tab1",
            "owner:tab2",
            "agent:a",
            "owner-other:x",
            "malformed",
        ]
        .map(String::from)
        .into_iter();
        assert_eq!(
            recipients(connected, &["owner".into(), "codex".into()]),
            ["owner:tab1", "owner:tab2"]
        );
    }

    #[tokio::test]
    async fn partial_external_configuration_is_an_error_without_secrets() {
        for partial in [
            config(Some("wss://example.livekit.cloud"), None, None),
            config(Some("wss://example.livekit.cloud"), Some("key"), None),
            config(None, Some("key"), Some("hidden-secret")),
            // Set but empty is still a broken external configuration.
            config(Some(""), Some(""), Some("")),
            config(Some(" "), Some("key"), Some("hidden-secret")),
        ] {
            let error = LiveKit::start(partial).await.err().unwrap().to_string();
            assert!(!error.contains("hidden-secret"), "{error}");
        }
    }

    #[tokio::test]
    async fn external_configuration_starts_no_local_server() {
        let livekit = LiveKit::start(config(
            Some("https://example.livekit.cloud/"),
            Some("key"),
            Some("secret"),
        ))
        .await
        .unwrap();
        assert!(livekit.managed.lock().await.is_none());
        assert_eq!(
            livekit.client_token("actor").unwrap().url,
            "wss://example.livekit.cloud"
        );
        for rejected in [
            "ftp://example",
            "wss://user:hidden-password@example.livekit.cloud",
            "wss://example.livekit.cloud?token=hidden-password",
            "wss://example.livekit.cloud#hidden-password",
        ] {
            let error = LiveKit::start(config(Some(rejected), Some("key"), Some("secret")))
                .await
                .err()
                .unwrap();
            assert!(!format!("{error:#}").contains("hidden-password"));
        }
    }

    #[test]
    fn managed_server_is_configured_for_loopback_only() {
        let exposed = managed_config(
            7880,
            7882,
            "generated",
            &["192.0.2.7".parse().unwrap(), "2001:db8::7".parse().unwrap()],
            None,
        );
        assert!(
            exposed.contains("bind_addresses:\n  - 127.0.0.1\n  - 192.0.2.7\n  - 2001:db8::7\n")
        );
        assert!(!exposed.contains("node_ip"));
        assert!(
            exposed
                .contains("      - 127.0.0.1/32\n      - 192.0.2.7/32\n      - 2001:db8::7/128\n")
        );
        assert!(!exposed.contains("0.0.0.0"));
        // An address offered for media alone is not one the server listens on.
        let media = managed_config(
            7880,
            7882,
            "generated",
            &[],
            Some("192.0.2.8".parse().unwrap()),
        );
        assert!(media.contains("bind_addresses:\n  - 127.0.0.1\n"));
        assert!(!media.contains("  - 192.0.2.8\n"));
        assert!(media.contains("      - 127.0.0.1/32\n      - 192.0.2.8/32\n"));
        assert!(!media.contains("node_ip"));
        let yaml = managed_config(7880, 7882, "generated", &[], None);
        for line in [
            "  - 127.0.0.1",
            "  tcp_port: 0",
            "  use_external_ip: false",
            // Without it the server opens no UDP port and browsers never connect.
            "  enable_loopback_candidate: true",
            "      - 127.0.0.1/32",
        ] {
            assert!(
                yaml.lines().any(|l| l == line),
                "missing {line:?} in\n{yaml}"
            );
        }
    }

    #[tokio::test]
    async fn no_recipient_never_reaches_the_server() {
        // Port 9 is unreachable: a request would fail, so success proves nothing was sent.
        let livekit = LiveKit::start(config(
            Some("http://127.0.0.1:9"),
            Some("key"),
            Some("secret"),
        ))
        .await
        .unwrap();
        livekit
            .notify(&serde_json::json!({"type": "message.created"}), &[])
            .await
            .unwrap();
        // A transport failure is an error: the outbox row must stay pending.
        assert!(
            livekit
                .notify(&serde_json::json!({}), &["actor".into()])
                .await
                .is_err()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn publisher_drains_at_startup_and_keeps_failed_notices_pending() {
        let dir = tempfile::tempdir().unwrap();
        let instance =
            crate::store::Instance::open(&crate::db::Location::Sqlite(dir.path().join("test.db")))
                .await
                .unwrap();
        let workspace = instance
            .create_workspace("subject", "Owner", "Workspace", None)
            .await
            .unwrap();
        let store = instance.store(&workspace.id);
        for (event_id, recipients) in [("nobody", "[]"), ("someone", r#"["actor"]"#)] {
            outbox(
                &store,
                event_id,
                &format!(r#"{{"event_id":"{event_id}"}}"#),
                recipients,
            )
            .await;
        }
        // Unreachable server: the notice with a recipient fails, the one without is done.
        let livekit = LiveKit::start(config(
            Some("http://127.0.0.1:9"),
            Some("key"),
            Some("secret"),
        ))
        .await
        .unwrap();
        let (stopper, stop) = watch::channel(false);
        let publisher = tokio::spawn(run_publisher(
            store.clone(),
            Arc::new(livekit),
            Arc::new(Notify::new()),
            tokio::sync::broadcast::channel(4).0,
            stop,
        ));
        // A refused connection takes a while on some systems (Windows tries it again).
        let settled = |store: Store| async move {
            for _ in 0..200 {
                let pending = store.pending_chat_events(10).await.unwrap();
                if pending.len() == 1 {
                    return pending;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            store.pending_chat_events(10).await.unwrap()
        };
        let pending = settled(store.clone()).await;
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].event_id, "someone");

        // A commit that never signalled `changed` is still published by the recovery timer.
        outbox(&store, "unsignalled", "{}", "[]").await;
        tokio::time::sleep(RETRY).await;
        let pending = settled(store.clone()).await;
        assert_eq!(pending.len(), 1, "only the failing notice remains");
        assert_eq!(pending[0].event_id, "someone");
        stopper.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(60), publisher)
            .await
            .expect("publisher stops")
            .unwrap();
    }

    /// A program in `dir` that stops at once, as a server that could not take a port does,
    /// the first `stops` times it is started, then is the real server: with where it counts
    /// its starts.
    #[cfg(unix)]
    fn stopping(dir: &std::path::Path, stops: u32) -> (PathBuf, PathBuf) {
        use std::os::unix::fs::PermissionsExt;
        let (server, starts) = (dir.join("server"), dir.join("starts"));
        std::fs::write(
            &server,
            format!(
                "#!/bin/sh\nn=$(cat \"{0}\" 2>/dev/null || echo 0)\necho $((n + 1)) > \"{0}\"\n[ \"$n\" -lt {1} ] && exit 0\nexec \"{2}\" \"$@\"\n",
                starts.display(),
                stops,
                crate::platform::executable("livekit-server").display(),
            ),
        )
        .unwrap();
        std::fs::set_permissions(&server, std::fs::Permissions::from_mode(0o700)).unwrap();
        (server, starts)
    }

    /// Two ports nothing holds now.
    #[cfg(unix)]
    fn free_ports() -> (u16, u16) {
        let tcp = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let udp = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        (
            tcp.local_addr().unwrap().port(),
            udp.local_addr().unwrap().port(),
        )
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_server_that_stops_as_it_starts_with_its_ports_free_is_started_again_at_them() {
        if crate::platform::std_command("livekit-server")
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("livekit-server not installed: skipped");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        // Whoever held one of its ports was gone by the time the kernel looked, twice.
        let (server, starts) = stopping(dir.path(), 2);
        let ports = free_ports();
        let secret = "a-fixture-secret-long-enough-for-the-server";
        let (at, mut child) =
            start_server(&server, &dir.path().join("data"), &[], secret, Some(ports))
                .await
                .unwrap();
        assert_eq!(at, ports);
        assert_eq!(std::fs::read_to_string(&starts).unwrap().trim(), "3");
        child.stop(STOP_TIMEOUT).await;
        // One that never starts has failed after a few starts, not at the first.
        let other = tempfile::tempdir().unwrap();
        let (server, starts) = stopping(other.path(), u32::MAX);
        assert!(
            start_server(
                &server,
                &other.path().join("data"),
                &[],
                secret,
                Some(free_ports())
            )
            .await
            .is_err()
        );
        assert_eq!(
            std::fs::read_to_string(&starts).unwrap().trim(),
            STARTS.to_string()
        );
    }

    #[tokio::test]
    async fn a_managed_server_that_ends_runs_again_at_its_address() {
        if crate::platform::std_command("livekit-server")
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("livekit-server not installed: skipped");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let livekit = LiveKit::start(LiveKitConfig {
            url: None,
            api_key: None,
            api_secret: None,
            data_dir: dir.path().into(),
        })
        .await
        .unwrap();
        let ended = livekit.process_id().await.unwrap();
        // Ended from outside at once, as closing its window ends it.
        #[cfg(unix)]
        nix::sys::signal::kill(
            nix::unistd::Pid::from_raw(i32::try_from(ended).unwrap()),
            nix::sys::signal::Signal::SIGKILL,
        )
        .unwrap();
        #[cfg(windows)]
        assert!(
            crate::platform::std_command("taskkill")
                .args(["/F", "/PID", &ended.to_string()])
                .status()
                .unwrap()
                .success()
        );
        // Its clients reach it again where they reached it.
        tokio::time::timeout(Duration::from_secs(60), async {
            loop {
                if livekit.process_id().await.is_some_and(|now| now != ended)
                    && livekit.rooms.list_rooms(Vec::new()).await.is_ok()
                {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await
        .expect("the server runs again by itself");
        livekit.shutdown().await.unwrap();
    }
}
