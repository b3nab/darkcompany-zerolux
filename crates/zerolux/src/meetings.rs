//! Meetings: a LiveKit room with its own conversation, which goes on after the call. The kernel
//! opens and closes the room, follows from inside it who is there, and ends the meeting when no
//! person is left. Agents take part with their own sessions, as members of its conversation.

use std::{collections::HashMap, sync::Arc, time::Duration};

use anyhow::Context;
use livekit::prelude::{Room, RoomEvent, RoomOptions};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder, Set,
    sea_query::{Expr, OnConflict},
};
use serde::Serialize;
use serde_json::json;
use tokio::{
    sync::{Notify, watch},
    task::JoinHandle,
    time::Instant,
};
use uuid::Uuid;

use crate::{
    entity::{actors, conversation_members, conversations, meeting_invites, meetings},
    livekit::{ClientToken, LISTENER, LiveKit, meeting_room},
    model::{ChatIdentity, ConversationMemberInput},
    store::{Error, Result, Store, now_ms, text},
};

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
            started_by: Set(me),
            started_at: Set(now),
            ended_at: Set(None),
            room: Set(room.to_owned()),
        }
        .insert(&tx)
        .await?;
        self.conversation_event(&tx, "conversation.changed", &chat, json!({}))
            .await?;
        self.meeting_event_in(&tx, id).await?;
        let record = self.record_in(&tx, row).await?;
        tx.commit().await?;
        Ok(record)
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
        tx.commit().await?;
        Ok(row.room)
    }

    /// A person brings an agent into a live meeting: the agent joins its conversation with
    /// the session a chat message would reach, as in a group, and hears and answers there.
    pub(crate) async fn invite_to_meeting(
        &self,
        who: &ChatIdentity,
        id: &str,
        actor_id: &str,
    ) -> Result<Record> {
        let tx = self.write().await?;
        self.person_in(&tx, who).await?;
        let row = self.live_row_in(&tx, id).await?;
        let agent = actors::Entity::find_by_id(self.key(actor_id))
            .filter(actors::Column::Kind.eq("agent"))
            .filter(actors::Column::Archived.eq(false))
            .one(&tx)
            .await?;
        if agent.is_none() {
            return Err(Error::Invalid("Choose an agent".into()));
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
    /// without `who`. Its conversation stays. Ending an ended meeting changes nothing.
    pub(crate) async fn end_meeting(&self, who: Option<&ChatIdentity>, id: &str) -> Result<Record> {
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

/// The workspace's live meetings, each with the kernel inside its room.
#[derive(Clone)]
pub struct Meetings(Arc<Inner>);

struct Inner {
    store: Store,
    livekit: Arc<LiveKit>,
    /// Wakes the publisher of notices.
    changed: Arc<Notify>,
    listeners: std::sync::Mutex<HashMap<String, Listener>>,
    /// Set as the kernel stops, under the listeners' lock: no room is entered after.
    stopping: std::sync::atomic::AtomicBool,
}

/// The kernel in one meeting's room, and who it sees there.
struct Listener {
    participants: Vec<String>,
    stop: watch::Sender<bool>,
    task: Option<JoinHandle<()>>,
}

impl Meetings {
    pub(crate) fn new(store: Store, livekit: Arc<LiveKit>, changed: Arc<Notify>) -> Self {
        Self(Arc::new(Inner {
            store,
            livekit,
            changed,
            listeners: Default::default(),
            stopping: Default::default(),
        }))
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

    /// Opens the room first: a meeting is saved only with a room to enter.
    pub async fn start(
        &self,
        who: &ChatIdentity,
        title: &str,
        from: Option<&str>,
    ) -> anyhow::Result<Meeting> {
        let id = Uuid::new_v4().to_string();
        let room = meeting_room(self.0.store.workspace_id(), &id);
        self.0.livekit.create_room(&room).await?;
        let record = match self
            .0
            .store
            .start_meeting(who, &id, title, from, &room)
            .await
        {
            Ok(record) => record,
            Err(error) => {
                if let Err(close) = self.0.livekit.delete_room(&room).await {
                    tracing::warn!(error = format!("{close:#}"), "A meeting's room stayed open");
                }
                return Err(error.into());
            }
        };
        self.listen(&id, &room);
        Ok(self.shown(record))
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
        Ok(self.shown(record))
    }

    /// Ends a meeting for whoever started it or the owner: the kernel leaves its room, then
    /// closes it. Asked again, it closes the room again.
    pub async fn end(&self, who: &ChatIdentity, id: &str) -> anyhow::Result<Meeting> {
        let record = self.0.store.end_meeting(Some(who), id).await?;
        let listener = self.0.listeners.lock().expect("listeners").remove(id);
        if let Some(mut listener) = listener {
            listener.stop.send_replace(true);
            if let Some(task) = listener.task.take() {
                let _ = task.await;
            }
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
            let (id, room) = (record.row.id, record.row.room);
            let identities = match self.0.livekit.identities(&room).await {
                Ok(identities) => identities,
                Err(error) => {
                    // Its room cannot be read now: the kernel goes in and follows it from there.
                    tracing::warn!(error = format!("{error:#}"), "A meeting's room not read");
                    self.listen(&id, &room);
                    continue;
                }
            };
            if self.someone(&identities).await {
                self.listen(&id, &room);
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
        for listener in &listeners {
            listener.stop.send_replace(true);
        }
        for mut listener in listeners {
            if let Some(mut task) = listener.task.take()
                && tokio::time::timeout(Duration::from_secs(10), &mut task)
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

    /// The kernel enters the meeting's room and stays until it ends or the kernel stops.
    fn listen(&self, id: &str, room: &str) {
        let mut listeners = self.0.listeners.lock().expect("listeners");
        if listeners.contains_key(id) || self.0.stopping.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        let (stop, stopped) = watch::channel(false);
        let task = tokio::spawn(self.clone().follow(id.to_owned(), room.to_owned(), stopped));
        listeners.insert(
            id.to_owned(),
            Listener {
                participants: Vec::new(),
                stop,
                task: Some(task),
            },
        );
    }

    async fn follow(self, id: String, room: String, mut stop: watch::Receiver<bool>) {
        while !*stop.borrow() {
            // As the notice subscription does: the SDK's own timeout, and every room it
            // joined closed explicitly.
            let joined = async {
                let ticket = self.0.livekit.listener_token(&room)?;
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
                    let done = self
                        .attend(&id, &room, &inside, &mut events, &mut stop)
                        .await;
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
    /// the connection is lost (false).
    async fn attend(
        &self,
        id: &str,
        room: &str,
        inside: &Room,
        events: &mut tokio::sync::mpsc::UnboundedReceiver<RoomEvent>,
        stop: &mut watch::Receiver<bool>,
    ) -> bool {
        let mut alone_since: Option<Instant> = None;
        loop {
            let identities: Vec<String> = inside
                .remote_participants()
                .into_keys()
                .map(|identity| identity.0)
                .collect();
            self.seen(id, actors_of(identities.iter().map(String::as_str)))
                .await;
            if self.someone(&identities).await {
                alone_since = None;
            } else {
                alone_since.get_or_insert_with(Instant::now);
            }
            let ends = alone_since.map(|since| since + DEPARTURE);
            // `None`: an event that changes nothing here.
            let alone = loop {
                let next = tokio::select! {
                    event = events.recv() => match event {
                        Some(RoomEvent::ParticipantConnected(_) | RoomEvent::ParticipantDisconnected(_)) => Some(false),
                        Some(RoomEvent::Disconnected { .. }) | None => return false,
                        Some(_) => None,
                    },
                    () = until(ends) => Some(true),
                    _ = stop.wait_for(|stopped| *stopped) => return true,
                };
                if let Some(alone) = next {
                    break alone;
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

    /// Who the kernel sees in the room now; a change reaches the people.
    async fn seen(&self, id: &str, participants: Vec<String>) {
        {
            let mut listeners = self.0.listeners.lock().expect("listeners");
            match listeners.get_mut(id) {
                Some(listener) if listener.participants != participants => {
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
        if let Err(error) = self.0.store.end_meeting(None, id).await {
            tracing::warn!(error = format!("{error:#}"), "A meeting did not end");
            return false;
        }
        self.0.listeners.lock().expect("listeners").remove(id);
        self.0.changed.notify_one();
        if let Err(error) = self.0.livekit.delete_room(room).await {
            tracing::warn!(error = format!("{error:#}"), "A meeting's room stayed open");
        }
        true
    }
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
}
