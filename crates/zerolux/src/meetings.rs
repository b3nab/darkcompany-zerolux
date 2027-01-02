//! Meetings: a LiveKit room with its own conversation, which goes on after the call. The kernel
//! opens and closes the room, follows from inside it who is there, and ends the meeting when no
//! person is left. Agents take part with their own sessions, as members of its conversation.

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Weak},
    time::Duration,
};

use anyhow::Context;
use base64::Engine;
use futures_util::StreamExt;
use livekit::{
    prelude::{
        RemoteAudioTrack, RemoteTrack, RemoteTrackPublication, Room, RoomEvent, RoomOptions,
        TrackSource,
    },
    webrtc::{
        audio_stream::native::{NativeAudioStream, NativeAudioStreamOptions},
        audio_track::RtcAudioTrack,
    },
};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, ConnectionTrait, EntityTrait, QueryFilter,
    QueryOrder, QuerySelect, QueryTrait, Set,
    sea_query::{Expr, OnConflict},
};
use serde::Serialize;
use serde_json::json;
use tokio::{
    sync::{Notify, mpsc, oneshot, watch},
    task::{AbortHandle, JoinHandle, JoinSet},
    time::Instant,
};
use uuid::Uuid;

use crate::{
    chat_runtime::ChatRuntime,
    entity::{actors, conversation_members, conversations, meeting_invites, meetings, messages},
    extensions::Caller,
    livekit::{ClientToken, LISTENER, LiveKit, meeting_room},
    model::{ChatIdentity, ConversationMemberInput, SendChatMessage},
    store::{Error, Result, Store, now_ms, text},
};

mod floor;
mod hearing;
mod speaking;
mod turns;

use speaking::{Meeting as Heard, VOICE, subtitle};

/// How much of a sound holds a voice, in seconds, for the agent who speaks to wait, and below
/// which it was a noise nobody said anything in: a "sì" alone holds 0.2.
const VOICE_HOLDS: f64 = 0.25;
const VOICE_SAYS: f64 = 0.12;
/// How often a sound over an agent is asked about while it goes on, in samples; and, where
/// Voice cannot tell, how long it lasts before it is taken for a voice.
const ASKED: usize = hearing::RATE as usize * 3 / 20;
const LASTS: usize = hearing::RATE as usize;
/// How often what people are saying is looked at, for who is done.
const AGAIN: Duration = Duration::from_millis(250);
/// With no person left in its room for this long, a meeting ends.
const DEPARTURE: Duration = Duration::from_secs(20);
const RETRY: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

/// A meeting as clients read it.
#[derive(Debug, Clone, Serialize)]
pub struct Meeting {
    pub id: String,
    pub title: String,
    /// The chat it was started from, if any.
    pub conversation_id: Option<String>,
    /// Its own conversation.
    pub chat_id: String,
    /// The person who started it: they, or the workspace's owner, end it.
    pub started_by: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    /// The actors in its room now.
    pub participants: Vec<String>,
    /// The agents brought in.
    pub invited: Vec<String>,
}

/// A meeting as the database keeps it.
pub(crate) struct Record {
    row: meetings::Model,
    invited: Vec<String>,
}

impl Record {
    fn shown(self, participants: Vec<String>) -> Meeting {
        Meeting {
            id: self.row.id,
            title: self.row.title,
            conversation_id: self.row.from_conversation_id,
            chat_id: self.row.conversation_id,
            started_by: self.row.started_by,
            started_at: self.row.started_at,
            ended_at: self.row.ended_at,
            participants,
            invited: self.invited,
        }
    }
}

impl Store {
    async fn record_in<C: ConnectionTrait>(&self, db: &C, row: meetings::Model) -> Result<Record> {
        let invited = meeting_invites::Entity::find()
            .filter(meeting_invites::Column::WorkspaceId.eq(&self.workspace))
            .filter(meeting_invites::Column::MeetingId.eq(&row.id))
            .order_by_asc(meeting_invites::Column::InvitedAt)
            .all(db)
            .await?
            .into_iter()
            .map(|invite| invite.actor_id)
            .collect();
        Ok(Record { row, invited })
    }

    async fn meeting_row_in<C: ConnectionTrait>(
        &self,
        db: &C,
        id: &str,
    ) -> Result<meetings::Model> {
        meetings::Entity::find_by_id(self.key(id))
            .one(db)
            .await?
            .ok_or(Error::NotFound)
    }

    /// A live meeting: an ended one takes no one in.
    async fn live_row_in<C: ConnectionTrait>(&self, db: &C, id: &str) -> Result<meetings::Model> {
        let row = self.meeting_row_in(db, id).await?;
        if row.ended_at.is_some() {
            return Err(Error::Invalid("This meeting has ended".into()));
        }
        Ok(row)
    }

    /// Every person of the workspace hears that the meeting changed.
    async fn meeting_event_in<C: ConnectionTrait>(&self, db: &C, id: &str) -> Result<()> {
        let people = actors::Entity::find()
            .filter(actors::Column::WorkspaceId.eq(&self.workspace))
            .filter(actors::Column::Kind.eq("human"))
            .filter(actors::Column::Archived.eq(false))
            .all(db)
            .await?
            .into_iter()
            .map(|actor| actor.id)
            .collect();
        self.event_in(db, "meeting.changed", json!({ "meeting_id": id }), people)
            .await
    }

    /// Someone entered or left the meeting's room.
    pub(crate) async fn meeting_changed(&self, id: &str) -> Result<()> {
        let tx = self.write().await?;
        self.meeting_event_in(&tx, id).await?;
        tx.commit().await?;
        Ok(())
    }

