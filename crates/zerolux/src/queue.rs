//! A session's queue: the inputs its people write while it works, kept by ZeroLux rather than
//! by the harness. They wait for the turn in progress to end, then go in order, together
//! where possible. Claude goal commands travel alone. Until then each can be changed,
//! taken back, put in another place or sent at once.

use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, QueryOrder, Set, sea_query::Expr,
};
use serde::Serialize;
use serde_json::json;

use crate::{
    chat::Access,
    entity::queued_inputs,
    model::{ChatIdentity, ChatSession, InputImage},
    store::{Error, Result, Store, now_ms, scalar, sql},
};

/// Claude Code consumes the entire input after /goal as its argument.
pub(crate) fn claude_goal(session: &ChatSession, text: &str) -> bool {
    session.harness == "claude-code" && text.split_whitespace().next() == Some("/goal")
}

/// An input waiting in a session's queue, as its people see it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Queued {
    pub id: String,
    pub text: String,
    /// The images that go with it, by their type.
    pub images: Vec<QueuedImage>,
    pub author_id: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct QueuedImage {
    pub media_type: String,
}

/// What the queue gives the harness when an input's turn comes.
#[derive(Debug, Clone)]
pub struct Due {
    pub id: String,
    pub text: String,
    pub images: Vec<InputImage>,
    /// Who wrote it, as whom it is sent.
    pub author: ChatIdentity,
    /// When it was handed to the harness, if it was.
    pub sent_at: Option<i64>,
    /// When the harness took it into its own queue, if it did.
    pub held_at: Option<i64>,
    /// When it was first handed to a harness that then did not have it, if it ever was.
    pub tried_at: Option<i64>,
}

impl Due {
    /// Several inputs as one, in their order: their words apart, their images together.
    pub fn joined(inputs: Vec<Due>) -> Option<Due> {
        let first = inputs.first()?.clone();
        Some(Due {
            text: inputs
                .iter()
                .map(|input| input.text.trim())
                .filter(|text| !text.is_empty())
                .collect::<Vec<_>>()
                .join("\n\n"),
            images: inputs.into_iter().flat_map(|input| input.images).collect(),
            ..first
        })
    }
}

fn shown(row: queued_inputs::Model) -> Queued {
    let images: Vec<InputImage> = serde_json::from_str(&row.images_json).unwrap_or_default();
    Queued {
        id: row.id,
        text: row.text,
        images: images
            .into_iter()
            .map(|image| QueuedImage {
                media_type: image.media_type,
            })
            .collect(),
        author_id: row.author_id,
        created_at: row.created_at,
    }
}

fn due(row: queued_inputs::Model) -> Due {
    Due {
        images: serde_json::from_str(&row.images_json).unwrap_or_default(),
        author: ChatIdentity::person(&row.author_id),
        id: row.id,
        text: row.text,
        sent_at: row.sent_at,
        held_at: row.held_at,
        tried_at: row.tried_at,
    }
}

impl Store {
    /// Recovery groups inputs handed over together by sent_at. Pick a distinct
    /// time under the workspace write lock even on a coarse or adjusted clock.
    async fn handoff_time(&self, tx: &sea_orm::DatabaseTransaction, session: &str) -> Result<i64> {
        let last: i64 = scalar(
            tx,
            sql(
                tx,
                "SELECT COALESCE(MAX(COALESCE(sent_at, tried_at)), 0) FROM queued_inputs
             WHERE workspace_id = $1 AND session_id = $2",
                [self.workspace.as_str().into(), session.into()],
            ),
        )
        .await?;
        Ok(now_ms().max(last.saturating_add(1)))
    }

