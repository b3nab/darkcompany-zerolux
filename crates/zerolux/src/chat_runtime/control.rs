//! Agent Console controls on a running native session, the same for every harness.
use super::settings::Control;
use super::*;
use crate::model::{InputImage, InputMode, SessionCommand};
use serde_json::json;

const INTERRUPT: &str = "interrupt-v1";
const INPUT: &str = "input-v1";
/// Input with a mode (steer, queue, interrupt), and the owner's commands run as typed.
const INPUT_MODES: &str = "input-v2";
const COMMANDS: &str = "commands-v1";
/// Images with the owner's input.
const IMAGES: &str = "images-v1";
const IMAGE_TYPES: [(&str, &str); 4] = [
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/gif", "gif"),
    ("image/webp", "webp"),
];
const COMPACT: &str = "compact-v1";

impl ChatRuntime {
    /// Stops the native turn in progress, whoever started it. The session stays linked and
    /// its context is kept; an unconfirmed interruption is reported, never retried.
    /// With a queue, the whole queue then goes at once, as the next turn.
    pub async fn interrupt(&self, who: &ChatIdentity, id: &str) -> Result<bool> {
        // What the harness or its integration cannot do is said as it is.
        async {
            if !self.store.has_queue(id).await? {
                return self.interrupt_native(who, id).await;
            }
            let queued = self.store.take_queue(id, true).await?;
            let Some(next) = crate::queue::Due::joined(queued.clone()) else {
                return self.interrupt_native(who, id).await;
            };
            self.mark_queue_sent(id);
            let _handing = self.handing(id);
            match self
                .input_native(
                    &next.author,
                    id,
                    &next.text,
                    InputMode::Interrupt,
                    &next.images,
                )
                .await
            {
                Ok(()) => {
                    self.store.settle(&queued).await?;
                    Ok(true)
                }
                Err(error) => {
                    self.store.put_back(id, &queued).await?;
                    Err(error)
                }
            }
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }

    /// What its person writes to a session. One that was stopped, or whose link was lost,
    /// goes on with these very words: there is no Resume to press first. A Claude Code that
    /// runs in its person's terminal is theirs to start again there.
    ///
    /// What a person wrote is never lost for a session that could not take it: where the
    /// session does not go on, or has no harness linked to hand it to, their words and
    /// images wait in ZeroLux's queue, kept with the session, and go as soon as it is
    /// connected. Why it is not is on the session, not an error of what they wrote.
    pub async fn write(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<Option<crate::queue::Queued>> {
        if text.trim().is_empty() && images.is_empty() {
            return Err(Error::Invalid("Write something, or send an image".into()).into());
        }
        decode_images(images)?;
        let session = self.store.chat_session(who, id).await?;
        let paused = session.stopped_at.is_some() || session.status == "attention";
        let theirs = who.is_person()
            && (session.harness != "claude-code" || self.owned_mode(who, id).await?.is_some());
        if paused
            && theirs
            && let Err(error) = self.resume(who, id).await
        {
            // It may have gone on meanwhile by itself: then it takes this as any session.
            let now = self.store.chat_session(who, id).await?;
            if now.stopped_at.is_some() || now.status != "connected" {
                tracing::warn!(
                    session_id = id,
                    error = format!("{error:#}"),
                    "A session did not go on for what its person wrote; kept in its queue"
                );
                return Ok(Some(self.store.enqueue(who, id, text, images).await?));
            }
        }
        match self.input(who, id, text, mode, images).await {
            Err(error) if theirs => {
                // Refused by a harness that is there, or not confirmed by it: said as it
                // is. With no harness linked, nothing was handed over: kept, and the
                // session is linked again.
                let now = self.store.chat_session(who, id).await?;
                if now.stopped_at.is_none()
                    && now.status == "connected"
                    && self.link_alive(who, &now).await
                {
                    return Err(error);
                }
                tracing::warn!(
                    session_id = id,
                    error = format!("{error:#}"),
                    "A session had no harness to take what its person wrote; kept in its queue"
                );
                let queued = self.store.enqueue(who, id, text, images).await?;
                if now.stopped_at.is_none() && now.status == "connected" {
                    let _ = self
                        .store
                        .fail_chat_link(who, id, &format!("{error:#}"))
                        .await;
                    self.changed();
                }
                Ok(Some(queued))
            }
            other => other,
        }
    }

    /// A person's message in a chat is written to its agents too: one whose session that
    /// person stopped, and may write to, goes on to read it. Agents' messages wake nobody,
    /// and a session that lost its link is linked again by the kernel itself.
    pub async fn wake_members(&self, who: &ChatIdentity, conversation: &str) {
        if !who.is_person() {
            return;
        }
        let Ok(sessions) = self.store.member_sessions(who, conversation).await else {
            return;
        };
        for id in sessions {
            let Ok(owner) = self
                .store
                .acting_for(who, &id, crate::chat::Access::Write)
                .await
            else {
                continue;
            };
            let Ok(session) = self.store.chat_session(&owner, &id).await else {
                continue;
            };
            if session.stopped_at.is_none()
                || (session.harness == "claude-code"
                    && !matches!(self.owned_mode(&owner, &id).await, Ok(Some(_))))
            {
                continue;
            }
            if let Err(error) = self.resume(&owner, &id).await {
                tracing::warn!(
                    session_id = id,
                    error = format!("{error:#}"),
                    "A stopped session did not go on for a message in its chat"
                );
            }
        }
    }

    /// The owner's own input, typed into the session from ZeroLux: native user input, not a
    /// chat message, with the harness's commands run as in its terminal. `mode` says whether
    /// it joins a running turn, waits for its end, or replaces it; an idle session starts a
    /// turn with it. The native record shows it. An unconfirmed send is reported, never
    /// repeated.
    pub async fn input(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<Option<crate::queue::Queued>> {
        async {
            let session = self.store.chat_session(who, id).await?;
            // A session still connecting, as one just started, has no harness to take it yet:
            // whatever the mode, it waits in ZeroLux's queue and goes as soon as it connects.
            let connecting = session.stopped_at.is_none() && session.status == "connecting";
            if mode != InputMode::Queue && !connecting {
                return self
                    .input_native(who, id, text, mode, images)
                    .await
                    .map(|()| None);
            }
            // Queued, it waits in ZeroLux, never in the harness: unless nothing runs and nothing
            // waits, when it starts the next turn at once.
            if text.trim().is_empty() && images.is_empty() {
                return Err(Error::Invalid("Write something, or send an image".into()).into());
            }
            decode_images(images)?;
            let busy = connecting
                || session.activity.as_deref() == Some("working")
                || self.queue_awaits(id)
                || self.store.has_queue(id).await?;
            if !busy {
                self.mark_queue_sent(id);
                self.input_native(who, id, text, InputMode::Steer, images)
                    .await?;
                return Ok(None);
            }
            Ok(Some(self.store.enqueue(who, id, text, images).await?))
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }

    /// Sends one waiting input at once: into the running turn, or as a new one.
    pub async fn send_queued(&self, who: &ChatIdentity, id: &str, item: &str) -> Result<()> {
        async {
            let _handing = self.handing(id);
            let input = self.store.take_queued(who, id, item).await?;
            self.mark_queue_sent(id);
            if let Err(error) = self
                .input_native(
                    &input.author,
                    id,
                    &input.text,
                    InputMode::Steer,
                    &input.images,
                )
                .await
            {
                self.store
                    .put_back(id, std::slice::from_ref(&input))
                    .await?;
                return Err(error);
            }
            self.store.settle(std::slice::from_ref(&input)).await?;
            Ok(())
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }

    /// Each session whose turn has ended gets its whole queue as its next turn, in order, as
    /// its harness takes queued messages: what one person wrote while it worked goes together,
    /// once the session shows it is idle again. Another person's inputs after theirs take the
    /// turn after.
    pub async fn run_queues(&self) -> Result<()> {
        const STARTING: std::time::Duration = std::time::Duration::from_secs(20);
        const RETRY: std::time::Duration = std::time::Duration::from_secs(30);
        self.settle_unconfirmed().await;
        for id in self.store.sessions_with_queue().await? {
            let owner = self.store.session_person(&id).await?;
            let Ok(session) = self.store.chat_session(&owner, &id).await else {
                continue;
            };
            let waiting = |map: &std::sync::Mutex<HashMap<String, std::time::Instant>>,
                           within: std::time::Duration| {
                map.lock()
                    .expect("queue")
                    .get(&id)
                    .is_some_and(|at| at.elapsed() < within)
            };
            // Stopped, with something its person wrote waiting for it: it goes on for that,
            // tried again every while until it does. One whose link was lost is linked
            // again by the kernel itself.
            if session.stopped_at.is_some() {
                if !waiting(&self.queue_failed, RETRY)
                    && (session.harness != "claude-code"
                        || self.owned_mode(&owner, &id).await?.is_some())
                    && let Err(error) = self.resume(&owner, &id).await
                {
                    self.queue_failed
                        .lock()
                        .expect("queue")
                        .insert(id.clone(), std::time::Instant::now());
                    tracing::warn!(
                        session_id = id,
                        error = format!("{error:#}"),
                        "A stopped session did not go on for what waits in its queue"
                    );
                }
                continue;
            }
            if session.status != "connected" {
                continue;
            }
            if session.activity.as_deref() == Some("working") {
                // Its turn started: the input it was sent is being worked on.
                self.queue_sent.lock().expect("queue").remove(&id);
                continue;
            }
            if waiting(&self.queue_sent, STARTING) || waiting(&self.queue_failed, RETRY) {
                continue;
            }
            let _handing = self.handing(&id);
            let mut queued = self.store.take_queue(&id, true).await?;
            let Some(author) = queued.first().map(|first| first.author.actor_id.clone()) else {
                continue;
            };
            // One turn speaks for one person: the inputs of whoever wrote first, up to another's.
            let theirs = queued
                .iter()
                .position(|input| input.author.actor_id != author)
                .unwrap_or(queued.len());
            let later = queued.split_off(theirs);
            if !later.is_empty() {
                self.store.put_back(&id, &later).await?;
            }
            let Some(next) = crate::queue::Due::joined(queued.clone()) else {
                continue;
            };
            self.mark_queue_sent(&id);
            if let Err(error) = self
                .input_native(
                    &next.author,
                    &id,
                    &next.text,
                    InputMode::Steer,
                    &next.images,
                )
                .await
            {
                tracing::warn!(
                    session = id,
                    error = format!("{error:#}"),
                    "A queued input was not sent"
                );
                self.store.put_back(&id, &queued).await?;
                self.queue_failed
                    .lock()
                    .expect("queue")
                    .insert(id.clone(), std::time::Instant::now());
            } else {
                self.store.settle(&queued).await?;
            }
        }
        Ok(())
    }

    /// A session whose queue this kernel is handing to its harness right now, until dropped.
    fn handing(&self, id: &str) -> Handing<'_> {
        self.queue_handing
            .lock()
            .expect("queue")
            .insert(id.to_owned());
        Handing(self, id.to_owned())
    }

    /// Inputs handed to a harness and neither confirmed nor refused, as a kernel that ended
    /// in between leaves them: those the session's record has since are kept no longer, the
    /// others wait again in its queue. What cannot be told yet is asked again later.
    async fn settle_unconfirmed(&self) {
        const AFTER: i64 = 60_000;
        const EVERY: std::time::Duration = std::time::Duration::from_secs(15);
        {
            let mut last = self.queue_settled.lock().expect("queue");
            if last.is_some_and(|at| at.elapsed() < EVERY) {
                return;
            }
            *last = Some(std::time::Instant::now());
        }
        let Ok(sessions) = self.store.unsettled(crate::store::now_ms() - AFTER).await else {
            return;
        };
        for (id, inputs) in sessions {
            if self.queue_handing.lock().expect("queue").contains(&id) {
                continue;
            }
            // What was handed over at once was one message.
            let mut batches: Vec<Vec<crate::queue::Due>> = Vec::new();
            for input in inputs {
                match batches.last_mut() {
                    Some(batch) if batch[0].sent_at == input.sent_at => batch.push(input),
                    _ => batches.push(vec![input]),
                }
            }
            for batch in batches {
                let Some(sent) = crate::queue::Due::joined(batch.clone()) else {
                    continue;
                };
                let result = match self
                    .recorded_since(&id, &sent.text, sent.sent_at.unwrap_or_default())
                    .await
                {
                    Ok(true) => self.store.settle(&batch).await,
                    Ok(false) => self.store.put_back(&id, &batch).await,
                    Err(error) => {
                        tracing::debug!(
                            session_id = id,
                            error = format!("{error:#}"),
                            "A session's record could not be read for an unconfirmed input"
                        );
                        continue;
                    }
                };
                if let Err(error) = result {
                    tracing::warn!(
                        session_id = id,
                        error = format!("{error:#}"),
                        "An unconfirmed input was not settled"
                    );
                }
            }
        }
    }

    /// Whether the session's record has, written since `since`, an input of these words. Its
    /// record is read back from its end until it is older than that.
    async fn recorded_since(&self, id: &str, text: &str, since: i64) -> Result<bool> {
        // The harness's clock and this one's may differ by a little.
        const SLACK: i64 = 5_000;
        // Read this far back, a record without times is not read further.
        const PAGES: usize = 64;
        let words = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
        let wanted = words(text);
        let owner = self.store.session_person(id).await?;
        let row = self.store.observed_session(&owner, id).await?;
        let record = crate::host_ops::RecordRef::of(&row);
        let mut before = u64::MAX >> 11;
        for _ in 0..PAGES {
            let params = json!({"query": {"before": before}});
            let page = match row.host_id.as_deref() {
                host if host == self.store.host() => {
                    crate::host_ops::record("events", &record, &params).await?
                }
                Some(host) => {
                    self.hosts
                        .call(
                            host,
                            "record",
                            json!({"op": "events", "record": record, "params": params}),
                        )
                        .await?
                }
                None => bail!("The session has no computer"),
            };
            let events = page["events"].as_array().cloned().unwrap_or_default();
            let at = |event: &Value| {
                chrono::DateTime::parse_from_rfc3339(event["time"].as_str()?)
                    .ok()
                    .map(|time| time.timestamp_millis())
            };
            if events.iter().any(|event| {
                event["type"] == "input"
                    && event["chat"].is_null()
                    && words(event["text"].as_str().unwrap_or_default()) == wanted
                    && at(event).is_none_or(|time| time >= since - SLACK)
            }) {
                return Ok(true);
            }
            let first = page["first"].as_u64().unwrap_or(0);
            // The whole record, or all of it written since: it is not there.
            let older = events
                .iter()
                .find_map(at)
                .is_none_or(|time| time < since - SLACK);
            if first == 0 || first >= before || older {
                return Ok(false);
            }
            before = first;
        }
        Ok(false)
    }

    fn mark_queue_sent(&self, id: &str) {
        self.queue_sent
            .lock()
            .expect("queue")
            .insert(id.to_owned(), std::time::Instant::now());
        self.queue_failed.lock().expect("queue").remove(id);
    }

    /// The session shows it is at work: the turn of the input it was sent has started, and
    /// whatever it does next, as resting when stopped, is no longer that turn starting.
    pub fn turn_shown(&self, id: &str) {
        self.queue_sent.lock().expect("queue").remove(id);
    }

    /// An input of its queue was just sent to the session, and its turn has not shown yet.
    fn queue_awaits(&self, id: &str) -> bool {
        self.queue_sent
            .lock()
            .expect("queue")
            .get(id)
            .is_some_and(|at| at.elapsed() < std::time::Duration::from_secs(20))
    }

    /// Summarizes the session's older history so its context has room again, with the
    /// harness's own compaction, as `/compact [instructions]` does in its terminal. Accepted
    /// means started: the summary, or why it failed, arrives in the session's native record.
    pub async fn compact(
        &self,
        who: &ChatIdentity,
        id: &str,
        instructions: Option<&str>,
    ) -> Result<()> {
        self.compact_native(who, id, instructions)
            .await
            .map_err(|error| match error.downcast::<Error>() {
                Ok(error) => error.into(),
                Err(error) => Error::Invalid(format!("{error:#}")).into(),
            })
    }

    async fn compact_native(
        &self,
        who: &ChatIdentity,
        id: &str,
        instructions: Option<&str>,
    ) -> Result<()> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let instructions = instructions.map(str::trim).filter(|text| !text.is_empty());
        let session = self
            .store
            .sessions(who)
            .await?
            .into_iter()
            .find(|session| session.id == id)
            .ok_or(Error::NotFound)?;
        if session.harness == "claude-code" && self.owned_mode(who, id).await?.is_none() {
            bail!("Claude Code in a terminal compacts there, with /compact");
        }
        match self.native_control(who, &session, COMPACT).await? {
            Control::Codex(control) => {
                ensure!(
                    instructions.is_none(),
                    "Codex compacts without instructions"
                );
                control.compact().await
            }
            Control::Pi(record) => {
                record.control(
                    json!({"method":"compact","link_id":session.id,"instructions":instructions}),
                )
                .await?;
                Ok(())
            }
            // Claude Code runs its own /compact command when it arrives as user input,
            // after the turn in progress.
            Control::Claude(link) => {
                let actual = link.describe().await?;
                ensure!(
                    actual["capabilities"]
                        .as_array()
                        .is_some_and(|values| values.iter().any(|value| value == INPUT)),
                    "The Claude runner needs an update for this control"
                );
                let text = match instructions {
                    Some(instructions) => format!("/compact {instructions}"),
                    None => "/compact".into(),
                };
                link.request(json!({"method":"input","link_id":session.id,"text":text}))
                    .await?;
                Ok(())
            }
        }
    }

    /// Takes a waiting input out of the queue, or rewrites it with `text`: ZeroLux's queue, or
    /// the harness's own, which Codex keeps open to this.
    pub async fn change_queued(
        &self,
        who: &ChatIdentity,
        id: &str,
        item: &str,
        text: Option<&str>,
    ) -> Result<()> {
        async {
            if !who.is_person() {
                return Err(Error::Forbidden.into());
            }
            if text.is_some_and(|text| text.trim().is_empty()) {
                return Err(Error::Invalid("Write something".into()).into());
            }
            if self.store.is_queued(id, item).await? {
                match text {
                    Some(text) => self.store.edit_queued(who, id, item, text).await?,
                    None => self.store.drop_queued(who, id, item).await?,
                }
                return Ok(());
            }
            let session = self.store.chat_session(who, id).await?;
            match self.native_control(who, &session, INPUT).await? {
                Control::Codex(control) => match text {
                    Some(text) => control.requeue(item, text).await,
                    None => control.unqueue(item).await,
                },
                // Not in any queue: it was sent already.
                _ => Err(Error::NotFound.into()),
            }
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }

    /// The goal a session works toward on its own across turns: Codex's. With a change, it is
    /// set; with `clear`, the session no longer has one.
    pub async fn goal(
        &self,
        who: &ChatIdentity,
        id: &str,
        change: Option<crate::model::GoalChange>,
        clear: bool,
    ) -> Result<Option<crate::live::Goal>> {
        async {
            if !who.is_person() {
                return Err(Error::Forbidden.into());
            }
            if let Some(change) = &change {
                if change.objective.is_none()
                    && change.status.is_none()
                    && change.token_budget.is_none()
                {
                    return Err(Error::Invalid("Nothing to change".into()).into());
                }
                if change
                    .objective
                    .as_ref()
                    .is_some_and(|text| text.trim().is_empty())
                {
                    return Err(Error::Invalid("Write the goal".into()).into());
                }
                if change
                    .status
                    .as_deref()
                    .is_some_and(|status| !matches!(status, "active" | "paused" | "complete"))
                {
                    return Err(
                        Error::Invalid("A goal is made active, paused or complete".into()).into(),
                    );
                }
                if change.token_budget.is_some_and(|budget| budget <= 0) {
                    return Err(Error::Invalid("A token budget is above 0".into()).into());
                }
            }
            let session = self.store.chat_session(who, id).await?;
            match self.native_control(who, &session, INPUT).await? {
                Control::Codex(control) => match (change, clear) {
                    (_, true) => control.clear_goal().await.map(|()| None),
                    (Some(change), _) => control
                        .set_goal(
                            change.objective.as_deref().map(str::trim),
                            change.status.as_deref(),
                            change.token_budget,
                        )
                        .await
                        .map(Some),
                    (None, _) => control.goal().await,
                },
                _ => bail!("Goals belong to Codex sessions"),
            }
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }

    /// The commands and skills the session's harness offers, as they are typed.
    pub async fn commands(&self, who: &ChatIdentity, id: &str) -> Result<Vec<SessionCommand>> {
        self.commands_native(who, id)
            .await
            .map_err(|error| match error.downcast::<Error>() {
                Ok(error) => error.into(),
                Err(error) => Error::Invalid(format!("{error:#}")).into(),
            })
    }

    async fn commands_native(&self, who: &ChatIdentity, id: &str) -> Result<Vec<SessionCommand>> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let session = self.store.chat_session(who, id).await?;
        let listed = match self.native_control(who, &session, COMMANDS).await? {
            Control::Codex(control) => return control.commands().await,
            Control::Pi(record) => {
                record
                    .control(json!({"method":"commands","link_id":session.id}))
                    .await?
            }
            Control::Claude(link) => {
                runner_offers(&link, COMMANDS).await?;
                link.request(json!({"method":"commands","link_id":session.id}))
                    .await?
            }
        };
        Ok(serde_json::from_value(listed["commands"].clone())?)
    }

    /// The owner's images, saved for the session's harness to read: each one's file and type.
    fn save_images(
        &self,
        id: &str,
        images: &[InputImage],
        decoded: Vec<(&'static str, Vec<u8>)>,
    ) -> Result<Vec<(String, String)>> {
        save_images_in(&self.attachments, id, images, decoded)
    }

    async fn input_elsewhere(
        &self,
        session: &ChatSession,
        control: Control,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<()> {
        // The images go with the input; the computer keeps them where its harness reads them.
        let request = json!({"method":"input","link_id":session.id,"text":text,"mode":mode,
            "images": images.iter().map(|image| json!({"media_type": image.media_type,
                "data": image.data})).collect::<Vec<_>>()});
        match control {
            Control::Codex(control) => control.request(request).await.map(drop),
            Control::Pi(record) => record.control(request).await.map(drop),
            Control::Claude(link) => link.request(request).await.map(drop),
        }
    }

    async fn input_native(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<()> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        if text.trim().is_empty() && images.is_empty() {
            return Err(Error::Invalid("Write something, or send an image".into()).into());
        }
        let session = self
            .store
            .sessions(who)
            .await?
            .into_iter()
            .find(|session| session.id == id)
            .ok_or(Error::NotFound)?;
        if session.harness == "claude-code" && self.owned_mode(who, id).await?.is_none() {
            ensure!(
                session.stopped_at.is_none() && session.status == "connected",
                "The native session is not connected"
            );
            ensure!(
                session.host_id.as_deref() == self.store.host(),
                "The session belongs to another kernel host"
            );
            let locator = self.store.chat_session_locator(who, id).await?;
            let socket = locator["socket"]
                .as_str()
                .context("The Claude Code inbox is unavailable")?;
            ensure!(
                mode == InputMode::Steer && images.is_empty(),
                "Claude Code in a terminal takes text only"
            );
            return crate::claude::write_inbox(std::path::Path::new(socket), text).await;
        }
        // The first integrations take input only as it comes, without a mode or images.
        let capability = if !images.is_empty() {
            IMAGES
        } else if mode == InputMode::Steer {
            INPUT
        } else {
            INPUT_MODES
        };
        let decoded = decode_images(images)?;
        let control = self.native_control(who, &session, capability).await?;
        if self.remote_host(&session).is_some() {
            return self
                .input_elsewhere(&session, control, text, mode, images)
                .await;
        }
        if let Control::Claude(link) = &control {
            runner_offers(link, capability).await?;
        }
        let saved = self.save_images(id, images, decoded)?;
        let request = json!({"method":"input","link_id":session.id,"text":text,"mode":mode,
            "images": saved.iter().map(|(path, media_type)| json!({"path":path,"media_type":media_type})).collect::<Vec<_>>()});
        // How long the harness takes to take an input: what the Console waits for.
        let started = std::time::Instant::now();
        let _took = scopeguard_log(id, &session.harness, started);
        match control {
            Control::Codex(control) => {
                let paths: Vec<String> = saved.into_iter().map(|(path, _)| path).collect();
                control.input(text, mode, &paths).await
            }
            Control::Pi(record) => {
                record.control(request).await?;
                Ok(())
            }
            Control::Claude(link) => {
                link.request(request).await?;
                Ok(())
            }
        }
    }

    async fn interrupt_native(&self, who: &ChatIdentity, id: &str) -> Result<bool> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let session = self
            .store
            .sessions(who)
            .await?
            .into_iter()
            .find(|session| session.id == id)
            .ok_or(Error::NotFound)?;
        if session.harness == "claude-code" && self.owned_mode(who, id).await?.is_none() {
            bail!("Claude Code in a terminal cannot be interrupted from ZeroLux");
        }
        let interrupted = match self.native_control(who, &session, INTERRUPT).await? {
            Control::Codex(control) => control.interrupt().await?,
            Control::Pi(record) => {
                let result = record
                    .control(json!({"method":"interrupt","link_id":session.id}))
                    .await?;
                result["interrupted"] == true
            }
            Control::Claude(link) => {
                let actual = link.describe().await?;
                ensure!(
                    actual["capabilities"]
                        .as_array()
                        .is_some_and(|values| values.iter().any(|value| value == INTERRUPT)),
                    "The Claude runner needs an update for this control"
                );
                let result = link
                    .request(json!({"method":"interrupt","link_id":session.id}))
                    .await?;
                result["interrupted"] == true
            }
        };
        // Stopped, no turn of its is starting: what its person writes next goes at once.
        if interrupted {
            self.turn_shown(id);
        }
        Ok(interrupted)
    }
}

/// While it lives, its session's queue is being handed to its harness by this kernel.
struct Handing<'a>(&'a ChatRuntime, String);
impl Drop for Handing<'_> {
    fn drop(&mut self) {
        self.0.queue_handing.lock().expect("queue").remove(&self.1);
    }
}

/// Logs, when dropped, how long an input took to reach the harness.
fn scopeguard_log<'a>(
    session: &'a str,
    harness: &'a str,
    started: std::time::Instant,
) -> impl Drop + 'a {
    struct Took<'a>(&'a str, &'a str, std::time::Instant);
    impl Drop for Took<'_> {
        fn drop(&mut self) {
            tracing::info!(
                session = self.0,
                harness = self.1,
                elapsed_ms = self.2.elapsed().as_millis() as u64,
                "Input handed to the harness"
            );
        }
    }
    Took(session, harness, started)
}

