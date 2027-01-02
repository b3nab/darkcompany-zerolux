//! Meetings against a real `livekit-server`: no model, no harness, no audio. People enter
//! with the Rust SDK; agents are hired fixtures. Skipped when the server is not installed.
use std::{sync::Arc, time::Duration};

use base64::Engine;
use livekit::prelude::{Room, RoomEvent, RoomOptions};
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use uuid::Uuid;
use zerolux::{
    api,
    chat_runtime::ChatRuntime,
    harness::Harness,
    livekit::{LiveKit, LiveKitConfig, meeting_room},
    model::{HireChatSession, IssuedChatSession, SetOwnerName},
    store::Store,
};

use crate::{db, livekit_support::installed};

/// How long a meeting may take to end by itself once its people left: the kernel's 20 s,
/// and the time to see it.
const ENDS_WITHIN: Duration = Duration::from_secs(45);

pub(crate) struct Kernel {
    pub(crate) dir: tempfile::TempDir,
    _db: db::TestDatabase,
    pub(crate) store: Store,
    livekit: Arc<LiveKit>,
    runtime: Arc<ChatRuntime>,
    url: String,
    client: Client,
    server: tokio::task::JoinHandle<()>,
}

impl Kernel {
    pub(crate) async fn start() -> Option<Self> {
        if !installed() {
            eprintln!("livekit-server not installed: skipped");
            return None;
        }
        let dir = tempfile::tempdir().unwrap();
        let db = db::TestDatabase::new(dir.path().join("kernel.db")).await;
        let store = db.open().await;
        store
            .set_owner_name(SetOwnerName {
                name: "Owner".into(),
            })
            .await
            .unwrap();
        let livekit = Arc::new(
            LiveKit::start(LiveKitConfig {
                url: None,
                api_key: None,
                api_secret: None,
                data_dir: dir.path().join("livekit"),
            })
            .await
            .unwrap(),
        );
        let (runtime, url, server) = serve(&dir, &store, &livekit).await;
        Some(Self {
            dir,
            _db: db,
            store,
            livekit,
            runtime,
            url,
            client: Client::builder().no_proxy().build().unwrap(),
            server,
        })
    }

    /// The kernel stopped and started again on the same database and LiveKit.
    async fn restart(&mut self) {
        self.runtime.shutdown().await.unwrap();
        self.server.abort();
        let (runtime, url, server) = serve(&self.dir, &self.store, &self.livekit).await;
        (self.runtime, self.url, self.server) = (runtime, url, server);
    }

    pub(crate) async fn stop(self) {
        self.runtime.shutdown().await.unwrap();
        self.server.abort();
        self.livekit.shutdown().await.unwrap();
    }

    /// Without a token, a request is the owner's; with one, the agent session's.
    pub(crate) async fn call(
        &self,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let url = format!("{}/api{path}", self.url);
        let mut request = match &body {
            Some(body) => self.client.post(url).json(body),
            None => self.client.get(url),
        };
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }

    pub(crate) async fn post(&self, path: &str, body: Value) -> Value {
        let (status, value) = self.call(path, None, Some(body)).await;
        assert!(status.is_success(), "{path}: {status} {value}");
        value
    }

    pub(crate) async fn meetings(&self) -> Vec<Value> {
        let (status, value) = self.call("/meetings", None, None).await;
        assert!(status.is_success(), "{status} {value}");
        value["meetings"].as_array().unwrap().clone()
    }

    pub(crate) async fn start_meeting(&self, title: &str) -> Value {
        self.post("/meetings", json!({ "title": title })).await["meeting"].clone()
    }

    pub(crate) async fn owner(&self) -> String {
        self.store
            .chat_identity(None)
            .await
            .unwrap()
            .actor_id
            .unwrap()
    }

    pub(crate) async fn agent(&self, name: &str) -> IssuedChatSession {
        let owner = self.store.chat_identity(None).await.unwrap();
        self.store
            .hire_chat_session(
                &owner,
                HireChatSession {
                    name: name.into(),
                    actor_id: None,
                    harness: Harness::Codex,
                    native_session_id: Uuid::new_v4().to_string(),
                    title: format!("{name} session"),
                    workspace: self.dir.path().to_string_lossy().into_owned(),
                    native_locator: json!({ "fixture": true }),
                    resume: false,
                },
            )
            .await
            .unwrap()
    }

    fn room(&self, meeting: &Value) -> String {
        meeting_room(self.store.workspace_id(), meeting["id"].as_str().unwrap())
    }

