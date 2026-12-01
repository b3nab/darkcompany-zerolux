//! Workspace windows and the tray share one native, receive-only LiveKit peer per signed-in
//! workspace. A webview never allocates ICE sockets to receive kernel notices.
use serde::Deserialize;
use std::path::PathBuf;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::ipc::Channel;
use tokio::sync::watch;
use zerolux::agent_link::{self, Notice};

// The credential is never logged or sent to another view. A new sign-in cannot inherit a room.
#[derive(Clone, PartialEq, Eq, Hash)]
pub(crate) struct Scope {
    pub(crate) endpoint: tauri::Url,
    pub(crate) credential: Option<String>,
}
pub(crate) type Sink = Channel<serde_json::Value>;
type View = (String, uuid::Uuid);
#[derive(Default)]
struct Group {
    views: HashMap<View, Sink>,
    live: bool,
    stop: Option<watch::Sender<bool>>,
}
#[derive(Clone)]
pub struct Rooms(Arc<Mutex<HashMap<Scope, Group>>>, PathBuf);

impl Rooms {
    #[cfg(test)]
    #[allow(dead_code)]
    pub(crate) fn is_empty(&self) -> bool {
        self.0.lock().unwrap().is_empty()
    }
    pub fn new(program: PathBuf) -> Self {
        Self(Default::default(), program)
    }
    pub(crate) fn attach(&self, scope: Scope, view: View, sink: Sink) {
        let mut rooms = self.0.lock().expect("notice rooms");
        let group = rooms.entry(scope.clone()).or_default();
        if group.live {
            let _ = sink.send(serde_json::json!({"type":"live"}));
        }
        group.views.insert(view, sink);
        // A room being closed still owns its peer. If another window arrived, the same
        // worker starts again *after* close completes, never on top of the previous peer.
        if group.stop.is_some() {
            return;
        }
        let (stop, mut stopped) = watch::channel(false);
        group.stop = Some(stop);
        let hub = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                while !*stopped.borrow() {
                    let ticket = async {
                        // A failed HTTP client must be retryable too; never leave this scope
                        // registered with a dead worker. No idle ticket socket while joined.
                        let client = reqwest::Client::builder()
                            .redirect(reqwest::redirect::Policy::none())
                            .timeout(Duration::from_secs(10))
                            .build()?;
                        let mut req = client.get(scope.endpoint.clone());
                        if let Some(token) = &scope.credential {
                            req = req.bearer_auth(token);
                        }
                        #[derive(Deserialize)]
                        struct Ticket {
                            url: String,
                            token: String,
                        }
                        req.send().await?.error_for_status()?.json::<Ticket>().await
                    };
                    let granted = tokio::select! { result = ticket => result, _ = stopped.wait_for(|s| *s) => break };
                    if let Ok(ticket) = granted {
                        let _ = agent_link::isolated::receive(
                            &hub.1,
                            ticket.url,
                            ticket.token,
                            |notice| hub.deliver(&scope, notice),
                            stopped.clone(),
                        )
                        .await;
                    }
                    hub.deliver(&scope, Notice::Offline);
                    tokio::select! { _ = tokio::time::sleep(Duration::from_secs(5)) => {}, _ = stopped.wait_for(|s| *s) => break }
                }
                let mut rooms = hub.0.lock().expect("notice rooms");
                let Some(group) = rooms.get_mut(&scope) else {
                    return;
                };
                if group.views.is_empty() {
                    rooms.remove(&scope);
                    return;
                }
                let (tx, rx) = watch::channel(false);
                group.stop = Some(tx);
                stopped = rx;
            }
        });
    }
    fn deliver(&self, scope: &Scope, notice: Notice) {
        let mut rooms = self.0.lock().expect("notice rooms");
        let Some(group) = rooms.get_mut(scope) else {
            return;
        };
        if group.stop.as_ref().is_some_and(|s| *s.borrow()) {
            return;
        }
        match notice {
            Notice::Live => group.live = true,
            Notice::Offline | Notice::Reconnecting => group.live = false,
            Notice::Packet(_) => {}
        }
        // Don't hold the registry while calling into a webview: another window may be
        // closing or mounting on the UI thread at the same time.
        let targets = group.views.clone();
        drop(rooms);
        let data = serde_json::json!(notice);
        for ((label, id), sink) in targets {
            if sink.send(data.clone()).is_err() {
                self.detach(&label, Some(id));
            }
        }
    }
    pub fn detach(&self, label: &str, id: Option<uuid::Uuid>) {
        for group in self.0.lock().expect("notice rooms").values_mut() {
            group
                .views
                .retain(|(window, key), _| window != label || id.is_some_and(|id| id != *key));
            group.stop_if_empty();
        }
    }
}
impl Group {
    fn stop_if_empty(&mut self) {
        if self.views.is_empty() {
            self.live = false;
            if let Some(stop) = &self.stop {
                stop.send_replace(true);
            }
        }
    }
}