    /// A person starts a meeting in `room`: its conversation, with them in it, and its row.
    /// Started from a chat, they must be able to read that chat.
    pub(crate) async fn start_meeting(
        &self,
        who: &ChatIdentity,
        id: &str,
        title: &str,
        from: Option<&str>,
        // The agents of the chat it is started from come too.
        agents: bool,
        room: &str,
    ) -> Result<Record> {
        self.require_onboarding().await?;
        let title = text(title, "Meeting title", true)?;
        let tx = self.write().await?;
        self.person_in(&tx, who).await?;
        if let Some(from) = from {
            self.access_in(&tx, who, from).await?;
        }
        let me = who.actor()?.to_owned();
        let now = now_ms();
        let chat = Uuid::new_v4().to_string();
        conversations::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            id: Set(chat.clone()),
            kind: Set("meeting".into()),
            title: Set(title.clone()),
            paused: Set(false),
            next_seq: Set(1),
            created_at: Set(now),
            parent_id: Set(None),
            root_message_id: Set(None),
            closed_at: Set(None),
        }
        .insert(&tx)
        .await?;
        conversation_members::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            conversation_id: Set(chat.clone()),
            actor_id: Set(me.clone()),
            session_id: Set(None),
        }
        .insert(&tx)
        .await?;
        let row = meetings::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            id: Set(id.to_owned()),
            conversation_id: Set(chat.clone()),
            from_conversation_id: Set(from.map(str::to_owned)),
            title: Set(title),
            started_by: Set(me.clone()),
            started_at: Set(now),
            ended_at: Set(None),
            room: Set(room.to_owned()),
        }
        .insert(&tx)
        .await?;
        if let Some(from) = from.filter(|_| agents) {
            self.bring_agents_in(&tx, &row, from, &me).await?;
        }
        self.conversation_event(&tx, "conversation.changed", &chat, json!({}))
            .await?;
        self.meeting_event_in(&tx, id).await?;
        let record = self.record_in(&tx, row).await?;
        tx.commit().await?;
        Ok(record)
    }

    /// The meeting a chat is of, or the last one called from it, live or ended.
    async fn held_from(&self, who: &ChatIdentity, chat: &str) -> Result<Option<Record>> {
        let tx = self.read().await?;
        self.person_in(&tx, who).await?;
        self.access_in(&tx, who, chat).await?;
        let row = meetings::Entity::find()
            .filter(meetings::Column::WorkspaceId.eq(&self.workspace))
            .filter(
                Condition::any()
                    .add(meetings::Column::ConversationId.eq(chat))
                    .add(meetings::Column::FromConversationId.eq(chat)),
            )
            // A meeting called from another's chat never stands for that one.
            .order_by_desc(meetings::Column::ConversationId.eq(chat))
            .order_by_desc(meetings::Column::StartedAt)
            .order_by_desc(meetings::Column::Id)
            .one(&tx)
            .await?;
        Ok(match row {
            Some(row) => Some(self.record_in(&tx, row).await?),
            None => None,
        })
    }

    /// An ended meeting goes on, in a new `room`: its conversation is the same, and the agents
    /// in it come back. Whoever calls is who started it this time.
    async fn reopen_meeting(&self, who: &ChatIdentity, id: &str, room: &str) -> Result<Record> {
        let tx = self.write().await?;
        self.person_in(&tx, who).await?;
        let me = who.actor()?.to_owned();
        meetings::Entity::update_many()
            .col_expr(meetings::Column::EndedAt, Expr::value(None::<i64>))
            .col_expr(meetings::Column::StartedAt, Expr::value(now_ms()))
            .col_expr(meetings::Column::StartedBy, Expr::value(me.as_str()))
            .col_expr(meetings::Column::Room, Expr::value(room))
            .filter(meetings::Column::WorkspaceId.eq(&self.workspace))
            .filter(meetings::Column::Id.eq(id))
            .exec(&tx)
            .await?;
        let row = self.meeting_row_in(&tx, id).await?;
        // Whom it waited for the last time is not waited for now.
        meeting_invites::Entity::delete_many()
            .filter(meeting_invites::Column::WorkspaceId.eq(&self.workspace))
            .filter(meeting_invites::Column::MeetingId.eq(id))
            .exec(&tx)
            .await?;
        self.bring_agents_in(&tx, &row, &row.conversation_id, &me)
            .await?;
        self.meeting_event_in(&tx, id).await?;
        let record = self.record_in(&tx, row).await?;
        tx.commit().await?;
        Ok(record)
    }

    /// The agents of `chat` are brought into the meeting, as members of its conversation with
    /// the session they are in the chat with.
    async fn bring_agents_in<C: ConnectionTrait>(
        &self,
        db: &C,
        meeting: &meetings::Model,
        chat: &str,
        by: &str,
    ) -> Result<()> {
        let members = conversation_members::Entity::find()
            .filter(conversation_members::Column::WorkspaceId.eq(&self.workspace))
            .filter(conversation_members::Column::ConversationId.eq(chat))
            .all(db)
            .await?;
        let agents: HashSet<String> = actors::Entity::find()
            .filter(actors::Column::WorkspaceId.eq(&self.workspace))
            .filter(actors::Column::Kind.eq("agent"))
            .filter(actors::Column::Archived.eq(false))
            .filter(actors::Column::Id.is_in(members.iter().map(|member| &member.actor_id)))
            .all(db)
            .await?
            .into_iter()
            .map(|agent| agent.id)
            .collect();
        for member in members {
            if !agents.contains(&member.actor_id) {
                continue;
            }
            if chat != meeting.conversation_id {
                conversation_members::ActiveModel {
                    workspace_id: Set(self.workspace.clone()),
                    conversation_id: Set(meeting.conversation_id.clone()),
                    actor_id: Set(member.actor_id.clone()),
                    session_id: Set(member.session_id),
                }
                .insert(db)
                .await?;
            }
            meeting_invites::ActiveModel {
                workspace_id: Set(self.workspace.clone()),
                meeting_id: Set(meeting.id.clone()),
                actor_id: Set(member.actor_id),
                invited_by: Set(by.to_owned()),
                invited_at: Set(now_ms()),
            }
            .insert(db)
            .await?;
        }
        Ok(())
    }

    /// What a meeting called from a chat is called: as the chat, or, where it has no title,
    /// as who else is in it.
    async fn called(&self, who: &ChatIdentity, chat: &str) -> Result<String> {
        let row = conversations::Entity::find_by_id(self.key(chat))
            .one(&self.db)
            .await?
            .ok_or(Error::NotFound)?;
        if !row.title.trim().is_empty() {
            return Ok(row.title);
        }
        let members: Vec<String> = conversation_members::Entity::find()
            .filter(conversation_members::Column::WorkspaceId.eq(&self.workspace))
            .filter(conversation_members::Column::ConversationId.eq(chat))
            .all(&self.db)
            .await?
            .into_iter()
            .map(|member| member.actor_id)
            .collect();
        let named = actors::Entity::find()
            .filter(actors::Column::WorkspaceId.eq(&self.workspace))
            .filter(actors::Column::Id.is_in(members))
            .order_by_asc(actors::Column::Name)
            .all(&self.db)
            .await?;
        let me = who.actor()?;
        let others: Vec<&str> = named
            .iter()
            .filter(|actor| actor.id != me)
            .map(|actor| actor.name.as_str())
            .collect();
        Ok(if others.is_empty() {
            named.into_iter().map(|actor| actor.name).collect()
        } else {
            others.join(", ")
        })
    }

    /// The live meetings, the latest first; for the kernel itself without `who`.
    pub(crate) async fn live_meetings(&self, who: Option<&ChatIdentity>) -> Result<Vec<Record>> {
        let tx = self.read().await?;
        if let Some(who) = who {
            self.identity_in(&tx, who).await?;
        }
        let rows = meetings::Entity::find()
            .filter(meetings::Column::WorkspaceId.eq(&self.workspace))
            .filter(meetings::Column::EndedAt.is_null())
            .order_by_desc(meetings::Column::StartedAt)
            .order_by_desc(meetings::Column::Id)
            .all(&tx)
            .await?;
        let mut records = Vec::with_capacity(rows.len());
        for row in rows {
            records.push(self.record_in(&tx, row).await?);
        }
        Ok(records)
    }

    /// A person enters a live meeting: at the first time, they become a member of its
    /// conversation. Its room, for their token.
    pub(crate) async fn join_meeting(&self, who: &ChatIdentity, id: &str) -> Result<String> {
        let tx = self.write().await?;
        self.person_in(&tx, who).await?;
        let row = self.live_row_in(&tx, id).await?;
        let added = conversation_members::Entity::insert(conversation_members::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            conversation_id: Set(row.conversation_id.clone()),
            actor_id: Set(who.actor()?.to_owned()),
            session_id: Set(None),
        })
        .on_conflict(
            OnConflict::columns([
                conversation_members::Column::WorkspaceId,
                conversation_members::Column::ConversationId,
                conversation_members::Column::ActorId,
            ])
            .do_nothing()
            .to_owned(),
        )
        .exec_without_returning(&tx)
        .await?;
        if added > 0 {
            self.conversation_event(&tx, "conversation.changed", &row.conversation_id, json!({}))
                .await?;
        }
        // Invited, they came: one who leaves is not awaited again.
        meeting_invites::Entity::delete_many()
            .filter(meeting_invites::Column::WorkspaceId.eq(&self.workspace))
            .filter(meeting_invites::Column::MeetingId.eq(id))
            .filter(meeting_invites::Column::ActorId.eq(who.actor()?))
            .exec(&tx)
            .await?;
        tx.commit().await?;
        Ok(row.room)
    }

    /// A person brings someone into a live meeting, a person or an agent: they join its
    /// conversation, so it is among theirs at once. An agent comes with the session a chat
    /// message would reach, as in a group, and hears and answers there.
    pub(crate) async fn invite_to_meeting(
        &self,
        who: &ChatIdentity,
        id: &str,
        actor_id: &str,
    ) -> Result<Record> {
        let tx = self.write().await?;
        self.person_in(&tx, who).await?;
        let row = self.live_row_in(&tx, id).await?;
        let someone = actors::Entity::find_by_id(self.key(actor_id))
            .filter(actors::Column::Archived.eq(false))
            .one(&tx)
            .await?;
        if someone.is_none() {
            return Err(Error::Invalid("Choose a person or an agent".into()));
        }
        let member = conversation_members::Entity::find_by_id((
            self.workspace.clone(),
            row.conversation_id.clone(),
            actor_id.to_owned(),
        ))
        .one(&tx)
        .await?;
        if member.is_none() {
            let mut input = ConversationMemberInput {
                actor_id: actor_id.to_owned(),
                session_id: None,
            };
            self.member_in(&tx, &mut input).await?;
            conversation_members::ActiveModel {
                workspace_id: Set(self.workspace.clone()),
                conversation_id: Set(row.conversation_id.clone()),
                actor_id: Set(input.actor_id),
                session_id: Set(input.session_id),
            }
            .insert(&tx)
            .await?;
            self.conversation_event(&tx, "conversation.changed", &row.conversation_id, json!({}))
                .await?;
        }
        let invited = meeting_invites::Entity::insert(meeting_invites::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            meeting_id: Set(id.to_owned()),
            actor_id: Set(actor_id.to_owned()),
            invited_by: Set(who.actor()?.to_owned()),
            invited_at: Set(now_ms()),
        })
        .on_conflict(
            OnConflict::columns([
                meeting_invites::Column::WorkspaceId,
                meeting_invites::Column::MeetingId,
                meeting_invites::Column::ActorId,
            ])
            .do_nothing()
            .to_owned(),
        )
        .exec_without_returning(&tx)
        .await?;
        if invited > 0 {
            self.meeting_event_in(&tx, id).await?;
        }
        let record = self.record_in(&tx, row).await?;
        tx.commit().await?;
        Ok(record)
    }

    /// Ends a meeting: by whoever started it or the workspace's owner, or by the kernel
    /// without `who`. Its conversation stays. Ending an ended meeting changes nothing, nor, with
    /// the `room` it was in, one that goes on in another since.
    pub(crate) async fn end_meeting(
        &self,
        who: Option<&ChatIdentity>,
        id: &str,
        room: Option<&str>,
    ) -> Result<Record> {
        if let Some(who) = who {
            let row = self.meeting_row_in(&self.db, id).await?;
            if who.actor_id.as_deref() != Some(row.started_by.as_str())
                && !self.is_workspace_owner(who).await?
            {
                return Err(Error::Forbidden);
            }
        }
        let tx = self.write().await?;
        if let Some(who) = who {
            self.person_in(&tx, who).await?;
        }
        let ended = meetings::Entity::update_many()
            .col_expr(meetings::Column::EndedAt, Expr::value(Some(now_ms())))
            .filter(meetings::Column::WorkspaceId.eq(&self.workspace))
            .filter(meetings::Column::Id.eq(id))
            .filter(meetings::Column::EndedAt.is_null())
            .apply_if(room, |query, room| {
                query.filter(meetings::Column::Room.eq(room))
            })
            .exec(&tx)
            .await?;
        if ended.rows_affected > 0 {
            self.meeting_event_in(&tx, id).await?;
        }
        let row = self.meeting_row_in(&tx, id).await?;
        let record = self.record_in(&tx, row).await?;
        tx.commit().await?;
        Ok(record)
    }
}

