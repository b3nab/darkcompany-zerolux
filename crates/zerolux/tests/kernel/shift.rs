//! The Shift: each session's states, kept once as the kernel sees them change, within the run
//! that saw them; read as each actor's lane by whoever may read the sessions.

use std::time::Duration;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::json;
use uuid::Uuid;
use zerolux::{entity::session_states, harness::Harness, model::*, shift::Segment, store::Store};

use crate::db::TestDatabase;

struct Fixture {
    dir: tempfile::TempDir,
    _db: TestDatabase,
    store: Store,
    owner: ChatIdentity,
    /// When the kernel had started.
    begun: i64,
}

impl Fixture {
    async fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let db = TestDatabase::new(dir.path().join("shift.db")).await;
        let store = db.open().await;
        store
            .set_owner_name(SetOwnerName {
                name: "Owner fixture".into(),
            })
            .await
            .unwrap();
        let owner = store.chat_identity(None).await.unwrap();
        store.start_run().await.unwrap();
        Self {
            dir,
            _db: db,
            store,
            owner,
            begun: zerolux::store::now_ms(),
        }
    }

    /// A session linked for an agent, new or `actor`.
    async fn hire(&self, name: &str, actor: Option<String>) -> (IssuedChatSession, ChatIdentity) {
        later().await;
        let issued = self
            .store
            .hire_chat_session(
                &self.owner,
                HireChatSession {
                    name: name.into(),
                    actor_id: actor,
                    harness: Harness::Pi,
                    native_session_id: Uuid::new_v4().to_string(),
                    title: format!("{name} session"),
                    workspace: self.dir.path().to_string_lossy().into_owned(),
                    native_locator: json!({}),
                    resume: false,
                },
            )
            .await
            .unwrap();
        let identity = self.store.chat_identity(Some(&issued.token)).await.unwrap();
        later().await;
        self.connected(&identity, &issued.session.id).await;
        (issued, identity)
    }

    async fn connected(&self, agent: &ChatIdentity, session: &str) {
        self.store
            .set_chat_session_status(
                agent,
                session,
                ChatSessionStatus {
                    status: "connected".into(),
                    reason: None,
                },
            )
            .await
            .unwrap();
    }

    async fn activity(&self, agent: &ChatIdentity, session: &str, activity: &str) {
        later().await;
        self.store
            .set_chat_session_activity(agent, session, Some(activity.into()), None)
            .await
            .unwrap();
    }

    async fn ask(&self, agent: &ChatIdentity) -> String {
        later().await;
        self.store
            .create_chat_approval(
                agent,
                CreateChatApproval {
                    id: Uuid::new_v4().to_string(),
                    delivery_id: None,
                    native_request_id: Uuid::new_v4().to_string(),
                    kind: "permission".into(),
                    summary: "Fixture permission".into(),
                    details: json!({}),
                },
            )
            .await
            .unwrap()
            .id
    }

    async fn allow(&self, approval: &str) {
        later().await;
        self.store
            .decide_chat_approval(
                &self.owner,
                approval,
                ApprovalDecision {
                    decision: "allow".into(),
                    scope: None,
                    reason: None,
                },
            )
            .await
            .unwrap();
    }

    /// The states the session was seen in, in order, with when.
    async fn states(&self, session: &str) -> Vec<(String, i64)> {
        session_states::Entity::find()
            .filter(session_states::Column::SessionId.eq(session))
            .order_by_asc(session_states::Column::At)
            .all(self.store.db())
            .await
            .unwrap()
            .into_iter()
            .map(|state| (state.state, state.at))
            .collect()
    }

    /// An actor's lane since the kernel started, as `who` reads it.
    async fn lane(&self, who: &ChatIdentity, actor: &str) -> Vec<Segment> {
        later().await;
        self.store
            .shift(who, self.begun, zerolux::store::now_ms() + 60_000)
            .await
            .unwrap()
            .lanes
            .remove(actor)
            .unwrap()
    }
}

/// Time passes: what follows happens later.
async fn later() {
    tokio::time::sleep(Duration::from_millis(5)).await;
}

fn kinds(lane: &[Segment]) -> Vec<&str> {
    lane.iter().map(|segment| segment.kind).collect()
}

fn at(states: &[(String, i64)], state: &str, nth: usize) -> i64 {
    states
        .iter()
        .filter(|(seen, _)| seen == state)
        .nth(nth)
        .unwrap()
        .1
}