    /// The inputs waiting in the session's queue: not those being handed to its harness.
    fn queued_rows(&self, session: &str) -> sea_orm::Select<queued_inputs::Entity> {
        queued_inputs::Entity::find()
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::SessionId.eq(session))
            .filter(queued_inputs::Column::SentAt.is_null())
            .order_by_asc(queued_inputs::Column::Position)
            .order_by_asc(queued_inputs::Column::CreatedAt)
    }

    /// Marks rows as handed to the harness now, or as waiting again: `tried` when they were
    /// handed to a harness that did not have them after all.
    async fn mark<C: sea_orm::ConnectionTrait>(
        &self,
        db: &C,
        ids: &[String],
        sent_at: Option<i64>,
        tried: bool,
    ) -> Result<u64> {
        if ids.is_empty() {
            return Ok(0);
        }
        let mut update = queued_inputs::Entity::update_many()
            .col_expr(queued_inputs::Column::SentAt, Expr::value(sent_at));
        if sent_at.is_none() {
            update = update.col_expr(queued_inputs::Column::HeldAt, Expr::value(None::<i64>));
        }
        if tried {
            update = update.col_expr(
                queued_inputs::Column::TriedAt,
                Expr::cust("COALESCE(tried_at, sent_at)"),
            );
        }
        Ok(update
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::Id.is_in(ids.iter().map(String::as_str)))
            .exec(db)
            .await?
            .rows_affected)
    }

    async fn queue_changed<C: sea_orm::ConnectionTrait>(
        &self,
        db: &C,
        session: &str,
    ) -> Result<()> {
        self.personal_event(
            db,
            "session.queue",
            session,
            json!({ "session_id": session }),
        )
        .await
    }

    async fn queued_in<C: sea_orm::ConnectionTrait>(
        &self,
        db: &C,
        session: &str,
        item: &str,
    ) -> Result<queued_inputs::Model> {
        queued_inputs::Entity::find_by_id((self.workspace.clone(), item.to_owned()))
            .one(db)
            .await?
            .filter(|row| row.session_id == session && row.sent_at.is_none())
            .ok_or(Error::NotFound)
    }

    /// The session's queue, first first, for whoever may read the session.
    pub async fn queue(&self, who: &ChatIdentity, session: &str) -> Result<Vec<Queued>> {
        self.chat_session(who, session).await?;
        Ok(self
            .queued_rows(session)
            .all(&self.db)
            .await?
            .into_iter()
            .map(shown)
            .collect())
    }

    /// The inputs taken out of the session's queue that its harness has not confirmed yet,
    /// for whoever may read the session: on their way, in neither the queue nor the record.
    pub async fn handing(&self, who: &ChatIdentity, session: &str) -> Result<Vec<String>> {
        self.chat_session(who, session).await?;
        Ok(queued_inputs::Entity::find()
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::SessionId.eq(session))
            .filter(queued_inputs::Column::SentAt.is_not_null())
            .order_by_asc(queued_inputs::Column::Position)
            .all(&self.db)
            .await?
            .into_iter()
            .map(|row| row.id)
            .collect())
    }

    /// Whether anything waits in the session's queue.
    pub(crate) async fn has_queue(&self, session: &str) -> Result<bool> {
        Ok(self.queued_rows(session).one(&self.db).await?.is_some())
    }

    /// Whether any input waiting in the session's queue was handed to its harness before.
    pub(crate) async fn has_tried(&self, session: &str) -> Result<bool> {
        Ok(self
            .queued_rows(session)
            .filter(queued_inputs::Column::TriedAt.is_not_null())
            .one(&self.db)
            .await?
            .is_some())
    }

    /// Whether `item` waits in the session's queue: one of ZeroLux's, rather than the harness's.
    pub(crate) async fn is_queued(&self, session: &str, item: &str) -> Result<bool> {
        Ok(self.queued_in(&self.db, session, item).await.is_ok())
    }

    /// Puts an input at the end of the session's queue.
    pub(crate) async fn enqueue(
        &self,
        who: &ChatIdentity,
        session: &str,
        text: &str,
        images: &[InputImage],
    ) -> Result<Queued> {
        let author = who.actor_id.clone().ok_or(Error::Forbidden)?;
        let tx = self.write().await?;
        self.session_access_in(&tx, who, session, Access::Write)
            .await?;
        let last = self
            .queued_rows(session)
            .all(&tx)
            .await?
            .last()
            .map_or(0, |row| row.position);
        let row = queued_inputs::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            id: Set(uuid::Uuid::new_v4().to_string()),
            session_id: Set(session.to_owned()),
            position: Set(last + 1),
            text: Set(text.to_owned()),
            images_json: Set(
                serde_json::to_string(images).map_err(|error| Error::Invalid(error.to_string()))?
            ),
            author_id: Set(author),
            created_at: Set(now_ms()),
            sent_at: Set(None),
            held_at: Set(None),
            tried_at: Set(None),
        }
        .insert(&tx)
        .await?;
        self.queue_changed(&tx, session).await?;
        tx.commit().await?;
        Ok(shown(row))
    }

    /// Rewrites a waiting input.
    pub async fn edit_queued(
        &self,
        who: &ChatIdentity,
        session: &str,
        item: &str,
        text: &str,
    ) -> Result<()> {
        let tx = self.write().await?;
        self.session_access_in(&tx, who, session, Access::Write)
            .await?;
        let row = self.queued_in(&tx, session, item).await?;
        if text.trim().is_empty() && row.images_json == "[]" {
            return Err(Error::Invalid("Write something, or remove it".into()));
        }
        let mut row: queued_inputs::ActiveModel = row.into();
        row.text = Set(text.to_owned());
        // Other words than the ones a harness was handed before.
        row.tried_at = Set(None);
        row.update(&tx).await?;
        self.queue_changed(&tx, session).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Takes a waiting input out of the queue to hand it to the harness at once. It is kept
    /// until `settle` says the harness has it, or `put_back` that it has not.
    pub(crate) async fn take_queued(
        &self,
        who: &ChatIdentity,
        session: &str,
        item: &str,
    ) -> Result<Due> {
        let tx = self.write().await?;
        self.session_access_in(&tx, who, session, Access::Write)
            .await?;
        let row = self.queued_in(&tx, session, item).await?;
        let sent = self.handoff_time(&tx, session).await?;
        self.mark(&tx, std::slice::from_ref(&row.id), Some(sent), false)
            .await?;
        self.queue_changed(&tx, session).await?;
        tx.commit().await?;
        Ok(due(row))
    }

    /// Lets a waiting input go: its person removed it.
    pub(crate) async fn drop_queued(
        &self,
        who: &ChatIdentity,
        session: &str,
        item: &str,
    ) -> Result<()> {
        let tx = self.write().await?;
        self.session_access_in(&tx, who, session, Access::Write)
            .await?;
        let row = self.queued_in(&tx, session, item).await?;
        queued_inputs::Entity::delete_by_id((self.workspace.clone(), row.id))
            .exec(&tx)
            .await?;
        self.queue_changed(&tx, session).await?;
        tx.commit().await?;
        Ok(())
    }

    /// The queue in the order given: every waiting input, each once.
    pub async fn reorder_queue(
        &self,
        who: &ChatIdentity,
        session: &str,
        ids: &[String],
    ) -> Result<()> {
        let tx = self.write().await?;
        self.session_access_in(&tx, who, session, Access::Write)
            .await?;
        let rows = self.queued_rows(session).all(&tx).await?;
        let mut known: Vec<&str> = rows.iter().map(|row| row.id.as_str()).collect();
        let mut asked: Vec<&str> = ids.iter().map(String::as_str).collect();
        known.sort_unstable();
        asked.sort_unstable();
        if known != asked {
            return Err(Error::Conflict);
        }
        for (position, id) in ids.iter().enumerate() {
            queued_inputs::Entity::update_many()
                .col_expr(
                    queued_inputs::Column::Position,
                    Expr::value(position as i64 + 1),
                )
                .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
                .filter(queued_inputs::Column::Id.eq(id))
                .exec(&tx)
                .await?;
        }
        self.queue_changed(&tx, session).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Takes everything out of the session's queue, for whoever may work in it.
    pub async fn clear_queue(&self, who: &ChatIdentity, session: &str) -> Result<()> {
        let tx = self.write().await?;
        self.session_access_in(&tx, who, session, Access::Write)
            .await?;
        queued_inputs::Entity::delete_many()
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::SessionId.eq(session))
            .filter(queued_inputs::Column::SentAt.is_null())
            .exec(&tx)
            .await?;
        self.queue_changed(&tx, session).await?;
        tx.commit().await?;
        Ok(())
    }

    /// The sessions with anything waiting in their queue.
    pub(crate) async fn sessions_with_queue(&self) -> Result<Vec<String>> {
        let mut sessions: Vec<String> = queued_inputs::Entity::find()
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::SentAt.is_null())
            .all(&self.db)
            .await?
            .into_iter()
            .map(|row| row.session_id)
            .collect();
        sessions.sort();
        sessions.dedup();
        Ok(sessions)
    }

    /// Take one batch. A goal command goes alone, both when the turn ends by
    /// itself and on Stop and send. Leave later rows untouched until their turn.
    pub(crate) async fn take_queue(&self, session: &ChatSession) -> Result<Vec<Due>> {
        let tx = self.write().await?;
        let mut taken = self.queued_rows(&session.id).all(&tx).await?;
        if let Some(index) = taken.iter().position(|row| claude_goal(session, &row.text)) {
            taken.truncate(index.max(1));
        }
        if taken.is_empty() {
            return Ok(Vec::new());
        }
        let ids: Vec<String> = taken.iter().map(|row| row.id.clone()).collect();
        let sent = self.handoff_time(&tx, &session.id).await?;
        self.mark(&tx, &ids, Some(sent), false).await?;
        self.queue_changed(&tx, &session.id).await?;
        tx.commit().await?;
        Ok(taken.into_iter().map(due).collect())
    }

    /// An input a person writes straight to a session, not through its queue, kept from the
    /// moment it is handed to the harness: `settle` when the harness has it.
    pub(crate) async fn keep_handed(
        &self,
        who: &ChatIdentity,
        session: &str,
        text: &str,
        images: &[InputImage],
    ) -> Result<Due> {
        let author = who.actor_id.clone().ok_or(Error::Forbidden)?;
        let tx = self.write().await?;
        let sent = self.handoff_time(&tx, session).await?;
        let row = queued_inputs::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            id: Set(uuid::Uuid::new_v4().to_string()),
            session_id: Set(session.to_owned()),
            // Before whatever waits: it was written to go now.
            position: Set(0),
            text: Set(text.to_owned()),
            images_json: Set(
                serde_json::to_string(images).map_err(|error| Error::Invalid(error.to_string()))?
            ),
            author_id: Set(author),
            created_at: Set(now_ms()),
            sent_at: Set(Some(sent)),
            held_at: Set(None),
            tried_at: Set(None),
        }
        .insert(&tx)
        .await?;
        tx.commit().await?;
        Ok(due(row))
    }

    /// The harness took the inputs it was handed into a queue of its own: they are kept
    /// until the session's record has them.
    pub(crate) async fn hold(&self, inputs: &[Due]) -> Result<()> {
        if inputs.is_empty() {
            return Ok(());
        }
        queued_inputs::Entity::update_many()
            .col_expr(queued_inputs::Column::HeldAt, Expr::value(Some(now_ms())))
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::Id.is_in(inputs.iter().map(|input| input.id.as_str())))
            .filter(queued_inputs::Column::SentAt.is_not_null())
            .exec(&self.db)
            .await?;
        Ok(())
    }

    /// Inputs that wait again in the session's queue after its harness was handed them, and
    /// that the harness lists in its own queue after all: they are held there, not waiting
    /// here. Whether any was.
    pub(crate) async fn rehold(&self, session: &str, listed: &[String]) -> Result<bool> {
        if listed.is_empty() {
            return Ok(false);
        }
        let tx = self.write().await?;
        let held = queued_inputs::Entity::update_many()
            // A report may list several deliveries. Keep the original groups so that
            // reading one of them cannot settle a different, still waiting message.
            .col_expr(
                queued_inputs::Column::SentAt,
                Expr::col(queued_inputs::Column::TriedAt),
            )
            .col_expr(queued_inputs::Column::HeldAt, Expr::value(Some(now_ms())))
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::SessionId.eq(session))
            .filter(queued_inputs::Column::Id.is_in(listed.iter().map(String::as_str)))
            .filter(queued_inputs::Column::SentAt.is_null())
            .filter(queued_inputs::Column::TriedAt.is_not_null())
            .exec(&tx)
            .await?
            .rows_affected
            > 0;
        if held {
            self.queue_changed(&tx, session).await?;
        }
        tx.commit().await?;
        Ok(held)
    }

    /// The inputs harnesses hold in their own queues, by session, in their order.
    pub(crate) async fn held(&self) -> Result<Vec<(String, Vec<Due>)>> {
        let rows = queued_inputs::Entity::find()
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::HeldAt.is_not_null())
            .order_by_asc(queued_inputs::Column::SessionId)
            .order_by_asc(queued_inputs::Column::SentAt)
            .order_by_asc(queued_inputs::Column::Position)
            .all(&self.db)
            .await?;
        let mut sessions: Vec<(String, Vec<Due>)> = Vec::new();
        for row in rows {
            let session = row.session_id.clone();
            match sessions.last_mut() {
                Some((last, inputs)) if *last == session => inputs.push(due(row)),
                _ => sessions.push((session, vec![due(row)])),
            }
        }
        Ok(sessions)
    }

    /// The harness has the inputs it was handed: they are kept no longer.
    pub(crate) async fn settle(&self, inputs: &[Due]) -> Result<()> {
        if inputs.is_empty() {
            return Ok(());
        }
        queued_inputs::Entity::delete_many()
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::Id.is_in(inputs.iter().map(|input| input.id.as_str())))
            .filter(queued_inputs::Column::SentAt.is_not_null())
            .exec(&self.db)
            .await?;
        Ok(())
    }

    /// The session's record has the inputs its harness held: they are kept no longer, and
    /// whoever shows where they are reads it again.
    pub(crate) async fn settled(&self, session: &str, inputs: &[Due]) -> Result<()> {
        self.settle(inputs).await?;
        self.queue_changed(&self.db, session).await
    }

    /// One waiting input, as the queue shows it.
    pub(crate) async fn queued(&self, session: &str, item: &str) -> Result<Queued> {
        Ok(shown(self.queued_in(&self.db, session, item).await?))
    }

    /// Whether any waiting input of a session was written after `since`.
    pub(crate) async fn queued_since(&self, session: &str, since: i64) -> Result<bool> {
        Ok(self
            .queued_rows(session)
            .filter(queued_inputs::Column::CreatedAt.gt(since))
            .one(&self.db)
            .await?
            .is_some())
    }

    /// The inputs handed to a harness before `before` and never confirmed, by session, in
    /// their order: left so by a kernel that ended while it handed them over.
    pub(crate) async fn unsettled(&self, before: i64) -> Result<Vec<(String, Vec<Due>)>> {
        let rows = queued_inputs::Entity::find()
            .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
            .filter(queued_inputs::Column::SentAt.lte(before))
            .filter(queued_inputs::Column::HeldAt.is_null())
            .order_by_asc(queued_inputs::Column::SessionId)
            .order_by_asc(queued_inputs::Column::SentAt)
            .order_by_asc(queued_inputs::Column::Position)
            .order_by_asc(queued_inputs::Column::CreatedAt)
            .all(&self.db)
            .await?;
        let mut sessions: Vec<(String, Vec<Due>)> = Vec::new();
        for row in rows {
            let session = row.session_id.clone();
            match sessions.last_mut() {
                Some((last, inputs)) if *last == session => inputs.push(due(row)),
                _ => sessions.push((session, vec![due(row)])),
            }
        }
        Ok(sessions)
    }

    /// Inputs taken out of the queue and never handed to the harness wait in it again, as
    /// they were.
    pub(crate) async fn release(&self, session: &str, inputs: &[Due]) -> Result<()> {
        self.wait_again(session, inputs, false).await
    }

    /// The harness did not take the inputs it was handed, or no longer has them: they wait
    /// again, at the head of the queue, in their order. The session's record is read before
    /// they are handed over once more: a harness may have taken what it did not confirm.
    pub(crate) async fn put_back(&self, session: &str, inputs: &[Due]) -> Result<()> {
        self.wait_again(session, inputs, true).await
    }

    async fn wait_again(&self, session: &str, inputs: &[Due], tried: bool) -> Result<()> {
        if inputs.is_empty() {
            return Ok(());
        }
        let tx = self.write().await?;
        let ids: Vec<String> = inputs.iter().map(|input| input.id.clone()).collect();
        // Before whatever was written since.
        let first = self
            .queued_rows(session)
            .one(&tx)
            .await?
            .map_or(1, |row| row.position);
        let count = inputs.len() as i64;
        for (at, input) in inputs.iter().enumerate() {
            queued_inputs::Entity::update_many()
                .col_expr(
                    queued_inputs::Column::Position,
                    Expr::value(first - count + at as i64),
                )
                .filter(queued_inputs::Column::WorkspaceId.eq(&self.workspace))
                .filter(queued_inputs::Column::Id.eq(&input.id))
                .exec(&tx)
                .await?;
        }
        self.mark(&tx, &ids, None, tried).await?;
        self.queue_changed(&tx, session).await?;
        tx.commit().await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        db::Location,
        harness::Harness,
        model::{HireChatSession, SetOwnerName},
        store::Instance,
    };

    async fn fixture(dir: &tempfile::TempDir, harness: Harness) -> (Store, ChatIdentity, String) {
        let db = Instance::open(&Location::Sqlite(dir.path().join("queue.db")))
            .await
            .unwrap();
        let workspace = db
            .create_workspace("subject", "Owner", "Workspace", None)
            .await
            .unwrap();
        let store = db.store(&workspace.id);
        store
            .set_owner_name(SetOwnerName {
                name: "Owner".into(),
            })
            .await
            .unwrap();
        let owner = store.chat_identity(None).await.unwrap();
        let id = store
            .hire_chat_session(
                &owner,
                HireChatSession {
                    name: String::new(),
                    actor_id: None,
                    harness,
                    native_session_id: "fixture".into(),
                    title: "Test".into(),
                    workspace: dir.path().to_string_lossy().into_owned(),
                    native_locator: json!({}),
                    resume: false,
                },
            )
            .await
            .unwrap()
            .session
            .id;
        (store, owner, id)
    }

    #[tokio::test]
    async fn a_queued_claude_goal_never_eats_the_words_around_it() {
        let dir = tempfile::tempdir().unwrap();
        let (store, owner, id) = fixture(&dir, Harness::ClaudeCode).await;
        let session = store.chat_session(&owner, &id).await.unwrap();
        let words = [
            "first",
            "second",
            "/goal finish",
            "/goal clear",
            "/goals",
            "last",
        ];
        for text in words {
            store.enqueue(&owner, &id, text, &[]).await.unwrap();
        }
        for expected in [
            "first\n\nsecond",
            "/goal finish",
            "/goal clear",
            "/goals\n\nlast",
        ] {
            let batch = store.take_queue(&session).await.unwrap();
            assert_eq!(Due::joined(batch.clone()).unwrap().text, expected);
            store.settle(&batch).await.unwrap();
        }
        assert!(store.queue(&owner, &id).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_single_queue_report_does_not_join_separate_deliveries() {
        let dir = tempfile::tempdir().unwrap();
        let (store, owner, id) = fixture(&dir, Harness::Pi).await;
        // Two separate handoffs lost their acknowledgements. On reconnect the
        // harness reports both together. Only the first has been read when it exits.
        let mut ids = Vec::new();
        let first = now_ms() + 60_000;
        for text in ["first", "second"] {
            let item = store.keep_handed(&owner, &id, text, &[]).await.unwrap();
            ids.push(item.id.clone());
            if text == "first" {
                // The next handoff can share a clock tick or follow a clock adjustment.
                store
                    .mark(
                        &store.db,
                        std::slice::from_ref(&item.id),
                        Some(first),
                        false,
                    )
                    .await
                    .unwrap();
            } else {
                assert!(item.sent_at.unwrap() > first);
            }
            store.put_back(&id, &[item]).await.unwrap();
        }
        assert!(store.rehold(&id, &ids).await.unwrap());
        let held = store.held().await.unwrap().pop().unwrap().1;
        assert_eq!(held[0].id, ids[0]);
        let first = held.iter().find(|row| row.id == ids[0]).unwrap().sent_at;
        let (read, waiting): (Vec<_>, Vec<_>) =
            held.into_iter().partition(|row| row.sent_at == first);
        store.settle(&read).await.unwrap();
        store.put_back(&id, &waiting).await.unwrap();
        let left = store.queue(&owner, &id).await.unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].id, ids[1]);
    }
}