impl Store {
    /// The agents brought into a meeting.
    async fn invited_agents(&self, id: &str) -> Result<Vec<String>> {
        let row = self.meeting_row_in(&self.db, id).await?;
        let invited = self.record_in(&self.db, row).await?.invited;
        let agents: HashSet<String> = actors::Entity::find()
            .filter(actors::Column::WorkspaceId.eq(&self.workspace))
            .filter(actors::Column::Kind.eq("agent"))
            .filter(actors::Column::Id.is_in(&invited))
            .all(&self.db)
            .await?
            .into_iter()
            .map(|agent| agent.id)
            .collect();
        Ok(invited
            .into_iter()
            .filter(|one| agents.contains(one))
            .collect())
    }

    /// The language a person writes in, by their last messages; none when they do not tell.
    async fn writes_in(&self, actor: &str) -> Option<&'static str> {
        let written = messages::Entity::find()
            .filter(messages::Column::WorkspaceId.eq(&self.workspace))
            .filter(messages::Column::AuthorId.eq(actor))
            .order_by_desc(messages::Column::CreatedAt)
            .limit(30)
            .all(&self.db)
            .await
            .ok()?;
        let all: Vec<String> = written.into_iter().map(|message| message.text).collect();
        speaking::text_language(&all.join("\n"))
    }

    /// The last message of a conversation now, by its number.
    async fn last_seq(&self, conversation: &str) -> Result<i64> {
        let row = conversations::Entity::find_by_id(self.key(conversation))
            .one(&self.db)
            .await?
            .ok_or(Error::NotFound)?;
        Ok(row.next_seq - 1)
    }

    /// A conversation's messages after `seq`, in order.
    async fn said_since(&self, conversation: &str, seq: i64) -> Result<Vec<messages::Model>> {
        Ok(messages::Entity::find()
            .filter(messages::Column::WorkspaceId.eq(&self.workspace))
            .filter(messages::Column::ConversationId.eq(conversation))
            .filter(messages::Column::Seq.gt(seq))
            .order_by_asc(messages::Column::Seq)
            .all(&self.db)
            .await?)
    }
}

