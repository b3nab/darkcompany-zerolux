use sea_orm::{ConnectionTrait, DatabaseBackend, EntityTrait, Statement};
use serde_json::json;
use uuid::Uuid;
use zerolux::{chat::Access, entity, harness::Harness, model::*, store::Error};

use crate::db;
use db::TestDatabase;

struct Fixture {
    dir: tempfile::TempDir,
    db: TestDatabase,
    store: zerolux::store::Store,
    owner: ChatIdentity,
}

impl Fixture {
    async fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let db = TestDatabase::new(dir.path().join("chat.db")).await;
        let store = db.open().await;
        store
            .set_owner_name(SetOwnerName {
                name: "Owner fixture".into(),
            })
            .await
            .unwrap();
        let owner = store.chat_identity(None).await.unwrap();
        Self {
            dir,
            db,
            store,
            owner,
        }
    }

    async fn hire(&self, name: &str, actor: Option<String>) -> (IssuedChatSession, ChatIdentity) {
        let issued = self
            .store
            .hire_chat_session(
                &self.owner,
                HireChatSession {
                    name: name.into(),
                    actor_id: actor,
                    harness: Harness::ClaudeCode,
                    native_session_id: Uuid::new_v4().to_string(),
                    title: format!("{name} session"),
                    workspace: self.dir.path().to_string_lossy().into_owned(),
                    native_locator: json!({"fixture":"private locator, never published"}),
                    resume: false,
                },
            )
            .await
            .unwrap();
        let identity = self.store.chat_identity(Some(&issued.token)).await.unwrap();
        self.store
            .set_chat_session_status(
                &identity,
                &issued.session.id,
                ChatSessionStatus {
                    status: "connected".into(),
                    reason: None,
                },
            )
            .await
            .unwrap();
        (issued, identity)
    }

    async fn room(&self, agents: &[&IssuedChatSession]) -> Conversation {
        self.store
            .create_conversation(
                &self.owner,
                CreateConversation {
                    kind: if agents.len() == 1 { "dm" } else { "group" }.into(),
                    title: "Chat fixture".into(),
                    members: agents
                        .iter()
                        .map(|a| ConversationMemberInput {
                            actor_id: a.actor.as_ref().unwrap().id.clone(),
                            session_id: Some(a.session.id.clone()),
                        })
                        .collect(),
                },
            )
            .await
            .unwrap()
    }

    /// Runs `sql` directly, as a fixture fault or inspection; placeholders are `$N`.
    async fn exec(&self, sql: &str, values: Vec<sea_orm::Value>) {
        let db = self.store.db();
        db.execute_raw(Statement::from_sql_and_values(
            db.get_database_backend(),
            sql,
            values,
        ))
        .await
        .unwrap();
    }

    async fn scalar<T: sea_orm::TryGetable>(&self, sql: &str) -> T {
        let db = self.store.db();
        db.query_one_raw(Statement::from_string(db.get_database_backend(), sql))
            .await
            .unwrap()
            .unwrap()
            .try_get_by_index(0)
            .unwrap()
    }

    async fn clear_outbox(&self) {
        for event in self.store.pending_chat_events(1000).await.unwrap() {
            self.store
                .mark_chat_event_published(&event.event_id)
                .await
                .unwrap();
        }
    }
}

fn delivery_for<'a>(message: &'a ChatMessage, agent: &IssuedChatSession) -> &'a ChatDelivery {
    message
        .deliveries
        .iter()
        .find(|d| d.actor_id == agent.actor.as_ref().unwrap().id)
        .unwrap()
}

fn message(text: &str) -> SendChatMessage {
    SendChatMessage {
        id: Uuid::new_v4().to_string(),
        text: text.into(),
        reply_to_delivery_id: None,
    }
}

fn receipt(status: &str) -> DeliveryReceipt {
    DeliveryReceipt {
        status: status.into(),
        native_request_id: None,
        reason: None,
    }
}

#[tokio::test]
async fn identities_are_scoped_tokens_are_not_exposed_and_stop_revokes_cached_identity() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    assert_ne!(aspen.session.id, birch.session.id);
    assert_eq!(aspen.session.workspace, birch.session.workspace);
    assert_eq!(aspen.session.harness, birch.session.harness);
    assert!(matches!(
        f.store.chat_identity(Some("invalid")).await,
        Err(Error::Unauthorized)
    ));
    let sessions = f.store.sessions(&aspen_id).await.unwrap();
    assert_eq!(sessions.len(), 1);
    let public = serde_json::to_string(&sessions).unwrap();
    assert!(!public.contains(&aspen.token));
    assert!(!public.contains("private locator"));
    assert!(!public.contains("token_hash"));
    assert!(matches!(
        f.store
            .chat_session_locator(&birch_id, &aspen.session.id)
            .await,
        Err(Error::Forbidden)
    ));
    assert!(
        f.store
            .chat_session_locator(&aspen_id, &aspen.session.id)
            .await
            .unwrap()
            .is_object()
    );
    let stored = entity::sessions::Entity::find_by_id(f.store.key(&aspen.session.id))
        .one(f.store.db())
        .await
        .unwrap()
        .unwrap()
        .token_hash;
    assert_eq!(stored.len(), 64);
    assert_ne!(stored, aspen.token);
    assert!(matches!(
        f.store
            .stop_chat_session(&birch_id, &aspen.session.id)
            .await,
        Err(Error::Forbidden)
    ));
    f.store
        .stop_chat_session(&f.owner, &aspen.session.id)
        .await
        .unwrap();
    f.store
        .stop_chat_session(&f.owner, &aspen.session.id)
        .await
        .unwrap();
    assert!(matches!(
        f.store.chat_identity(Some(&aspen.token)).await,
        Err(Error::Unauthorized)
    ));
    assert!(matches!(
        f.store.chat_inbox(&aspen_id).await,
        Err(Error::Unauthorized)
    ));
    assert!(matches!(
        f.store
            .set_chat_session_status(
                &f.owner,
                &aspen.session.id,
                ChatSessionStatus {
                    status: "connected".into(),
                    reason: None,
                }
            )
            .await,
        Err(Error::Conflict)
    ));
    assert!(f.store.chat_identity(Some(&birch.token)).await.is_ok());
}

#[tokio::test]
async fn stop_outcome_survives_reopen_and_repeated_stop_without_releasing_work() {
    let f = Fixture::new().await;
    let (aspen, identity) = f.hire("aspen", None).await;
    let room = f.room(&[&aspen]).await;
    let sent = f
        .store
        .send_chat_message(&f.owner, &room.id, message("Inspect"))
        .await
        .unwrap();
    let delivery = &sent.message.deliveries[0].id;
    f.store
        .dispatch_chat_delivery(&identity, delivery)
        .await
        .unwrap();
    let reason = "The link is stopped, but native cancellation could not be confirmed.";
    assert!(matches!(
        f.store
            .note_chat_stop(&identity, &aspen.session.id, reason)
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        f.store
            .note_chat_stop(&f.owner, &aspen.session.id, reason)
            .await,
        Err(Error::Conflict)
    ));
    let (stopped, was_already_stopped) = f
        .store
        .stop_chat_session_with_state(&f.owner, &aspen.session.id)
        .await
        .unwrap();
    assert!(!was_already_stopped);
    f.clear_outbox().await;
    assert!(matches!(
        f.store
            .note_chat_stop(&f.owner, &aspen.session.id, "")
            .await,
        Err(Error::Invalid(_))
    ));
    f.store
        .note_chat_stop(&f.owner, &aspen.session.id, reason)
        .await
        .unwrap();
    f.store
        .note_chat_stop(&f.owner, &aspen.session.id, reason)
        .await
        .unwrap();
    let reopened = f.db.open().await;
    let (session, was_already_stopped) = reopened
        .stop_chat_session_with_state(&f.owner, &aspen.session.id)
        .await
        .unwrap();
    assert!(was_already_stopped);
    assert_eq!(session.status, "stopped");
    assert_eq!(session.stopped_at, stopped.stopped_at);
    assert_eq!(session.attention_reason.as_deref(), Some(reason));
    assert!(matches!(
        reopened.chat_identity(Some(&aspen.token)).await,
        Err(Error::Unauthorized)
    ));
    assert!(matches!(
        reopened.dispatch_chat_delivery(&identity, delivery).await,
        Err(Error::Unauthorized)
    ));
    let page = reopened
        .chat_messages(&f.owner, &room.id, 0, 100)
        .await
        .unwrap();
    assert_eq!(page.messages.len(), 1);
    assert_eq!(page.messages[0].deliveries[0].status, "uncertain");
    let events = reopened.pending_chat_events(100).await.unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].payload["type"], "session.changed");
    assert_eq!(events[0].payload["session_id"], aspen.session.id);
    assert!(events[0].payload.get("reason").is_none());
}

#[tokio::test]
async fn native_session_is_unique_without_reserving_the_workspace_or_creating_an_extra_actor() {
    let f = Fixture::new().await;
    let (aspen, _) = f.hire("aspen", None).await;
    let before = f.store.workspace().await.unwrap().actors.len();
    assert!(matches!(
        f.store
            .hire_chat_session(
                &f.owner,
                HireChatSession {
                    name: "duplicate".into(),
                    actor_id: None,
                    harness: Harness::ClaudeCode,
                    native_session_id: aspen.session.native_session_id.clone(),
                    title: "duplicate".into(),
                    workspace: aspen.session.workspace.clone(),
                    native_locator: json!({}),
                    resume: false,
                }
            )
            .await,
        Err(Error::Conflict)
    ));
    assert_eq!(f.store.workspace().await.unwrap().actors.len(), before);
}

#[tokio::test]
async fn one_context_serves_direct_and_overlapping_groups_with_scoped_deliveries() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    let (cedar, _) = f.hire("cedar", None).await;
    let group = f.room(&[&aspen, &birch, &cedar]).await;
    let other_group = f.room(&[&birch, &aspen]).await;
    let overlapping_group = f.room(&[&aspen, &cedar]).await;
    let shared_dm = f.room(&[&aspen]).await;
    assert_ne!(group.id, other_group.id);
    assert!(group.members.iter().any(|m| m.name == "birch"));
    assert!(
        group
            .members
            .iter()
            .any(|m| m.name == "birch" && m.kind == "agent")
    );
    assert!(
        group
            .members
            .iter()
            .any(|m| Some(&m.actor_id) == f.owner.actor_id.as_ref() && m.kind == "human")
    );
    let chats = [
        (&group, vec![&aspen, &birch, &cedar]),
        (&other_group, vec![&aspen, &birch]),
        (&overlapping_group, vec![&aspen, &cedar]),
        (&shared_dm, vec![&aspen]),
    ];
    let mut dm_delivery = None;
    for (chat, agents) in &chats {
        let sent = f
            .store
            .send_chat_message(&f.owner, &chat.id, message("For this chat"))
            .await
            .unwrap();
        let mut actual: Vec<_> = sent
            .message
            .deliveries
            .iter()
            .map(|d| (&d.actor_id, &d.session_id))
            .collect();
        let mut expected: Vec<_> = agents
            .iter()
            .map(|a| (&a.actor.as_ref().unwrap().id, &a.session.id))
            .collect();
        actual.sort();
        expected.sort();
        assert_eq!(actual, expected);
        if chat.id == shared_dm.id {
            dm_delivery = Some(sent.message.deliveries[0].id.clone());
        }
    }
    let inbox = f.store.chat_inbox(&aspen_id).await.unwrap();
    assert_eq!(inbox.deliveries.len(), 4);
    assert_eq!(inbox.conversations.len(), 4);
    assert!(
        inbox
            .deliveries
            .iter()
            .all(|d| d.session_id == aspen.session.id)
    );
    let dm_delivery = dm_delivery.unwrap();
    assert!(matches!(
        f.store
            .dispatch_chat_delivery(&birch_id, &dm_delivery)
            .await,
        Err(Error::Forbidden)
    ));
    f.store
        .dispatch_chat_delivery(&aspen_id, &dm_delivery)
        .await
        .unwrap();
    let mut reply = message("DM answer");
    reply.reply_to_delivery_id = Some(dm_delivery);
    assert!(matches!(
        f.store
            .send_chat_message(&aspen_id, &group.id, reply.clone())
            .await,
        Err(Error::Conflict)
    ));
    let saved = f
        .store
        .send_chat_message(&aspen_id, &shared_dm.id, reply.clone())
        .await
        .unwrap();
    assert!(saved.message.deliveries.is_empty());
    let repeated = f
        .store
        .send_chat_message(&aspen_id, &shared_dm.id, reply)
        .await
        .unwrap();
    assert!(!repeated.created);
    assert_eq!(saved.message.id, repeated.message.id);
    assert!(matches!(
        f.store
            .chat_messages(&birch_id, &shared_dm.id, 0, 100)
            .await,
        Err(Error::Forbidden)
    ));
    let (private_aspen, private_id) = f
        .hire(
            "private aspen",
            Some(aspen.actor.as_ref().unwrap().id.clone()),
        )
        .await;
    let dm = f.room(&[&private_aspen]).await;
    assert_eq!(
        private_aspen.actor.as_ref().unwrap().id,
        aspen.actor.as_ref().unwrap().id
    );
    assert!(matches!(
        f.store.chat_messages(&aspen_id, &dm.id, 0, 100).await,
        Err(Error::Forbidden)
    ));
    for (chat, _) in &chats {
        assert!(matches!(
            f.store.chat_messages(&private_id, &chat.id, 0, 100).await,
            Err(Error::Forbidden)
        ));
        assert!(matches!(
            f.store
                .send_chat_message(&private_id, &chat.id, message("Not a member"))
                .await,
            Err(Error::Forbidden)
        ));
    }
    assert!(matches!(
        f.store
            .create_conversation(
                &aspen_id,
                CreateConversation {
                    kind: "group".into(),
                    title: "Unauthorized".into(),
                    members: vec![],
                }
            )
            .await,
        Err(Error::Forbidden)
    ));
}

#[tokio::test]
async fn expanding_one_of_two_equal_groups_keeps_the_other_membership_unchanged() {
    let f = Fixture::new().await;
    let (alpha, alpha_id) = f.hire("alpha", None).await;
    let (beta, _) = f.hire("beta", None).await;
    let (gamma, gamma_id) = f.hire("gamma", None).await;
    // Equal memberships are allowed at creation; adding gamma to one group
    // must leave the other unchanged.
    let team = f.room(&[&alpha, &beta]).await;
    let other = f.room(&[&beta, &alpha]).await;
    let dm = f.room(&[&gamma]).await;
    f.store
        .send_chat_message(&f.owner, &team.id, message("Before gamma joined"))
        .await
        .unwrap();

    let expanded = f
        .store
        .add_conversation_member(
            &f.owner,
            &team.id,
            ConversationMemberInput {
                actor_id: gamma.actor.as_ref().unwrap().id.clone(),
                session_id: Some(gamma.session.id.clone()),
            },
        )
        .await
        .unwrap();
    assert_eq!(expanded.members.len(), 4);
    assert!(expanded.members.iter().any(|m| {
        m.actor_id == gamma.actor.as_ref().unwrap().id
            && m.session_id.as_deref() == Some(&gamma.session.id)
    }));
    let inbox = f.store.chat_inbox(&alpha_id).await.unwrap();
    let unchanged = inbox
        .conversations
        .iter()
        .find(|c| c.id == other.id)
        .unwrap();
    assert_eq!(unchanged.members.len(), 3);
    assert!(
        unchanged
            .members
            .iter()
            .all(|m| m.actor_id != gamma.actor.as_ref().unwrap().id)
    );
    assert!(
        f.store
            .chat_inbox(&gamma_id)
            .await
            .unwrap()
            .deliveries
            .is_empty()
    );
    assert!(matches!(
        f.store.chat_messages(&gamma_id, &other.id, 0, 100).await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        f.store.chat_messages(&alpha_id, &dm.id, 0, 100).await,
        Err(Error::Forbidden)
    ));

    let sent = f
        .store
        .send_chat_message(&f.owner, &team.id, message("After gamma joined"))
        .await
        .unwrap();
    assert_eq!(sent.message.deliveries.len(), 3);
    for agent in [&alpha, &beta, &gamma] {
        assert_eq!(
            delivery_for(&sent.message, agent).session_id,
            agent.session.id
        );
    }
    let inbox = f.store.chat_inbox(&gamma_id).await.unwrap();
    assert_eq!(inbox.deliveries.len(), 1);
    assert_eq!(inbox.deliveries[0].message.id, sent.message.id);
}

