use super::*;
use crate::{
    claude_runner::RunnerLink,
    model::{AgentSettings, ClaudePermissionMode, CreateClaudeSession, IssuedChatSession},
};
use serde_json::json;

fn connection_reason(error: &anyhow::Error) -> String {
    format!("The Claude runner could not be connected: {error:#}")
}

/// A turn is open in the terminal a Claude Code runs in, at work or waiting there for its
/// person: it is taken from there once that turn ends, not before.
#[derive(Debug)]
pub(super) struct TurnInTerminal;

impl std::fmt::Display for TurnInTerminal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Its turn in the terminal has not ended")
    }
}

impl std::error::Error for TurnInTerminal {}

// A surviving runner keeps its launch fingerprint; a cold replacement must instead
// preserve its last confirmed effective permissions, including owner changes made live.
pub(super) fn restored_mode(
    locator: &mut Value,
    launch: ClaudePermissionMode,
) -> Result<ClaudePermissionMode> {
    let mode = match locator["settings"]["permission_mode"].as_str() {
        Some(value) => serde_json::from_value(json!(value))
            .context("The saved effective Claude permission mode is unsupported")?,
        None => launch,
    };
    locator["permission_mode"] = json!(mode);
    Ok(mode)
}

/// How long the relink waits for Claude Code to say what it runs.
pub(super) const REOPENED_PATIENCE: Duration = Duration::from_secs(10);

/// How long what a person writes waits for it: then it goes on as it would have.
pub(super) const WRITTEN_PATIENCE: Duration = Duration::from_millis(1500);

impl ChatRuntime {
    pub async fn create_claude(
        &self,
        who: &ChatIdentity,
        input: CreateClaudeSession,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        self.store
            .check_hire(
                who,
                Harness::ClaudeCode,
                input.actor_id.as_deref(),
                &input.name,
            )
            .await?;
        let workspace = self
            .session_dir(&input.workspace, input.worktree.as_deref())
            .await?;
        let native_id = uuid::Uuid::new_v4().to_string();
        let chosen = self
            .launch_choices(
                who,
                input.actor_id.as_deref(),
                "claude-code",
                AgentSettings {
                    model: input.model,
                    effort: input.effort,
                    permission_mode: input.permission_mode.map(|mode| mode.name().to_owned()),
                    ..AgentSettings::default()
                },
            )
            .await?;
        let mode: ClaudePermissionMode = chosen
            .permission_mode
            .as_ref()
            .map(|mode| serde_json::from_value(json!(mode)))
            .transpose()?
            .unwrap_or_default();
        let initial = AgentSettings {
            model: chosen.model,
            effort: chosen.effort,
            ..AgentSettings::default()
        }
        .patch_json();
        // Started by ZeroLux with Claude Code's own system prompt, as a terminal would, and
        // with the person's own Claude Code: the computer's for its person, a guest's own.
        let mut native_locator = json!({"kind":"claude-runner","permission_mode":mode,"system_prompt":"claude_code","initial_settings":initial});
        self.store.homes(who).await?.record(&mut native_locator);
        let started = self
            .start_owned(
                who,
                HireChatSession {
                    name: input.name,
                    actor_id: input.actor_id,
                    harness: Harness::ClaudeCode,
                    native_session_id: native_id,
                    title: "Claude Code".into(),
                    workspace,
                    native_locator,
                    resume: false,
                },
                mode,
                false,
            )
            .await?;
        Ok(started)
    }

    pub async fn resume_claude(
        &self,
        who: &ChatIdentity,
        id: &str,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let mode = self
            .owned_mode(who, id)
            .await?
            .context("This is not an owned Claude session")?;
        let session = self.store.chat_session(who, id).await?;
        ensure!(
            session.stopped_at.is_some() || session.status == "attention",
            "Stop the running session before resuming it"
        );
        // A runner still there is ended first: Resume starts the session anew.
        if let Some(link) = self
            .runners
            .find(&session.native_session_id, &session.workspace, mode)
            .await?
        {
            link.stop(id).await?;
        }
        if session.stopped_at.is_none() {
            self.store.stop_chat_session(who, id).await?;
        }
        let mut locator = self.store.chat_session_locator(who, id).await?;
        let mode = restored_mode(&mut locator, mode)?;
        if let Some(previous) = self.agents.lock().await.remove(id) {
            previous.release().await;
        }
        self.start_owned(
            who,
            HireChatSession {
                name: String::new(),
                actor_id: session.actor_id,
                harness: Harness::ClaudeCode,
                native_session_id: session.native_session_id,
                title: session.title,
                workspace: session.workspace,
                native_locator: locator,
                resume: false,
            },
            mode,
            true,
        )
        .await
    }