/// The workspace's live meetings, each with the kernel inside its room.
#[derive(Clone)]
pub struct Meetings(Arc<Inner>);

struct Inner {
    store: Store,
    livekit: Arc<LiveKit>,
    /// Wakes the publisher of notices.
    changed: Arc<Notify>,
    listeners: std::sync::Mutex<HashMap<String, Listener>>,
    /// One call from a chat at a time: two people who call at once are in the same meeting.
    calling: tokio::sync::Mutex<()>,
    /// Set as the kernel stops, under the listeners' lock: no room is entered after.
    stopping: std::sync::atomic::AtomicBool,
    /// What meetings reach the rest of ZeroLux through: Voice, and the sessions to wake.
    runtime: std::sync::OnceLock<Weak<ChatRuntime>>,
}

/// The kernel in one meeting's room, who it sees there, and its agents' voices.
struct Listener {
    /// A meeting that goes on after it ended is in another room.
    room: String,
    participants: Vec<String>,
    stop: watch::Sender<bool>,
    task: Option<JoinHandle<()>>,
    voices: Option<JoinHandle<()>>,
}

impl Listener {
    /// Its tasks, told to stop.
    fn stopped(mut self) -> impl Iterator<Item = JoinHandle<()>> {
        self.stop.send_replace(true);
        self.task.take().into_iter().chain(self.voices.take())
    }
}

impl Meetings {
    pub(crate) fn new(store: Store, livekit: Arc<LiveKit>, changed: Arc<Notify>) -> Self {
        Self(Arc::new(Inner {
            store,
            livekit,
            changed,
            listeners: Default::default(),
            calling: Default::default(),
            stopping: Default::default(),
            runtime: Default::default(),
        }))
    }

    /// Call once, before any meeting is followed.
    pub(crate) fn serve_runtime(&self, runtime: Weak<ChatRuntime>) {
        let _ = self.0.runtime.set(runtime);
    }

    fn runtime(&self) -> Option<Arc<ChatRuntime>> {
        self.0.runtime.get().and_then(Weak::upgrade)
    }

    fn participants(&self, id: &str) -> Vec<String> {
        self.0
            .listeners
            .lock()
            .expect("listeners")
            .get(id)
            .map(|listener| listener.participants.clone())
            .unwrap_or_default()
    }

    fn shown(&self, record: Record) -> Meeting {
        let participants = self.participants(&record.row.id);
        record.shown(participants)
    }

    pub async fn list(&self, who: &ChatIdentity) -> anyhow::Result<Vec<Meeting>> {
        Ok(self
            .0
            .store
            .live_meetings(Some(who))
            .await?
            .into_iter()
            .map(|record| self.shown(record))
            .collect())
    }

    pub async fn start(
        &self,
        who: &ChatIdentity,
        title: &str,
        from: Option<&str>,
    ) -> anyhow::Result<Meeting> {
        let id = Uuid::new_v4().to_string();
        let room = meeting_room(self.0.store.workspace_id(), &id);
        self.opened(
            &room,
            self.0
                .store
                .start_meeting(who, &id, title, from, false, &room),
        )
        .await
    }