#[tokio::test]
async fn a_group_accepts_sessions_from_other_chats_without_retroactive_deliveries() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, _) = f.hire("birch", None).await;
    let (cedar, cedar_id) = f.hire("cedar", None).await;
    let (busy, _) = f.hire("busy", None).await;
    let team = f.room(&[&aspen, &birch]).await;
    f.room(&[&aspen]).await;
    f.store
        .send_chat_message(&f.owner, &team.id, message("before cedar"))
        .await
        .unwrap();
    let member = |agent: &IssuedChatSession| ConversationMemberInput {
        actor_id: agent.actor.as_ref().unwrap().id.clone(),
        session_id: Some(agent.session.id.clone()),
    };
    assert!(matches!(
        f.store
            .add_conversation_member(&aspen_id, &team.id, member(&cedar))
            .await,
        Err(Error::Forbidden)
    ));
    f.room(&[&busy]).await;
    f.store
        .add_conversation_member(&f.owner, &team.id, member(&busy))
        .await
        .unwrap();
    let joined = f
        .store
        .add_conversation_member(&f.owner, &team.id, member(&cedar))
        .await
        .unwrap();
    assert_eq!(joined.members.len(), 5);
    let again = f
        .store
        .add_conversation_member(&f.owner, &team.id, member(&cedar))
        .await
        .unwrap();
    assert_eq!(again.members.len(), 5);
    let history = f
        .store
        .chat_messages(&cedar_id, &team.id, 0, 100)
        .await
        .unwrap();
    assert_eq!(history.messages[0].text, "before cedar");
    assert!(
        f.store
            .chat_inbox(&cedar_id)
            .await
            .unwrap()
            .deliveries
            .is_empty()
    );
    let next = f
        .store
        .send_chat_message(&aspen_id, &team.id, message("welcome"))
        .await
        .unwrap();
    assert_eq!(next.message.deliveries.len(), 3);
    for agent in [&birch, &busy, &cedar] {
        assert_eq!(
            delivery_for(&next.message, agent).session_id,
            agent.session.id
        );
    }
    let (solo, _) = f.hire("solo", None).await;
    let (late, _) = f.hire("late", None).await;
    let dm = f.room(&[&solo]).await;
    assert!(matches!(
        f.store
            .add_conversation_member(&f.owner, &dm.id, member(&late))
            .await,
        Err(Error::Invalid(_))
    ));
}

#[tokio::test]
async fn an_agent_enters_a_chat_with_the_session_it_works_in_stopped_or_not() {
    let f = Fixture::new().await;
    let (aspen, _) = f.hire("Aspen", None).await;
    let actor = aspen.actor.as_ref().unwrap().id.clone();
    // Another session of the same agent, then stopped: the first is the one it works in.
    let (later, _) = f.hire("", Some(actor.clone())).await;
    f.store
        .stop_chat_session(&f.owner, &later.session.id)
        .await
        .unwrap();
    let chat = |members: Vec<ConversationMemberInput>| CreateConversation {
        kind: "dm".into(),
        title: "Chat fixture".into(),
        members,
    };
    let unnamed = f
        .store
        .create_conversation(
            &f.owner,
            chat(vec![ConversationMemberInput {
                actor_id: actor.clone(),
                session_id: None,
            }]),
        )
        .await
        .unwrap();
    let member = |conversation: &Conversation| {
        conversation
            .members
            .iter()
            .find(|member| member.actor_id == actor)
            .unwrap()
            .session_id
            .clone()
    };
    assert_eq!(member(&unnamed), Some(aspen.session.id.clone()));
    // With every session stopped, the agent still enters: with its latest, or the one named.
    f.store
        .stop_chat_session(&f.owner, &aspen.session.id)
        .await
        .unwrap();
    let stopped = f
        .store
        .create_conversation(
            &f.owner,
            chat(vec![ConversationMemberInput {
                actor_id: actor.clone(),
                session_id: None,
            }]),
        )
        .await
        .unwrap();
    assert_eq!(member(&stopped), Some(later.session.id.clone()));
    let named = f
        .store
        .create_conversation(
            &f.owner,
            chat(vec![ConversationMemberInput {
                actor_id: actor.clone(),
                session_id: Some(aspen.session.id.clone()),
            }]),
        )
        .await
        .unwrap();
    assert_eq!(member(&named), Some(aspen.session.id.clone()));
    // What is written there waits for it, as for a running one.
    let sent = f
        .store
        .send_chat_message(&f.owner, &named.id, message("Are you there?"))
        .await
        .unwrap();
    assert_eq!(
        delivery_for(&sent.message, &aspen).session_id,
        aspen.session.id
    );
    // A session of another agent is not this one's, and a person brings none.
    let (birch, _) = f.hire("Birch", None).await;
    for wrong in [
        ConversationMemberInput {
            actor_id: actor.clone(),
            session_id: Some(birch.session.id.clone()),
        },
        ConversationMemberInput {
            actor_id: f.owner.actor_id.clone().unwrap(),
            session_id: Some(aspen.session.id.clone()),
        },
    ] {
        assert!(matches!(
            f.store
                .create_conversation(&f.owner, chat(vec![wrong]))
                .await,
            Err(Error::Invalid(_))
        ));
    }
}

#[tokio::test]
async fn an_agents_chats_go_on_in_the_session_made_its_main_one() {
    let f = Fixture::new().await;
    let (older, older_id) = f.hire("Aspen", None).await;
    let actor = older.actor.as_ref().unwrap().id.clone();
    let (birch, birch_id) = f.hire("Birch", None).await;
    let dm = f.room(&[&older]).await;
    let group = f.room(&[&older, &birch]).await;
    let asked = f
        .store
        .send_chat_message(&f.owner, &group.id, message("Look at this"))
        .await
        .unwrap()
        .message;
    let thread = f
        .store
        .open_thread(
            &older_id,
            &group.id,
            thread_on(&asked.id, "Apart", &[&older, &birch]),
        )
        .await
        .unwrap()
        .conversation;
    f.store.close_thread(&birch_id, &thread.id).await.unwrap();
    // One message is with the older session, which works on it; another waits for it.
    let handed = delivery_for(&asked, &older).id.clone();
    f.store
        .dispatch_chat_delivery(&older_id, &handed)
        .await
        .unwrap();
    let waiting = f
        .store
        .send_chat_message(&f.owner, &dm.id, message("And this"))
        .await
        .unwrap()
        .message;
    let (newer, newer_id) = f.hire("", Some(actor.clone())).await;
    let (latest, _) = f.hire("", Some(actor.clone())).await;
    f.clear_outbox().await;

    let changed = f
        .store
        .set_main_session(&f.owner, &actor, &newer.session.id)
        .await
        .unwrap();
    assert_eq!(changed.main_session_id, Some(newer.session.id.clone()));
    assert_eq!(changed.folder, Some(newer.session.workspace.clone()));
    // Every conversation, the closed thread too, and nobody else's place in them.
    let told: Vec<String> = f
        .store
        .pending_chat_events(1000)
        .await
        .unwrap()
        .iter()
        .filter(|event| event.payload["type"] == "conversation.changed")
        .map(|event| {
            event.payload["conversation_id"]
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect();
    let all = f.store.conversations(&f.owner).await.unwrap();
    for id in [&dm.id, &group.id, &thread.id] {
        let members = &all.iter().find(|one| &one.id == id).unwrap().members;
        let session = |actor: &str| {
            members
                .iter()
                .find(|member| member.actor_id == actor)
                .and_then(|member| member.session_id.clone())
        };
        assert_eq!(session(&actor), Some(newer.session.id.clone()));
        if id != &dm.id {
            assert_eq!(session(&actor_of(&birch)), Some(birch.session.id.clone()));
        }
        assert!(told.contains(id));
    }
    // What waited goes to the new one; what was handed stays where it is worked on.
    let inbox = f.store.chat_inbox(&newer_id).await.unwrap();
    assert_eq!(
        inbox
            .deliveries
            .iter()
            .map(|delivery| delivery.message.id.clone())
            .collect::<Vec<_>>(),
        [waiting.id]
    );
    assert!(
        f.store
            .chat_inbox(&older_id)
            .await
            .unwrap()
            .deliveries
            .is_empty()
    );
    // The older one answers what it was asked, and says nothing else there.
    let mut answer = message("Done");
    answer.reply_to_delivery_id = Some(handed.clone());
    let answered = f
        .store
        .send_chat_message(&older_id, &group.id, answer)
        .await
        .unwrap()
        .message;
    assert_eq!(answered.author_id, actor);
    let mut elsewhere = message("Done here too");
    elsewhere.reply_to_delivery_id = Some(handed);
    for (chat, words) in [(&group.id, message("More")), (&dm.id, elsewhere)] {
        assert!(matches!(
            f.store.send_chat_message(&older_id, chat, words).await,
            Err(Error::Forbidden)
        ));
    }
    f.store
        .send_chat_message(&newer_id, &group.id, message("Going on here"))
        .await
        .unwrap();
    // A new chat that names no session has the main one, though another came later.
    let opened = f
        .store
        .create_conversation(
            &f.owner,
            CreateConversation {
                kind: "dm".into(),
                title: "Chat fixture".into(),
                members: vec![ConversationMemberInput {
                    actor_id: actor.clone(),
                    session_id: None,
                }],
            },
        )
        .await
        .unwrap();
    assert!(
        opened
            .members
            .iter()
            .any(|member| member.session_id.as_ref() == Some(&newer.session.id))
    );

    // Only its person chooses, and only one of its own sessions that is not put away.
    assert!(matches!(
        f.store
            .set_main_session(&newer_id, &actor, &older.session.id)
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        f.store
            .set_main_session(&f.owner, &actor, &birch.session.id)
            .await,
        Err(Error::Invalid(_))
    ));
    f.store
        .change_session(
            &f.owner,
            &latest.session.id,
            SessionChange {
                archived: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(matches!(
        f.store
            .set_main_session(&f.owner, &actor, &latest.session.id)
            .await,
        Err(Error::Invalid(_))
    ));
}

#[tokio::test]
async fn the_owner_renames_an_agent_and_names_stay_distinct() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    let room = f.room(&[&aspen, &birch]).await;
    f.clear_outbox().await;
    assert!(matches!(
        f.store
            .rename_agent(&birch_id, &birch.actor.as_ref().unwrap().id, "bridge")
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        f.store
            .rename_agent(&f.owner, &birch.actor.as_ref().unwrap().id, "Aspen")
            .await,
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        f.store
            .rename_agent(&f.owner, f.owner.actor().unwrap(), "bridge")
            .await,
        Err(Error::NotFound)
    ));
    let renamed = f
        .store
        .rename_agent(&f.owner, &birch.actor.as_ref().unwrap().id, "bridge")
        .await
        .unwrap();
    assert_eq!(renamed.name, "bridge");
    let inbox = f.store.chat_inbox(&aspen_id).await.unwrap();
    assert_eq!(inbox.conversations[0].id, room.id);
    assert!(
        inbox.conversations[0]
            .members
            .iter()
            .any(|m| m.name == "bridge")
    );
    assert_eq!(f.store.pending_chat_events(100).await.unwrap().len(), 1);
    // The session keeps working under the new name.
    f.store.chat_inbox(&birch_id).await.unwrap();
}

#[tokio::test]
async fn reading_a_message_reads_the_others_its_envelope_carried() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let room = f.room(&[&aspen]).await;
    let mut ids = Vec::new();
    for text in ["first", "second", "never attempted", "after"] {
        let sent = f
            .store
            .send_chat_message(&f.owner, &room.id, message(text))
            .await
            .unwrap();
        ids.push(sent.message.deliveries[0].id.clone());
    }
    for id in [&ids[0], &ids[1], &ids[3]] {
        f.store.dispatch_chat_delivery(&aspen_id, id).await.unwrap();
    }
    // The second envelope carried "second" and "after"; "first" went out alone and failed.
    for id in [&ids[1], &ids[3]] {
        let mut carried = receipt("uncertain");
        carried.native_request_id = Some(ids[3].clone());
        f.store
            .chat_delivery_receipt(&aspen_id, id, carried)
            .await
            .unwrap();
    }
    f.store
        .chat_delivery_receipt(&aspen_id, &ids[3], receipt("read"))
        .await
        .unwrap();
    let page = f
        .store
        .chat_messages(&f.owner, &room.id, 0, 100)
        .await
        .unwrap();
    let states: Vec<_> = page
        .messages
        .iter()
        .map(|m| m.deliveries[0].status.as_str())
        .collect();
    assert_eq!(states, ["uncertain", "read", "stored", "read"]);
    let mut late = receipt("read");
    late.reason = Some("Reported after the agent confirmed the read".into());
    let kept = f
        .store
        .chat_delivery_receipt(&aspen_id, &ids[3], late)
        .await
        .unwrap();
    assert_eq!(kept.last_error, None, "read is final");
    let updated: i64 = f.scalar("SELECT min(updated_at) FROM deliveries").await;
    assert!(updated > 1_000_000_000_000, "timestamps stay timestamps");
}

#[tokio::test]
async fn a_native_batch_reads_multiple_chats_but_never_another_sessions_delivery() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    let dm = f.room(&[&aspen]).await;
    let group = f.room(&[&aspen, &birch]).await;
    let direct = f
        .store
        .send_chat_message(&f.owner, &dm.id, message("DM first"))
        .await
        .unwrap();
    let shared = f
        .store
        .send_chat_message(&f.owner, &group.id, message("Group next"))
        .await
        .unwrap();
    f.store
        .send_chat_message(&f.owner, &dm.id, message("Not in the batch"))
        .await
        .unwrap();
    let first = &delivery_for(&direct.message, &aspen).id;
    let anchor = &delivery_for(&shared.message, &aspen).id;
    let other = &delivery_for(&shared.message, &birch).id;
    for (identity, id, native) in [
        (&aspen_id, first, anchor.as_str()),
        (&aspen_id, anchor, "fixture-queue"),
        // Even the same native marker on a different link cannot inherit this read.
        (&birch_id, other, anchor.as_str()),
    ] {
        f.store.dispatch_chat_delivery(identity, id).await.unwrap();
        let mut accepted = receipt("notified");
        accepted.native_request_id = Some(native.into());
        f.store
            .chat_delivery_receipt(identity, id, accepted)
            .await
            .unwrap();
    }
    f.store
        .chat_delivery_receipt(&aspen_id, anchor, receipt("read"))
        .await
        .unwrap();
    let direct = f
        .store
        .chat_messages(&f.owner, &dm.id, 0, 100)
        .await
        .unwrap();
    assert_eq!(direct.messages[0].deliveries[0].status, "read");
    assert_eq!(direct.messages[1].deliveries[0].status, "stored");
    let shared = f
        .store
        .chat_messages(&f.owner, &group.id, 0, 100)
        .await
        .unwrap();
    assert_eq!(delivery_for(&shared.messages[0], &aspen).status, "read");
    assert_eq!(delivery_for(&shared.messages[0], &birch).status, "notified");
    let mut wrong_reply = message("Wrong chat");
    wrong_reply.reply_to_delivery_id = Some(anchor.clone());
    assert!(
        f.store
            .send_chat_message(&aspen_id, &dm.id, wrong_reply)
            .await
            .is_err()
    );
    assert!(
        f.store
            .chat_messages(&birch_id, &dm.id, 0, 100)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn renewing_an_owned_link_keeps_deliveries_approvals_and_permission_mode() {
    let f = Fixture::new().await;
    let owned = f
        .store
        .hire_chat_session(
            &f.owner,
            HireChatSession {
                name: "Owned fixture".into(),
                actor_id: None,
                harness: Harness::ClaudeCode,
                native_session_id: Uuid::new_v4().to_string(),
                title: "Owned session".into(),
                workspace: f.dir.path().to_string_lossy().into_owned(),
                native_locator: json!({"kind":"claude-runner","permission_mode":"plan"}),
                resume: false,
            },
        )
        .await
        .unwrap();
    let old_identity = f.store.chat_identity(Some(&owned.token)).await.unwrap();
    f.store
        .set_chat_session_status(
            &old_identity,
            &owned.session.id,
            ChatSessionStatus {
                status: "connected".into(),
                reason: None,
            },
        )
        .await
        .unwrap();
    let room = f.room(&[&owned]).await;
    let mut ids = Vec::new();
    for text in ["Read opener", "Attempted input", "Never attempted"] {
        let sent = f
            .store
            .send_chat_message(&f.owner, &room.id, message(text))
            .await
            .unwrap();
        ids.push(sent.message.deliveries[0].id.clone());
    }
    for id in &ids[..2] {
        f.store
            .dispatch_chat_delivery(&old_identity, id)
            .await
            .unwrap();
    }
    f.store
        .chat_delivery_receipt(&old_identity, &ids[0], receipt("read"))
        .await
        .unwrap();
    let mut approvals = Vec::new();
    for state in ["pending", "decided", "uncertain"] {
        let approval = f
            .store
            .create_chat_approval(
                &old_identity,
                CreateChatApproval {
                    id: Uuid::new_v4().to_string(),
                    delivery_id: Some(ids[0].clone()),
                    native_request_id: format!("fixture-{state}"),
                    kind: "permission".into(),
                    summary: "Fixture permission".into(),
                    details: json!({}),
                },
            )
            .await
            .unwrap();
        if state != "pending" {
            f.store
                .decide_chat_approval(&f.owner, &approval.id, decision("allow"))
                .await
                .unwrap();
        }
        if state == "uncertain" {
            f.store
                .dispatch_chat_approval(&old_identity, &approval.id)
                .await
                .unwrap();
        }
        approvals.push(approval.id);
    }
    let before =
        serde_json::to_value(f.store.chat_approvals(&old_identity).await.unwrap()).unwrap();
    let messages = serde_json::to_value(
        f.store
            .chat_messages(&f.owner, &room.id, 0, 100)
            .await
            .unwrap(),
    )
    .unwrap();
    let renewed = f
        .store
        .renew_owned_chat_session(&f.owner, &owned.session.id)
        .await
        .unwrap();
    assert_eq!(renewed.session.id, owned.session.id);
    assert_eq!(
        renewed.actor.as_ref().unwrap().id,
        owned.actor.as_ref().unwrap().id
    );
    assert_eq!(
        renewed.session.native_session_id,
        owned.session.native_session_id
    );
    assert_eq!(renewed.session.status, "connecting");
    assert_ne!(renewed.token, owned.token);
    assert!(matches!(
        f.store.chat_identity(Some(&owned.token)).await,
        Err(Error::Unauthorized)
    ));
    let identity = f.store.chat_identity(Some(&renewed.token)).await.unwrap();
    assert_eq!(identity.session_id, old_identity.session_id);
    assert_eq!(
        serde_json::to_value(f.store.chat_approvals(&identity).await.unwrap()).unwrap(),
        before
    );
    assert_eq!(
        serde_json::to_value(
            f.store
                .chat_messages(&f.owner, &room.id, 0, 100)
                .await
                .unwrap()
        )
        .unwrap(),
        messages
    );
    assert_eq!(
        f.store
            .chat_session_locator(&f.owner, &renewed.session.id)
            .await
            .unwrap()["permission_mode"],
        "plan"
    );
    assert!(
        matches!(
            f.store
                .dispatch_chat_approval(&identity, &approvals[2])
                .await,
            Err(Error::Conflict)
        ),
        "an uncertain permission decision is not repeated after rotation"
    );
    assert_eq!(f.store.sessions(&f.owner).await.unwrap().len(), 1);
    // A consumed delivery still belongs to this identity, including for a delayed reply.
    let mut reply = message("After the kernel returned");
    reply.reply_to_delivery_id = Some(ids[0].clone());
    f.store
        .send_chat_message(&identity, &room.id, reply)
        .await
        .unwrap();
    assert!(matches!(
        f.store
            .renew_owned_chat_session(&identity, &renewed.session.id)
            .await,
        Err(Error::Forbidden)
    ));
    f.store
        .stop_chat_session(&f.owner, &renewed.session.id)
        .await
        .unwrap();
    assert!(matches!(
        f.store
            .renew_owned_chat_session(&f.owner, &renewed.session.id)
            .await,
        Err(Error::StoppedByOwner)
    ));
    assert!(matches!(
        f.store.chat_identity(Some(&renewed.token)).await,
        Err(Error::Unauthorized)
    ));
}

#[tokio::test]
async fn owned_rotation_refuses_an_existing_terminal_link_without_changing_its_token() {
    let f = Fixture::new().await;
    let (terminal, _) = f.hire("Terminal fixture", None).await;
    assert!(matches!(
        f.store
            .renew_owned_chat_session(&f.owner, &terminal.session.id)
            .await,
        Err(Error::Invalid(_))
    ));
    assert_eq!(
        f.store
            .chat_identity(Some(&terminal.token))
            .await
            .unwrap()
            .session_id
            .as_deref(),
        Some(terminal.session.id.as_str())
    );
}

#[tokio::test]
async fn waiting_counts_the_whole_queue_of_one_session() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, _) = f.hire("birch", None).await;
    let room = f.room(&[&aspen, &birch]).await;
    let mut ids = Vec::new();
    for text in ["read", "uncertain", "stored", "stored too"] {
        let sent = f
            .store
            .send_chat_message(&f.owner, &room.id, message(text))
            .await
            .unwrap();
        ids.push(delivery_for(&sent.message, &aspen).id.clone());
    }
    for id in &ids[..2] {
        f.store.dispatch_chat_delivery(&aspen_id, id).await.unwrap();
    }
    f.store
        .chat_delivery_receipt(&aspen_id, &ids[0], receipt("read"))
        .await
        .unwrap();
    let sessions = f.store.sessions(&f.owner).await.unwrap();
    let waiting = |agent: &IssuedChatSession| {
        sessions
            .iter()
            .find(|s| s.id == agent.session.id)
            .unwrap()
            .waiting
    };
    assert_eq!(waiting(&aspen), 2, "only what was never attempted");
    assert_eq!(waiting(&birch), 4, "another session has its own queue");
}

#[tokio::test]
async fn concurrent_sends_are_idempotent_and_cursor_sequence_has_no_validation_gaps() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let room = f.room(&[&aspen]).await;
    f.clear_outbox().await;
    let input = message("one request");
    let (first, second) = tokio::join!(
        f.store.send_chat_message(&f.owner, &room.id, input.clone()),
        f.store.send_chat_message(&f.owner, &room.id, input.clone()),
    );
    let first = first.unwrap();
    let second = second.unwrap();
    assert_ne!(first.created, second.created);
    assert_eq!(first.message.id, second.message.id);
    assert_eq!(first.message.seq, 1);
    assert_eq!(first.message.deliveries.len(), 1);
    assert_eq!(f.store.pending_chat_events(100).await.unwrap().len(), 1);
    let mut changed = input.clone();
    changed.text = "changed".into();
    assert!(matches!(
        f.store.send_chat_message(&f.owner, &room.id, changed).await,
        Err(Error::Conflict)
    ));
    let second = f
        .store
        .send_chat_message(&aspen_id, &room.id, message("receipt only"))
        .await
        .unwrap();
    assert_eq!(second.message.seq, 2);
    assert!(second.message.deliveries.is_empty());
    let page = f
        .store
        .chat_messages(&f.owner, &room.id, 0, 1)
        .await
        .unwrap();
    assert!(page.has_more);
    assert_eq!(page.next_cursor, 1);
    let page = f
        .store
        .chat_messages(&f.owner, &room.id, page.next_cursor, 1)
        .await
        .unwrap();
    assert!(!page.has_more);
    assert_eq!(page.messages[0].id, second.message.id);
    assert_eq!(page.next_cursor, 2);
}