    /// A saved Claude Code session, opened again under ZeroLux with its saved permissions.
    pub(super) async fn open_claude(
        &self,
        who: &ChatIdentity,
        target: sessions::NativeSessionTarget,
        name: &str,
        actor_id: Option<String>,
        homes: &crate::homes::Homes,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let mode =
            crate::claude::ClaudeSession::saved_permission_mode(&target.native_session_id, homes)
                .await
                .unwrap_or_default();
        let mut native_locator =
            json!({"kind":"claude-runner","permission_mode":mode,"system_prompt":"claude_code"});
        homes.record(&mut native_locator);
        self.start_owned(
            who,
            HireChatSession {
                name: name.into(),
                actor_id,
                harness: Harness::ClaudeCode,
                native_session_id: target.native_session_id,
                title: target.title,
                workspace: target.workspace,
                native_locator,
                resume: false,
            },
            mode,
            true,
        )
        .await
    }

    async fn start_owned(
        &self,
        who: &ChatIdentity,
        mut input: HireChatSession,
        mode: ClaudePermissionMode,
        resume_native: bool,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let executable = self.runners.executable()?;
        let mut agents = self.agents.lock().await;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        let system_prompt = input.native_locator["system_prompt"]
            .as_str()
            .map(str::to_owned);
        let settings = if resume_native {
            &input.native_locator["settings"]
        } else {
            &input.native_locator["initial_settings"]
        };
        let initial = AgentSettings {
            model: settings["model"].as_str().map(str::to_owned),
            effort: settings["effort"].as_str().map(str::to_owned),
            ..AgentSettings::default()
        };
        let homes = crate::homes::Homes::of_locator(&input.native_locator);
        let choices = input.native_locator["harness"].clone();
        // Claude Code moved it meanwhile (`/cd`, a worktree): it goes on there, where Claude
        // Code keeps its transcript now.
        if resume_native
            && let Some(folder) =
                crate::claude::moved_folder(&input.native_session_id, &homes).await
        {
            input.workspace = folder;
        }
        let issued = self.store.hire_chat_session(who, input).await?;
        self.changed();
        let launched = self
            .runners
            .launch(
                &issued.session.native_session_id,
                &issued.session.workspace,
                mode,
                system_prompt.as_deref(),
                &initial,
                &choices,
                &homes,
            )
            .await;
        let link = match launched {
            Ok(link) => link,
            Err(error) => {
                self.owned_attention(who, &issued.session.id, &error).await;
                return Err(error);
            }
        };
        let bound = link
            .bind(
                &self.harness_url,
                &issued.token,
                &issued.session.id,
                &executable,
                resume_native,
            )
            .await;
        if bound.is_ok() {
            self.monitor_owned(&mut agents, link, &issued.session);
        }
        drop(agents);
        self.finish_owned_bind(who, issued, bound).await
    }

    async fn finish_owned_bind(
        &self,
        who: &ChatIdentity,
        issued: IssuedChatSession,
        result: Result<()>,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let current = self.store.chat_session(who, &issued.session.id).await?;
        if current.stopped_at.is_some() {
            let _ = self.stop_session(&current.id).await;
            return Err(Error::StoppedByOwner.into());
        }
        if let Err(error) = result {
            self.owned_attention(who, &current.id, &error).await;
            return Err(error);
        }
        // Recovery can be awaited by a settings operation which already owns its gate.
        // Observe only here: do not reacquire that gate or start another catalog probe.
        let _ = self.observe_session_settings(who, &current).await;
        self.changed();
        Ok((issued.actor, current))
    }

    pub(super) async fn owned_attention(
        &self,
        who: &ChatIdentity,
        id: &str,
        error: &anyhow::Error,
    ) {
        let _ = self
            .store
            .set_chat_session_status(
                who,
                id,
                ChatSessionStatus {
                    status: "attention".into(),
                    reason: Some(connection_reason(error)),
                },
            )
            .await;
        self.changed();
    }