    /// A person calls from a chat. A meeting's own goes on where it was: the same meeting, its
    /// conversation, its agents. Any other chat's is the last one called from it, or its first.
    pub async fn call(&self, who: &ChatIdentity, chat: &str) -> anyhow::Result<Meeting> {
        let _one = self.0.calling.lock().await;
        let store = &self.0.store;
        match store.held_from(who, chat).await? {
            Some(held) if held.row.ended_at.is_none() => Ok(self.shown(held)),
            Some(held) => {
                let id = held.row.id;
                // Another room: the one it was in may still be closing.
                let room = meeting_room(store.workspace_id(), &format!("{id}-{}", now_ms()));
                self.opened(&room, store.reopen_meeting(who, &id, &room))
                    .await
            }
            None => {
                let id = Uuid::new_v4().to_string();
                let room = meeting_room(store.workspace_id(), &id);
                let title = store.called(who, chat).await?;
                self.opened(
                    &room,
                    store.start_meeting(who, &id, &title, Some(chat), true, &room),
                )
                .await
            }
        }
    }

    /// Opens the room first: a meeting is saved only with a room to enter.
    async fn opened(
        &self,
        room: &str,
        saved: impl Future<Output = Result<Record>>,
    ) -> anyhow::Result<Meeting> {
        self.0.livekit.create_room(room).await?;
        let record = match saved.await {
            Ok(record) => record,
            Err(error) => {
                if let Err(close) = self.0.livekit.delete_room(room).await {
                    tracing::warn!(error = format!("{close:#}"), "A meeting's room stayed open");
                }
                return Err(error.into());
            }
        };
        self.listen(&record.row.id, room, &record.row.conversation_id);
        Ok(self.shown(record))
    }

    /// Who listens in a meeting's `room`, taken from there.
    fn unheard(&self, id: &str, room: &str) -> Option<Listener> {
        let mut listeners = self.0.listeners.lock().expect("listeners");
        if listeners.get(id)?.room != room {
            return None;
        }
        listeners.remove(id)
    }

    /// A person's way into a live meeting's room.
    pub async fn join(&self, who: &ChatIdentity, id: &str) -> anyhow::Result<ClientToken> {
        let room = self.0.store.join_meeting(who, id).await?;
        self.0.livekit.meeting_token(who.actor()?, &room)
    }

    pub async fn invite(
        &self,
        who: &ChatIdentity,
        id: &str,
        actor_id: &str,
    ) -> anyhow::Result<Meeting> {
        let record = self.0.store.invite_to_meeting(who, id, actor_id).await?;
        // Its voice enters the room now.
        self.0.changed.notify_one();
        Ok(self.shown(record))
    }

    /// Ends a meeting for whoever started it or the owner: the kernel leaves its room, then
    /// closes it. Asked again, it closes the room again.
    pub async fn end(&self, who: &ChatIdentity, id: &str) -> anyhow::Result<Meeting> {
        let record = self.0.store.end_meeting(Some(who), id, None).await?;
        let listener = self.unheard(id, &record.row.room);
        for task in listener.into_iter().flat_map(Listener::stopped) {
            let _ = task.await;
        }
        self.0.livekit.delete_room(&record.row.room).await?;
        Ok(record.shown(Vec::new()))
    }

    /// At the kernel's start: a live meeting with no person in its room ends; the kernel
    /// enters the others again.
    pub async fn resume(&self) {
        let records = match self.0.store.live_meetings(None).await {
            Ok(records) => records,
            Err(error) => {
                tracing::warn!(error = format!("{error:#}"), "Live meetings not read");
                return;
            }
        };
        for record in records {
            let (id, room, chat) = (record.row.id, record.row.room, record.row.conversation_id);
            let identities = match self.0.livekit.identities(&room).await {
                Ok(identities) => identities,
                Err(error) => {
                    // Its room cannot be read now: the kernel goes in and follows it from there.
                    tracing::warn!(error = format!("{error:#}"), "A meeting's room not read");
                    self.listen(&id, &room, &chat);
                    continue;
                }
            };
            if self.someone(&identities).await {
                self.listen(&id, &room, &chat);
            } else {
                self.ended_alone(&id, &room).await;
            }
        }
    }

    /// Leaves every room, as the kernel stops; the meetings stay live.
    pub async fn shutdown(&self) {
        let listeners: Vec<Listener> = {
            let mut listeners = self.0.listeners.lock().expect("listeners");
            self.0
                .stopping
                .store(true, std::sync::atomic::Ordering::SeqCst);
            listeners.drain().map(|(_, listener)| listener).collect()
        };
        let tasks: Vec<_> = listeners.into_iter().flat_map(Listener::stopped).collect();
        for mut task in tasks {
            if tokio::time::timeout(Duration::from_secs(10), &mut task)
                .await
                .is_err()
            {
                task.abort();
                let _ = task.await;
            }
        }
    }

    /// Whether a person of the workspace is among `identities`. Unsure, it says yes: a
    /// meeting never ends on a failed read.
    async fn someone(&self, identities: &[String]) -> bool {
        let actors = actors_of(identities.iter().map(String::as_str));
        match self.0.store.everyone().await {
            Ok(people) => actors.iter().any(|actor| people.contains(actor)),
            Err(error) => {
                tracing::warn!(error = format!("{error:#}"), "People not read");
                true
            }
        }
    }

    /// The kernel enters the meeting's room and stays until it ends or the kernel stops; its
    /// invited agents enter with it, to speak.
    fn listen(&self, id: &str, room: &str, chat: &str) {
        let mut listeners = self.0.listeners.lock().expect("listeners");
        if self.0.stopping.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        match listeners.get(id) {
            Some(listener) if listener.room == room => return,
            // The room it was in before is left.
            Some(listener) => drop(listener.stop.send_replace(true)),
            None => {}
        }
        let (stop, stopped) = watch::channel(false);
        let meeting = Arc::new(Heard {
            id: id.to_owned(),
            chat: chat.to_owned(),
            room: room.to_owned(),
            heard: Default::default(),
            floor: Default::default(),
        });
        let task = tokio::spawn(self.clone().follow(meeting.clone(), stopped.clone()));
        let voices = self
            .runtime()
            .map(|runtime| tokio::spawn(self.clone().speak(meeting, runtime.changes(), stopped)));
        listeners.insert(
            id.to_owned(),
            Listener {
                room: room.to_owned(),
                participants: Vec::new(),
                stop,
                task: Some(task),
                voices,
            },
        );
    }

