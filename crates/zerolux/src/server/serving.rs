//! The kernel on this computer's networks while it runs: the addresses it serves there, kept
//! as the system changes them and as network access is turned on and off. This computer
//! itself is always served, at loopback, by the server; nothing here touches that.

use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{Router, extract::connect_info::IntoMakeServiceWithConnectInfo};
use tokio::{net::TcpListener, sync::watch, task::JoinHandle};

use crate::{
    announce, api,
    livekit::LiveKit,
    network::{self, Control, Keeper, Shown},
};

pub(super) type App = IntoMakeServiceWithConnectInfo<Router, SocketAddr>;

/// A listener at one address of this computer, until told to stop.
struct Listening {
    stop: watch::Sender<bool>,
    task: JoinHandle<()>,
}

pub(super) struct Serving {
    port: u16,
    /// One address alone, whatever the networks: `--expose`.
    only: Option<IpAddr>,
    access: watch::Sender<bool>,
    /// This computer's interfaces, followed while its networks are served.
    followed: Mutex<Option<watch::Receiver<Vec<network::Interface>>>>,
    pub(super) exposed: Arc<api::Exposed>,
    keeper: Option<Arc<dyn Keeper>>,
    kernel: announce::Kernel,
    public: Option<Arc<api::PublicOrigin>>,
    /// Counts the changes of what a client reads.
    changed: watch::Sender<u64>,
}

/// How long the addresses must stay as they are before the kernel follows them: a network
/// that comes or goes changes several, one after the other.
const SETTLE: Duration = Duration::from_millis(400);

impl Serving {
    pub(super) fn new(
        port: u16,
        only: Option<IpAddr>,
        start: network::Start,
        kernel: announce::Kernel,
        public: Option<Arc<api::PublicOrigin>>,
    ) -> Arc<Self> {
        Arc::new(Self {
            port,
            only,
            access: watch::channel(start.access).0,
            followed: Mutex::default(),
            exposed: api::Exposed::at(port),
            keeper: start.keeper,
            kernel,
            public,
            changed: watch::channel(0).0,
        })
    }

    /// This computer's interfaces: as followed, or as they are when nobody follows them.
    fn interfaces(&self) -> Vec<network::Interface> {
        match &*self.followed.lock().expect("followed") {
            Some(interfaces) => interfaces.borrow().clone(),
            None => network::list().unwrap_or_default(),
        }
    }

    /// What the kernel says of itself where it is announced, with the name its computer
    /// answers to now.
    fn said(&self) -> announce::Kernel {
        announce::Kernel {
            host: self.exposed.name(),
            ..self.kernel.clone()
        }
    }

    /// The addresses to serve now.
    fn wanted(&self) -> Vec<IpAddr> {
        match (self.only, *self.access.borrow()) {
            (Some(ip), _) => vec![ip],
            (None, true) => network::addresses(&self.interfaces()),
            (None, false) => Vec::new(),
        }
    }

    /// Listens at each of the addresses wanted now that can be listened at: those of the
    /// kernel's start, before anything else of it reaches the network.
    pub(super) async fn open(&self) -> Vec<(IpAddr, TcpListener)> {
        let mut open = Vec::new();
        for ip in self.wanted() {
            match TcpListener::bind(SocketAddr::new(ip, self.port)).await {
                Ok(listener) => open.push((ip, listener)),
                Err(error) => {
                    tracing::warn!(%ip, %error, "An address of this computer is not served yet")
                }
            }
        }
        self.exposed.serve(open.iter().map(|(ip, _)| *ip));
        open
    }

    /// The origins a person signs in from on the network: each address served, and the name.
    pub(super) fn origins(&self) -> Vec<String> {
        self.origins_of(&self.exposed.addresses(), self.exposed.name().as_deref())
    }

    /// The origins of these addresses and this name, at the kernel's port.
    fn origins_of(&self, addresses: &[IpAddr], name: Option<&str>) -> Vec<String> {
        let mut origins: Vec<String> = addresses
            .iter()
            .map(|ip| format!("http://{}", SocketAddr::new(*ip, self.port)))
            .collect();
        if let Some(name) = name {
            origins.push(format!("http://{name}:{}", self.port));
        }
        origins
    }