    pub(super) async fn owned_mode(
        &self,
        who: &ChatIdentity,
        id: &str,
    ) -> Result<Option<ClaudePermissionMode>> {
        let locator = self.store.chat_session_locator(who, id).await?;
        if locator["kind"] != "claude-runner" {
            return Ok(None);
        }
        Ok(Some(
            serde_json::from_value(locator["permission_mode"].clone())
                .context("The owned session has no saved permission mode")?,
        ))
    }

    pub(super) async fn reconnect_owned(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        mode: ClaudePermissionMode,
    ) -> Result<()> {
        let mut agents = self.agents.lock().await;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        let executable = self.runners.executable()?;
        // The runner that still runs it is bound again; without one, it is started again.
        let Some(link) = self
            .runners
            .find(&session.native_session_id, &session.workspace, mode)
            .await?
        else {
            let mut locator = self.store.chat_session_locator(who, &session.id).await?;
            let mode = restored_mode(&mut locator, mode)?;
            drop(agents);
            return self.restore_claude(who, session, locator, mode).await;
        };
        // Authenticate the surviving host before pausing work or rotating its token.
        link.check_bind().await?;
        // Preparing this same runner intentionally pauses its transport. Its old monitor
        // must finish before that transition, without sending Stop to the native query.
        if let Some(previous) = agents.remove(&session.id) {
            previous.release().await;
        }
        if link.bound {
            link.prepare(&session.id).await?;
        }
        let issued = self
            .store
            .renew_owned_chat_session(who, &session.id)
            .await?;
        let bound = link
            .bind(
                &self.harness_url,
                &issued.token,
                &session.id,
                &executable,
                true,
            )
            .await;
        if bound.is_ok() {
            self.monitor_owned(&mut agents, link, session);
        }
        drop(agents);
        self.finish_owned_bind(who, issued, bound).await?;
        Ok(())
    }

    /// Whether the session is a Claude Code that ZeroLux only reaches where it runs: in a
    /// terminal on this computer, not under its own runner.
    pub(super) async fn in_terminal(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
    ) -> Result<bool> {
        Ok(session.harness == "claude-code"
            && session.host_id.as_deref() == self.store.host()
            && self.owned_mode(who, &session.id).await?.is_none())
    }