#[tokio::test]
async fn a_rehired_context_keeps_memberships_and_can_join_another_chat() {
    let f = Fixture::new().await;
    let (aspen, _) = f.hire("aspen", None).await;
    let (birch, _) = f.hire("birch", None).await;
    let group = f.room(&[&aspen, &birch]).await;
    f.store
        .stop_chat_session(&f.owner, &aspen.session.id)
        .await
        .unwrap();
    let reattached = f
        .store
        .hire_chat_session(
            &f.owner,
            HireChatSession {
                name: "aspen".into(),
                actor_id: Some(aspen.actor.as_ref().unwrap().id.clone()),
                harness: Harness::ClaudeCode,
                native_session_id: aspen.session.native_session_id.clone(),
                title: "Same context".into(),
                workspace: aspen.session.workspace.clone(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap();
    assert!(matches!(
        f.store.chat_identity(Some(&aspen.token)).await,
        Err(Error::Unauthorized)
    ));
    let identity = f
        .store
        .chat_identity(Some(&reattached.token))
        .await
        .unwrap();
    let dm = f.room(&[&reattached]).await;
    let conversations = f.store.conversations(&identity).await.unwrap();
    assert_eq!(conversations.len(), 2);
    for id in [&group.id, &dm.id] {
        let conversation = conversations.iter().find(|c| &c.id == id).unwrap();
        assert!(
            conversation
                .members
                .iter()
                .any(|m| m.actor_id == aspen.actor.as_ref().unwrap().id
                    && m.session_id.as_deref() == Some(reattached.session.id.as_str()))
        );
    }
}

/// A relink continues the same session: same row, a new token. Every delivery keeps its
/// state; attempted ones are never dispatched again but can still be answered.
#[tokio::test]
async fn a_relink_keeps_the_session_its_deliveries_and_their_states() {
    let f = Fixture::new().await;
    let (aspen, old_identity) = f.hire("aspen", None).await;
    let room = f.room(&[&aspen]).await;
    let mut deliveries = Vec::new();
    // The read one comes first: reading a message also reads the attempted ones before it.
    for state in ["read", "stored", "uncertain", "notified"] {
        let sent = f
            .store
            .send_chat_message(&f.owner, &room.id, message(state))
            .await
            .unwrap();
        let id = sent.message.deliveries[0].id.clone();
        if state != "stored" {
            f.store
                .dispatch_chat_delivery(&old_identity, &id)
                .await
                .unwrap();
        }
        if matches!(state, "notified" | "read") {
            f.store
                .chat_delivery_receipt(&old_identity, &id, receipt(state))
                .await
                .unwrap();
        }
        deliveries.push(id);
    }
    deliveries.rotate_left(1);
    f.clear_outbox().await;
    let new = f
        .store
        .hire_chat_session(
            &f.owner,
            HireChatSession {
                name: "aspen".into(),
                actor_id: Some(aspen.actor.as_ref().unwrap().id.clone()),
                harness: Harness::ClaudeCode,
                native_session_id: aspen.session.native_session_id.clone(),
                title: "Reattached".into(),
                workspace: aspen.session.workspace.clone(),
                native_locator: json!({}),
                resume: true,
            },
        )
        .await
        .unwrap();
    assert_eq!(
        new.session.id, aspen.session.id,
        "the same session continues"
    );
    // The title is the session's: a relink does not rename it.
    assert_eq!(new.session.title, aspen.session.title);
    assert!(matches!(
        f.store.chat_identity(Some(&aspen.token)).await,
        Err(Error::Unauthorized)
    ));
    let identity = f.store.chat_identity(Some(&new.token)).await.unwrap();
    let inbox = f.store.chat_inbox(&identity).await.unwrap();
    assert_eq!(inbox.conversations[0].id, room.id);
    let mut unread: Vec<_> = inbox
        .deliveries
        .iter()
        .map(|d| (d.id.clone(), d.status.as_str()))
        .collect();
    unread.sort_by_key(|(id, _)| deliveries.iter().position(|d| d == id));
    assert_eq!(
        unread,
        [
            (deliveries[0].clone(), "stored"),
            (deliveries[1].clone(), "uncertain"),
            (deliveries[2].clone(), "notified"),
        ]
    );
    // Nothing moved: no delivery or membership changed hands.
    let events = f.store.pending_chat_events(100).await.unwrap();
    assert!(
        events
            .iter()
            .all(|e| e.payload["type"] == "session.changed")
    );
    f.store
        .set_chat_session_status(
            &identity,
            &new.session.id,
            ChatSessionStatus {
                status: "connected".into(),
                reason: None,
            },
        )
        .await
        .unwrap();
    f.store
        .dispatch_chat_delivery(&identity, &deliveries[0])
        .await
        .unwrap();
    // Never dispatched twice, whatever its state.
    for id in &deliveries {
        assert!(matches!(
            f.store.dispatch_chat_delivery(&identity, id).await,
            Err(Error::Conflict)
        ));
    }
    for (index, text) in [
        (2, "answered after the restart"),
        (3, "answered after reading"),
    ] {
        let mut reply = message(text);
        reply.reply_to_delivery_id = Some(deliveries[index].clone());
        f.store
            .send_chat_message(&identity, &room.id, reply)
            .await
            .unwrap();
    }
    let (other, other_id) = f.hire("other", None).await;
    let mut foreign = message("not my delivery");
    foreign.reply_to_delivery_id = Some(deliveries[1].clone());
    assert!(matches!(
        f.store
            .send_chat_message(&other_id, &room.id, foreign)
            .await,
        Err(Error::Forbidden)
    ));
    drop(other);
    let next = f
        .store
        .send_chat_message(&f.owner, &room.id, message("new work"))
        .await
        .unwrap();
    assert_eq!(next.message.deliveries[0].session_id, new.session.id);
}

#[tokio::test]
async fn simultaneous_rehire_by_different_actors_cannot_duplicate_one_native_session() {
    let f = Fixture::new().await;
    let (aspen, _) = f.hire("aspen", None).await;
    let (birch, _) = f.hire("birch", None).await;
    let input = |actor: &str| HireChatSession {
        name: "reattach".into(),
        actor_id: Some(actor.into()),
        harness: Harness::ClaudeCode,
        native_session_id: aspen.session.native_session_id.clone(),
        title: "Reattached".into(),
        workspace: aspen.session.workspace.clone(),
        native_locator: json!({}),
        resume: true,
    };
    let (a, b) = tokio::join!(
        f.store
            .hire_chat_session(&f.owner, input(&aspen.actor.as_ref().unwrap().id)),
        f.store
            .hire_chat_session(&f.owner, input(&birch.actor.as_ref().unwrap().id)),
    );
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    assert!(matches!(a, Err(Error::Conflict)) || matches!(b, Err(Error::Conflict)));
    let sessions = f.store.sessions(&f.owner).await.unwrap();
    assert_eq!(
        sessions
            .iter()
            .filter(|s| s.native_session_id == aspen.session.native_session_id
                && s.stopped_at.is_none())
            .count(),
        1
    );
}

#[tokio::test]
async fn runtime_recovery_marks_live_sessions_attention_without_changing_stopped_or_deliveries() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, _) = f.hire("birch", None).await;
    let room = f.room(&[&aspen]).await;
    let stored = f
        .store
        .send_chat_message(&f.owner, &room.id, message("not attempted"))
        .await
        .unwrap();
    let uncertain = f
        .store
        .send_chat_message(&f.owner, &room.id, message("attempted"))
        .await
        .unwrap();
    f.store
        .dispatch_chat_delivery(&aspen_id, &uncertain.message.deliveries[0].id)
        .await
        .unwrap();
    let stopped = f
        .store
        .stop_chat_session(&f.owner, &birch.session.id)
        .await
        .unwrap();
    f.clear_outbox().await;
    f.store.recover_sessions().await.unwrap();
    let sessions = f.store.sessions(&f.owner).await.unwrap();
    let active = sessions.iter().find(|s| s.id == aspen.session.id).unwrap();
    assert_eq!(active.status, "attention");
    assert!(active.attention_reason.is_some());
    let after_stop = sessions.iter().find(|s| s.id == stopped.id).unwrap();
    assert_eq!(after_stop.status, "stopped");
    assert_eq!(after_stop.stopped_at, stopped.stopped_at);
    assert!(matches!(
        f.store
            .dispatch_chat_delivery(&aspen_id, &stored.message.deliveries[0].id)
            .await,
        Err(Error::Conflict)
    ));
    let page = f
        .store
        .chat_messages(&f.owner, &room.id, 0, 100)
        .await
        .unwrap();
    assert_eq!(page.messages[0].deliveries[0].status, "stored");
    assert_eq!(page.messages[1].deliveries[0].status, "uncertain");
    let events = f.store.pending_chat_events(100).await.unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].payload["type"], "session.changed");
    f.store.recover_sessions().await.unwrap();
    assert_eq!(f.store.pending_chat_events(100).await.unwrap().len(), 1);
}

