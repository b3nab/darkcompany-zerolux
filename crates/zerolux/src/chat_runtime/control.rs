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
/// Its person's own commands, run in the session's folder by its harness's own means.
const OWN_COMMAND: &str = "shell-v1";

/// Claude Code judges completion itself. The one reserved argument would
/// otherwise silently delete a goal when someone tried to set it.
fn claude_objective(change: &crate::model::GoalChange) -> Result<&str> {
    ensure!(
        change.token_budget.is_none() && matches!(change.status.as_deref(), None | Some("active")),
        "Claude Code takes a goal without a status change or token budget"
    );
    let objective = change.objective.as_deref().unwrap_or_default().trim();
    ensure!(!objective.is_empty(), "Write the goal");
    ensure!(
        !objective.eq_ignore_ascii_case("clear"),
        "Claude Code reserves /goal clear for clearing a goal"
    );
    Ok(objective)
}

/// Where what a person wrote is, once ZeroLux has taken it.
#[derive(Debug, Default)]
pub struct Taken {
    /// Waiting in the session's queue.
    pub queued: Option<crate::queue::Queued>,
    /// Handed to the harness, and kept by ZeroLux under this id until the session has it.
    pub kept: Option<String>,
}

/// The goal still in effect, and the ordinary queue receipt if a new
/// command must wait. A queued change takes effect only in the transcript.
#[derive(Debug, serde::Serialize)]
pub struct GoalReply {
    pub goal: Option<crate::live::Goal>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queued: Option<crate::queue::Queued>,
}

/// What a harness did with an input it was handed.
#[derive(Debug, Clone, Copy, Default)]
struct Handed {
    /// It took it into a queue of its own, for a later step of its turn: it is in its
    /// memory alone until it reads it.
    held: bool,
    /// Its integration notes in the session's record which of ZeroLux's inputs it reads.
    noted: bool,
}

impl Handed {
    /// As pi's integration and Claude's runner answer: one that says whether it holds the
    /// input also notes it.
    fn of(answer: &Value) -> Self {
        Self {
            held: answer["held"] == true,
            noted: answer["held"].is_boolean(),
        }
    }
}

/// The ids ZeroLux keeps the inputs of one message by.
fn ids(inputs: &[crate::queue::Due]) -> Vec<String> {
    inputs.iter().map(|input| input.id.clone()).collect()
}

/// Whether the integration says its session took what was handed over as one message, from
/// a queue of its own into the session's record.
fn took(live: &crate::live::State, batch: &[crate::queue::Due]) -> bool {
    batch.iter().any(|input| live.taken.contains(&input.id))
}