    async fn follow(self, meeting: Arc<Heard>, mut stop: watch::Receiver<bool>) {
        while !*stop.borrow() {
            // As the notice subscription does: the SDK's own timeout, and every room it
            // joined closed explicitly.
            let joined = async {
                let ticket = self.0.livekit.listener_token(&meeting.room)?;
                let mut options = RoomOptions::default();
                options.auto_subscribe = false;
                options.join_retries = 0;
                options.connect_timeout = CONNECT_TIMEOUT;
                Room::connect(&ticket.url, &ticket.token, options)
                    .await
                    .context("Join the meeting's room")
            };
            match joined.await {
                Ok((inside, mut events)) => {
                    let inside = Arc::new(inside);
                    let done = self.attend(&meeting, &inside, &mut events, &mut stop).await;
                    // Dropping a `Room` leaves its connection open.
                    let _ = inside.close().await;
                    if done {
                        return;
                    }
                }
                Err(error) => tracing::warn!(
                    error = format!("{error:#}"),
                    "The kernel did not join a meeting's room; retrying"
                ),
            }
            tokio::select! {
                _ = tokio::time::sleep(RETRY) => {}
                _ = stop.wait_for(|stopped| *stopped) => return,
            }
        }
    }

    /// Follows who comes and goes until the meeting ends (true), the kernel stops (true) or
    /// the connection is lost (false); hears the people's microphones meanwhile.
    async fn attend(
        &self,
        meeting: &Arc<Heard>,
        inside: &Arc<Room>,
        events: &mut tokio::sync::mpsc::UnboundedReceiver<RoomEvent>,
        stop: &mut watch::Receiver<bool>,
    ) -> bool {
        let (id, room) = (meeting.id.as_str(), meeting.room.as_str());
        // What is heard here stops with this connection.
        let mut ears = JoinSet::new();
        // Each track heard: its ear, and how it is told that the track went away.
        let mut heard: HashMap<String, (AbortHandle, oneshot::Sender<()>)> = HashMap::new();
        let (phrases, said) = mpsc::unbounded_channel();
        ears.spawn(
            self.clone()
                .transcribe(meeting.clone(), inside.clone(), said),
        );
        for participant in inside.remote_participants().into_values() {
            for publication in participant.track_publications().into_values() {
                self.hear(&participant.identity().0, &publication).await;
            }
        }
        let mut alone_since: Option<Instant> = None;
        loop {
            let identities: Vec<String> = inside
                .remote_participants()
                .into_keys()
                .map(|identity| identity.0)
                .collect();
            self.seen(id, room, actors_of(identities.iter().map(String::as_str)))
                .await;
            if self.someone(&identities).await {
                alone_since = None;
            } else {
                alone_since.get_or_insert_with(Instant::now);
            }
            let ends = alone_since.map(|since| since + DEPARTURE);
            // Whether no person is left, as soon as someone comes or goes or the time is up.
            let alone = loop {
                let event = tokio::select! {
                    event = events.recv() => event,
                    Some(_) = ears.join_next() => continue,
                    () = until(ends) => break true,
                    _ = stop.wait_for(|stopped| *stopped) => return true,
                };
                match event {
                    Some(
                        RoomEvent::ParticipantConnected(_) | RoomEvent::ParticipantDisconnected(_),
                    ) => break false,
                    Some(RoomEvent::TrackPublished {
                        publication,
                        participant,
                    }) => {
                        self.hear(&participant.identity().0, &publication).await;
                    }
                    Some(RoomEvent::TrackSubscribed {
                        track: RemoteTrack::Audio(track),
                        publication,
                        participant,
                    }) => {
                        let actor = actors_of(std::iter::once(participant.identity().0.as_str()));
                        if let Some(actor) = actor.into_iter().next() {
                            let sid = publication.sid().to_string();
                            let (gone, ended) = oneshot::channel();
                            let ear = ears.spawn(self.clone().ear(
                                meeting.clone(),
                                track,
                                actor,
                                sid.clone(),
                                phrases.clone(),
                                ended,
                            ));
                            if let Some((old, _)) = heard.insert(sid, (ear, gone)) {
                                old.abort();
                            }
                        }
                    }
                    // A person who leaves as they finish speaking: their last phrase is still
                    // written.
                    Some(
                        RoomEvent::TrackUnsubscribed { publication, .. }
                        | RoomEvent::TrackUnpublished { publication, .. },
                    ) => {
                        if let Some((_, gone)) = heard.remove(&publication.sid().to_string()) {
                            let _ = gone.send(());
                        }
                    }
                    Some(RoomEvent::Disconnected { .. }) | None => return false,
                    Some(_) => {}
                }
            };
            if alone {
                if self.ended_alone(id, room).await {
                    return true;
                }
                // Not ended this time: wait as long again.
                alone_since = Some(Instant::now());
            }
        }
    }

    /// The kernel hears a person's microphone, never an agent's: an agent's voice is never
    /// transcribed again.
    async fn hear(&self, identity: &str, publication: &RemoteTrackPublication) {
        if publication.source() != TrackSource::Microphone || publication.is_subscribed() {
            return;
        }
        let actors = actors_of(std::iter::once(identity));
        let Some(actor) = actors.first() else {
            return;
        };
        match self.0.store.everyone().await {
            Ok(people) if people.contains(actor) => publication.set_subscribed(true),
            Ok(_) => {}
            Err(error) => tracing::warn!(error = format!("{error:#}"), "People not read"),
        }
    }