#[tokio::test]
async fn failure_between_message_and_delivery_rolls_back_message_sequence_and_outbox() {
    let f = Fixture::new().await;
    let (aspen, _) = f.hire("aspen", None).await;
    let room = f.room(&[&aspen]).await;
    f.clear_outbox().await;
    // A fault in the middle of the transaction, in the dialect of the database at hand.
    if f.store.db().get_database_backend() == DatabaseBackend::Postgres {
        f.exec("CREATE FUNCTION fixture_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture fault'; END $$", vec![]).await;
        f.exec("CREATE TRIGGER reject_delivery BEFORE INSERT ON deliveries FOR EACH ROW EXECUTE FUNCTION fixture_fault()", vec![]).await;
    } else {
        f.exec("CREATE TRIGGER reject_delivery BEFORE INSERT ON deliveries BEGIN SELECT RAISE(ABORT,'fixture fault'); END", vec![]).await;
    }
    let input = message("atomic request");
    assert!(matches!(
        f.store
            .send_chat_message(&f.owner, &room.id, input.clone())
            .await,
        Err(Error::Database(_))
    ));
    assert!(
        f.store
            .chat_messages(&f.owner, &room.id, 0, 100)
            .await
            .unwrap()
            .messages
            .is_empty()
    );
    assert!(f.store.pending_chat_events(100).await.unwrap().is_empty());
    if f.store.db().get_database_backend() == DatabaseBackend::Postgres {
        f.exec("DROP TRIGGER reject_delivery ON deliveries", vec![])
            .await;
    } else {
        f.exec("DROP TRIGGER reject_delivery", vec![]).await;
    }
    let sent = f
        .store
        .send_chat_message(&f.owner, &room.id, input)
        .await
        .unwrap();
    assert_eq!(sent.message.seq, 1);
    assert_eq!(sent.message.deliveries.len(), 1);
    assert_eq!(f.store.pending_chat_events(100).await.unwrap().len(), 1);
}

#[tokio::test]
async fn publication_recovers_same_small_event_and_never_dispatches_inference() {
    let f = Fixture::new().await;
    let (aspen, _) = f.hire("aspen", None).await;
    let room = f.room(&[&aspen]).await;
    f.clear_outbox().await;
    // A message is as long as it is.
    let large = "x".repeat(512 * 1024);
    let sent = f
        .store
        .send_chat_message(&f.owner, &room.id, message(&large))
        .await
        .unwrap();
    let events = f.store.pending_chat_events(100).await.unwrap();
    assert_eq!(events.len(), 1);
    assert!(events[0].payload.to_string().len() < 1024);
    assert_eq!(events[0].payload["message_id"], sent.message.id);
    assert!(events[0].payload.get("text").is_none());
    let reopened = f.db.open().await;
    let again = reopened.pending_chat_events(100).await.unwrap();
    assert_eq!(again[0].event_id, events[0].event_id);
    reopened
        .mark_chat_event_published(&again[0].event_id)
        .await
        .unwrap();
    reopened
        .mark_chat_event_published(&again[0].event_id)
        .await
        .unwrap();
    assert!(reopened.pending_chat_events(100).await.unwrap().is_empty());
    let page = reopened
        .chat_messages(&f.owner, &room.id, 0, 100)
        .await
        .unwrap();
    assert_eq!(page.messages[0].text, large);
    assert_eq!(page.messages[0].deliveries[0].status, "stored");
}

#[tokio::test]
async fn pause_and_dispatch_are_atomic_and_an_uncertain_delivery_is_not_retried_after_reopen() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    let room = f.room(&[&aspen, &birch]).await;
    let sent = f
        .store
        .send_chat_message(&f.owner, &room.id, message("reaches everyone"))
        .await
        .unwrap();
    assert_eq!(sent.message.deliveries.len(), 2);
    let id = &delivery_for(&sent.message, &aspen).id;
    assert!(matches!(
        f.store.dispatch_chat_delivery(&birch_id, id).await,
        Err(Error::Forbidden)
    ));
    f.store
        .pause_conversation(&f.owner, &room.id, true)
        .await
        .unwrap();
    assert!(matches!(
        f.store.dispatch_chat_delivery(&aspen_id, id).await,
        Err(Error::Conflict)
    ));
    f.store
        .pause_conversation(&f.owner, &room.id, false)
        .await
        .unwrap();
    let (a, b) = tokio::join!(
        f.store.dispatch_chat_delivery(&aspen_id, id),
        f.store.dispatch_chat_delivery(&aspen_id, id)
    );
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    let reopened = f.db.open().await;
    assert_eq!(
        reopened.chat_inbox(&aspen_id).await.unwrap().deliveries[0].status,
        "uncertain"
    );
    assert!(matches!(
        reopened.dispatch_chat_delivery(&aspen_id, id).await,
        Err(Error::Conflict)
    ));
    let accepted = reopened
        .chat_delivery_receipt(
            &aspen_id,
            id,
            DeliveryReceipt {
                status: "notified".into(),
                native_request_id: Some("native-turn-1".into()),
                reason: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(accepted.status, "notified");
    // A native queue can lose what it accepted; that never makes the delivery dispatchable.
    let lost = reopened
        .chat_delivery_receipt(&aspen_id, id, receipt("uncertain"))
        .await
        .unwrap();
    assert_eq!(lost.status, "uncertain");
    assert!(matches!(
        reopened.dispatch_chat_delivery(&aspen_id, id).await,
        Err(Error::Conflict)
    ));
    assert!(matches!(
        reopened
            .chat_delivery_receipt(
                &aspen_id,
                id,
                DeliveryReceipt {
                    status: "read".into(),
                    native_request_id: Some("another-turn".into()),
                    reason: None,
                }
            )
            .await,
        Err(Error::Conflict)
    ));
    reopened
        .chat_delivery_receipt(&aspen_id, id, receipt("read"))
        .await
        .unwrap();
    assert!(matches!(
        reopened
            .chat_delivery_receipt(&aspen_id, id, receipt("notified"))
            .await,
        Err(Error::Conflict)
    ));
    assert!(
        reopened
            .chat_inbox(&aspen_id)
            .await
            .unwrap()
            .deliveries
            .is_empty()
    );
}

#[tokio::test]
async fn explicit_reply_and_final_fallback_share_one_message_and_only_the_recipient_can_reply() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    let room = f.room(&[&aspen, &birch]).await;
    let sent = f
        .store
        .send_chat_message(&f.owner, &room.id, message("question"))
        .await
        .unwrap();
    let delivery = &delivery_for(&sent.message, &aspen).id;
    let mut reply = message("answer");
    reply.reply_to_delivery_id = Some(delivery.clone());
    assert!(matches!(
        f.store
            .send_chat_message(&aspen_id, &room.id, reply.clone())
            .await,
        Err(Error::Conflict)
    ));
    f.store
        .dispatch_chat_delivery(&aspen_id, delivery)
        .await
        .unwrap();
    assert!(matches!(
        f.store
            .send_chat_message(&birch_id, &room.id, reply.clone())
            .await,
        Err(Error::Forbidden)
    ));
    let first = f
        .store
        .send_chat_message(&aspen_id, &room.id, reply.clone())
        .await
        .unwrap();
    reply.id = Uuid::new_v4().to_string();
    let fallback = f
        .store
        .send_chat_message(&aspen_id, &room.id, reply.clone())
        .await
        .unwrap();
    assert!(!fallback.created);
    assert_eq!(first.message.id, fallback.message.id);
    assert_eq!(first.message.deliveries.len(), 1);
    assert_eq!(delivery_for(&first.message, &birch).status, "stored");
    reply.text = "different fallback".into();
    assert!(matches!(
        f.store.send_chat_message(&aspen_id, &room.id, reply).await,
        Err(Error::Conflict)
    ));
    let page = f
        .store
        .chat_messages(&f.owner, &room.id, 0, 100)
        .await
        .unwrap();
    assert_eq!(page.messages.len(), 2);
    assert_eq!(delivery_for(&page.messages[0], &aspen).status, "read");
    assert_eq!(delivery_for(&page.messages[0], &birch).status, "stored");
}

/// Work no chat message started still asks the owner: the request belongs to the session.
#[tokio::test]
async fn a_request_is_recorded_whole_however_long_it_is() {
    let f = Fixture::new().await;
    let (_aspen, aspen_id) = f.hire("aspen", None).await;
    let (summary, command) = ("è".repeat(4_000), "x".repeat(600 * 1024));
    let approval = f
        .store
        .create_chat_approval(
            &aspen_id,
            CreateChatApproval {
                id: Uuid::new_v4().to_string(),
                delivery_id: None,
                native_request_id: "native-long".into(),
                kind: "permission".into(),
                summary: summary.clone(),
                details: json!({ "command": command }),
            },
        )
        .await
        .unwrap();
    assert_eq!(approval.summary, summary);
    assert_eq!(approval.details["command"], command);
}

#[tokio::test]
async fn a_session_asks_the_owner_without_a_chat() {
    let f = Fixture::new().await;
    let (_aspen, aspen_id) = f.hire("aspen", None).await;
    let (_birch, birch_id) = f.hire("birch", None).await;
    let approval = f
        .store
        .create_chat_approval(
            &aspen_id,
            CreateChatApproval {
                id: Uuid::new_v4().to_string(),
                delivery_id: None,
                native_request_id: "native-unprompted".into(),
                kind: "permission".into(),
                summary: "Run a fixture command".into(),
                details: json!({"command":"true"}),
            },
        )
        .await
        .unwrap();
    assert_eq!(approval.status, "pending");
    assert!(approval.conversation_id.is_none() && approval.delivery_id.is_none());
    assert_eq!(approval.session_id, aspen_id.session_id.clone().unwrap());
    assert!(f.store.chat_approvals(&birch_id).await.unwrap().is_empty());
    // Only an agent session asks, and only for itself.
    assert!(matches!(
        f.store
            .create_chat_approval(
                &f.owner,
                CreateChatApproval {
                    id: Uuid::new_v4().to_string(),
                    delivery_id: None,
                    native_request_id: "owner".into(),
                    kind: "permission".into(),
                    summary: "Not an agent".into(),
                    details: json!({}),
                },
            )
            .await,
        Err(Error::Forbidden)
    ));
    let decided = f
        .store
        .decide_chat_approval(&f.owner, &approval.id, decision("allow"))
        .await
        .unwrap();
    assert_eq!(decided.decision.as_deref(), Some("allow"));
    f.store
        .dispatch_chat_approval(&aspen_id, &approval.id)
        .await
        .unwrap();
}

/// A question is answered, not decided, and only with what it offers.
#[tokio::test]
async fn the_owner_answers_a_question_within_what_it_offers() {
    let f = Fixture::new().await;
    let (_aspen, aspen_id) = f.hire("aspen", None).await;
    let question = f
        .store
        .create_chat_approval(
            &aspen_id,
            CreateChatApproval {
                id: Uuid::new_v4().to_string(),
                delivery_id: None,
                native_request_id: "native-question".into(),
                kind: "question".into(),
                summary: "Which library?".into(),
                details: json!({"questions":[{"id":"lib","question":"Which library?",
                    "options":[{"label":"date-fns"},{"label":"luxon"}],"multiple":false,"other":false}]}),
            },
        )
        .await
        .unwrap();
    assert_eq!(question.kind, "question");
    assert!(matches!(
        f.store
            .decide_chat_approval(&f.owner, &question.id, decision("allow"))
            .await,
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        f.store
            .answer_chat_approval(
                &f.owner,
                &question.id,
                json!({"answers":{"lib":["moment"]}})
            )
            .await,
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        f.store
            .answer_chat_approval(
                &aspen_id,
                &question.id,
                json!({"answers":{"lib":["luxon"]}})
            )
            .await,
        Err(Error::Forbidden)
    ));
    let answer = json!({"answers":{"lib":["luxon"]}});
    let answered = f
        .store
        .answer_chat_approval(&f.owner, &question.id, answer.clone())
        .await
        .unwrap();
    assert_eq!(answered.status, "decided");
    assert_eq!(answered.answer, Some(answer.clone()));
    assert!(answered.decision.is_none());
    // The same answer again changes nothing; another one is a conflict.
    f.store
        .answer_chat_approval(&f.owner, &question.id, answer)
        .await
        .unwrap();
    assert!(matches!(
        f.store
            .answer_chat_approval(
                &f.owner,
                &question.id,
                json!({"answers":{"lib":["date-fns"]}})
            )
            .await,
        Err(Error::Conflict)
    ));
    assert_eq!(
        f.store.chat_inbox(&aspen_id).await.unwrap().approvals[0].answer,
        Some(json!({"answers":{"lib":["luxon"]}}))
    );
}

/// A secret answer reaches the session that asked, and is never written to the database or
/// shown to anyone else; once the session has it, the kernel keeps it no longer.
#[tokio::test]
async fn a_secret_answer_reaches_its_session_and_is_never_written_down() {
    let f = Fixture::new().await;
    let (_aspen, aspen_id) = f.hire("aspen", None).await;
    let question = f
        .store
        .create_chat_approval(
            &aspen_id,
            CreateChatApproval {
                id: Uuid::new_v4().to_string(),
                delivery_id: None,
                native_request_id: "native-secret".into(),
                kind: "question".into(),
                summary: "Sign in".into(),
                details: json!({"questions":[
                    {"id":"key","question":"API key?","options":[],"other":true,"secret":true},
                    {"id":"lib","question":"Which library?","options":[{"label":"luxon"}]}]}),
            },
        )
        .await
        .unwrap();
    let secret = Uuid::new_v4().to_string();
    let answer = json!({"answers":{"key":[secret],"lib":["luxon"]}});
    let answered = f
        .store
        .answer_chat_approval(&f.owner, &question.id, answer.clone())
        .await
        .unwrap();
    assert_eq!(answered.status, "decided");
    assert!(!json!(answered).to_string().contains(&secret));
    let stored: String = f
        .scalar(&format!(
            "SELECT answer_json FROM tool_approvals WHERE id='{}'",
            question.id
        ))
        .await;
    assert!(!stored.contains(&secret), "the secret is in the database");
    // Its person sees what they chose, not the secret; the session has all of it.
    let shown = f.store.chat_approvals(&f.owner).await.unwrap();
    assert!(!json!(shown).to_string().contains(&secret));
    assert_eq!(
        f.store.chat_inbox(&aspen_id).await.unwrap().approvals[0].answer,
        Some(answer.clone())
    );
    // The same answer again changes nothing.
    f.store
        .answer_chat_approval(&f.owner, &question.id, answer.clone())
        .await
        .unwrap();
    let dispatched = f
        .store
        .dispatch_chat_approval(&aspen_id, &question.id)
        .await
        .unwrap();
    assert_eq!(dispatched.answer, Some(answer));
    f.store
        .chat_approval_receipt(
            &aspen_id,
            &question.id,
            ApprovalReceipt {
                status: "delivered".into(),
                reason: None,
            },
        )
        .await
        .unwrap();
    let delivered = &f.store.chat_inbox(&aspen_id).await.unwrap().approvals[0];
    assert_eq!(delivered.status, "delivered");
    assert!(!json!(delivered).to_string().contains(&secret));
}