    /// Waits until the live meeting `id` satisfies `wanted`, or it is no longer live (`None`).
    async fn until(&self, id: &str, wanted: impl Fn(Option<&Value>) -> bool, within: Duration) {
        let deadline = tokio::time::Instant::now() + within;
        loop {
            let meetings = self.meetings().await;
            let meeting = meetings.iter().find(|m| m["id"] == id);
            if wanted(meeting) {
                return;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "meeting {id} never reached the state wanted; last seen {meeting:?}"
            );
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }

    /// Waits until a room is closed. A meeting that ends by itself is ended first, and its
    /// room closes after its agents have left it: the two are not one moment.
    async fn closed(&self, room: &str, within: Duration) {
        let deadline = tokio::time::Instant::now() + within;
        while self.livekit.is_open(room).await.unwrap() {
            assert!(
                tokio::time::Instant::now() < deadline,
                "room {room} stayed open"
            );
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}

impl Drop for Kernel {
    fn drop(&mut self) {
        self.server.abort();
    }
}

async fn serve(
    dir: &tempfile::TempDir,
    store: &Store,
    livekit: &Arc<LiveKit>,
) -> (Arc<ChatRuntime>, String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let runtime = ChatRuntime::start(
        store.clone(),
        livekit.clone(),
        url.clone(),
        dir.path().join(Uuid::new_v4().to_string()).join("links"),
    )
    .await
    .unwrap();
    let app = api::router_with_runtime(store.clone(), dir.path().join("web"), runtime.clone());
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (runtime, url, server)
}

/// A person in the room through the SDK, as a client is.
pub(crate) async fn enter(
    ticket: &Value,
) -> (Room, tokio::sync::mpsc::UnboundedReceiver<RoomEvent>) {
    let mut options = RoomOptions::default();
    options.auto_subscribe = false;
    options.join_retries = 0;
    Room::connect(
        ticket["url"].as_str().unwrap(),
        ticket["token"].as_str().unwrap(),
        options,
    )
    .await
    .unwrap()
}

/// What a LiveKit token grants, read from its claims.
fn claims(token: &str) -> Value {
    let payload = token.split('.').nth(1).unwrap();
    serde_json::from_slice(
        &base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(payload)
            .unwrap(),
    )
    .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_meeting_starts_is_listed_and_lets_a_person_in_with_the_grants_of_a_meeting() {
    let Some(kernel) = Kernel::start().await else {
        return;
    };
    let owner = kernel.owner().await;
    let (status, health) = kernel.call("/health", None, None).await;
    assert!(status.is_success());
    assert!(
        health["capabilities"]
            .as_array()
            .unwrap()
            .contains(&json!("meetings-v1"))
    );
    // Started from a chat: the chat it came from, and its own conversation.
    let agent = kernel.agent("Aspen").await;
    let chat = kernel
        .post(
            "/conversations",
            json!({"kind": "group", "title": "General", "members": [{"actor_id": agent.actor.as_ref().unwrap().id}]}),
        )
        .await["conversation"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let meeting = kernel
        .post(
            "/meetings",
            json!({ "title": "Planning", "conversation_id": chat }),
        )
        .await["meeting"]
        .clone();
    let id = meeting["id"].as_str().unwrap().to_owned();
    assert_eq!(meeting["title"], "Planning");
    assert_eq!(meeting["conversation_id"], chat.as_str());
    assert_eq!(meeting["started_by"], owner.as_str());
    assert_eq!(meeting["ended_at"], Value::Null);
    let chat_id = meeting["chat_id"].as_str().unwrap().to_owned();
    assert_ne!(chat_id, chat);
    assert!(
        kernel
            .livekit
            .is_open(&kernel.room(&meeting))
            .await
            .unwrap()
    );

    // Its conversation is a meeting's, titled as it is, with the one who started it.
    let (_, conversations) = kernel.call("/conversations", None, None).await;
    let own = conversations["conversations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == chat_id.as_str())
        .unwrap()
        .clone();
    assert_eq!(own["kind"], "meeting");
    assert_eq!(own["title"], "Planning");
    assert_eq!(own["members"].as_array().unwrap().len(), 1);
    assert_eq!(own["members"][0]["actor_id"], owner.as_str());

    // Listed while live, the latest first.
    let later = kernel.start_meeting("Review").await;
    let listed: Vec<Value> = kernel
        .meetings()
        .await
        .iter()
        .map(|m| m["id"].clone())
        .collect();
    assert_eq!(listed, [later["id"].clone(), json!(id)]);

    // Only a person starts a meeting or enters one; an agent's session does neither.
    let token = Some(agent.token.as_str());
    let (status, _) = kernel
        .call("/meetings", token, Some(json!({ "title": "Agents" })))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = kernel
        .call(&format!("/meetings/{id}/join"), token, Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // A person's ticket: their own connection in the meeting's room, sharing only media.
    let ticket = kernel
        .post(&format!("/meetings/{id}/join"), json!({}))
        .await;
    let granted = claims(ticket["token"].as_str().unwrap());
    let (actor, connection) = granted["sub"].as_str().unwrap().split_once(':').unwrap();
    assert_eq!(actor, owner);
    Uuid::parse_str(connection).unwrap();
    let video = &granted["video"];
    assert_eq!(video["roomJoin"], true);
    assert_eq!(video["room"], kernel.room(&meeting).as_str());
    assert_eq!(video["canSubscribe"], true);
    assert_eq!(video["canPublish"], true);
    assert_eq!(
        video["canPublishSources"],
        json!(["microphone", "camera", "screen_share", "screen_share_audio"])
    );
    assert_eq!(video["canUpdateOwnMetadata"], true);
    assert_eq!(video["canPublishData"], false);
    assert_ne!(video["hidden"], true);
    let lasts = granted["exp"].as_i64().unwrap() - granted["nbf"].as_i64().unwrap();
    assert!(lasts <= 300, "a meeting's token lasts {lasts} s");
    // Another connection of the same person is another identity.
    let again = kernel
        .post(&format!("/meetings/{id}/join"), json!({}))
        .await;
    assert_ne!(
        claims(again["token"].as_str().unwrap())["sub"],
        granted["sub"]
    );

    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_person_in_the_room_is_a_participant_and_when_they_leave_the_meeting_ends_by_itself() {
    let Some(kernel) = Kernel::start().await else {
        return;
    };
    let owner = kernel.owner().await;

    // The people of the workspace hear of every change.
    let notices = Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
    let (stop_notices, stopped) = tokio::sync::watch::channel(false);
    let (live, mut subscribed) = tokio::sync::mpsc::unbounded_channel();
    let subscription = {
        let (livekit, owner, notices) = (kernel.livekit.clone(), owner.clone(), notices.clone());
        tokio::spawn(zerolux::agent_link::listen(
            move || {
                let ticket = livekit.client_token(&owner).map(|t| (t.url, t.token));
                async move { ticket }
            },
            move |notice| match notice {
                zerolux::agent_link::Notice::Packet(data) => {
                    notices
                        .lock()
                        .unwrap()
                        .push(serde_json::from_str(&data).unwrap());
                }
                zerolux::agent_link::Notice::Live => drop(live.send(())),
                _ => {}
            },
            stopped,
        ))
    };
    tokio::time::timeout(Duration::from_secs(15), subscribed.recv())
        .await
        .expect("subscribed");

    let meeting = kernel.start_meeting("Standup").await;
    let id = meeting["id"].as_str().unwrap().to_owned();
    let chat_id = meeting["chat_id"].as_str().unwrap().to_owned();
    let room = kernel.room(&meeting);
    let heard = |count: usize| {
        let notices = notices.clone();
        let id = id.clone();
        async move {
            for _ in 0..300 {
                let seen = notices
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|n| n["type"] == "meeting.changed" && n["meeting_id"] == id.as_str())
                    .count();
                if seen >= count {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            panic!("fewer than {count} meeting notices");
        }
    };

    // The person enters for real: the kernel sees them in the room, once per actor.
    let ticket = kernel
        .post(&format!("/meetings/{id}/join"), json!({}))
        .await;
    let (first, _first_events) = enter(&ticket).await;
    let ticket = kernel
        .post(&format!("/meetings/{id}/join"), json!({}))
        .await;
    let (second, _second_events) = enter(&ticket).await;
    kernel
        .until(
            &id,
            |m| m.is_some_and(|m| m["participants"] == json!([owner])),
            Duration::from_secs(30),
        )
        .await;
    // Its start and the person's entry.
    heard(2).await;
    // Entering made them a member of its conversation (they started it, so once).
    let (_, conversation) = kernel
        .call(&format!("/conversations/{chat_id}/messages"), None, None)
        .await;
    assert!(conversation["messages"].is_array());

    // Still there with one connection: the meeting goes on past the time without people.
    first.close().await.unwrap();
    tokio::time::sleep(Duration::from_secs(25)).await;
    kernel
        .until(
            &id,
            |m| m.is_some_and(|m| m["participants"] == json!([owner])),
            Duration::from_secs(5),
        )
        .await;

    // Gone: the meeting ends by itself, its room closes, its conversation stays.
    second.close().await.unwrap();
    kernel
        .until(
            &id,
            |m| m.is_some_and(|m| m["participants"] == json!([])),
            Duration::from_secs(30),
        )
        .await;
    let left = tokio::time::Instant::now();
    kernel.until(&id, |m| m.is_none(), ENDS_WITHIN).await;
    assert!(
        left.elapsed() >= Duration::from_secs(15),
        "ended {:?} after the last person left",
        left.elapsed()
    );
    kernel.closed(&room, Duration::from_secs(10)).await;
    let (status, page) = kernel
        .call(&format!("/conversations/{chat_id}/messages"), None, None)
        .await;
    assert!(status.is_success(), "{status} {page}");
    let message = kernel
        .post(
            &format!("/conversations/{chat_id}/messages"),
            json!({ "id": Uuid::new_v4(), "text": "Notes after the call" }),
        )
        .await;
    assert_eq!(message["conversation_id"], chat_id.as_str());

    // An ended meeting lets no one in.
    let (status, _) = kernel
        .call(&format!("/meetings/{id}/join"), None, Some(json!({})))
        .await;
    assert!(status.is_client_error(), "{status}");
    // Start, entry, leaving and end were all told.
    heard(4).await;

    stop_notices.send(true).unwrap();
    subscription.await.unwrap();
    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_invited_agent_is_in_the_meetings_conversation_with_its_session() {
    let Some(kernel) = Kernel::start().await else {
        return;
    };
    let meeting = kernel.start_meeting("Design").await;
    let id = meeting["id"].as_str().unwrap().to_owned();
    let chat_id = meeting["chat_id"].as_str().unwrap().to_owned();
    let agent = kernel.agent("Birch").await;
    let actor = agent.actor.as_ref().unwrap().id.clone();

    let invited = kernel
        .post(
            &format!("/meetings/{id}/invite"),
            json!({ "actor_id": actor }),
        )
        .await["meeting"]
        .clone();
    assert_eq!(invited["invited"], json!([actor]));
    // Invited again, nothing changes.
    let again = kernel
        .post(
            &format!("/meetings/{id}/invite"),
            json!({ "actor_id": actor }),
        )
        .await["meeting"]
        .clone();
    assert_eq!(again["invited"], json!([actor]));
    assert_eq!(kernel.meetings().await[0]["invited"], json!([actor]));

    // A member of its conversation with the session a chat message reaches.
    let (_, conversations) = kernel.call("/conversations", None, None).await;
    let own = conversations["conversations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == chat_id.as_str())
        .unwrap()
        .clone();
    let member = own["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["actor_id"] == actor.as_str())
        .unwrap()
        .clone();
    assert_eq!(member["session_id"], agent.session.id.as_str());
    // What is said in the meeting reaches it there, and it answers there with its session.
    let said = kernel
        .post(
            &format!("/conversations/{chat_id}/messages"),
            json!({ "id": Uuid::new_v4(), "text": "What do you think?" }),
        )
        .await;
    let deliveries = said["deliveries"].as_array().unwrap();
    assert_eq!(deliveries.len(), 1);
    assert_eq!(deliveries[0]["actor_id"], actor.as_str());
    assert_eq!(deliveries[0]["session_id"], agent.session.id.as_str());
    let (status, _) = kernel
        .call(
            &format!("/conversations/{chat_id}/messages"),
            Some(&agent.token),
            Some(json!({ "id": Uuid::new_v4(), "text": "It reads well" })),
        )
        .await;
    assert!(status.is_success(), "{status}");

    // A person is awaited until they come, and not again once they leave.
    let person = kernel.owner().await;
    let awaited = kernel
        .post(
            &format!("/meetings/{id}/invite"),
            json!({ "actor_id": person }),
        )
        .await;
    assert_eq!(awaited["meeting"]["invited"], json!([actor, person]));
    kernel
        .post(&format!("/meetings/{id}/join"), json!({}))
        .await;
    assert_eq!(kernel.meetings().await[0]["invited"], json!([actor]));
    let (status, _) = kernel
        .call(
            &format!("/meetings/{id}/invite"),
            None,
            Some(json!({ "actor_id": "nobody" })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // Only a person brings anyone in.
    let (status, _) = kernel
        .call(
            &format!("/meetings/{id}/invite"),
            Some(&agent.token),
            Some(json!({ "actor_id": actor })),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn ending_a_meeting_closes_its_room_and_keeps_its_conversation() {
    let Some(kernel) = Kernel::start().await else {
        return;
    };
    let meeting = kernel.start_meeting("Retro").await;
    let id = meeting["id"].as_str().unwrap().to_owned();
    let chat_id = meeting["chat_id"].as_str().unwrap().to_owned();
    let room = kernel.room(&meeting);
    let ticket = kernel
        .post(&format!("/meetings/{id}/join"), json!({}))
        .await;
    let (inside, mut events) = enter(&ticket).await;

    // An agent's session cannot end it.
    let agent = kernel.agent("Cedar").await;
    let (status, _) = kernel
        .call(
            &format!("/meetings/{id}/end"),
            Some(&agent.token),
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let ended = kernel.post(&format!("/meetings/{id}/end"), json!({})).await["meeting"].clone();
    assert!(ended["ended_at"].as_i64().is_some());
    assert_eq!(ended["chat_id"], chat_id.as_str());
    assert!(kernel.meetings().await.is_empty());
    assert!(!kernel.livekit.is_open(&room).await.unwrap());
    // Whoever was inside is out.
    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            match events.recv().await {
                Some(RoomEvent::Disconnected { .. }) | None => return,
                Some(_) => {}
            }
        }
    })
    .await
    .expect("the person was disconnected");
    let _ = inside.close().await;
    // Ending it again changes nothing.
    let again = kernel.post(&format!("/meetings/{id}/end"), json!({})).await["meeting"].clone();
    assert_eq!(again["ended_at"], ended["ended_at"]);
    let (status, _) = kernel
        .call(&format!("/meetings/{id}/join"), None, Some(json!({})))
        .await;
    assert!(status.is_client_error(), "{status}");
    let (status, _) = kernel
        .call(&format!("/conversations/{chat_id}/messages"), None, None)
        .await;
    assert!(status.is_success());

    kernel.stop().await;
}

/// The room a person's way in leads to.
fn room_of(ticket: &Value) -> String {
    claims(ticket["token"].as_str().unwrap())["video"]["room"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[tokio::test(flavor = "multi_thread")]
async fn called_again_a_meeting_goes_on_with_its_conversation_and_its_agents_also_after_a_restart()
{
    let Some(mut kernel) = Kernel::start().await else {
        return;
    };
    let owner = kernel.owner().await;
    let meeting = kernel.start_meeting("Weekly").await;
    let id = meeting["id"].as_str().unwrap().to_owned();
    let chat = meeting["chat_id"].as_str().unwrap().to_owned();
    let agent = kernel.agent("Birch").await;
    let actor = agent.actor.as_ref().unwrap().id.clone();
    for invited in [&actor, &owner] {
        kernel
            .post(
                &format!("/meetings/{id}/invite"),
                json!({ "actor_id": invited }),
            )
            .await;
    }
    kernel
        .post(
            &format!("/conversations/{chat}/messages"),
            json!({ "id": Uuid::new_v4(), "text": "Until next week" }),
        )
        .await;
    let call = async |kernel: &Kernel| -> Value {
        kernel
            .post("/meetings", json!({ "conversation_id": chat }))
            .await["meeting"]
            .clone()
    };
    // Live, it is the one there is.
    assert_eq!(call(&kernel).await["started_at"], meeting["started_at"]);
    kernel.post(&format!("/meetings/{id}/end"), json!({})).await;

    let again = call(&kernel).await;
    assert_eq!(again["id"], id.as_str());
    assert_eq!(again["chat_id"], chat.as_str());
    assert_eq!(again["ended_at"], Value::Null);
    // Its agents come back; a person who never came is not waited for.
    assert_eq!(again["invited"], json!([actor]));
    assert_eq!(kernel.meetings().await.len(), 1);
    let ticket = kernel
        .post(&format!("/meetings/{id}/join"), json!({}))
        .await;
    // The room it was in closes, and the kernel is in the one it is in now.
    let room = room_of(&ticket);
    assert_ne!(room, kernel.room(&meeting));
    kernel
        .closed(&kernel.room(&meeting), Duration::from_secs(10))
        .await;
    let (inside, _events) = enter(&ticket).await;
    kernel
        .until(
            &id,
            // Who called is there, and its agent's voice too.
            |m| {
                m.and_then(|m| m["participants"].as_array())
                    .is_some_and(|there| {
                        [&owner, &actor]
                            .iter()
                            .all(|one| there.contains(&json!(one)))
                    })
            },
            Duration::from_secs(30),
        )
        .await;
    let (_, said) = kernel
        .call(&format!("/conversations/{chat}/messages"), None, None)
        .await;
    assert_eq!(said["messages"][0]["text"], "Until next week");

    // Left, it ends by itself, and after the kernel started again one goes back to it.
    inside.close().await.unwrap();
    kernel.restart().await;
    kernel
        .until(&id, |m| m.is_none(), Duration::from_secs(30))
        .await;
    kernel.closed(&room, Duration::from_secs(10)).await;
    let back = call(&kernel).await;
    assert_eq!(back["id"], id.as_str());
    assert_eq!(back["chat_id"], chat.as_str());
    assert_eq!(back["invited"], json!([actor]));

    // An agent's session calls nobody.
    let (status, _) = kernel
        .call(
            "/meetings",
            Some(&agent.token),
            Some(json!({ "conversation_id": chat })),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn called_from_a_chat_its_agents_come_and_the_next_time_it_is_the_same_meeting() {
    let Some(kernel) = Kernel::start().await else {
        return;
    };
    let agent = kernel.agent("Cedar").await;
    let actor = agent.actor.as_ref().unwrap().id.clone();
    let chat = kernel
        .post(
            "/conversations",
            json!({"kind":"group","title":"Launch","members":[
                {"actor_id":actor,"session_id":agent.session.id}]}),
        )
        .await["conversation"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let call = async || {
        kernel
            .post("/meetings", json!({ "conversation_id": chat }))
            .await["meeting"]
            .clone()
    };
    // Called twice at once, it is one meeting.
    let (one, other) = tokio::join!(call(), call());
    assert_eq!(one["id"], other["id"]);
    assert_eq!(one["title"], "Launch");
    assert_eq!(one["conversation_id"], chat.as_str());
    assert_ne!(one["chat_id"], chat.as_str());
    assert_eq!(one["invited"], json!([actor]));
    // What is said there reaches its agent with the session it has in the chat.
    let said = kernel
        .post(
            &format!(
                "/conversations/{}/messages",
                one["chat_id"].as_str().unwrap()
            ),
            json!({ "id": Uuid::new_v4(), "text": "Are you there?" }),
        )
        .await;
    assert_eq!(
        said["deliveries"][0]["session_id"],
        agent.session.id.as_str()
    );

    let id = one["id"].as_str().unwrap();
    kernel.post(&format!("/meetings/{id}/end"), json!({})).await;
    let again = call().await;
    assert_eq!(again["id"], one["id"]);
    assert_eq!(again["chat_id"], one["chat_id"]);
    // One of its own, with a name, stands apart.
    let apart = kernel
        .post(
            "/meetings",
            json!({ "title": "Apart", "conversation_id": chat }),
        )
        .await["meeting"]
        .clone();
    assert_ne!(apart["id"], one["id"]);
    assert_eq!(apart["invited"], json!([]));
    let (status, _) = kernel.call("/meetings", None, Some(json!({}))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_restarted_kernel_ends_the_meetings_nobody_is_in_and_goes_back_into_the_others() {
    let Some(mut kernel) = Kernel::start().await else {
        return;
    };
    let owner = kernel.owner().await;
    let empty = kernel.start_meeting("Empty").await;
    let occupied = kernel.start_meeting("Occupied").await;
    let occupied_id = occupied["id"].as_str().unwrap().to_owned();
    let ticket = kernel
        .post(&format!("/meetings/{occupied_id}/join"), json!({}))
        .await;
    let (inside, _events) = enter(&ticket).await;
    kernel
        .until(
            &occupied_id,
            |m| m.is_some_and(|m| m["participants"] == json!([owner])),
            Duration::from_secs(30),
        )
        .await;

    // Down and up again well before the time without people runs out.
    kernel.restart().await;
    let restarted = tokio::time::Instant::now();
    kernel
        .until(
            empty["id"].as_str().unwrap(),
            |m| m.is_none(),
            Duration::from_secs(10),
        )
        .await;
    assert!(restarted.elapsed() < Duration::from_secs(15));
    kernel
        .closed(&kernel.room(&empty), Duration::from_secs(10))
        .await;
    // The person is still in the other one, and the kernel follows them there again.
    kernel
        .until(
            &occupied_id,
            |m| m.is_some_and(|m| m["participants"] == json!([owner])),
            Duration::from_secs(30),
        )
        .await;

    inside.close().await.unwrap();
    kernel.stop().await;
}