    /// A Claude Code under ZeroLux's runner that its person opened again by hand, in a
    /// terminal or an app, goes on there from its record: the runner's own Claude Code, kept
    /// from before, knows nothing of what is done there, and a word it took then would start
    /// another line of the same session. So, at rest, the session goes back to where it is
    /// open: the runner is stopped, never the Claude Code its person opened, and the session
    /// is linked to that one as one found in a terminal is, with what ZeroLux kept of it for
    /// when it is taken again. True when it went back; nothing is done while a turn of the
    /// runner's is open, or while the session is being changed, or when Claude Code does not
    /// say what it runs within `patience`: what its person writes does not wait for that.
    pub(super) async fn back_in_terminal(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        patience: Duration,
    ) -> Result<bool> {
        if session.harness != "claude-code"
            || session.host_id.as_deref() != self.store.host()
            || session.stopped_at.is_some()
            || self.owned_mode(who, &session.id).await?.is_none()
        {
            return Ok(false);
        }
        // Its runner, when one still runs it: one updated or ended at rest is not there.
        let runner = self
            .runners
            .find_with_mode(&session.native_session_id, &session.workspace, None)
            .await?;
        let ours = match &runner {
            Some(runner) => {
                let described = runner.describe().await?;
                // An older runner does not say which Claude Code is its own: Claude Code
                // lists that one as any other, so nothing can be told apart, and nothing is
                // done.
                if described["busy"] == true || described.get("native_phase").is_none() {
                    return Ok(false);
                }
                crate::claude_runner::native_pid(&described)
            }
            None => None,
        };
        let beside = tokio::time::timeout(
            patience,
            crate::claude::open_beside(&session.native_session_id, ours),
        )
        .await
        .context("Claude Code did not say what it runs in time")??;
        if beside.is_none() {
            return Ok(false);
        }
        let gate = self.settings_gate(&session.id).await;
        let Ok(_going) = gate.try_lock() else {
            return Ok(false);
        };
        let mut kept = self.store.chat_session_locator(who, &session.id).await?;
        if let Some(fields) = kept.as_object_mut() {
            fields.remove("resting");
        }
        let launched = self.kept_mode(&kept)?;
        // Its link goes first: nothing then takes the runner's end for a lost link.
        if let Some(previous) = self.agents.lock().await.remove(&session.id) {
            previous.release().await;
        }
        if let Some(runner) = &runner {
            runner.stop(&session.id).await?;
        }
        // Its own Claude Code is gone before the one its person opened is looked for: Claude
        // Code lists them alike.
        if let Some(ours) = ours {
            for _ in 0..100 {
                if !crate::platform::alive(ours) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }
        let mut native_locator = json!({ "runner": kept.clone() });
        crate::homes::Homes::of_locator(&kept).record(&mut native_locator);
        let target = sessions::NativeSessionTarget {
            harness: Harness::ClaudeCode,
            native_session_id: session.native_session_id.clone(),
            title: session.title.clone(),
            workspace: session.workspace.clone(),
            native_locator,
        };
        match self
            .link(who, target, "", session.actor_id.clone(), true)
            .await
        {
            Ok(_) => Ok(true),
            // Closed there meanwhile, or not to be linked: it goes on under ZeroLux as it was.
            Err(error) => {
                tracing::warn!(
                    session_id = session.id,
                    error = format!("{error:#}"),
                    "A Claude Code opened again by hand was not linked where it is open"
                );
                let mut locator = kept;
                let mode = restored_mode(&mut locator, launched)?;
                self.restore_claude(who, session, locator, mode).await?;
                Ok(false)
            }
        }
    }

    /// The permission mode a runner's locator keeps.
    fn kept_mode(&self, locator: &Value) -> Result<ClaudePermissionMode> {
        serde_json::from_value(locator["permission_mode"].clone())
            .context("The owned session has no saved permission mode")
    }

    /// The sessions under ZeroLux's runners that their persons opened again by hand go back
    /// to where they are open. Claude Code is asked once for what it runs, and only while a
    /// session of this computer is under a runner; each one it has open is then looked at.
    pub(super) async fn let_reopened_go(&self) -> Result<()> {
        let mut owned = Vec::new();
        for session in self.store.all_sessions().await?.into_iter().filter(|s| {
            s.stopped_at.is_none()
                && s.status == "connected"
                && s.harness == "claude-code"
                && s.host_id.as_deref() == self.store.host()
        }) {
            let owner = ChatIdentity::person(&session.owner_id);
            if self.owned_mode(&owner, &session.id).await?.is_some() {
                owned.push((owner, session));
            }
        }
        if owned.is_empty() {
            return Ok(());
        }
        let open = crate::claude::open_now().await?;
        for (owner, session) in owned {
            if !open.contains(&session.native_session_id) {
                continue;
            }
            if let Err(error) = self
                .back_in_terminal(&owner, &session, REOPENED_PATIENCE)
                .await
            {
                tracing::warn!(
                    session_id = session.id,
                    error = format!("{error:#}"),
                    "A Claude Code opened again by hand stays under ZeroLux's runner"
                );
            }
        }
        Ok(())
    }

    /// Takes a Claude Code that runs in a terminal under ZeroLux, for what its person writes
    /// to it from here. In a terminal only its keyboard writes as its person: what reaches it
    /// from outside is, to Claude Code, another session's message, never their word. So its
    /// terminal's Claude Code is ended as closing the terminal ends it, its record whole, and
    /// the same session goes on under ZeroLux's runner with the permissions it had there,
    /// where their words are theirs. While a turn runs in the terminal nothing is ended,
    /// unless `now`, as Interrupt asks.
    pub(super) async fn take_terminal(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        now: bool,
    ) -> Result<()> {
        let gate = self.settings_gate(&session.id).await;
        let _taking = gate.lock().await;
        // Taken meanwhile, for what else they wrote.
        if self.owned_mode(who, &session.id).await?.is_some() {
            return Ok(());
        }
        let session = &self.store.chat_session(who, &session.id).await?;
        let open = crate::claude::open(&session.native_session_id).await?;
        if let Some(open) = &open {
            let resting = open
                .resting()
                .unwrap_or(session.activity.as_deref() != Some("working"));
            if !now && !resting {
                return Err(TurnInTerminal.into());
            }
        }
        // Its link to the terminal goes first: nothing then takes the end of that Claude Code
        // for a lost link, to link again by itself.
        if let Some(previous) = self.agents.lock().await.remove(&session.id) {
            previous.release().await;
        }
        if let Some(open) = open
            && let Err(error) = open.end().await
        {
            // Still in its terminal: linked there again, as it was.
            self.store
                .fail_chat_link(who, &session.id, &format!("{error:#}"))
                .await?;
            self.changed();
            return Err(error);
        }
        self.restore_claude_terminal(who, session).await
    }

    /// Interrupt, for a Claude Code that runs in a terminal: its turn there is stopped as
    /// closing the terminal stops it, and the session goes on under ZeroLux. At rest nothing
    /// is stopped, and it stays where it is.
    pub(super) async fn interrupt_terminal(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
    ) -> Result<bool> {
        let working = match crate::claude::open(&session.native_session_id).await? {
            Some(open) => !open
                .resting()
                .unwrap_or(session.activity.as_deref() != Some("working")),
            None => false,
        };
        if working {
            self.take_terminal(who, session, true).await?;
        }
        Ok(working)
    }

    pub(super) async fn restore_claude_terminal(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
    ) -> Result<()> {
        // One that was under ZeroLux before its person opened it by hand goes on with what
        // ZeroLux kept of it: its model and effort, and whose Claude Code it is.
        let kept = self
            .store
            .chat_session_locator(who, &session.id)
            .await?
            .get("runner")
            .cloned()
            .unwrap_or(Value::Null);
        let homes = if kept["kind"] == "claude-runner" {
            crate::homes::Homes::of_locator(&kept)
        } else {
            crate::homes::Homes::own()
        };
        // With the permissions its terminal had, as Claude Code saved them.
        let saved =
            crate::claude::ClaudeSession::saved_permission_mode(&session.native_session_id, &homes)
                .await;
        if kept["kind"] == "claude-runner" {
            let launched = self.kept_mode(&kept)?;
            let mut locator = kept;
            let mode = match saved {
                Ok(mode) => mode,
                Err(_) => restored_mode(&mut locator, launched)?,
            };
            locator["permission_mode"] = json!(mode);
            if locator["settings"].is_object() {
                locator["settings"]["permission_mode"] = json!(mode);
            }
            return self.restore_claude(who, session, locator, mode).await;
        }
        let mode = saved.unwrap_or_default();
        self.restore_claude(
            who,
            session,
            json!({"kind":"claude-runner","permission_mode":mode,"system_prompt":"claude_code"}),
            mode,
        )
        .await
    }

    async fn restore_claude(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        locator: Value,
        mode: ClaudePermissionMode,
    ) -> Result<()> {
        let mut agents = self.agents.lock().await;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        // Attempted deliveries retain their state. The owner's Stop wins in the transaction
        // that issues the new token.
        if let Some(previous) = agents.remove(&session.id) {
            previous.release().await;
        }
        drop(agents);
        let result = self
            .start_owned(
                who,
                HireChatSession {
                    name: String::new(),
                    actor_id: session.actor_id.clone(),
                    harness: Harness::ClaudeCode,
                    native_session_id: session.native_session_id.clone(),
                    title: session.title.clone(),
                    workspace: session.workspace.clone(),
                    native_locator: locator,
                    // One its person stopped goes on by their own decision, as what they
                    // write to it is; any other, as a link found again.
                    resume: session.stopped_at.is_none(),
                },
                mode,
                true,
            )
            .await;
        if let Err(error) = &result {
            if matches!(error.downcast_ref::<Error>(), Some(Error::StoppedByOwner)) {
                return Ok(());
            }
            self.store
                .fail_chat_link(who, &session.id, &connection_reason(error))
                .await?;
            self.changed();
        }
        result.map(|_| ())
    }

    fn monitor_owned(
        &self,
        agents: &mut HashMap<String, AgentTask>,
        link: RunnerLink,
        session: &ChatSession,
    ) {
        let (stopper, mut stop) = watch::channel(false);
        let id = session.id.clone();
        let store = self.store.clone();
        let changed = self.changed.clone();
        let task = tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(5));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            tick.tick().await;
            let result = loop {
                tokio::select! {
                    stopped = stop.changed() => {
                        if stopped.is_err() { break Ok(()); }
                        if *stop.borrow() { break link.stop(&id).await; }
                    }
                    _ = tick.tick() => {
                        match link.describe().await {
                            Ok(description) if description["bound"] == true => {}
                            Ok(_) => break Err(anyhow::anyhow!("The Claude runner lost its connection")),
                            Err(error) => break Err(error),
                        }
                    }
                }
            };
            if let Err(error) = &result
                && !*stop.borrow()
                && let Ok(owner) = store.session_person(&id).await
            {
                tracing::warn!(
                    session_id = id,
                    error = format!("{error:#}"),
                    "Claude runner connection ended"
                );
                let _ = store
                    .set_chat_session_status(
                        &owner,
                        &id,
                        ChatSessionStatus {
                            status: "attention".into(),
                            reason: Some(connection_reason(error)),
                        },
                    )
                    .await;
                changed.notify_one();
            }
            result
        });
        agents.insert(
            session.id.clone(),
            AgentTask {
                stop: stopper,
                task,
                subscriber: None,
                stop_note: None,
                settings: None,
            },
        );
    }

    /// Claude Code goes back to the message before an edited input; before the first there is
    /// none. It then starts a new native session from nothing, the edited input its first, and
    /// this session goes on in it. The one before stays as Claude Code saved it.
    pub(super) async fn edit_first_claude_input(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        control: super::remote::ClaudeControl,
        mut request: Value,
    ) -> Result<()> {
        let next = uuid::Uuid::new_v4().to_string();
        let here = matches!(control, super::remote::ClaudeControl::Here(_));
        // The kernel follows its runner by the native session it serves: not while that changes.
        let mut agents = self.agents.lock().await;
        if here && let Some(previous) = agents.remove(&session.id) {
            previous.release().await;
        }
        let edited = async {
            self.store
                .replace_native_session(who, &session.id, &session.native_session_id, &next)
                .await?;
            request["replacement"] = json!(next);
            let edited = control.request(request).await;
            if edited.is_err() {
                // The runner went on in no new session: the session is the one it was.
                self.store
                    .replace_native_session(who, &session.id, &next, &session.native_session_id)
                    .await?;
            }
            edited
        }
        .await;
        let native = if edited.is_ok() {
            &next
        } else {
            &session.native_session_id
        };
        if here {
            let mode = self
                .owned_mode(who, &session.id)
                .await?
                .context("This is not an owned Claude session")?;
            match self.runners.find(native, &session.workspace, mode).await {
                Ok(Some(link)) => self.monitor_owned(&mut agents, link, session),
                _ => {
                    drop(agents);
                    let error = anyhow::anyhow!("The Claude runner is unavailable");
                    self.owned_attention(who, &session.id, &error).await;
                }
            }
        }
        edited.map(drop)
    }

    pub(super) async fn stop_untracked_owned(&self, id: &str) -> Result<bool> {
        let owner = self.store.session_person(id).await?;
        let Some(mode) = self.owned_mode(&owner, id).await? else {
            return Ok(false);
        };
        let session = self.store.chat_session(&owner, id).await?;
        if let Some(link) = self
            .runners
            .find(&session.native_session_id, &session.workspace, mode)
            .await?
        {
            link.stop(id).await?;
        }
        Ok(true)
    }
}

#[cfg(test)]
mod settings_tests {
    use super::*;

    #[test]
    fn cold_recovery_keeps_confirmed_mode_instead_of_launch_default() {
        let mut locator =
            json!({"permission_mode":"default","settings":{"permission_mode":"auto"}});
        let mode = restored_mode(&mut locator, ClaudePermissionMode::Default).unwrap();
        assert_eq!(mode.name(), "auto");
        assert_eq!(locator["permission_mode"], "auto");
        assert!(
            restored_mode(
                &mut json!({"settings":{"permission_mode":"future-mode"}}),
                mode
            )
            .is_err()
        );
    }

    #[test]
    fn recovery_without_confirmed_changes_keeps_the_original_explicit_mode() {
        let mut locator = json!({"permission_mode":"plan"});
        assert_eq!(
            restored_mode(&mut locator, ClaudePermissionMode::Plan)
                .unwrap()
                .name(),
            "plan"
        );
    }
}