#[tokio::test]
async fn what_codex_was_allowed_for_the_session_is_not_asked_of_its_person_again() {
    let f = Fixture::new().await;
    let (_, aspen) = f.hire("aspen", None).await;
    let (_, birch) = f.hire("birch", None).await;
    let ask = async |who: &ChatIdentity, native: &str, command: &str| {
        f.store
            .create_chat_approval(
                who,
                CreateChatApproval {
                    id: Uuid::new_v4().to_string(),
                    delivery_id: None,
                    native_request_id: native.into(),
                    kind: "permission".into(),
                    summary: "Codex requests your permission".into(),
                    details: json!({"method": "item/commandExecution/requestApproval",
                        "params": {"command": command, "cwd": "/work", "itemId": native},
                        "scopes": ["once", "session"]}),
                },
            )
            .await
            .unwrap()
    };
    let decide = async |id: &str, scope: &str| {
        f.store
            .decide_chat_approval(
                &f.owner,
                id,
                ApprovalDecision {
                    decision: "allow".into(),
                    scope: Some(scope.into()),
                    reason: None,
                },
            )
            .await
            .unwrap()
    };
    let once = ask(&aspen, "1", "bun test").await;
    decide(&once.id, "once").await;
    let session = ask(&aspen, "2", "bun test").await;
    assert_eq!(session.status, "pending");
    decide(&session.id, "session").await;
    let again = ask(&aspen, "3", "bun test").await;
    assert_eq!(again.status, "decided");
    assert_eq!(again.decision.as_deref(), Some("allow"));
    assert_eq!(again.scope.as_deref(), Some("session"));
    // Another command, and another session, are other permissions.
    assert_eq!(ask(&aspen, "4", "bun run").await.status, "pending");
    assert_eq!(ask(&birch, "5", "bun test").await.status, "pending");
}