    /// Keeps the addresses served those wanted, until `stopped`: `open` are those already
    /// listened at. With each change LiveKit serves the same addresses, sign-in trusts them,
    /// the kernel is announced or not, and clients are told.
    pub(super) async fn run(
        self: Arc<Self>,
        app: App,
        open: Vec<(IpAddr, TcpListener)>,
        livekit: Arc<LiveKit>,
        auth: Option<Arc<api::Auth>>,
        mut stopped: watch::Receiver<bool>,
    ) {
        let listen = |ip: IpAddr, listener: TcpListener| {
            let (stop, mut stopping) = watch::channel(false);
            let app = app.clone();
            tracing::info!(address = %SocketAddr::new(ip, self.port), "Serving this computer's network");
            let task = tokio::spawn(async move {
                let served = axum::serve(listener, app)
                    .with_graceful_shutdown(async move {
                        let _ = stopping.wait_for(|stop| *stop).await;
                    })
                    .await;
                if let Err(error) = served {
                    tracing::warn!(%ip, %error, "An address of this computer stopped being served");
                }
            });
            Listening { stop, task }
        };
        let mut listening: HashMap<IpAddr, Listening> = open
            .into_iter()
            .map(|(ip, listener)| (ip, listen(ip, listener)))
            .collect();
        let mut served: Vec<IpAddr> = self.exposed.addresses();
        // Followed and announced only while the networks are served: a kernel for this
        // computer alone watches nothing and says nothing.
        let mut watch: Option<network::Watch> = None;
        let mut announce: Option<announce::Announce> = None;
        let mut announced = false;
        let mut access = self.access.subscribe();
        // An address just given to this computer may not take a listener yet: asked again,
        // each time later, while it is still wanted.
        let mut again: Option<Duration> = None;
        let mut shown = self.shown();
        // The origins sign-in was last told: those of the kernel's start.
        let mut trusted = self.origins();
        loop {
            let follow = self.only.is_none() && *self.access.borrow();
            if follow && watch.is_none() {
                match network::watch() {
                    Ok(following) => {
                        *self.followed.lock().expect("followed") =
                            Some(following.interfaces.clone());
                        watch = Some(following);
                    }
                    Err(error) => tracing::warn!(
                        error = format!("{error:#}"),
                        "This computer's networks cannot be followed"
                    ),
                }
            } else if !follow && watch.take().is_some() {
                *self.followed.lock().expect("followed") = None;
            }
            let wanted = self.wanted();
            listening.retain(|ip, listener| {
                let keep = wanted.contains(ip) && !listener.task.is_finished();
                if !keep {
                    listener.stop.send_replace(true);
                }
                keep
            });
            // A voice on the local network while there is one to be found on.
            if !wanted.is_empty() && announce.is_none() {
                announce = announce::Announce::new()
                    .inspect_err(|error| {
                        tracing::warn!(
                            error = format!("{error:#}"),
                            "The kernel cannot be announced on the local network"
                        )
                    })
                    .ok();
            }
            let name = match &announce {
                Some(voice) => voice.local_name(&self.kernel.computer, &wanted).await,
                None => None,
            };
            // Sign-in knows an address before anyone can reach the kernel at it: whoever
            // comes there the moment it opens is taken.
            let origins = self.origins_of(&wanted, name.as_deref());
            if origins != trusted {
                if let Some(auth) = &auth
                    && let Err(error) = auth.service.trust(&origins).await
                {
                    tracing::warn!(
                        error = format!("{error:#}"),
                        "Sign-in does not know this computer's addresses"
                    );
                }
                trusted = origins;
            }
            let mut missing = false;
            for ip in &wanted {
                if listening.contains_key(ip) {
                    continue;
                }
                match TcpListener::bind(SocketAddr::new(*ip, self.port)).await {
                    Ok(listener) => {
                        listening.insert(*ip, listen(*ip, listener));
                    }
                    Err(error) => {
                        missing = true;
                        tracing::debug!(%ip, %error, "An address of this computer is not served yet");
                    }
                }
            }
            again = missing.then(|| {
                (again.unwrap_or(Duration::from_millis(500)) * 2).min(Duration::from_secs(30))
            });
            let mut now: Vec<IpAddr> = listening.keys().copied().collect();
            now.sort_by_key(|ip| (ip.is_ipv6(), *ip));
            let renamed = name != self.exposed.name();
            if renamed {
                self.exposed.answer_to(name);
            }
            if now != served {
                self.exposed.serve(now.iter().copied());
                if let Err(error) = livekit.serve(&now).await {
                    tracing::warn!(
                        error = format!("{error:#}"),
                        "LiveKit does not serve this computer's addresses"
                    );
                }
                served = now;
            }
            // Announced last, once all of the kernel is there to be found, by the name who
            // keeps it follows through every change of its addresses.
            if let Some(voice) = &announce {
                let on = !served.is_empty();
                if on && (!announced || renamed) {
                    if let Err(error) = voice.up(&self.said()).await {
                        tracing::warn!(error = format!("{error:#}"), "The kernel is not announced");
                    }
                } else if !on && announced {
                    voice.down().await;
                }
                announced = on;
            }
            let now = self.shown();
            if now != shown {
                shown = now;
                self.changed.send_modify(|count| *count += 1);
            }
            let moved = async {
                match &mut watch {
                    Some(watch) => {
                        let _ = watch.interfaces.changed().await;
                        // Until they stay as they are for a moment.
                        while tokio::time::timeout(SETTLE, watch.interfaces.changed())
                            .await
                            .is_ok_and(|changed| changed.is_ok())
                        {}
                    }
                    None => std::future::pending().await,
                }
            };
            let later = async {
                match again {
                    Some(wait) => tokio::time::sleep(wait).await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                _ = access.changed() => {}
                () = moved => {}
                () = later => {}
                _ = stopped.wait_for(|stop| *stop) => break,
            }
        }
        if let Some(voice) = &announce {
            voice.down().await;
        }
        for listener in listening.into_values() {
            listener.stop.send_replace(true);
            let _ = listener.task.await;
        }
    }
}

impl network::Control for Serving {
    fn shown(&self) -> Shown {
        Shown {
            access: *self.access.borrow(),
            interfaces: self.interfaces(),
            name: self.exposed.name(),
            port: self.port,
            public_origin: self
                .public
                .as_ref()
                .map(|public| public.origin().to_owned()),
            public_livekit_url: self
                .public
                .as_ref()
                .and_then(|public| public.livekit_url().map(str::to_owned)),
            changeable: self.keeper.is_some(),
        }
    }

    fn changes(&self) -> watch::Receiver<u64> {
        self.changed.subscribe()
    }

    fn set_access(&self, on: bool) -> bool {
        let Some(keeper) = &self.keeper else {
            return false;
        };
        if self.access.send_replace(on) != on {
            keeper.keep(on);
        }
        true
    }

    fn restart(
        &self,
        port: u16,
        public_origin: Option<String>,
        public_livekit_url: Option<String>,
    ) -> bool {
        let Some(keeper) = &self.keeper else {
            return false;
        };
        keeper.restart(port, public_origin, public_livekit_url);
        true
    }
}