#[tokio::test]
async fn each_change_of_a_session_is_kept_once_and_told_once() {
    let f = Fixture::new().await;
    let (issued, agent) = f.hire("aspen", None).await;
    let id = &issued.session.id;
    // Said again, the same state is not a change.
    f.connected(&agent, id).await;
    f.activity(&agent, id, "working").await;
    f.activity(&agent, id, "working").await;
    // A change of something else is told, and is not a change of state.
    f.store
        .change_session(
            &f.owner,
            id,
            SessionChange {
                title: Some("Renamed".into()),
                ..SessionChange::default()
            },
        )
        .await
        .unwrap();
    let approval = f.ask(&agent).await;
    f.allow(&approval).await;
    f.activity(&agent, id, "idle").await;
    f.store.stop_chat_session(&f.owner, id).await.unwrap();
    let states = f.states(id).await;
    assert_eq!(
        states
            .iter()
            .map(|(state, _)| state.as_str())
            .collect::<Vec<_>>(),
        ["unknown", "working", "asks", "working", "idle", "stopped"]
    );
    assert!(states.windows(2).all(|pair| pair[0].1 < pair[1].1));
    // Whoever reads the session hears of each one, once.
    let told: Vec<_> = f
        .store
        .pending_chat_events(1000)
        .await
        .unwrap()
        .into_iter()
        .filter(|event| event.payload["type"] == "shift.changed")
        .collect();
    assert_eq!(told.len(), states.len());
    assert!(told.iter().all(|event| {
        event.payload["session_id"] == id.as_str()
            && event.actor_ids.contains(f.owner.actor_id.as_ref().unwrap())
    }));
}

#[tokio::test]
async fn an_agent_at_work_in_two_sessions_works_once_and_waits_while_one_asks() {
    let f = Fixture::new().await;
    let (first, one) = f.hire("aspen", None).await;
    let actor = first.actor.clone().unwrap().id;
    let (second, two) = f.hire("aspen", Some(actor.clone())).await;
    let (a, b) = (&first.session.id, &second.session.id);
    f.activity(&one, a, "working").await;
    f.activity(&two, b, "working").await;
    let approval = f.ask(&two).await;
    f.allow(&approval).await;
    f.activity(&one, a, "idle").await;
    f.activity(&two, b, "idle").await;
    let lane = f.lane(&f.owner, &actor).await;
    let (sa, sb) = (f.states(a).await, f.states(b).await);
    let segment = |kind: &str| lane.iter().find(|s| s.kind == kind).unwrap().clone();
    // Not observed until either says what it does; from the first session's start of work to
    // the other's ask, then on until the last ends.
    assert_eq!(
        kinds(&lane),
        ["unobserved", "working", "asks", "working", "idle"]
    );
    assert_eq!(segment("working").from, at(&sa, "working", 0));
    assert_eq!(segment("working").to, Some(at(&sb, "asks", 0)));
    assert_eq!(segment("asks").to, Some(at(&sb, "working", 1)));
    assert_eq!(lane[3].to, Some(at(&sb, "idle", 0)));
    assert_eq!(lane[4].to, None);
    // One lane, no two stretches at once.
    assert!(lane.windows(2).all(|pair| pair[0].to == Some(pair[1].from)));
}