#[tokio::test]
async fn approvals_require_owner_decision_and_native_dispatch_is_never_replayed() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    let room = f.room(&[&aspen, &birch]).await;
    let sent = f
        .store
        .send_chat_message(&f.owner, &room.id, message("request"))
        .await
        .unwrap();
    let delivery = &delivery_for(&sent.message, &aspen).id;
    f.store
        .dispatch_chat_delivery(&aspen_id, delivery)
        .await
        .unwrap();
    let approval = f
        .store
        .create_chat_approval(
            &aspen_id,
            CreateChatApproval {
                id: Uuid::new_v4().to_string(),
                delivery_id: Some(delivery.clone()),
                native_request_id: "native-approval".into(),
                kind: "permission".into(),
                summary: "Read a fixture file".into(),
                details: json!({"path":"fixture.txt"}),
            },
        )
        .await
        .unwrap();
    assert_eq!(approval.status, "pending");
    assert!(approval.decision.is_none());
    assert!(f.store.chat_approvals(&birch_id).await.unwrap().is_empty());
    assert!(matches!(
        f.store
            .decide_chat_approval(&aspen_id, &approval.id, decision("allow"))
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        f.store
            .dispatch_chat_approval(&aspen_id, &approval.id)
            .await,
        Err(Error::Conflict)
    ));
    f.store
        .decide_chat_approval(&f.owner, &approval.id, decision("deny"))
        .await
        .unwrap();
    f.store
        .decide_chat_approval(&f.owner, &approval.id, decision("deny"))
        .await
        .unwrap();
    assert!(matches!(
        f.store
            .decide_chat_approval(&f.owner, &approval.id, decision("allow"))
            .await,
        Err(Error::Conflict)
    ));
    assert_eq!(
        f.store.chat_inbox(&aspen_id).await.unwrap().approvals[0]
            .decision
            .as_deref(),
        Some("deny")
    );
    let (a, b) = tokio::join!(
        f.store.dispatch_chat_approval(&aspen_id, &approval.id),
        f.store.dispatch_chat_approval(&aspen_id, &approval.id)
    );
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    let reopened = f.db.open().await;
    assert!(matches!(
        reopened
            .dispatch_chat_approval(&aspen_id, &approval.id)
            .await,
        Err(Error::Conflict)
    ));
    let result = reopened
        .chat_approval_receipt(
            &aspen_id,
            &approval.id,
            ApprovalReceipt {
                status: "delivered".into(),
                reason: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(result.decision.as_deref(), Some("deny"));
    assert!(matches!(
        reopened
            .chat_approval_receipt(
                &aspen_id,
                &approval.id,
                ApprovalReceipt {
                    status: "uncertain".into(),
                    reason: None,
                }
            )
            .await,
        Err(Error::Conflict)
    ));
    let closed = reopened
        .create_chat_approval(
            &aspen_id,
            CreateChatApproval {
                id: Uuid::new_v4().to_string(),
                delivery_id: Some(delivery.clone()),
                native_request_id: "native-cancelled".into(),
                kind: "permission".into(),
                summary: "Cancelled prompt".into(),
                details: json!({}),
            },
        )
        .await
        .unwrap();
    let closed = reopened
        .chat_approval_receipt(
            &aspen_id,
            &closed.id,
            ApprovalReceipt {
                status: "resolved".into(),
                reason: Some("Runtime cancelled its request".into()),
            },
        )
        .await
        .unwrap();
    assert!(closed.decision.is_none());
    assert!(matches!(
        reopened
            .decide_chat_approval(&f.owner, &closed.id, decision("allow"))
            .await,
        Err(Error::Conflict)
    ));
    let events = reopened.pending_chat_events(1000).await.unwrap();
    for event in events
        .iter()
        .filter(|e| e.payload["type"] == "approval.changed")
    {
        assert!(!event.actor_ids.contains(&birch.actor.as_ref().unwrap().id));
        assert!(event.payload.get("details").is_none());
    }
}

#[tokio::test]
async fn outbox_rechecks_membership_before_notifying_a_removed_member() {
    let f = Fixture::new().await;
    let (aspen, _) = f.hire("aspen", None).await;
    let room = f.room(&[&aspen]).await;
    f.clear_outbox().await;
    f.store
        .send_chat_message(&f.owner, &room.id, message("membership fixture"))
        .await
        .unwrap();
    f.exec(
        "DELETE FROM conversation_members WHERE conversation_id=$1 AND actor_id=$2",
        vec![
            room.id.clone().into(),
            aspen.actor.as_ref().unwrap().id.clone().into(),
        ],
    )
    .await;
    let events = f.store.pending_chat_events(100).await.unwrap();
    assert_eq!(events[0].actor_ids, vec![f.owner.actor_id.clone().unwrap()]);
}

/// One row per native session of an agent: every relink keeps its ID and replaces only the
/// token, so the owner lists each native session once.
#[tokio::test]
async fn relinks_keep_one_session_per_native_context() {
    let f = Fixture::new().await;
    let (cedar, _) = f.hire("cedar", None).await;
    let (birch, _) = f.hire("birch", None).await;
    let mut token = cedar.token.clone();
    for _ in 0..3 {
        let next = relink(&f, &cedar, true).await.unwrap();
        assert_eq!(next.session.id, cedar.session.id);
        assert!(matches!(
            f.store.chat_identity(Some(&token)).await,
            Err(Error::Unauthorized)
        ));
        token = next.token;
    }
    f.store.chat_identity(Some(&token)).await.unwrap();
    let listed: Vec<String> = f
        .store
        .sessions(&f.owner)
        .await
        .unwrap()
        .into_iter()
        .map(|s| s.id)
        .collect();
    assert_eq!(listed, [cedar.session.id.clone(), birch.session.id.clone()]);
}

async fn relink(
    f: &Fixture,
    session: &IssuedChatSession,
    resume: bool,
) -> Result<IssuedChatSession, Error> {
    f.store
        .hire_chat_session(
            &f.owner,
            HireChatSession {
                name: "".into(),
                actor_id: Some(session.actor.as_ref().unwrap().id.clone()),
                harness: Harness::ClaudeCode,
                native_session_id: session.session.native_session_id.clone(),
                title: "cedar session".into(),
                workspace: session.session.workspace.clone(),
                native_locator: json!({"fixture":"x"}),
                resume,
            },
        )
        .await
}

/// A link that cannot be confirmed loses its token and waits for attention, never stopped:
/// the next relink continues the same session. Only the owner's Stop ends it, and then no
/// relink continues it until the owner decides again.
#[tokio::test]
async fn a_failed_link_waits_for_a_relink_unless_the_owner_stopped_the_session() {
    let f = Fixture::new().await;
    let (cedar, _) = f.hire("cedar", None).await;
    let issued = relink(&f, &cedar, true).await.unwrap();
    assert!(
        !f.store
            .fail_chat_link(&f.owner, &cedar.session.id, zerolux::chat::LINK_FAILED)
            .await
            .unwrap()
    );
    let session = f
        .store
        .chat_session(&f.owner, &cedar.session.id)
        .await
        .unwrap();
    assert_eq!(session.status, "attention");
    assert!(session.stopped_at.is_none());
    assert_eq!(
        session.attention_reason.as_deref(),
        Some(zerolux::chat::LINK_FAILED)
    );
    assert!(matches!(
        f.store.chat_identity(Some(&issued.token)).await,
        Err(Error::Unauthorized)
    ));
    assert!(
        f.store
            .relink_wanted("claude-code", &cedar.session.native_session_id)
            .await
            .unwrap()
    );
    let again = relink(&f, &cedar, true).await.unwrap();
    assert_eq!(again.session.id, cedar.session.id);
    assert_eq!(again.session.status, "connecting");
    assert!(again.session.attention_reason.is_none());

    // The owner's Stop wins: a failed link changes nothing, no relink continues it.
    f.store
        .stop_chat_session(&f.owner, &cedar.session.id)
        .await
        .unwrap();
    assert!(
        f.store
            .fail_chat_link(&f.owner, &cedar.session.id, "retry")
            .await
            .unwrap()
    );
    assert!(
        !f.store
            .relink_wanted("claude-code", &cedar.session.native_session_id)
            .await
            .unwrap()
    );
    assert!(matches!(
        relink(&f, &cedar, true).await,
        Err(Error::StoppedByOwner)
    ));
    let (_, already) = f
        .store
        .stop_chat_session_with_state(&f.owner, &cedar.session.id)
        .await
        .unwrap();
    assert!(already);
    // An explicit hire is the owner's new decision: the same session continues.
    let resumed = relink(&f, &cedar, false).await.unwrap();
    assert_eq!(resumed.session.id, cedar.session.id);
    assert!(resumed.session.stopped_at.is_none());
    // A live session is not hired again.
    assert!(matches!(
        relink(&f, &cedar, false).await,
        Err(Error::Conflict)
    ));
}

/// While working, a session may say which chat its turn is about: one of its own chats,
/// and only while it works; idle or unknown clears it.
#[tokio::test]
async fn activity_names_a_chat_only_while_working_and_only_its_own() {
    let f = Fixture::new().await;
    let (cedar, cedar_id) = f.hire("cedar", None).await;
    let (maple, _) = f.hire("maple", None).await;
    let room = f.room(&[&cedar]).await;
    let other = f.room(&[&maple]).await;
    let session = f
        .store
        .set_chat_session_activity(
            &cedar_id,
            &cedar.session.id,
            Some("working".into()),
            Some(room.id.clone()),
        )
        .await
        .unwrap();
    assert_eq!(
        session.activity_conversation_id.as_deref(),
        Some(room.id.as_str())
    );
    assert!(matches!(
        f.store
            .set_chat_session_activity(
                &cedar_id,
                &cedar.session.id,
                Some("working".into()),
                Some(other.id.clone()),
            )
            .await,
        Err(Error::Forbidden)
    ));
    let session = f
        .store
        .set_chat_session_activity(
            &cedar_id,
            &cedar.session.id,
            Some("idle".into()),
            Some(room.id),
        )
        .await
        .unwrap();
    assert_eq!(session.activity.as_deref(), Some("idle"));
    assert!(session.activity_conversation_id.is_none());
}

/// Threads: opened once per root and joined by everyone else, with rosters merged in one
/// transaction; a roster with an outsider is refused whole; the audience is the parent's,
/// so one session serves threads of different participants; the owner reads but does not
/// receive; the final reply to the parent stays available.
#[tokio::test]
async fn threads_open_or_join_at_a_root_with_the_parents_audience() {
    let f = Fixture::new().await;
    let (a, a_id) = f.hire("a", None).await;
    let (b, b_id) = f.hire("b", None).await;
    let (c, _) = f.hire("c", None).await;
    let (d, _) = f.hire("d", None).await;
    let (e, e_id) = f.hire("e", None).await;
    let (outsider, _) = f.hire("outsider", None).await;
    let team = f.room(&[&a, &b, &c, &d, &e]).await;
    let root = f
        .store
        .send_chat_message(
            &f.owner,
            &team.id,
            SendChatMessage {
                id: Uuid::new_v4().to_string(),
                text: "Please plan the release".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    let a_delivery = root
        .message
        .deliveries
        .iter()
        .find(|d| d.actor_id == a.actor.as_ref().unwrap().id)
        .unwrap()
        .id
        .clone();
    // A opens at the root through its delivery; B opens at the same root by message id.
    let first = f
        .store
        .open_thread(
            &a_id,
            &team.id,
            OpenThread {
                root: a_delivery,
                title: "release plan".into(),
                participants: vec![c.actor.as_ref().unwrap().id.clone()],
            },
        )
        .await
        .unwrap();
    assert!(first.created);
    let second = f
        .store
        .open_thread(
            &b_id,
            &team.id,
            OpenThread {
                root: root.message.id.clone(),
                title: "release schedule".into(),
                participants: vec![d.actor.as_ref().unwrap().id.clone()],
            },
        )
        .await
        .unwrap();
    assert!(!second.created);
    assert_eq!(second.conversation.id, first.conversation.id);
    assert_eq!(second.conversation.title, "release plan");
    let mut roster: Vec<_> = second
        .conversation
        .members
        .iter()
        .map(|m| m.name.clone())
        .collect();
    roster.sort();
    assert_eq!(roster, ["a", "b", "c", "d"]);
    // An outsider in the roster refuses the whole request: nothing joins.
    assert!(matches!(
        f.store
            .open_thread(
                &a_id,
                &team.id,
                OpenThread {
                    root: root.message.id.clone(),
                    title: "x".into(),
                    participants: vec![outsider.actor.as_ref().unwrap().id.clone()],
                },
            )
            .await,
        Err(Error::Invalid(_))
    ));
    // One send: one delivery per other participant, none for the owner.
    let thread_id = first.conversation.id.clone();
    let said = f
        .store
        .send_chat_message(
            &a_id,
            &thread_id,
            SendChatMessage {
                id: Uuid::new_v4().to_string(),
                text: "Proposal: ship Friday".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    let mut recipients: Vec<_> = said
        .message
        .deliveries
        .iter()
        .map(|d| d.actor_id.clone())
        .collect();
    recipients.sort();
    let mut expected = vec![
        b.actor.as_ref().unwrap().id.clone(),
        c.actor.as_ref().unwrap().id.clone(),
        d.actor.as_ref().unwrap().id.clone(),
    ];
    expected.sort();
    assert_eq!(recipients, expected);
    // An agent of the parent who is not a participant reads the thread (the audience is the
    // parent's) and cannot write in it.
    let page = f
        .store
        .chat_messages(&e_id, &thread_id, 0, 10)
        .await
        .unwrap();
    assert_eq!(page.messages.len(), 1);
    assert!(matches!(
        f.store
            .send_chat_message(
                &e_id,
                &thread_id,
                SendChatMessage {
                    id: Uuid::new_v4().to_string(),
                    text: "may I".into(),
                    reply_to_delivery_id: None,
                },
            )
            .await,
        Err(Error::Forbidden)
    ));
    // The non-participant sees the thread listed among their conversations, open.
    assert!(
        f.store
            .conversations(&e_id)
            .await
            .unwrap()
            .iter()
            .any(|c| c.id == thread_id && c.closed_at.is_none())
    );
    // The owner reads the thread without being a participant; writing in it is refused.
    let page = f
        .store
        .chat_messages(&f.owner, &thread_id, 0, 10)
        .await
        .unwrap();
    assert_eq!(page.messages.len(), 1);
    assert!(matches!(
        f.store
            .send_chat_message(
                &f.owner,
                &thread_id,
                SendChatMessage {
                    id: Uuid::new_v4().to_string(),
                    text: "me too".into(),
                    reply_to_delivery_id: None,
                },
            )
            .await,
        Err(Error::Forbidden)
    ));
    assert!(
        f.store
            .conversations(&f.owner)
            .await
            .unwrap()
            .iter()
            .any(|c| c.id == thread_id && c.parent_id.as_deref() == Some(team.id.as_str()))
    );
    // The same session serves two threads of different participants: the audience is the
    // parent's, so no other audience is known. A second thread needs another root.
    let other_root = f
        .store
        .send_chat_message(
            &f.owner,
            &team.id,
            SendChatMessage {
                id: Uuid::new_v4().to_string(),
                text: "And the docs?".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    f.store
        .open_thread(
            &a_id,
            &team.id,
            OpenThread {
                root: other_root.message.id.clone(),
                title: "docs".into(),
                participants: vec![b.actor.as_ref().unwrap().id.clone()],
            },
        )
        .await
        .unwrap();
    // The final reply to the parent's delivery is still A's to give, after the thread.
    let a_root_delivery = root
        .message
        .deliveries
        .iter()
        .find(|d| d.actor_id == a.actor.as_ref().unwrap().id)
        .unwrap()
        .id
        .clone();
    f.store
        .dispatch_chat_delivery(&a_id, &a_root_delivery)
        .await
        .unwrap();
    f.store
        .chat_delivery_receipt(
            &a_id,
            &a_root_delivery,
            DeliveryReceipt {
                status: "notified".into(),
                reason: None,
                native_request_id: None,
            },
        )
        .await
        .unwrap();
    f.store
        .send_chat_message(
            &a_id,
            &team.id,
            SendChatMessage {
                id: Uuid::new_v4().to_string(),
                text: "We ship Friday".into(),
                reply_to_delivery_id: Some(a_root_delivery),
            },
        )
        .await
        .unwrap();
    // Closing: a participant may; afterwards writing stops, reading stays.
    let closed = f.store.close_thread(&b_id, &thread_id).await.unwrap();
    assert!(closed.closed_at.is_some());
    assert!(matches!(
        f.store
            .send_chat_message(
                &a_id,
                &thread_id,
                SendChatMessage {
                    id: Uuid::new_v4().to_string(),
                    text: "late".into(),
                    reply_to_delivery_id: None,
                },
            )
            .await,
        Err(Error::Invalid(_))
    ));
    // A retry of the message saved before the close returns it unchanged.
    let retried = f
        .store
        .send_chat_message(
            &a_id,
            &thread_id,
            SendChatMessage {
                id: said.message.id.clone(),
                text: "Proposal: ship Friday".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(retried.message.seq, said.message.seq);
    // Closed: a new thread may open at the same root.
    let again = f
        .store
        .open_thread(
            &a_id,
            &team.id,
            OpenThread {
                root: root.message.id.clone(),
                title: "release plan, part two".into(),
                participants: vec![],
            },
        )
        .await
        .unwrap();
    assert!(again.created);
}

#[tokio::test]
async fn a_thread_rests_with_its_chat_and_still_delivers_what_was_written_before_closing() {
    let f = Fixture::new().await;
    let (a, a_id) = f.hire("a", None).await;
    let (b, b_id) = f.hire("b", None).await;
    let team = f.room(&[&a, &b]).await;
    let root = f
        .store
        .send_chat_message(
            &f.owner,
            &team.id,
            SendChatMessage {
                id: Uuid::new_v4().to_string(),
                text: "Plan it".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    let thread = f
        .store
        .open_thread(
            &a_id,
            &team.id,
            OpenThread {
                root: root.message.id.clone(),
                title: "plan".into(),
                participants: vec![b.actor.as_ref().unwrap().id.clone()],
            },
        )
        .await
        .unwrap()
        .conversation;
    let say = |text: &str| SendChatMessage {
        id: Uuid::new_v4().to_string(),
        text: text.into(),
        reply_to_delivery_id: None,
    };
    let first = f
        .store
        .send_chat_message(&a_id, &thread.id, say("one"))
        .await
        .unwrap();
    // Published to the thread's audience: the owner reads it live, like the participants.
    let published = f.store.pending_chat_events(1000).await.unwrap();
    let event = published
        .iter()
        .find(|e| {
            e.payload["type"] == "message.created" && e.payload["message_id"] == first.message.id
        })
        .unwrap();
    assert!(event.actor_ids.contains(f.owner.actor_id.as_ref().unwrap()));
    assert!(event.actor_ids.contains(&b.actor.as_ref().unwrap().id));
    let first = first.message.deliveries[0].id.clone();
    // Pausing the chat pauses its threads; a thread has no pause of its own.
    f.store
        .pause_conversation(&f.owner, &team.id, true)
        .await
        .unwrap();
    let paused =
        |all: Vec<Conversation>| all.into_iter().find(|c| c.id == thread.id).unwrap().paused;
    assert!(paused(f.store.conversations(&b_id).await.unwrap()));
    let offered = |inbox: ChatInbox, id: &str| inbox.deliveries.iter().any(|d| d.id == id);
    assert!(!offered(f.store.chat_inbox(&b_id).await.unwrap(), &first));
    assert!(matches!(
        f.store.dispatch_chat_delivery(&b_id, &first).await,
        Err(Error::Conflict)
    ));
    assert!(matches!(
        f.store
            .pause_conversation(&f.owner, &thread.id, false)
            .await,
        Err(Error::Invalid(_))
    ));
    f.store
        .pause_conversation(&f.owner, &team.id, false)
        .await
        .unwrap();
    assert!(!paused(f.store.conversations(&b_id).await.unwrap()));
    assert!(offered(f.store.chat_inbox(&b_id).await.unwrap(), &first));
    f.store.dispatch_chat_delivery(&b_id, &first).await.unwrap();
    // Closing stops new messages, not the ones written before it: they are still delivered.
    let second = f
        .store
        .send_chat_message(&a_id, &thread.id, say("two"))
        .await
        .unwrap();
    let second = second.message.deliveries[0].id.clone();
    f.store.close_thread(&a_id, &thread.id).await.unwrap();
    assert!(
        f.store
            .send_chat_message(&a_id, &thread.id, say("three"))
            .await
            .is_err()
    );
    assert!(offered(f.store.chat_inbox(&b_id).await.unwrap(), &second));
    f.store
        .dispatch_chat_delivery(&b_id, &second)
        .await
        .unwrap();
}

fn actor_of(agent: &IssuedChatSession) -> String {
    agent.actor.as_ref().unwrap().id.clone()
}

fn thread_on(root: &str, title: &str, participants: &[&IssuedChatSession]) -> OpenThread {
    OpenThread {
        root: root.into(),
        title: title.into(),
        participants: participants.iter().map(|a| actor_of(a)).collect(),
    }
}

/// A thread opens on a message of a thread with a chat thread's rules: one per message, its
/// participants agents of the thread it hangs under, read by whoever reads that thread,
/// written and received by its participants, and closed like any other.
#[tokio::test]
async fn a_thread_opens_in_a_thread_with_the_rules_of_a_chats_thread() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    let (cedar, cedar_id) = f.hire("cedar", None).await;
    let (maple, maple_id) = f.hire("maple", None).await;
    let (olive, olive_id) = f.hire("olive", None).await;
    let team = f.room(&[&aspen, &birch, &cedar, &maple]).await;
    let root = f
        .store
        .send_chat_message(&f.owner, &team.id, message("Plan the release"))
        .await
        .unwrap()
        .message;
    let plan = f
        .store
        .open_thread(
            &aspen_id,
            &team.id,
            thread_on(&root.id, "plan", &[&birch, &cedar]),
        )
        .await
        .unwrap()
        .conversation;
    let proposal = f
        .store
        .send_chat_message(&aspen_id, &plan.id, message("Ship Friday"))
        .await
        .unwrap()
        .message;
    // birch opens a thread on aspen's message in the thread, through its delivery.
    let opened = f
        .store
        .open_thread(
            &birch_id,
            &plan.id,
            thread_on(&delivery_for(&proposal, &birch).id, "tests", &[&cedar]),
        )
        .await
        .unwrap();
    assert!(opened.created);
    let tests = opened.conversation;
    assert_eq!(tests.kind, "thread");
    assert_eq!(tests.parent_id.as_deref(), Some(plan.id.as_str()));
    assert_eq!(tests.root_message_id.as_deref(), Some(proposal.id.as_str()));
    // One per message: opened again there, it is joined, with both rosters.
    let again = f
        .store
        .open_thread(&aspen_id, &plan.id, thread_on(&proposal.id, "other", &[]))
        .await
        .unwrap();
    assert!(!again.created);
    assert_eq!(again.conversation.id, tests.id);
    let mut roster: Vec<_> = again
        .conversation
        .members
        .iter()
        .map(|m| m.name.clone())
        .collect();
    roster.sort();
    assert_eq!(roster, ["aspen", "birch", "cedar"]);
    // Its participants are agents of the thread it hangs under, and its root a message there:
    // maple is in the chat, not in that thread.
    for (who, open) in [
        (&birch_id, thread_on(&proposal.id, "x", &[&maple])),
        (&maple_id, thread_on(&proposal.id, "x", &[])),
        (&birch_id, thread_on(&root.id, "x", &[])),
    ] {
        assert!(matches!(
            f.store.open_thread(who, &plan.id, open).await,
            Err(Error::Invalid(_))
        ));
    }
    // Its participants write and receive: one send reaches every other participant.
    let said = f
        .store
        .send_chat_message(&cedar_id, &tests.id, message("Two tests fail"))
        .await
        .unwrap()
        .message;
    let mut recipients: Vec<_> = said.deliveries.iter().map(|d| d.actor_id.clone()).collect();
    recipients.sort();
    let mut expected = vec![actor_of(&aspen), actor_of(&birch)];
    expected.sort();
    assert_eq!(recipients, expected);
    for agent in [&aspen_id, &birch_id] {
        let inbox = f.store.chat_inbox(agent).await.unwrap();
        assert!(inbox.deliveries.iter().any(|d| d.message.id == said.id));
        assert!(inbox.conversations.iter().any(|c| c.id == tests.id));
    }
    // Whoever reads the thread it hangs under reads it, and does not write in it.
    for reader in [&f.owner, &maple_id] {
        let page = f
            .store
            .chat_messages(reader, &tests.id, 0, 10)
            .await
            .unwrap();
        assert_eq!(page.messages.len(), 1);
        assert!(
            f.store
                .conversations(reader)
                .await
                .unwrap()
                .iter()
                .any(|c| c.id == tests.id && c.parent_id.as_deref() == Some(plan.id.as_str()))
        );
        assert!(matches!(
            f.store
                .send_chat_message(reader, &tests.id, message("me too"))
                .await,
            Err(Error::Forbidden)
        ));
    }
    // Whoever is not in the chat reads none of it.
    assert!(matches!(
        f.store.chat_messages(&olive_id, &tests.id, 0, 10).await,
        Err(Error::Forbidden)
    ));
    assert!(
        !f.store
            .conversations(&olive_id)
            .await
            .unwrap()
            .iter()
            .any(|c| c.id == tests.id)
    );
    // What happens in it reaches its readers, the chat's members, and no one else.
    let event = f
        .store
        .pending_chat_events(1000)
        .await
        .unwrap()
        .into_iter()
        .find(|e| e.payload["type"] == "message.created" && e.payload["message_id"] == said.id)
        .unwrap();
    for reader in [f.owner.actor_id.clone().unwrap(), actor_of(&maple)] {
        assert!(event.actor_ids.contains(&reader));
    }
    assert!(!event.actor_ids.contains(&actor_of(&olive)));
    // The owner reads it as far as it goes, as any chat.
    assert_eq!(
        f.store
            .mark_read(&f.owner, "conversation", &tests.id, said.seq)
            .await
            .unwrap(),
        said.seq
    );
    // Closed by a participant: writing stops, reading stays, the thread above stays open, and
    // a new one may open on the same message.
    let closed = f.store.close_thread(&cedar_id, &tests.id).await.unwrap();
    assert!(closed.closed_at.is_some());
    assert!(matches!(
        f.store
            .send_chat_message(&aspen_id, &tests.id, message("late"))
            .await,
        Err(Error::Invalid(_))
    ));
    let page = f
        .store
        .chat_messages(&f.owner, &tests.id, 0, 10)
        .await
        .unwrap();
    assert_eq!(page.messages.len(), 1);
    let listed = f.store.conversations(&f.owner).await.unwrap();
    assert!(
        listed
            .iter()
            .any(|c| c.id == plan.id && c.closed_at.is_none())
    );
    assert!(
        f.store
            .open_thread(&birch_id, &plan.id, thread_on(&proposal.id, "again", &[]))
            .await
            .unwrap()
            .created
    );
}

/// Threads hang under threads at any depth and rest with their chat: a pause there holds what
/// waits three threads down, the readers of each thread hear of it, and resuming lets it go.
#[tokio::test]
async fn a_thread_three_threads_down_rests_with_its_chat() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let (birch, birch_id) = f.hire("birch", None).await;
    let (_, olive_id) = f.hire("olive", None).await;
    let team = f.room(&[&aspen, &birch]).await;
    // Each thread opens on the message written in the one above.
    let mut said = f
        .store
        .send_chat_message(&f.owner, &team.id, message("Plan it"))
        .await
        .unwrap()
        .message;
    let mut threads: Vec<Conversation> = Vec::new();
    for title in ["one", "two", "three"] {
        let parent = threads.last().map_or(&team.id, |t| &t.id).clone();
        let thread = f
            .store
            .open_thread(&aspen_id, &parent, thread_on(&said.id, title, &[&birch]))
            .await
            .unwrap()
            .conversation;
        assert_eq!(thread.parent_id.as_deref(), Some(parent.as_str()));
        said = f
            .store
            .send_chat_message(&aspen_id, &thread.id, message(title))
            .await
            .unwrap()
            .message;
        threads.push(thread);
    }
    let deepest = threads.last().unwrap().id.clone();
    let waiting = delivery_for(&said, &birch).id.clone();
    // The chat's readers read it; no one else does.
    assert_eq!(
        f.store
            .chat_messages(&f.owner, &deepest, 0, 10)
            .await
            .unwrap()
            .messages
            .len(),
        1
    );
    assert!(matches!(
        f.store.chat_messages(&olive_id, &deepest, 0, 10).await,
        Err(Error::Forbidden)
    ));
    // Pausing the chat pauses each thread under it; its readers hear of each.
    f.clear_outbox().await;
    f.store
        .pause_conversation(&f.owner, &team.id, true)
        .await
        .unwrap();
    let events = f.store.pending_chat_events(1000).await.unwrap();
    for thread in &threads {
        assert!(events.iter().any(|e| {
            e.payload["type"] == "conversation.changed"
                && e.payload["conversation_id"] == thread.id
                && e.actor_ids.contains(f.owner.actor_id.as_ref().unwrap())
        }));
    }
    let paused = |all: Vec<Conversation>| all.into_iter().find(|c| c.id == deepest).unwrap().paused;
    assert!(paused(f.store.conversations(&birch_id).await.unwrap()));
    let offered = |inbox: ChatInbox| inbox.deliveries.iter().any(|d| d.id == waiting);
    assert!(!offered(f.store.chat_inbox(&birch_id).await.unwrap()));
    assert!(matches!(
        f.store.dispatch_chat_delivery(&birch_id, &waiting).await,
        Err(Error::Conflict)
    ));
    // A thread has no pause of its own, at any depth.
    assert!(matches!(
        f.store.pause_conversation(&f.owner, &deepest, false).await,
        Err(Error::Invalid(_))
    ));
    // Resumed there, it goes on here.
    f.store
        .pause_conversation(&f.owner, &team.id, false)
        .await
        .unwrap();
    assert!(!paused(f.store.conversations(&birch_id).await.unwrap()));
    assert!(offered(f.store.chat_inbox(&birch_id).await.unwrap()));
    f.store
        .dispatch_chat_delivery(&birch_id, &waiting)
        .await
        .unwrap();
}

#[tokio::test]
async fn every_listed_chat_carries_its_newest_message() {
    let f = Fixture::new().await;
    let (a, a_id) = f.hire("a", None).await;
    let (b, _) = f.hire("b", None).await;
    let room = f.room(&[&a, &b]).await;
    // Empty: nothing to preview.
    assert!(room.last_message.is_none());
    let listed = f.store.conversations(&f.owner).await.unwrap();
    assert!(listed.iter().all(|c| c.last_message.is_none()));

    let send = |who: ChatIdentity, text: &str| {
        let (store, text, room) = (f.store.clone(), text.to_owned(), room.id.clone());
        async move {
            store
                .send_chat_message(
                    &who,
                    &room,
                    SendChatMessage {
                        id: Uuid::new_v4().to_string(),
                        text,
                        reply_to_delivery_id: None,
                    },
                )
                .await
                .unwrap()
                .message
        }
    };
    let first = send(f.owner.clone(), "Hello agent").await;
    let listed = f.store.conversations(&f.owner).await.unwrap();
    let chat = listed.iter().find(|c| c.id == room.id).unwrap();
    let last = chat.last_message.as_ref().unwrap();
    assert_eq!(
        (&last.author_id, &last.text, last.created_at),
        (
            f.owner.actor_id.as_ref().unwrap(),
            &"Hello agent".to_owned(),
            first.created_at
        )
    );
    assert_eq!(chat.last_seq, first.seq);

    // The newest wins, whoever wrote it, and the agent reads the same preview.
    let second = send(a_id.clone(), "Hello owner").await;
    for who in [&f.owner, &a_id] {
        let listed = f.store.conversations(who).await.unwrap();
        let chat = listed.iter().find(|c| c.id == room.id).unwrap();
        let last = chat.last_message.as_ref().unwrap();
        assert_eq!(
            (&last.author_id, &last.text, last.created_at),
            (
                &a.actor.as_ref().unwrap().id,
                &"Hello owner".to_owned(),
                second.created_at
            )
        );
        assert_eq!(chat.last_seq, second.seq);
    }

    // A thread previews its own messages, not its parent's; empty until someone writes in it.
    let thread = f
        .store
        .open_thread(
            &a_id,
            &room.id,
            OpenThread {
                root: second.id.clone(),
                title: "aside".into(),
                participants: vec![b.actor.as_ref().unwrap().id.clone()],
            },
        )
        .await
        .unwrap();
    let listed = f.store.conversations(&f.owner).await.unwrap();
    assert!(
        listed
            .iter()
            .find(|c| c.id == thread.conversation.id)
            .unwrap()
            .last_message
            .is_none()
    );
    f.store
        .send_chat_message(
            &a_id,
            &thread.conversation.id,
            SendChatMessage {
                id: Uuid::new_v4().to_string(),
                text: "In the thread".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    let listed = f.store.conversations(&f.owner).await.unwrap();
    let in_thread = listed
        .iter()
        .find(|c| c.id == thread.conversation.id)
        .unwrap();
    assert_eq!(
        in_thread.last_message.as_ref().unwrap().text,
        "In the thread"
    );
    let parent = listed.iter().find(|c| c.id == room.id).unwrap();
    assert_eq!(parent.last_message.as_ref().unwrap().text, "Hello owner");
}

#[tokio::test]
async fn an_agents_model_effort_and_harness_settings_are_the_owners_to_set() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    assert_eq!(aspen.actor.as_ref().unwrap().model, None);
    let set = |settings: AgentSettings| {
        f.store
            .set_agent_settings(&f.owner, &aspen.actor.as_ref().unwrap().id, settings)
    };
    // Model and effort for every harness; Claude Code's permission mode for a Claude agent.
    let actor = set(AgentSettings {
        model: Some(" claude-opus ".into()),
        effort: Some("high".into()),
        permission_mode: Some("acceptEdits".into()),
        ..AgentSettings::default()
    })
    .await
    .unwrap();
    assert_eq!(actor.model.as_deref(), Some("claude-opus"));
    assert_eq!(actor.effort.as_deref(), Some("high"));
    assert_eq!(actor.permission_mode.as_deref(), Some("acceptEdits"));
    // A field left out is unchanged; an empty one is cleared.
    let actor = set(AgentSettings {
        effort: Some("".into()),
        ..AgentSettings::default()
    })
    .await
    .unwrap();
    assert_eq!(actor.model.as_deref(), Some("claude-opus"));
    assert_eq!(actor.effort, None);
    // Another harness's setting, or an unknown value, is refused.
    for wrong in [
        AgentSettings {
            approval_policy: Some("never".into()),
            ..AgentSettings::default()
        },
        AgentSettings {
            permission_mode: Some("yolo".into()),
            ..AgentSettings::default()
        },
    ] {
        assert!(matches!(set(wrong).await, Err(Error::Invalid(_))));
    }
    // Only the owner sets them.
    assert!(matches!(
        f.store
            .set_agent_settings(
                &aspen_id,
                &aspen.actor.as_ref().unwrap().id,
                AgentSettings::default()
            )
            .await,
        Err(Error::Forbidden)
    ));
    let actor = f
        .store
        .workspace()
        .await
        .unwrap()
        .actors
        .into_iter()
        .find(|a| a.id == aspen.actor.as_ref().unwrap().id)
        .unwrap();
    assert_eq!(actor.model.as_deref(), Some("claude-opus"));
    assert_eq!(actor.effort, None);
    assert_eq!(actor.permission_mode.as_deref(), Some("acceptEdits"));
}

#[tokio::test]
async fn a_session_without_an_agent_is_the_owners_and_takes_no_part_in_chats() {
    let f = Fixture::new().await;
    let (free, identity) = f.hire("", None).await;
    assert!(free.actor.is_none());
    assert_eq!(free.session.actor_id, None);
    assert_eq!(identity.actor_id, None);
    assert_eq!(identity.addressee(), free.session.id);
    // No agent was created for it.
    let workspace = f.store.workspace().await.unwrap();
    assert!(workspace.actors.iter().all(|a| a.kind == "human"));
    // Its link works: inbox, requests to the owner.
    let inbox = f.store.chat_inbox(&identity).await.unwrap();
    assert!(inbox.conversations.is_empty() && inbox.deliveries.is_empty());
    f.store
        .create_chat_approval(
            &identity,
            CreateChatApproval {
                id: Uuid::new_v4().to_string(),
                delivery_id: None,
                native_request_id: "tool-1".into(),
                kind: "permission".into(),
                summary: "Run tests".into(),
                details: json!({}),
            },
        )
        .await
        .unwrap();
    let approvals = f.store.chat_approvals(&f.owner).await.unwrap();
    assert_eq!(approvals[0].actor_id, None);
    // The owner learns of it, and so does the session itself.
    let event = f
        .store
        .pending_chat_events(100)
        .await
        .unwrap()
        .into_iter()
        .rev()
        .find(|e| e.payload["type"] == "approval.changed")
        .unwrap();
    assert!(event.actor_ids.contains(&free.session.id));
    assert!(event.actor_ids.contains(f.owner.actor_id.as_ref().unwrap()));
    // Chats are the agents' and the owner's.
    let (aspen, _) = f.hire("aspen", None).await;
    let room = f.room(&[&aspen]).await;
    assert!(matches!(
        f.store
            .send_chat_message(&identity, &room.id, message("hello"))
            .await,
        Err(Error::Forbidden)
    ));
    assert!(f.store.conversations(&identity).await.unwrap().is_empty());
    // A session that works for an agent is not given to another one, nor taken from it.
    assert!(matches!(
        f.store
            .hire_chat_session(
                &f.owner,
                HireChatSession {
                    name: "".into(),
                    actor_id: None,
                    harness: Harness::ClaudeCode,
                    native_session_id: aspen.session.native_session_id.clone(),
                    title: "Taken".into(),
                    workspace: aspen.session.workspace.clone(),
                    native_locator: json!({}),
                    resume: false,
                },
            )
            .await,
        Err(Error::Conflict)
    ));
}

#[tokio::test]
async fn the_owner_names_pins_and_archives_a_session() {
    let f = Fixture::new().await;
    let (free, identity) = f.hire("", None).await;
    let change = |input: SessionChange| f.store.change_session(&f.owner, &free.session.id, input);
    let named = change(SessionChange {
        title: Some(" Release notes ".into()),
        pinned: Some(true),
        ..SessionChange::default()
    })
    .await
    .unwrap();
    assert_eq!(named.title, "Release notes");
    let pinned_at = named.pinned_at.unwrap();
    // Pinning again keeps when it was pinned; archiving leaves the rest as it is.
    let archived = change(SessionChange {
        pinned: Some(true),
        archived: Some(true),
        ..SessionChange::default()
    })
    .await
    .unwrap();
    assert_eq!(archived.pinned_at, Some(pinned_at));
    assert!(archived.archived_at.is_some());
    assert_eq!(archived.title, "Release notes");
    let restored = change(SessionChange {
        pinned: Some(false),
        archived: Some(false),
        ..SessionChange::default()
    })
    .await
    .unwrap();
    assert_eq!((restored.pinned_at, restored.archived_at), (None, None));
    // A budget, in dollars; zero takes it away.
    let budgeted = change(SessionChange {
        budget_usd: Some(12.345),
        ..SessionChange::default()
    })
    .await
    .unwrap();
    assert_eq!(budgeted.budget_usd, Some(12.35));
    // As large as its person chooses.
    let large = change(SessionChange {
        budget_usd: Some(25_000_000.0),
        ..SessionChange::default()
    })
    .await
    .unwrap();
    assert_eq!(large.budget_usd, Some(25_000_000.0));
    let unlimited = change(SessionChange {
        budget_usd: Some(0.0),
        ..SessionChange::default()
    })
    .await
    .unwrap();
    assert_eq!(unlimited.budget_usd, None);
    assert!(matches!(
        change(SessionChange {
            budget_usd: Some(-1.0),
            ..SessionChange::default()
        })
        .await,
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        change(SessionChange::default()).await,
        Err(Error::Invalid(_))
    ));
    // Only the owner organizes sessions.
    assert!(matches!(
        f.store
            .change_session(
                &identity,
                &free.session.id,
                SessionChange {
                    pinned: Some(true),
                    ..SessionChange::default()
                },
            )
            .await,
        Err(Error::Forbidden)
    ));
}

fn decision(decision: &str) -> ApprovalDecision {
    ApprovalDecision {
        decision: decision.into(),
        scope: None,
        reason: None,
    }
}

#[tokio::test]
async fn a_permission_is_allowed_as_far_as_the_harness_offers_or_denied_with_a_reason() {
    let f = Fixture::new().await;
    let (_aspen, aspen_id) = f.hire("aspen", None).await;
    let ask = |native: &str, scopes: serde_json::Value| {
        let id = Uuid::new_v4().to_string();
        let store = f.store.clone();
        let who = aspen_id.clone();
        let native = native.to_owned();
        async move {
            store
                .create_chat_approval(
                    &who,
                    CreateChatApproval {
                        id: id.clone(),
                        delivery_id: None,
                        native_request_id: native,
                        kind: "permission".into(),
                        summary: "Run tests".into(),
                        details: json!({"scopes": scopes}),
                    },
                )
                .await
                .unwrap();
            id
        }
    };
    let decide = |id: &str, decision: &str, scope: Option<&str>, reason: Option<&str>| {
        let (store, owner, id) = (f.store.clone(), f.owner.clone(), id.to_owned());
        let input = ApprovalDecision {
            decision: decision.into(),
            scope: scope.map(Into::into),
            reason: reason.map(Into::into),
        };
        async move { store.decide_chat_approval(&owner, &id, input).await }
    };
    let first = ask("tool-1", json!(["once", "session"])).await;
    assert!(matches!(
        decide(&first, "allow", Some("always"), None).await,
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        decide(&first, "allow", None, Some("because")).await,
        Err(Error::Invalid(_))
    ));
    let allowed = decide(&first, "allow", Some("session"), None)
        .await
        .unwrap();
    assert_eq!(allowed.scope.as_deref(), Some("session"));
    // The same decision again changes nothing; another one conflicts.
    decide(&first, "allow", Some("session"), None)
        .await
        .unwrap();
    assert!(matches!(
        decide(&first, "allow", None, None).await,
        Err(Error::Conflict)
    ));
    let second = ask("tool-2", json!(null)).await;
    assert!(matches!(
        decide(&second, "allow", Some("session"), None).await,
        Err(Error::Invalid(_))
    ));
    let denied = decide(&second, "deny", None, Some("  Not on main  "))
        .await
        .unwrap();
    assert_eq!(denied.reason.as_deref(), Some("Not on main"));
    assert_eq!(denied.scope, None);
}

#[tokio::test]
async fn a_session_follows_and_steers_the_sessions_it_delegates_to_and_no_other() {
    let f = Fixture::new().await;
    let (lead, lead_id) = f.hire("lead", None).await;
    let (child, child_id) = f.hire("", None).await;
    let (other, _) = f.hire("", None).await;
    let delegated = f
        .store
        .delegate(&child.session.id, &lead.session.id)
        .await
        .unwrap();
    assert_eq!(
        delegated.parent_session_id.as_deref(),
        Some(lead.session.id.as_str())
    );
    // It acts for the owner on its own child, never on another session.
    let acting = f
        .store
        .acting_for(&lead_id, &child.session.id, Access::Write)
        .await
        .unwrap();
    assert!(acting.is_person());
    assert!(matches!(
        f.store
            .acting_for(&lead_id, &other.session.id, Access::Read)
            .await,
        Err(Error::Forbidden)
    ));
    // What it writes counts as its person's only in its own child: not in the person's other
    // sessions, even one shared for writing, not in another agent's session or the sessions
    // that agent delegates to, not in itself; nor does the child write to it.
    let (peer, _) = f.hire("peer", None).await;
    let (peer_child, _) = f.hire("", None).await;
    f.store
        .delegate(&peer_child.session.id, &peer.session.id)
        .await
        .unwrap();
    f.store
        .change_session(
            &f.owner,
            &other.session.id,
            SessionChange {
                shared: Some(Some("write".into())),
                ..SessionChange::default()
            },
        )
        .await
        .unwrap();
    for (who, session) in [
        (&lead_id, &other.session.id),
        (&lead_id, &peer.session.id),
        (&lead_id, &peer_child.session.id),
        (&lead_id, &lead.session.id),
        (&child_id, &lead.session.id),
    ] {
        assert!(
            matches!(
                f.store.acting_for(who, session, Access::Write).await,
                Err(Error::Forbidden)
            ),
            "{session}"
        );
    }
    // It sees itself and its children.
    let seen: Vec<_> = f
        .store
        .sessions(&lead_id)
        .await
        .unwrap()
        .into_iter()
        .map(|s| s.id)
        .collect();
    assert!(seen.contains(&lead.session.id) && seen.contains(&child.session.id));
    assert!(!seen.contains(&other.session.id));
}

#[tokio::test]
async fn a_person_joins_by_invitation_and_sees_only_their_own_and_shared_sessions() {
    let f = Fixture::new().await;
    let (invite, token) = f.store.create_invite(&f.owner).await.unwrap();
    assert_eq!(
        f.store.invites(&f.owner).await.unwrap()[0].id,
        invite.id,
        "pending"
    );
    let invitation = f.store.invitation(&token).await.unwrap();
    assert_eq!(invitation.invited_by, "Owner fixture");
    // The owner's name is taken; another joins once, and the invitation is used up.
    assert!(matches!(
        f.store.join(&token, "subject-a", "owner FIXTURE").await,
        Err(Error::Invalid(_))
    ));
    let person = f.store.join(&token, "subject-a", "Ada").await.unwrap();
    assert_eq!(person.invited_by.as_deref(), f.owner.actor_id.as_deref());
    assert!(matches!(
        f.store.join(&token, "subject-b", "Bea").await,
        Err(Error::NotFound)
    ));
    assert!(f.store.invites(&f.owner).await.unwrap().is_empty());
    let ada = ChatIdentity::person(&person.id);
    // Only the workspace's owner invites.
    assert!(f.store.is_workspace_owner(&f.owner).await.unwrap());
    assert!(!f.store.is_workspace_owner(&ada).await.unwrap());
    assert!(matches!(
        f.store.create_invite(&ada).await,
        Err(Error::Forbidden)
    ));

    // The owner's session is private: Ada neither lists, reads nor steers it.
    let (session, agent) = f.hire("", None).await;
    let id = session.session.id.clone();
    assert_eq!(session.session.owner_id, f.owner.actor_id.clone().unwrap());
    assert!(f.store.sessions(&ada).await.unwrap().is_empty());
    assert_eq!(f.store.session_access(&ada, &id).await.unwrap(), None);
    assert!(matches!(
        f.store.acting_for(&ada, &id, Access::Read).await,
        Err(Error::Forbidden)
    ));
    let share = |shared: Option<&str>| SessionChange {
        shared: Some(shared.map(str::to_owned)),
        ..SessionChange::default()
    };
    // Only its person shares it.
    assert!(matches!(
        f.store
            .change_session(&ada, &id, share(Some("write")))
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        f.store
            .change_session(&f.owner, &id, share(Some("all")))
            .await,
        Err(Error::Invalid(_))
    ));
    // Shared to read: Ada sees it and follows it, and still cannot steer it.
    let shared = f
        .store
        .change_session(&f.owner, &id, share(Some("read")))
        .await
        .unwrap();
    assert_eq!(shared.shared.as_deref(), Some("read"));
    assert_eq!(f.store.sessions(&ada).await.unwrap().len(), 1);
    assert_eq!(f.store.readers(&id).await.unwrap().len(), 2);
    assert!(f.store.acting_for(&ada, &id, Access::Read).await.is_ok());
    assert!(matches!(
        f.store.acting_for(&ada, &id, Access::Write).await,
        Err(Error::Forbidden)
    ));
    // Shared to write: Ada acts on it as its person does, without owning it.
    f.store
        .change_session(&f.owner, &id, share(Some("write")))
        .await
        .unwrap();
    let acting = f.store.acting_for(&ada, &id, Access::Write).await.unwrap();
    assert_eq!(acting.actor_id, f.owner.actor_id);
    assert!(matches!(
        f.store.acting_for(&ada, &id, Access::Own).await,
        Err(Error::Forbidden)
    ));
    // Its requests are its person's: Ada sees them and does not decide them.
    let approval = f
        .store
        .create_chat_approval(
            &agent,
            CreateChatApproval {
                id: Uuid::new_v4().to_string(),
                delivery_id: None,
                native_request_id: "fixture-shared".into(),
                kind: "permission".into(),
                summary: "Fixture permission".into(),
                details: json!({}),
            },
        )
        .await
        .unwrap();
    assert_eq!(f.store.chat_approvals(&ada).await.unwrap().len(), 1);
    assert!(matches!(
        f.store
            .decide_chat_approval(&ada, &approval.id, decision("allow"))
            .await,
        Err(Error::Forbidden)
    ));
    // Private again: gone for Ada, requests included.
    f.store
        .change_session(&f.owner, &id, share(None))
        .await
        .unwrap();
    assert!(f.store.sessions(&ada).await.unwrap().is_empty());
    assert!(f.store.chat_approvals(&ada).await.unwrap().is_empty());
    assert_eq!(
        f.store.readers(&id).await.unwrap(),
        vec![f.owner.actor_id.clone().unwrap()]
    );
    f.store
        .decide_chat_approval(&f.owner, &approval.id, decision("allow"))
        .await
        .unwrap();

    // Chats are shared: Ada and the owner's agent are in a group with the owner.
    let room = f
        .store
        .create_conversation(
            &f.owner,
            CreateConversation {
                kind: "group".into(),
                title: "Together".into(),
                members: vec![
                    ConversationMemberInput {
                        actor_id: person.id.clone(),
                        session_id: None,
                    },
                    ConversationMemberInput {
                        actor_id: session.actor.as_ref().map_or(id.clone(), |a| a.id.clone()),
                        session_id: Some(id.clone()),
                    },
                ],
            },
        )
        .await;
    // A session without an agent is no chat member.
    assert!(room.is_err());
    let (helper, _) = f.hire("helper", None).await;
    let room = f
        .store
        .create_conversation(
            &ada,
            CreateConversation {
                kind: "group".into(),
                title: "Together".into(),
                members: vec![
                    ConversationMemberInput {
                        actor_id: f.owner.actor_id.clone().unwrap(),
                        session_id: None,
                    },
                    ConversationMemberInput {
                        actor_id: helper.actor.clone().unwrap().id,
                        session_id: Some(helper.session.id.clone()),
                    },
                ],
            },
        )
        .await
        .unwrap();
    assert_eq!(room.members.len(), 3);
    assert_eq!(f.store.conversations(&f.owner).await.unwrap().len(), 1);
}

#[tokio::test]
async fn a_session_waits_for_its_ci_and_only_those_who_write_to_it_set_that() {
    use zerolux::triggers::{NewTrigger, TriggerChange};
    let f = Fixture::new().await;
    let (session, agent) = f.hire("", None).await;
    let id = session.session.id.clone();
    assert!(matches!(
        f.store
            .create_trigger(
                &f.owner,
                &id,
                NewTrigger {
                    event: "push".into(),
                    failures_only: true,
                    prompt: String::new(),
                }
            )
            .await,
        Err(Error::Invalid(_))
    ));
    let trigger = f
        .store
        .create_trigger(
            &f.owner,
            &id,
            NewTrigger {
                event: "ci".into(),
                failures_only: true,
                prompt: "Fix what failed".into(),
            },
        )
        .await
        .unwrap();
    assert!(trigger.enabled && trigger.failures_only);
    // Not the session's own, nor a person it is not shared with.
    assert!(matches!(
        f.store.triggers(&agent, &id).await,
        Err(Error::Forbidden)
    ));
    let (_, token) = f.store.create_invite(&f.owner).await.unwrap();
    let ada = ChatIdentity::person(&f.store.join(&token, "subject-a", "Ada").await.unwrap().id);
    assert!(matches!(
        f.store
            .change_trigger(&ada, &trigger.id, TriggerChange::default())
            .await,
        Err(Error::Forbidden)
    ));
    let changed = f
        .store
        .change_trigger(
            &f.owner,
            &trigger.id,
            TriggerChange {
                failures_only: Some(false),
                enabled: Some(false),
                ..TriggerChange::default()
            },
        )
        .await
        .unwrap();
    assert!(!changed.enabled && !changed.failures_only);
    assert_eq!(changed.prompt, "Fix what failed");
    assert_eq!(f.store.triggers(&f.owner, &id).await.unwrap().len(), 1);
    f.store.delete_trigger(&f.owner, &trigger.id).await.unwrap();
    assert!(f.store.triggers(&f.owner, &id).await.unwrap().is_empty());
}

#[tokio::test]
async fn a_host_is_its_persons_and_open_to_others_only_with_their_own_harness_folders() {
    use zerolux::hosts::{HostChange, HostUse};
    let f = Fixture::new().await;
    let people = f.dir.path().join("people");
    let store =
        f.db.open()
            .await
            .hosted("host-a".into())
            .with_people(people.clone());
    store.register_host().await.unwrap();
    // Once: a second start only notes it.
    store.register_host().await.unwrap();
    let hosts = store.hosts(&f.owner).await.unwrap();
    assert_eq!(hosts.len(), 1);
    assert!(hosts[0].here && !hosts[0].open);
    assert_eq!(Some(&hosts[0].person_id), f.owner.actor_id.as_ref());
    let (_, token) = store.create_invite(&f.owner).await.unwrap();
    let ada = ChatIdentity::person(&store.join(&token, "subject-a", "Ada").await.unwrap().id);
    // Closed: the computer is its person's alone.
    assert_eq!(store.host_use(&f.owner).await.unwrap(), Some(HostUse::Own));
    assert_eq!(store.host_use(&ada).await.unwrap(), None);
    assert!(matches!(store.homes(&ada).await, Err(Error::Forbidden)));
    assert!(store.homes(&f.owner).await.unwrap().env().is_empty());
    // Only its person opens it.
    let open = |open| HostChange {
        open: Some(open),
        ..HostChange::default()
    };
    assert!(matches!(
        store.change_host(&ada, "host-a", open(true)).await,
        Err(Error::Forbidden)
    ));
    assert!(
        store
            .change_host(&f.owner, "host-a", open(true))
            .await
            .unwrap()
            .open
    );
    // Open: Ada starts sessions with folders of her own, never the computer's.
    assert_eq!(store.host_use(&ada).await.unwrap(), Some(HostUse::Guest));
    let homes = store.homes(&ada).await.unwrap();
    let root = people.join(ada.actor_id.as_deref().unwrap());
    assert_eq!(homes.codex(), Some(root.join("codex")));
    assert!(root.join("claude").is_dir() && root.join("pi").is_dir());
    let named = store
        .change_host(
            &f.owner,
            "host-a",
            HostChange {
                name: Some(" Studio ".into()),
                ..HostChange::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(named.name, "Studio");
    // A session is no person: it starts none of its own on a host.
    let (_, agent) = f.hire("helper", None).await;
    assert_eq!(store.host_use(&agent).await.unwrap(), None);
}

#[tokio::test]
async fn how_far_a_person_read_is_the_same_on_all_their_devices_and_only_goes_forward() {
    let f = Fixture::new().await;
    let (aspen, aspen_id) = f.hire("aspen", None).await;
    let chat = f.room(&[&aspen]).await;
    for text in ["one", "two", "three"] {
        f.store
            .send_chat_message(&f.owner, &chat.id, message(text))
            .await
            .unwrap();
    }
    f.clear_outbox().await;
    let read = |kind: &'static str, id: String| {
        let store = &f.store;
        let owner = &f.owner;
        async move {
            store
                .read_positions(owner)
                .await
                .unwrap()
                .get(&(kind.to_owned(), id))
                .copied()
        }
    };
    assert_eq!(read("conversation", chat.id.clone()).await, None);
    // A workspace from before: what was there counts as read, once.
    f.store.adopt_read_positions().await.unwrap();
    assert_eq!(read("conversation", chat.id.clone()).await, Some(3));
    assert!(read("session", aspen.session.id.clone()).await.is_some());
    f.exec("DELETE FROM read_positions", vec![]).await;
    // Read up to the second message, then further than there is: up to the last.
    assert_eq!(
        f.store
            .mark_read(&f.owner, "conversation", &chat.id, 2)
            .await
            .unwrap(),
        2
    );
    assert_eq!(
        f.store
            .mark_read(&f.owner, "conversation", &chat.id, 99)
            .await
            .unwrap(),
        3
    );
    // An older device's position does not take it back.
    assert_eq!(
        f.store
            .mark_read(&f.owner, "conversation", &chat.id, 1)
            .await
            .unwrap(),
        3
    );
    assert_eq!(read("conversation", chat.id.clone()).await, Some(3));
    // Once positions are kept, nothing is adopted again.
    f.store
        .send_chat_message(&f.owner, &chat.id, message("four"))
        .await
        .unwrap();
    f.store.adopt_read_positions().await.unwrap();
    assert_eq!(read("conversation", chat.id.clone()).await, Some(3));
    // The person's other devices hear each move forward, and only those.
    let events = f.store.pending_chat_events(100).await.unwrap();
    let mut moves: Vec<_> = events
        .iter()
        .filter(|event| event.actor_ids == [f.owner.actor_id.clone().unwrap()])
        .map(|event| &event.payload)
        .filter(|payload| payload["type"] == "read.changed")
        .map(|payload| payload["position"].as_i64().unwrap())
        .collect();
    moves.sort();
    assert_eq!(moves, [2, 3]);
    // A session's work, seen up to a moment; not past now.
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let seen = f
        .store
        .mark_read(&f.owner, "session", &aspen.session.id, now + 3_600_000)
        .await
        .unwrap();
    assert!(seen <= now + 60_000, "{seen}");
    assert_eq!(read("session", aspen.session.id.clone()).await, Some(seen));
    // Only a person reads; a chat they are not in, and a kind there is not, are refused.
    assert!(matches!(
        f.store
            .mark_read(&aspen_id, "conversation", &chat.id, 1)
            .await,
        Err(Error::Forbidden)
    ));
    assert!(matches!(
        f.store
            .mark_read(&f.owner, "conversation", &Uuid::new_v4().to_string(), 1)
            .await,
        Err(Error::NotFound)
    ));
    assert!(matches!(
        f.store.mark_read(&f.owner, "message", &chat.id, 1).await,
        Err(Error::Invalid(_))
    ));
}

#[tokio::test]
async fn a_page_of_messages_holds_as_many_as_asked() {
    let f = Fixture::new().await;
    let (aspen, _) = f.hire("Aspen", None).await;
    let room = f.room(&[&aspen]).await;
    for n in 0..120 {
        f.store
            .send_chat_message(&f.owner, &room.id, message(&format!("Message {n}")))
            .await
            .unwrap();
    }
    let page = f
        .store
        .chat_messages(&f.owner, &room.id, 0, 119)
        .await
        .unwrap();
    assert_eq!(page.messages.len(), 119);
    assert!(page.has_more);
    for limit in [120, u64::MAX] {
        let page = f
            .store
            .chat_messages(&f.owner, &room.id, 0, limit)
            .await
            .unwrap();
        assert_eq!(page.messages.len(), 120);
        assert!(!page.has_more);
    }
}