/// A Claude runner started before a control existed says it needs an update.
async fn runner_offers(link: &super::remote::ClaudeControl, capability: &str) -> Result<()> {
    let actual = link.describe().await?;
    ensure!(
        actual["capabilities"]
            .as_array()
            .is_some_and(|values| values.iter().any(|value| value == capability)),
        "The Claude runner needs an update for this control"
    );
    Ok(())
}

/// The owner's images, checked and decoded: each one's file extension and bytes.
/// Keeps a session's images in `root`, readable by the kernel's user only: their paths and
/// media types.
pub(crate) fn save_images_in(
    root: &std::path::Path,
    id: &str,
    images: &[InputImage],
    decoded: Vec<(&'static str, Vec<u8>)>,
) -> Result<Vec<(String, String)>> {
    let folder = root.join(id);
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(&folder)?;
    decoded
        .into_iter()
        .zip(images)
        .map(|((extension, bytes), image)| {
            use std::io::Write;
            let path = folder.join(format!("{}.{extension}", uuid::Uuid::new_v4()));
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
            options.open(&path)?.write_all(&bytes)?;
            Ok((
                path.to_string_lossy().into_owned(),
                image.media_type.clone(),
            ))
        })
        .collect()
}

/// A joined computer's images, sent with input: kept on it, and named by path in the request.
pub(crate) fn localize_images(
    root: &std::path::Path,
    session: &str,
    request: &mut Value,
) -> Result<()> {
    let images: Vec<InputImage> = request["images"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|image| image["data"].is_string())
        .map(|image| {
            Ok(InputImage {
                media_type: image["media_type"].as_str().unwrap_or_default().to_owned(),
                data: image["data"].as_str().unwrap_or_default().to_owned(),
            })
        })
        .collect::<Result<_>>()?;
    if images.is_empty() {
        return Ok(());
    }
    let decoded = decode_images(&images)?;
    let saved = save_images_in(root, session, &images, decoded)?;
    request["images"] = json!(
        saved
            .iter()
            .map(|(path, media_type)| json!({"path": path, "media_type": media_type}))
            .collect::<Vec<_>>()
    );
    Ok(())
}

fn decode_images(images: &[InputImage]) -> Result<Vec<(&'static str, Vec<u8>)>, Error> {
    use base64::Engine;
    let mut decoded = Vec::with_capacity(images.len());
    for image in images {
        let extension = IMAGE_TYPES
            .iter()
            .find(|(media, _)| *media == image.media_type)
            .map(|(_, extension)| *extension)
            .ok_or_else(|| Error::Invalid("Send PNG, JPEG, GIF or WebP images".into()))?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(image.data.trim())
            .map_err(|_| Error::Invalid("An image is not valid base64".into()))?;
        decoded.push((extension, bytes));
    }
    Ok(decoded)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image(media_type: &str, data: &str) -> InputImage {
        InputImage {
            media_type: media_type.into(),
            data: data.into(),
        }
    }

    #[test]
    fn images_are_checked_before_anything_is_sent() {
        assert_eq!(
            decode_images(&[image("image/png", "AQID"), image("image/jpeg", "BAU=")]).unwrap(),
            vec![("png", vec![1, 2, 3]), ("jpg", vec![4, 5])]
        );
        assert!(decode_images(&[image("image/svg+xml", "AQID")]).is_err());
        assert!(decode_images(&[image("image/png", "not base64!")]).is_err());
        // As many as are sent, each as large as it is.
        assert_eq!(
            decode_images(&vec![image("image/png", "AQID"); 40])
                .unwrap()
                .len(),
            40
        );
    }
}