impl ChatRuntime {
    /// Stops the native turn in progress, whoever started it. The session stays linked and
    /// its context is kept; an unconfirmed interruption is reported, never retried.
    /// With a queue, the next batch goes at once.
    pub async fn interrupt(&self, who: &ChatIdentity, id: &str) -> Result<bool> {
        // What the harness or its integration cannot do is said as it is.
        async {
            // A Claude Code in a terminal is stopped as its terminal stops it, and goes on
            // under ZeroLux: what waits in its queue is then its next turn, by itself.
            let session = self.store.chat_session(who, id).await?;
            if who.is_person() && self.in_terminal(who, &session).await? {
                return self.interrupt_terminal(who, &session).await;
            }
            if !self.store.has_queue(id).await?
                || self
                    .awaits_report(&self.store.chat_session(who, id).await?)
                    .await?
            {
                return self.interrupt_native(who, id).await;
            }
            let _handing = self.handing(id);
            let queued = self.store.take_queue(&session).await?;
            let Some(queued) = self.unread(&session, queued).await? else {
                return self.interrupt_native(who, id).await;
            };
            let Some(next) = crate::queue::Due::joined(queued.clone()) else {
                return self.interrupt_native(who, id).await;
            };
            self.mark_queue_sent(&session, &next.text);
            match self
                .input_native(
                    &next.author,
                    id,
                    &next.text,
                    InputMode::Interrupt,
                    &next.images,
                    &ids(&queued),
                )
                .await
            {
                Ok(handed) => {
                    self.handed(&queued, handed).await?;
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
    /// runs in its person's terminal goes on under ZeroLux for them, where they are their
    /// words as its keyboard's are: at once at rest, after the turn that runs there otherwise.
    ///
    /// What a person wrote is never lost for a session that could not take it: where the
    /// session does not go on, or has no harness linked to hand it to, their words and
    /// images wait in ZeroLux's queue, kept with the session, and go as soon as it is
    /// connected. Why it is not is on the session, not an error of what they wrote.
    ///
    /// A line of theirs that begins with `!` is a command they run themselves in its folder,
    /// as in its harness's terminal: see `own_command`.
    pub async fn write(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<Taken> {
        if images.is_empty()
            && let Some(command) = text.trim_start().strip_prefix('!')
        {
            self.own_command(who, id, command).await?;
            return Ok(Taken::default());
        }
        self.write_words(who, id, text, mode, images).await
    }

    /// What is written to a session as words for its agent, whatever they begin with: a
    /// person's, or those of the session that delegates work to it, which runs no command of
    /// its own on its person's computer this way.
    pub async fn write_words(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<Taken> {
        let taken = self.write_now(who, id, text, mode, images).await?;
        // Nothing names it yet: what it was asked does.
        self.store.name_from(id, text).await;
        Ok(taken)
    }

    async fn write_now(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<Taken> {
        if text.trim().is_empty() && images.is_empty() {
            return Err(Error::Invalid("Write something, or send an image".into()).into());
        }
        decode_images(images)?;
        let mut session = self.store.chat_session(who, id).await?;
        // One under ZeroLux that its person opened again by hand goes back to where it is
        // open first, to be taken from there as any in a terminal: their words then reach a
        // Claude Code that knows what was done there.
        if who.is_person() {
            match self
                .back_in_terminal(who, &session, super::owned::WRITTEN_PATIENCE)
                .await
            {
                Ok(true) => session = self.store.chat_session(who, id).await?,
                Ok(false) => {}
                Err(error) => tracing::warn!(
                    session_id = id,
                    error = format!("{error:#}"),
                    "Whether its Claude Code was opened again by hand is not known"
                ),
            }
        }
        // Stop and send stops the turn that runs in the terminal, as Interrupt does.
        if who.is_person()
            && self.in_terminal(who, &session).await?
            && let Err(error) = self
                .take_terminal(who, &session, mode == InputMode::Interrupt)
                .await
        {
            tracing::info!(
                session_id = id,
                error = format!("{error:#}"),
                "A Claude Code in a terminal was not taken for what its person wrote; kept in its queue"
            );
            if error
                .downcast_ref::<super::owned::TurnInTerminal>()
                .is_some()
            {
                // It waits for that turn only: taken as soon as it ends, with no wait kept.
                self.queue_refused
                    .lock()
                    .expect("queue")
                    .insert(id.to_owned(), format!("{error:#}"));
            } else {
                self.refused(id, &error);
            }
            self.unlinked(id);
            return Ok(Taken {
                queued: Some(self.store.enqueue(who, id, text, images).await?),
                kept: None,
            });
        }
        let session = self.store.chat_session(who, id).await?;
        // At rest, it goes on first, as one that was stopped does.
        let paused =
            session.stopped_at.is_some() || session.status == "attention" || session.resting;
        let theirs = self.theirs(who, &session).await?;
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
                self.refused(id, &error);
                self.unlinked(id);
                return Ok(Taken {
                    queued: Some(self.store.enqueue(who, id, text, images).await?),
                    kept: None,
                });
            }
        }
        self.written(who, id, text, mode, images).await
    }

    /// A command its person runs themselves in a session's folder, as `!` does in its
    /// harness's terminal: run where the session is by its harness's own means, never by its
    /// model and with no turn started for it. What it prints, and how it ends, is in the
    /// session's record, which its agent reads with what its person writes next. A session
    /// that is not running goes on first, as when written to.
    async fn own_command(&self, who: &ChatIdentity, id: &str, command: &str) -> Result<()> {
        async {
            let command = command.trim();
            if command.is_empty() {
                return Err(Error::Invalid("Write the command to run after the !".into()).into());
            }
            let mut session = self.store.chat_session(who, id).await?;
            // A Claude Code in a terminal is taken under ZeroLux first, as for their words.
            if self.in_terminal(who, &session).await? {
                self.take_terminal(who, &session, false).await?;
                session = self.store.chat_session(who, id).await?;
            }
            let session = self.going(who, session).await?;
            let request = json!({"method": "shell", "link_id": id, "command": command});
            match self.native_control(who, &session, INPUT).await? {
                Control::Codex(control) => control.request(request).await?,
                Control::Pi(record) => {
                    // pi runs them only under ZeroLux's host: one in its person's terminal
                    // takes their commands there, and no update of it would change that.
                    let described = record.control(json!({"method": "describe"})).await?;
                    if !offers(&described, OWN_COMMAND) {
                        return Err(Error::Invalid(
                            "This pi runs no command of its person's from ZeroLux".into(),
                        )
                        .into());
                    }
                    record.control(request).await?
                }
                Control::Claude(link) => {
                    runner_offers(&link, OWN_COMMAND).await?;
                    link.request(request).await?
                }
            };
            Ok(())
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }

    /// Whether the session is its person's to write to and to start again from ZeroLux: any
    /// but a Claude Code that still runs in their own terminal, which what they write takes
    /// under ZeroLux first.
    async fn theirs(&self, who: &ChatIdentity, session: &ChatSession) -> Result<bool> {
        Ok(who.is_person()
            && (session.harness != "claude-code"
                || self.owned_mode(who, &session.id).await?.is_some()))
    }

    /// A person's message in a chat is written to its agents too: one whose session that
    /// person stopped, or turned off in its pi, and may write to, goes on to read it.
    /// Agents' messages wake nobody, and a session that lost its link is linked again by the
    /// kernel itself.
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
            let resting = session.stopped_at.is_some()
                || (session.status == "attention" && self.turned_off(&owner, &session).await);
            if !resting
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
    ///
    /// This is how ZeroLux itself and its extensions speak to a session, as a schedule, a
    /// trigger or how a background command ended: what the harness does not take is said
    /// to whoever sent it, and never left in the person's queue among their own words.
    pub async fn input(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<Option<crate::queue::Queued>> {
        self.input_as(who, id, text, mode, images, false)
            .await
            .map(|taken| taken.queued)
    }

    /// What a person writes to a session, as `input`, kept by ZeroLux from before it is
    /// handed to the harness until the session has it: a harness that refuses it, does not
    /// confirm it, or takes it into its own queue and ends before reading it, loses
    /// nothing. It waits in the session's queue then, with why.
    pub(crate) async fn written(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
    ) -> Result<Taken> {
        self.input_as(who, id, text, mode, images, true).await
    }

    async fn input_as(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
        keep: bool,
    ) -> Result<Taken> {
        async {
            // One at rest is there before it is handed anything: what its harness says it holds
            // as it links is said of what it was handed before.
            let session = self.awake(&self.store.chat_session(who, id).await?).await?;
            let keep = keep && self.theirs(who, &session).await?;
            // A session still connecting, as one just started, has no harness to take it yet:
            // whatever the mode, it waits in ZeroLux's queue and goes as soon as it connects.
            let connecting = session.stopped_at.is_none() && session.status == "connecting";
            if mode != InputMode::Queue && !connecting {
                return self.hand(who, id, text, mode, images, keep).await;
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
                self.mark_queue_sent(&session, text);
                return self
                    .hand(who, id, text, InputMode::Steer, images, keep)
                    .await;
            }
            Ok(Taken {
                queued: Some(self.store.enqueue(who, id, text, images).await?),
                kept: None,
            })
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }

    /// Hands an input straight to the session's harness. Kept, it is in ZeroLux from before
    /// that until the session has it: what the harness does not take waits in the session's
    /// queue, and goes again once it can.
    async fn hand(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
        keep: bool,
    ) -> Result<Taken> {
        if !keep {
            self.input_native(who, id, text, mode, images, &[]).await?;
            return Ok(Taken::default());
        }
        if text.trim().is_empty() && images.is_empty() {
            return Err(Error::Invalid("Write something, or send an image".into()).into());
        }
        decode_images(images)?;
        let _handing = self.handing(id);
        let kept = self.store.keep_handed(who, id, text, images).await?;
        let kept = std::slice::from_ref(&kept);
        let error = match self
            .input_native(who, id, text, mode, images, &ids(kept))
            .await
        {
            Ok(handed) => {
                self.handed(kept, handed).await?;
                // Said to whoever shows it only where the session's record will say it too:
                // its id is how they know it there.
                return Ok(Taken {
                    queued: None,
                    kept: (handed.held || handed.noted).then(|| kept[0].id.clone()),
                });
            }
            Err(error) => error,
        };
        let now = self.store.chat_session(who, id).await?;
        if now.stopped_at.is_none() && now.status == "connected" && self.link_alive(who, &now).await
        {
            // Refused by a harness that is there, or not confirmed by it: it may have it
            // after all, and the session's record says so before it is handed over again.
            tracing::warn!(
                session_id = id,
                error = format!("{error:#}"),
                "A harness did not take what its person wrote; kept in the session's queue"
            );
            self.store.put_back(id, kept).await?;
            self.refused(id, &error);
        } else {
            // With no harness linked, nothing was handed over: the session is linked again.
            tracing::warn!(
                session_id = id,
                error = format!("{error:#}"),
                "A session had no harness to take what its person wrote; kept in its queue"
            );
            self.store.release(id, kept).await?;
            if now.stopped_at.is_none() && now.status == "connected" {
                let _ = self
                    .store
                    .fail_chat_link(who, id, &format!("{error:#}"))
                    .await;
                self.changed();
            }
        }
        Ok(Taken {
            queued: Some(self.store.queued(id, &kept[0].id).await?),
            kept: None,
        })
    }

    /// The harness took what it was handed: into its turn, and ZeroLux keeps it no longer,
    /// or into a queue of its own, where it is kept until the session's record has it.
    async fn handed(&self, inputs: &[crate::queue::Due], handed: Handed) -> Result<()> {
        if handed.held {
            self.store.hold(inputs).await?;
        } else {
            self.store.settle(inputs).await?;
        }
        Ok(())
    }

    /// The session's harness did not take what waits in its queue: when, and why.
    fn refused(&self, id: &str, error: &anyhow::Error) {
        self.queue_failed
            .lock()
            .expect("queue")
            .insert(id.to_owned(), std::time::Instant::now());
        self.queue_refused
            .lock()
            .expect("queue")
            .insert(id.to_owned(), format!("{error:#}"));
    }

    /// What waits in the session's queue waits because the session could not go on.
    fn unlinked(&self, id: &str) {
        self.queue_unlinked
            .lock()
            .expect("queue")
            .insert(id.to_owned());
    }

    /// Why the session's harness did not take what waits in its queue, the last time it was
    /// handed over; none once it took it.
    pub fn queue_error(&self, id: &str) -> Option<String> {
        self.queue_refused.lock().expect("queue").get(id).cloned()
    }

    /// Sends one waiting input at once: into the running turn, or as a new one.
    pub async fn send_queued(&self, who: &ChatIdentity, id: &str, item: &str) -> Result<()> {
        async {
            // A session that was stopped goes on for it, as for what is written to it; a
            // Claude Code in a terminal, under ZeroLux.
            let session = self.store.chat_session(who, id).await?;
            if who.is_person() && self.in_terminal(who, &session).await? {
                self.take_terminal(who, &session, false).await?;
            }
            let session = self.store.chat_session(who, id).await?;
            if (session.stopped_at.is_some() || session.status == "attention" || session.resting)
                && self.theirs(who, &session).await?
            {
                self.resume(who, id).await?;
            }
            let _handing = self.handing(id);
            let input = self.store.take_queued(who, id, item).await?;
            // Handed over before, its session may have it by now.
            let Some(input) = self.unread(&session, vec![input]).await? else {
                return Ok(());
            };
            self.mark_queue_sent(&session, &input[0].text);
            match self
                .input_native(
                    &input[0].author,
                    id,
                    &input[0].text,
                    InputMode::Steer,
                    &input[0].images,
                    &ids(&input),
                )
                .await
            {
                Ok(handed) => self.handed(&input, handed).await,
                Err(error) => {
                    self.store.put_back(id, &input).await?;
                    self.refused(id, &error);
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

    /// Each session whose turn has ended gets its whole queue as its next turn, in order, as
    /// its harness takes queued messages: what one person wrote while it worked goes together,
    /// once the session shows it is idle again. Another person's inputs after theirs take the
    /// turn after.
    pub async fn run_queues(&self) -> Result<()> {
        const STARTING: std::time::Duration = std::time::Duration::from_secs(20);
        const RETRY: std::time::Duration = std::time::Duration::from_secs(30);
        self.settle_unconfirmed().await;
        self.settle_held().await;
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
            // A Claude Code in a terminal, with something its person wrote waiting for it:
            // it goes on under ZeroLux for that, once no turn runs there, tried again every
            // while until it does.
            if self.in_terminal(&owner, &session).await.unwrap_or(false) {
                let due = match session.stopped_at {
                    Some(stopped_at) => self.store.queued_since(&id, stopped_at).await?,
                    None => session.activity.as_deref() != Some("working"),
                };
                if due
                    && !waiting(&self.queue_failed, RETRY)
                    && let Err(error) = self.take_terminal(&owner, &session, false).await
                {
                    self.refused(&id, &error);
                    self.unlinked(&id);
                    tracing::info!(
                        session_id = id,
                        error = format!("{error:#}"),
                        "A Claude Code in a terminal was not taken for what waits in its queue"
                    );
                }
                continue;
            }
            // Stopped, with something its person wrote waiting for it: it goes on for that,
            // tried again every while until it does. One whose link was lost is linked
            // again by the kernel itself.
            if let Some(stopped_at) = session.stopped_at {
                // For what was written to it since: what it was stopped with waits for
                // its person, who stopped it, to write or to send it.
                if !waiting(&self.queue_failed, RETRY)
                    && self.store.queued_since(&id, stopped_at).await?
                    && (session.harness != "claude-code"
                        || self.owned_mode(&owner, &id).await?.is_some())
                    && let Err(error) = self.resume(&owner, &id).await
                {
                    self.refused(&id, &error);
                    self.unlinked(&id);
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
            // At rest, it goes on for what waits: handed over once it is there.
            if session.resting {
                if !waiting(&self.queue_failed, RETRY)
                    && let Err(error) = self.awake(&session).await
                {
                    self.refused(&id, &error);
                    self.unlinked(&id);
                }
                continue;
            }
            // It waited because it could not go on, and it has gone on since: its queue is
            // handed now, not after the wait kept for a harness that refused it.
            if self.queue_unlinked.lock().expect("queue").remove(&id) {
                self.queue_failed.lock().expect("queue").remove(&id);
            }
            // What its harness lists in its own queue, or reads into a turn its record does
            // not hold yet, is held there, not waiting here.
            let live = self.live.state(&id);
            let listed: Vec<String> = live
                .queue
                .into_iter()
                .map(|held| held.id)
                .chain(live.reading)
                .collect();
            if session.harness != "codex" && self.store.rehold(&id, &listed).await? {
                continue;
            }
            if session.activity.as_deref() == Some("working") {
                // Its turn started: the input it was sent is being worked on.
                self.queue_sent.lock().expect("queue").remove(&id);
                continue;
            }
            if waiting(&self.queue_sent, STARTING)
                || waiting(&self.queue_failed, RETRY)
                || self.awaits_report(&session).await?
            {
                continue;
            }
            let _handing = self.handing(&id);
            let mut queued = self.store.take_queue(&session).await?;
            let Some(author) = queued.first().map(|first| first.author.actor_id.clone()) else {
                continue;
            };
            // One turn speaks for one person: the inputs of whoever wrote first, up to another's.
            let theirs = queued
                .iter()
                .position(|input| input.author.actor_id != author)
                .unwrap_or(queued.len());
            let later = queued.split_off(theirs);
            self.store.release(&id, &later).await?;
            // Handed over before, its session may have some of it by now.
            let Some(queued) = self.unread(&session, queued).await? else {
                continue;
            };
            let Some(next) = crate::queue::Due::joined(queued.clone()) else {
                continue;
            };
            self.mark_queue_sent(&session, &next.text);
            match self
                .input_native(
                    &next.author,
                    &id,
                    &next.text,
                    InputMode::Steer,
                    &next.images,
                    &ids(&queued),
                )
                .await
            {
                Ok(handed) => self.handed(&queued, handed).await?,
                Err(error) => {
                    tracing::warn!(
                        session = id,
                        error = format!("{error:#}"),
                        "A queued input was not sent"
                    );
                    self.store.put_back(&id, &queued).await?;
                    self.refused(&id, &error);
                }
            }
        }
        Ok(())
    }

    /// Of inputs taken out of a session's queue to be handed to its harness, those it does
    /// not have. One handed over before, and not confirmed or lost since, may be in the
    /// session after all: still in its harness's queue, where it is kept again, or in its
    /// record, and then it is kept no longer. None when nothing is left to hand over, or when
    /// that cannot be told yet: what is left waits again.
    async fn unread(
        &self,
        session: &ChatSession,
        queued: Vec<crate::queue::Due>,
    ) -> Result<Option<Vec<crate::queue::Due>>> {
        let id = session.id.as_str();
        if queued.iter().all(|input| input.tried_at.is_none()) {
            return Ok((!queued.is_empty()).then_some(queued));
        }
        let live = self.live.state(id);
        // What was handed over at once was one message.
        let mut batches: Vec<Vec<crate::queue::Due>> = Vec::new();
        for input in queued {
            match batches.last_mut() {
                Some(batch) if input.tried_at.is_some() && batch[0].tried_at == input.tried_at => {
                    batch.push(input)
                }
                _ => batches.push(vec![input]),
            }
        }
        let mut left = Vec::new();
        for (at, batch) in batches.iter().enumerate() {
            if batch[0].tried_at.is_none() {
                left.extend(batch.iter().cloned());
                continue;
            }
            if batch.iter().any(|input| {
                live.queue.iter().any(|held| held.id == input.id)
                    || live.reading.contains(&input.id)
            }) {
                // Codex owns its persistent queue. A native removal after recovery
                // must not cause another send from ZeroLux's temporary copy.
                if session.harness == "codex"
                    && batch.iter().any(|input| live.reading.contains(&input.id))
                {
                    self.store.settle(batch).await?;
                } else {
                    self.store.hold(batch).await?;
                }
                continue;
            }
            if took(&live, batch) {
                self.store.settle(batch).await?;
                continue;
            }
            match self.recorded(id, batch).await {
                Ok(true) => self.store.settle(batch).await?,
                Ok(false) => left.extend(batch.iter().cloned()),
                Err(error) => {
                    tracing::debug!(
                        session_id = id,
                        error = format!("{error:#}"),
                        "A session's record could not be read for an input handed over before"
                    );
                    // In their order: nothing goes before what cannot be told.
                    left.extend(batches[at..].iter().flatten().cloned());
                    self.store.release(id, &left).await?;
                    return Ok(None);
                }
            }
        }
        if left.is_empty() {
            // Nothing is left that its harness did not take.
            self.queue_failed.lock().expect("queue").remove(id);
            self.queue_refused.lock().expect("queue").remove(id);
        }
        Ok((!left.is_empty()).then_some(left))
    }

    /// Whether what waits in a session's queue waits a little longer for its harness to say
    /// what it holds. A pi, or the runner of a Claude Code ZeroLux runs, says what its own
    /// queue holds as it links, as does Codex: until then, an earlier input may be there
    /// still, and is not handed to it again.
    async fn awaits_report(&self, session: &ChatSession) -> Result<bool> {
        const REPORTS_WITHIN: std::time::Duration = std::time::Duration::from_secs(30);
        if !matches!(session.harness.as_str(), "pi" | "claude-code" | "codex")
            || self.live.state(&session.id).queue_reported
            || !self.store.has_tried(&session.id).await?
        {
            self.queue_unreported
                .lock()
                .expect("queue")
                .remove(&session.id);
            return Ok(false);
        }
        let since = *self
            .queue_unreported
            .lock()
            .expect("queue")
            .entry(session.id.clone())
            .or_insert_with(std::time::Instant::now);
        Ok(since.elapsed() < REPORTS_WITHIN)
    }

    /// Inputs a harness took into its own queue are in its memory alone until it reads
    /// them, and so are those it read into a turn before its session's record was written,
    /// as the first of a session pi began on its own. One it no longer lists is in the
    /// session's record, which its integration notes it in, and is kept no longer; or its
    /// harness ended with it, and it waits again in the session's queue. A harness that is
    /// not linked is asked nothing: its session's record alone says what it read before.
    async fn settle_held(&self) {
        // The note that it read an input follows the report that it no longer holds it.
        const NOTED_WITHIN: std::time::Duration = std::time::Duration::from_secs(5);
        let Ok(sessions) = self.store.held().await else {
            return;
        };
        let mut still = std::collections::HashSet::new();
        for (id, inputs) in sessions {
            if self.queue_handing.lock().expect("queue").contains_key(&id) {
                still.extend(inputs.into_iter().map(|input| input.id));
                continue;
            }
            let Ok(owner) = self.store.session_person(&id).await else {
                continue;
            };
            let Ok(session) = self.store.chat_session(&owner, &id).await else {
                continue;
            };
            let live = self.live.state(&id);
            let gone = session.stopped_at.is_some() || session.status == "attention";
            let says = session.status == "connected" && live.queue_reported;
            // Recovered batches go to the front. Restore the last first.
            for batch in inputs.chunk_by(|a, b| a.sent_at == b.sent_at).rev() {
                // In its queue, or read into a turn its record does not hold yet.
                let listed = batch.iter().any(|input| {
                    live.queue.iter().any(|held| held.id == input.id)
                        || live.reading.contains(&input.id)
                });
                // Held still, or its harness is yet to say what it holds.
                if (listed && !gone) || !(gone || says) {
                    continue;
                }
                let key = batch[0].id.clone();
                let result = match if took(&live, batch) {
                    Ok(true)
                } else {
                    self.recorded(&id, batch).await
                } {
                    Ok(true) => self.store.settled(&id, batch).await,
                    Ok(false) => {
                        let since = *self
                            .queue_unlisted
                            .lock()
                            .expect("queue")
                            .entry(key.clone())
                            .or_insert_with(std::time::Instant::now);
                        if !gone && since.elapsed() < NOTED_WITHIN {
                            still.insert(key);
                            continue;
                        }
                        tracing::warn!(
                            session_id = id,
                            "A harness ended with an input in its queue; it waits again"
                        );
                        self.store.put_back(&id, batch).await
                    }
                    Err(error) => {
                        tracing::debug!(
                            session_id = id,
                            error = format!("{error:#}"),
                            "A session's record could not be read for an input its harness held"
                        );
                        still.insert(key);
                        continue;
                    }
                };
                if let Err(error) = result {
                    tracing::warn!(
                        session_id = id,
                        error = format!("{error:#}"),
                        "An input a harness held was not settled"
                    );
                }
            }
        }
        self.queue_unlisted
            .lock()
            .expect("queue")
            .retain(|input, _| still.contains(input));
    }

    /// Whether the session's record has what its harness was handed as one message: its
    /// integration's note that it read it, or an input of those very words written since that
    /// the record names as no other input of ZeroLux's.
    async fn recorded(&self, id: &str, batch: &[crate::queue::Due]) -> Result<bool> {
        // The harness's clock and this one's may differ by a little.
        const SLACK: i64 = 5_000;
        let Some(sent) = crate::queue::Due::joined(batch.to_vec()) else {
            return Ok(true);
        };
        let since = batch
            .iter()
            .filter_map(|input| input.tried_at.or(input.sent_at))
            .min()
            .unwrap_or_default();
        let ids: Vec<&str> = batch.iter().map(|input| input.id.as_str()).collect();
        let noted = self
            .record_op(id, "read", json!({"ids": ids, "since": since - SLACK}))
            .await;
        // A computer whose kernel does not read the notes yet says so: the words decide.
        if noted.is_ok_and(|said| said["read"].as_array().is_some_and(|read| !read.is_empty())) {
            return Ok(true);
        }
        self.recorded_since(id, &sent.text, since, &ids).await
    }

    /// Reads the session's native record on the computer that has it.
    async fn record_op(&self, id: &str, op: &str, params: Value) -> Result<Value> {
        let owner = self.store.session_person(id).await?;
        let row = self.store.observed_session(&owner, id).await?;
        self.record_on(&row, op, params).await
    }

    async fn record_on(
        &self,
        row: &crate::entity::sessions::Model,
        op: &str,
        params: Value,
    ) -> Result<Value> {
        let record = crate::host_ops::RecordRef::of(row);
        match row.host_id.as_deref() {
            host if host == self.store.host() => {
                crate::host_ops::record(op, &record, &params).await
            }
            Some(host) => {
                self.hosts
                    .call(
                        host,
                        "record",
                        json!({"op": op, "record": record, "params": params}),
                    )
                    .await
            }
            None => bail!("The session has no computer"),
        }
    }

    /// A session whose queue this kernel is handing to its harness right now, until dropped.
    fn handing(&self, id: &str) -> Handing<'_> {
        Handing::start(&self.queue_handing, id)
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
            if self.queue_handing.lock().expect("queue").contains_key(&id) {
                continue;
            }
            // Recovered batches go to the front. Restore the last first.
            for batch in inputs.chunk_by(|a, b| a.sent_at == b.sent_at).rev() {
                let result = match self.recorded(&id, batch).await {
                    Ok(true) => self.store.settle(batch).await,
                    Ok(false) => self.store.put_back(&id, batch).await,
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

    /// Whether the session's record has, written since `since`, an input of these words that
    /// it names as none of ZeroLux's inputs but `ids`: another input of the same words is
    /// another input. Its record is read back from its end until it is older than that.
    async fn recorded_since(&self, id: &str, text: &str, since: i64, ids: &[&str]) -> Result<bool> {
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
                    && event["kept"].as_array().is_none_or(|kept| {
                        kept.iter()
                            .any(|other| other.as_str().is_some_and(|other| ids.contains(&other)))
                    })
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

    fn mark_queue_sent(&self, session: &ChatSession, text: &str) {
        let id = &session.id;
        // /goal opens no turn. Waiting for one would strand the next input.
        if !crate::queue::claude_goal(session, text) {
            self.queue_sent
                .lock()
                .expect("queue")
                .insert(id.clone(), std::time::Instant::now());
        }
        self.queue_failed.lock().expect("queue").remove(id);
        self.queue_refused.lock().expect("queue").remove(id);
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
        // Claude Code runs its own /compact when it arrives as its person's input: to one in
        // a terminal it is written as any of their words, which take it under ZeroLux first.
        if self.in_terminal(who, &session).await? {
            let text = match instructions {
                Some(instructions) => format!("/compact {instructions}"),
                None => "/compact".into(),
            };
            self.write(who, id, &text, InputMode::Steer, &[]).await?;
            return Ok(());
        }
        if session.harness == "claude-code" && self.owned_mode(who, id).await?.is_none() {
            // On another computer: only its own kernel takes what runs in its terminals.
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

    /// Reads even at rest. The transcript is the source for both /live and /goal.
    pub(crate) async fn recorded_goal(
        &self,
        row: &crate::entity::sessions::Model,
    ) -> Result<crate::native_output::RecordedGoal> {
        let reply = self.record_on(row, "claude_goal", json!({})).await?;
        Ok(serde_json::from_value(reply)?)
    }

    /// Return the receipt for a waiting command. Confirm a command handed straight
    /// to Claude against the transcript on the computer running it.
    async fn claude_goal(
        &self,
        who: &ChatIdentity,
        id: &str,
        change: Option<&crate::model::GoalChange>,
        clear: bool,
    ) -> Result<GoalReply> {
        let objective = change.map(claude_objective).transpose()?;
        let row = self.store.observed_session(who, id).await?;
        let before = self.recorded_goal(&row).await?;
        if objective.is_none() && !clear {
            return Ok(GoalReply {
                goal: before.goal,
                queued: None,
            });
        }
        let command = format!("/goal {}", objective.unwrap_or("clear"));
        let taken = self.write(who, id, &command, InputMode::Queue, &[]).await?;
        if taken.queued.is_some() {
            return Ok(GoalReply {
                goal: before.goal,
                queued: taken.queued,
            });
        }
        let row = self.store.observed_session(who, id).await?;
        tokio::time::timeout(super::owned::REOPENED_PATIENCE, async {
            loop {
                let current = self.recorded_goal(&row).await?;
                let goal = current.goal;
                let confirmed = current.at != before.at || (clear && before.goal.is_none());
                if confirmed && goal.as_ref().map(|g| g.objective.as_str()) == objective {
                    if row.host_id.as_deref() != self.store.host() {
                        self.live_changes(
                            id,
                            vec![crate::live::Change::Goal { goal: goal.clone() }],
                        )
                        .await?;
                    }
                    return Ok(GoalReply { goal, queued: None });
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await
        .context("Claude Code has not confirmed the goal in its record yet")?
    }

    /// The goal a session works toward across turns, as kept by its harness.
    pub async fn goal(
        &self,
        who: &ChatIdentity,
        id: &str,
        change: Option<crate::model::GoalChange>,
        clear: bool,
    ) -> Result<GoalReply> {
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
            if session.harness == "claude-code" {
                return self.claude_goal(who, id, change.as_ref(), clear).await;
            }
            let changing = clear || change.is_some();
            let goal = match self.native_control(who, &session, INPUT).await? {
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
                _ => bail!("This harness does not offer goals"),
            }?;
            // Codex tells of it once its turn ends: whoever looks sees what it answered now.
            if changing {
                self.live_changes(id, vec![crate::live::Change::Goal { goal: goal.clone() }])
                    .await?;
            }
            Ok(GoalReply { goal, queued: None })
        }
        .await
        .map_err(|error: anyhow::Error| match error.downcast::<Error>() {
            Ok(error) => error.into(),
            Err(error) => Error::Invalid(format!("{error:#}")).into(),
        })
    }

    /// The commands and skills the session's harness offers, as they are typed.
    pub async fn commands(&self, who: &ChatIdentity, id: &str) -> Result<Vec<SessionCommand>> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let session = self.store.chat_session(who, id).await?;
        self.catalog
<<<<<<< HEAD
            .commands(
                id,
                session.stopped_at.is_none() && session.status == "connected",
                self.commands_native(who, &session),
            )
=======
            .commands(id, session.attached(), self.commands_native(who, &session))
>>>>>>> origin/main
            .await
    }

    async fn commands_native(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
    ) -> Result<Vec<SessionCommand>> {
        let listed = match self.native_control(who, session, COMMANDS).await? {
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
        kept: &[String],
    ) -> Result<Handed> {
        // The images go with the input; the computer keeps them where its harness reads them.
        let mut request = json!({"method":"input","link_id":session.id,"text":text,"mode":mode,
            "images": images.iter().map(|image| json!({"media_type": image.media_type,
                "data": image.data})).collect::<Vec<_>>()});
        if !kept.is_empty() {
            request["ids"] = json!(kept);
        }
        match control {
            Control::Codex(control) => Ok(Handed::of(&control.request(request).await?)),
            Control::Pi(record) => Ok(Handed::of(&record.control(request).await?)),
            Control::Claude(link) => Ok(Handed::of(&link.request(request).await?)),
        }
    }

    /// Hands an input to the session's harness, under the ids ZeroLux keeps it by when it
    /// does: one, or those of the inputs joined into it. What the harness did with it.
    async fn input_native(
        &self,
        who: &ChatIdentity,
        id: &str,
        text: &str,
        mode: InputMode,
        images: &[InputImage],
        kept: &[String],
    ) -> Result<Handed> {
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
        // What ZeroLux itself says to a Claude Code in a terminal, as how a command of its
        // ended: to Claude Code, a message from outside that session, which it is. What its
        // person writes never comes here: it takes the session under ZeroLux first.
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
            crate::claude::write_inbox(std::path::Path::new(socket), text).await?;
            return Ok(Handed::default());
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
                .input_elsewhere(&session, control, text, mode, images, kept)
                .await;
        }
        if let Control::Claude(link) = &control {
            runner_offers(link, capability).await?;
        }
        let saved = self.save_images(id, images, decoded)?;
        let mut request = json!({"method":"input","link_id":session.id,"text":text,"mode":mode,
            "images": saved.iter().map(|(path, media_type)| json!({"path":path,"media_type":media_type})).collect::<Vec<_>>()});
        if !kept.is_empty() {
            request["ids"] = json!(kept);
        }
        // How long the harness takes to take an input: what the Console waits for.
        let started = std::time::Instant::now();
        let _took = scopeguard_log(id, &session.harness, started);
        match control {
            Control::Codex(control) => Ok(Handed::of(&control.request(request).await?)),
            Control::Pi(record) => Ok(Handed::of(&record.control(request).await?)),
            Control::Claude(link) => Ok(Handed::of(&link.request(request).await?)),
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
            // On another computer: only its own kernel ends what runs in its terminals.
            bail!("Claude Code in a terminal cannot be interrupted from ZeroLux");
        }
        // Nothing runs in one at rest.
        if session.resting {
            return Ok(false);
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
pub(super) type InFlight = std::sync::Mutex<HashMap<String, usize>>;
struct Handing<'a>(&'a InFlight, String);
impl<'a> Handing<'a> {
    fn start(active: &'a InFlight, id: &str) -> Self {
        *active
            .lock()
            .expect("queue")
            .entry(id.to_owned())
            .or_default() += 1;
        Self(active, id.to_owned())
    }
}
impl Drop for Handing<'_> {
    fn drop(&mut self) {
        let mut active = self.0.lock().expect("queue");
        let count = active.get_mut(&self.1).expect("active handoff");
        *count -= 1;
        if *count == 0 {
            active.remove(&self.1);
        }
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

/// Whether an integration that describes itself says it has a control.
<<<<<<< HEAD
fn offers(described: &Value, capability: &str) -> bool {
=======
pub(super) fn offers(described: &Value, capability: &str) -> bool {
>>>>>>> origin/main
    described["capabilities"]
        .as_array()
        .is_some_and(|values| values.iter().any(|value| value == capability))
}

/// A Claude runner started before a control existed says it needs an update.
pub(super) async fn runner_offers(
    link: &super::remote::ClaudeControl,
    capability: &str,
) -> Result<()> {
    ensure!(
        offers(&link.describe().await?, capability),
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

    #[test]
    fn claude_accepts_only_an_objective_and_cannot_clear_it_by_accident() {
        let change = |value| serde_json::from_value(value).unwrap();
        let set = change(json!({"objective":"  finish the work  "}));
        assert_eq!(claude_objective(&set).unwrap(), "finish the work");
        for invalid in [
            json!({"objective":"clear"}),
            json!({"objective":"  "}),
            json!({"status":"active"}),
            json!({"objective":"write","status":"paused"}),
            json!({"objective":"write","status":"complete"}),
            json!({"objective":"write","token_budget":1}),
        ] {
            assert!(claude_objective(&change(invalid)).is_err());
        }
    }

    #[test]
    fn recovery_waits_for_both_sends_in_a_session() {
        let active = InFlight::default();
        let first = Handing::start(&active, "a");
        let second = Handing::start(&active, "a");
        drop(first);
        assert!(!active.lock().unwrap().is_empty());
        drop(second);
        assert!(active.lock().unwrap().is_empty());
    }

    fn image(media_type: &str, data: &str) -> InputImage {
        InputImage {
            media_type: media_type.into(),
            data: data.into(),
        }
    }

    #[test]
    fn an_integration_offers_only_the_controls_it_says_it_has() {
        // A pi under ZeroLux's host, and one in its person's terminal.
        let hosted = json!({"capabilities": ["input-v1", "harness-v1", "shell-v1"]});
        let in_terminal = json!({"capabilities": ["input-v1", "harness-v1"]});
        assert!(offers(&hosted, OWN_COMMAND));
        assert!(!offers(&in_terminal, OWN_COMMAND));
        assert!(offers(&in_terminal, INPUT));
        assert!(!offers(&json!({}), OWN_COMMAND));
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