#[tokio::test]
async fn each_session_and_chat_has_a_line_for_whoever_reads_it() {
    let f = Fixture::new().await;
    let (issued, agent) = f.hire("aspen", None).await;
    let id = &issued.session.id;
    f.activity(&agent, id, "working").await;
    let approval = f.ask(&agent).await;
    let chat = f
        .store
        .create_conversation(
            &f.owner,
            CreateConversation {
                kind: "dm".into(),
                title: "Aspen".into(),
                members: vec![ConversationMemberInput {
                    actor_id: issued.actor.clone().unwrap().id,
                    session_id: Some(id.clone()),
                }],
            },
        )
        .await
        .unwrap();
    let said = f
        .store
        .send_chat_message(
            &f.owner,
            &chat.id,
            SendChatMessage {
                id: Uuid::new_v4().to_string(),
                text: "How is it going?".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    later().await;
    let (store, begun) = (&f.store, f.begun);
    let lines = |who: ChatIdentity| async move {
        store
            .shift(&who, begun - 60_000, zerolux::store::now_ms() + 60_000)
            .await
            .unwrap()
            .lines
    };
    let mine = lines(f.owner.clone()).await;
    let line: Vec<_> = mine.sessions[id].iter().map(|s| (s.kind, s.to)).collect();
    let states = f.states(id).await;
    assert_eq!(
        line,
        [("working", Some(at(&states, "asks", 0))), ("asks", None)]
    );
    assert_eq!(
        mine.chats[&chat.id],
        [said.message.created_at / 60_000 * 60_000]
    );
    // Someone who reads neither sees neither.
    let (_, token) = f.store.create_invite(&f.owner).await.unwrap();
    let ada = f.store.join(&token, "subject-a", "Ada").await.unwrap();
    let hers = lines(ChatIdentity::person(&ada.id)).await;
    assert!(hers.sessions.is_empty() && hers.chats.is_empty());
    f.allow(&approval).await;
}

#[tokio::test]
async fn a_kernel_that_stopped_leaves_a_gap_and_not_work_it_did_not_see() {
    let f = Fixture::new().await;
    let (issued, agent) = f.hire("aspen", None).await;
    let actor = issued.actor.clone().unwrap().id;
    let id = &issued.session.id;
    f.activity(&agent, id, "working").await;
    // It last says it runs, then stops without saying more.
    later().await;
    f.store.beat().await.unwrap();
    let stopped = zerolux::store::now_ms();
    later().await;
    later().await;
    // The next start: a new run, and the session is to be linked again.
    f.store.start_run().await.unwrap();
    f.store.recover_sessions().await.unwrap();
    let lane = f.lane(&f.owner, &actor).await;
    assert_eq!(
        kinds(&lane),
        ["unobserved", "working", "unobserved", "failed"]
    );
    let gap = &lane[2];
    assert!(lane[1].to.unwrap() <= stopped);
    assert_eq!(lane[1].to, Some(gap.from));
    assert!(gap.to.unwrap() > stopped);
    assert_eq!(lane[3].from, gap.to.unwrap());
    // Why it failed, as its session says.
    let session = f.store.chat_session(&f.owner, id).await.unwrap();
    assert!(session.attention_reason.is_some());
    assert_eq!(lane[3].reason, session.attention_reason);
    // Someone with no session at all: nothing known of them either while no kernel ran.
    let owner = f.lane(&f.owner, f.owner.actor_id.as_ref().unwrap()).await;
    assert_eq!(kinds(&owner), ["unobserved"]);
    assert_eq!(owner[0].from, gap.from);
    assert!(owner[0].to.unwrap() > stopped && owner[0].to <= gap.to);
}

#[tokio::test]
async fn the_shift_of_a_session_is_read_by_who_may_read_the_session() {
    let f = Fixture::new().await;
    let (issued, agent) = f.hire("aspen", None).await;
    let actor = issued.actor.clone().unwrap().id;
    let id = &issued.session.id;
    f.activity(&agent, id, "working").await;
    let (_, token) = f.store.create_invite(&f.owner).await.unwrap();
    let ada = f.store.join(&token, "subject-a", "Ada").await.unwrap();
    let ada = ChatIdentity::person(&ada.id);
    // The owner's session is private: nothing of it reaches Ada's lanes, nor its notices.
    assert!(f.lane(&ada, &actor).await.is_empty());
    assert!(
        f.store
            .pending_chat_events(1000)
            .await
            .unwrap()
            .iter()
            .filter(|event| event.payload["type"] == "shift.changed")
            .all(|event| !event.actor_ids.contains(ada.actor_id.as_ref().unwrap()))
    );
    // Shared with the workspace, it is hers to read too.
    f.store
        .change_session(
            &f.owner,
            id,
            SessionChange {
                shared: Some(Some("read".into())),
                ..SessionChange::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        kinds(&f.lane(&ada, &actor).await),
        ["unobserved", "working"]
    );
    // An agent's session reads its own, not another agent's.
    let (other, birch) = f.hire("birch", None).await;
    let other_actor = other.actor.clone().unwrap().id;
    assert!(f.lane(&birch, &actor).await.is_empty());
    assert_eq!(kinds(&f.lane(&birch, &other_actor).await), ["unobserved"]);
}

#[tokio::test]
async fn a_kernel_on_a_database_without_the_shift_still_serves_it() {
    use sea_orm::{ConnectionTrait, Statement};
    use zerolux::{
        chat_runtime::ChatRuntime,
        livekit::{LiveKit, LiveKitConfig},
    };
    let dir = tempfile::tempdir().unwrap();
    let db = TestDatabase::new(dir.path().join("before.db")).await;
    let store = db.open().await;
    store
        .set_owner_name(SetOwnerName {
            name: "Owner fixture".into(),
        })
        .await
        .unwrap();
    let owner = store.chat_identity(None).await.unwrap();
    // As a database the version before made, and not aligned yet: no runs, no states.
    for table in ["session_states", "kernel_runs"] {
        let connection = store.db();
        connection
            .execute_raw(Statement::from_string(
                connection.get_database_backend(),
                format!("DROP TABLE {table}"),
            ))
            .await
            .unwrap();
    }
    let livekit = std::sync::Arc::new(
        LiveKit::start(LiveKitConfig {
            url: Some("http://127.0.0.1:9".into()),
            api_key: Some("fixture".into()),
            api_secret: Some("fixture-not-a-secret".into()),
            data_dir: dir.path().join("livekit"),
        })
        .await
        .unwrap(),
    );
    let runtime = ChatRuntime::start(
        store.clone(),
        livekit,
        "http://127.0.0.1:9".into(),
        dir.path().join("links"),
    )
    .await
    .unwrap();
    // Its sessions link and change as ever, with no history kept.
    let issued = store
        .hire_chat_session(
            &owner,
            HireChatSession {
                name: "aspen".into(),
                actor_id: None,
                harness: Harness::Pi,
                native_session_id: Uuid::new_v4().to_string(),
                title: "aspen session".into(),
                workspace: dir.path().to_string_lossy().into_owned(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap();
    let agent = store.chat_identity(Some(&issued.token)).await.unwrap();
    store
        .set_chat_session_activity(&agent, &issued.session.id, Some("working".into()), None)
        .await
        .unwrap();
    runtime.shutdown().await.unwrap();
}