    /// Each phrase a person said, in turn: Voice writes it, its subtitle reaches the room, and
    /// what they said until they are done becomes their message in the meeting's conversation.
    /// Without Voice, or with Voice refusing, the meeting goes on without it.
    async fn transcribe(
        self,
        meeting: Arc<Heard>,
        room: Arc<Room>,
        mut said: mpsc::UnboundedReceiver<Said>,
    ) {
        let mut floor = meeting.floor.follow();
        let mut languages: HashMap<String, turns::Language> = HashMap::new();
        let mut saying = Saying {
            meetings: self.clone(),
            chat: meeting.chat.clone(),
            turns: turns::Turns::default(),
        };
        loop {
            let due = {
                let (state, now) = (floor.borrow_and_update(), Instant::now());
                // Looked at again meanwhile: a sound that is no voice says nothing as it lasts.
                saying
                    .turns
                    .due(|actor| state.hears(actor, now))
                    .or((!saying.turns.is_empty()).then(|| now + AGAIN))
            };
            tokio::select! {
                phrase = said.recv() => {
                    let Some(phrase) = phrase else { break };
                    let (actor, ended) = (phrase.actor.clone(), phrase.ended);
                    if !languages.contains_key(&actor) {
                        let written = self.0.store.writes_in(&actor).await;
                        languages.insert(actor.clone(), turns::Language::of(written));
                    }
                    let language = languages.get_mut(&actor).expect("language");
                    match self.transcribed(&meeting, &room, phrase, language).await {
                        Ok(Some(text)) => saying.turns.heard(&actor, &text, ended),
                        Ok(None) => {}
                        Err(error) => tracing::warn!(
                            meeting = meeting.id,
                            error = format!("{error:#}"),
                            "A phrase said in a meeting was not written"
                        ),
                    }
                }
                changed = floor.changed() => if changed.is_err() { break },
                () = until(due) => {}
            }
            let done = {
                let (state, now) = (floor.borrow(), Instant::now());
                saying.turns.done(now, |actor| state.hears(actor, now))
            };
            for (actor, text) in done {
                self.tell(&meeting.chat, &actor, text).await;
            }
        }
        for (actor, text) in saying.turns.rest() {
            self.tell(&meeting.chat, &actor, text).await;
        }
    }

    /// What a person said is their message in the meeting's conversation: as any of theirs, its
    /// agents hear it, and a stopped session goes on.
    async fn tell(&self, chat: &str, actor: &str, text: String) {
        let who = ChatIdentity::person(actor);
        let message = SendChatMessage {
            id: Uuid::new_v4().to_string(),
            text,
            reply_to_delivery_id: None,
        };
        if let Err(error) = self.0.store.send_chat_message(&who, chat, message).await {
            tracing::warn!(
                error = format!("{error:#}"),
                "What a person said in a meeting was not kept"
            );
            return;
        }
        if let Some(runtime) = self.runtime() {
            runtime.changed();
            runtime.wake_members(&who, chat).await;
        }
    }

    /// What one phrase says, its subtitle sent to the room; none when it says nothing.
    async fn transcribed(
        &self,
        meeting: &Heard,
        room: &Room,
        said: Said,
        language: &mut turns::Language,
    ) -> anyhow::Result<Option<String>> {
        let Said {
            actor,
            track,
            samples,
            sound,
            ..
        } = said;
        // A noise is no words: a model asked to write one makes them up.
        if let Some(seconds) = self.voiced(meeting, &samples).await {
            if seconds < VOICE_SAYS {
                return Ok(None);
            }
            // An agent waits for what was said before it speaks; one only followed goes on.
            if seconds >= VOICE_HOLDS || !sound.over_agent {
                sound.voice();
            }
        }
        let runtime = self.runtime().context("The kernel is stopping")?;
        let caller = Caller {
            actor_id: Some(actor.clone()),
            by: Some(format!("meeting:{}", meeting.id)),
            ..Caller::default()
        };
        let audio = base64::engine::general_purpose::STANDARD.encode(hearing::wav(&samples));
        let seconds = samples.len() as f64 / f64::from(hearing::RATE);
        let mut input = json!({ "audio": audio });
        let told = language.told().map(str::to_owned);
        if let Some(told) = &told {
            input["language"] = json!(told);
        }
        let heard = runtime
            .extensions
            .run(caller, VOICE, "transcribe", input)
            .await
            .context("Voice did not transcribe it")?;
        let text = heard["text"].as_str().unwrap_or_default().trim();
        if text.is_empty() {
            return Ok(None);
        }
        if let Some(code) = heard["language"].as_str() {
            language.heard(code, seconds);
            let speaks = language.told().unwrap_or(code);
            *meeting.heard.lock().expect("heard") = Some(speaks.to_owned());
        }
        // Words take the floor from the agent who speaks; one only followed goes on.
        if sound.over_agent && floor::nods(text) {
            drop(sound);
        } else {
            sound.words();
        }
        if let Err(error) = subtitle(room, text, &track).await {
            tracing::warn!(error = format!("{error:#}"), "A subtitle not sent");
        }
        Ok(Some(text.to_owned()))
    }

    /// How many seconds of a sound hold a voice, as Voice tells it; none where it cannot.
    async fn voiced(&self, meeting: &Heard, samples: &[i16]) -> Option<f64> {
        let voice = self.voice(meeting, None)?;
        let bytes: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        let sound = base64::engine::general_purpose::STANDARD.encode(bytes);
        let told = voice.ask("voiced", json!({ "sound": sound })).await.ok()?;
        told["seconds"].as_f64()
    }

    /// One person's microphone, cut into phrases, each to be written, the one being said too
    /// when the track goes away (`gone`). A sound lowers the agent who speaks from its start,
    /// and holds it as soon as it is a voice.
    async fn ear(
        self,
        meeting: Arc<Heard>,
        track: RemoteAudioTrack,
        actor: String,
        sid: String,
        phrases: mpsc::UnboundedSender<Said>,
        mut gone: oneshot::Receiver<()>,
    ) {
        let mut sound: Option<Arc<floor::Sound>> = None;
        let mut asking: Option<JoinHandle<()>> = None;
        let mut asked = 0;
        let mut stream = listen_to(track.rtc_track());
        let mut cutter = Some(hearing::Cutter::default());
        while let Some(cut) = &mut cutter {
            let frame = tokio::select! {
                frame = stream.next() => frame,
                _ = &mut gone => None,
            };
            let heard = match &frame {
                Some(frame) => cut.feed(&frame.data),
                None => cutter.take().expect("cutter").finish(),
            };
            for heard in heard {
                match heard {
                    hearing::Heard::Started => {
                        asked = 0;
                        sound = Some(Arc::new(meeting.floor.sound(&actor)));
                    }
                    hearing::Heard::Nothing => sound = None,
                    hearing::Heard::Phrase(samples, quiet) => {
                        let sound = sound
                            .take()
                            .unwrap_or_else(|| Arc::new(meeting.floor.sound(&actor)));
                        sound.ended();
                        let _ = phrases.send(Said {
                            actor: actor.clone(),
                            track: sid.clone(),
                            samples,
                            ended: Instant::now() - quiet,
                            sound,
                        });
                    }
                }
            }
            let Some(going) = cutter.as_ref().and_then(hearing::Cutter::going) else {
                continue;
            };
            // Cut for its length, it goes on.
            let sound = sound.get_or_insert_with(|| {
                asked = 0;
                Arc::new(meeting.floor.sound(&actor))
            });
            let ready = asking.as_ref().is_none_or(JoinHandle::is_finished);
            if sound.is_voice() || !ready || going.len() < asked + ASKED {
                continue;
            }
            asked = going.len();
            let (me, meeting, sound) = (self.clone(), meeting.clone(), sound.clone());
            let samples = going.to_vec();
            asking = Some(tokio::spawn(async move {
                let voice = match me.voiced(&meeting, &samples).await {
                    Some(seconds) => seconds >= VOICE_HOLDS,
                    None => samples.len() >= LASTS,
                };
                if voice {
                    sound.voice();
                }
            }));
        }
    }

    /// Who the kernel sees in the room now; a change reaches the people.
    async fn seen(&self, id: &str, room: &str, participants: Vec<String>) {
        {
            let mut listeners = self.0.listeners.lock().expect("listeners");
            match listeners.get_mut(id) {
                Some(listener)
                    if listener.room == room && listener.participants != participants =>
                {
                    listener.participants = participants;
                }
                _ => return,
            }
        }
        match self.0.store.meeting_changed(id).await {
            Ok(()) => self.0.changed.notify_one(),
            Err(error) => tracing::warn!(error = format!("{error:#}"), "Meeting notice not saved"),
        }
    }

    /// No person left: the meeting ends, as with `end`, and its room closes.
    async fn ended_alone(&self, id: &str, room: &str) -> bool {
        if let Err(error) = self.0.store.end_meeting(None, id, Some(room)).await {
            tracing::warn!(error = format!("{error:#}"), "A meeting did not end");
            return false;
        }
        let listener = self.unheard(id, room);
        // Its agents leave the room before it closes; this task is the listener's own.
        if let Some(voices) = listener.and_then(|listener| listener.stopped().nth(1)) {
            let _ = voices.await;
        }
        self.0.changed.notify_one();
        if let Err(error) = self.0.livekit.delete_room(room).await {
            tracing::warn!(error = format!("{error:#}"), "A meeting's room stayed open");
        }
        true
    }
}

/// What people are still saying as their phrases are written: also when whoever writes them is
/// stopped in the middle, nobody's words are lost.
struct Saying {
    meetings: Meetings,
    chat: String,
    turns: turns::Turns,
}

impl Drop for Saying {
    fn drop(&mut self) {
        let rest = self.turns.rest();
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return;
        };
        for (actor, text) in rest {
            let (meetings, chat) = (self.meetings.clone(), self.chat.clone());
            runtime.spawn(async move { meetings.tell(&chat, &actor, text).await });
        }
    }
}

/// What a person said, to be written.
struct Said {
    actor: String,
    track: String,
    samples: Vec<i16>,
    /// When its last sound was heard.
    ended: Instant,
    /// How the agents who speak take it, until it is written.
    sound: Arc<floor::Sound>,
}

/// A microphone as the kernel hears it: every frame kept until read, however late the kernel
/// is in reading it. The SDK's own stream keeps 100 ms and drops the rest: words lost.
fn listen_to(track: RtcAudioTrack) -> NativeAudioStream {
    NativeAudioStream::with_options(
        track,
        hearing::RATE as i32,
        1,
        // No bound.
        NativeAudioStreamOptions {
            queue_size_frames: Some(0),
        },
    )
}

/// The actors behind `<actor>:<connection>` identities, each once, without the kernel's own.
fn actors_of<'a>(identities: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut actors: Vec<String> = identities
        .filter_map(|identity| identity.split_once(':').map(|(actor, _)| actor))
        .filter(|actor| *actor != LISTENER)
        .map(str::to_owned)
        .collect();
    actors.sort();
    actors.dedup();
    actors
}

async fn until(deadline: Option<Instant>) {
    match deadline {
        Some(deadline) => tokio::time::sleep_until(deadline).await,
        None => std::future::pending().await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn participants_are_actors_once_without_the_kernel() {
        assert_eq!(
            actors_of(["aspen:1", "birch:2", "aspen:3", "zerolux:4", "malformed"].into_iter()),
            ["aspen", "birch"]
        );
    }

    #[tokio::test]
    async fn a_microphone_the_kernel_reads_late_loses_nothing() {
        use livekit::{
            prelude::LocalAudioTrack,
            webrtc::{
                audio_frame::AudioFrame,
                audio_source::{AudioSourceOptions, RtcAudioSource, native::NativeAudioSource},
            },
        };
        let rate = hearing::RATE;
        let source = NativeAudioSource::new(AudioSourceOptions::default(), rate, 1, 1000);
        let track = LocalAudioTrack::create_audio_track(
            "microphone",
            RtcAudioSource::Native(source.clone()),
        );
        let mut heard = listen_to(track.rtc_track());
        // A second of sound, while the kernel is too busy to read it.
        let tone: Vec<i16> = (0..rate)
            .map(|i| {
                (8000.0 * (std::f32::consts::TAU * 440.0 * i as f32 / rate as f32).sin()) as i16
            })
            .collect();
        source
            .capture_frame(&AudioFrame {
                data: tone.into(),
                sample_rate: rate,
                num_channels: 1,
                samples_per_channel: rate,
            })
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let end = Instant::now() + Duration::from_secs(3);
        let mut sound = 0;
        while sound < 100 {
            let Ok(Some(frame)) = tokio::time::timeout_at(end, heard.next()).await else {
                break;
            };
            if frame.data.iter().any(|sample| sample.unsigned_abs() > 1000) {
                sound += 1;
            }
        }
        assert_eq!(sound, 100, "the second's 10 ms frames, all heard");
    }
}
