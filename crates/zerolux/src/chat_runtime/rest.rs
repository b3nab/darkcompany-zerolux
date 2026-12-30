//! Sessions at rest. A harness that has nothing to do is no process: each one holds the memory
//! of its program and of every MCP server its person has, a gigabyte for some, and most
//! sessions of a day are not worked in. So one that has been still for a while lets its
//! process go, as an update of its integration does: asked by the kernel, agreed by the
//! integration, which alone knows what the process holds that nothing else would keep, with
//! its model, permissions and other choices kept first.
//!
//! Nobody sees it. The session stays connected for everyone: what it says of itself is what
//! it said last, and what needs its harness starts it again by itself, in the same native
//! session: words written to it, a chat's message, a schedule, a change of its settings.
//! What it keeps in memory alone, as a command beside its work or a wake-up it set itself,
//! keeps it awake.
use super::settings::Control;
use super::*;
use serde_json::json;

/// How long a session is still before it rests.
const REST_AFTER: Duration = Duration::from_secs(30 * 60);
/// How long a kernel that starts hears of its sessions before any rests.
const SETTLING: Duration = Duration::from_secs(60);
/// How long one that starts again may take to connect.
const CONNECTING: Duration = Duration::from_secs(60);

/// What the runtime knows of its sessions' rest.
pub(super) struct Rest {
    after: Duration,
    started: std::time::Instant,
    /// When each session was last started again for something, by its id.
    woken: std::sync::Mutex<HashMap<String, std::time::Instant>>,
    /// Of a session on a joined computer, what it had used and since when that is so.
    said: std::sync::Mutex<HashMap<String, (u64, std::time::Instant)>>,
    /// Where the record of each Codex session at rest ended when last looked at, and when.
    ends: std::sync::Mutex<HashMap<String, (i64, std::time::Instant)>>,
    /// The sessions letting their process go right now: what needs one waits for that.
    settling: std::sync::Mutex<std::collections::HashSet<String>>,
    gates: std::sync::Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl Default for Rest {
    fn default() -> Self {
        // Told in seconds by whoever tries it: a person has nothing to choose here.
        let after = std::env::var("ZEROLUX_REST_AFTER")
            .ok()
            .and_then(|seconds| seconds.parse().ok())
            .map_or(REST_AFTER, Duration::from_secs);
        Self {
            after,
            started: std::time::Instant::now(),
            woken: Default::default(),
            said: Default::default(),
            ends: Default::default(),
            settling: Default::default(),
            gates: Default::default(),
        }
    }
}

impl Rest {
    fn gate(&self, id: &str) -> Arc<Mutex<()>> {
        let mut gates = self.gates.lock().expect("rest");
        gates.entry(id.to_owned()).or_default().clone()
    }

    /// Whether it was started again, or the kernel itself started, too recently to rest.
    fn recent(&self, id: &str) -> bool {
        self.started.elapsed() < self.after.min(SETTLING)
            || self
                .woken
                .lock()
                .expect("rest")
                .get(id)
                .is_some_and(|at| at.elapsed() < self.after)
    }

    /// How long a session has `used` as much as it has; no time at all while that is not told.
    fn unchanged(&self, id: &str, used: Option<u64>) -> Duration {
        let mut said = self.said.lock().expect("rest");
        let Some(used) = used else {
            said.remove(id);
            return Duration::ZERO;
        };
        match said.get(id) {
            Some((last, since)) if *last == used => since.elapsed(),
            _ => {
                said.insert(id.to_owned(), (used, std::time::Instant::now()));
                Duration::ZERO
            }
        }
    }

    fn woke(&self, id: &str) {
        self.ends.lock().expect("rest").remove(id);
        self.woken
            .lock()
            .expect("rest")
            .insert(id.to_owned(), std::time::Instant::now());
    }
}

/// While it lives, its session is letting its process go.
struct Settling<'a>(&'a Rest, String);
impl<'a> Settling<'a> {
    fn start(rest: &'a Rest, id: &str) -> Self {
        rest.settling.lock().expect("rest").insert(id.to_owned());
        Self(rest, id.to_owned())
    }
}
impl Drop for Settling<'_> {
    fn drop(&mut self) {
        self.0.settling.lock().expect("rest").remove(&self.1);
    }
}

impl ChatRuntime {
    /// The sessions still for long enough let their processes go, one after another.
    pub async fn rest_idle(&self) -> Result<()> {
        let sessions = crate::native_output::with_tails(self.store.all_sessions().await?);
        for session in sessions {
            if *self.stop.borrow() {
                return Ok(());
            }
            if session.resting && session.harness == "codex" {
                self.follow_elsewhere(&session).await;
                continue;
            }
            if !session.attached()
                || self.rest.recent(&session.id)
                || !self.still(&session)
                || self.store.awaited(&session.id).await?
            {
                continue;
            }
            match self.rest(&session).await {
                Ok(true) => tracing::info!(session_id = session.id, "A still session rests"),
                Ok(false) => {}
                Err(error) => tracing::debug!(
                    session_id = session.id,
                    error = format!("{error:#}"),
                    "A still session did not rest"
                ),
            }
        }
        Ok(())
    }

    /// One session, without waiting for it to have been still for long: whether it rests.
    #[doc(hidden)]
    pub async fn rest_now(&self, session: &str) -> Result<bool> {
        let owner = self.store.session_person(session).await?;
        let session = self.store.chat_session(&owner, session).await?;
        self.rest(&session).await
    }

    /// A Codex thread at rest here may be open in a terminal too, and work there: it is
    /// followed again, as it was before it rested, once its record grows.
    async fn follow_elsewhere(&self, session: &ChatSession) {
        const THERE_EVERY: Duration = Duration::from_secs(30);
        let known = {
            let ends = self.rest.ends.lock().expect("rest");
            ends.get(&session.id).copied()
        };
        let end = match self.remote_host(session) {
            None => session.tail.output_at,
            Some(_) if known.is_some_and(|(_, at)| at.elapsed() < THERE_EVERY) => return,
            Some(host) => {
                self.record_end(&host, session, known.map(|(end, _)| end))
                    .await
            }
        };
        let Some(end) = end else {
            return;
        };
        self.rest
            .ends
            .lock()
            .expect("rest")
            .insert(session.id.clone(), (end, std::time::Instant::now()));
        if known.is_some_and(|(last, _)| end > last)
            && let Err(error) = self.awake(session).await
        {
            tracing::debug!(
                session_id = session.id,
                error = format!("{error:#}"),
                "A Codex session that works elsewhere is not followed"
            );
        }
    }

    /// How long the record of a joined computer's session is, read there from `known` on.
    async fn record_end(
        &self,
        host: &str,
        session: &ChatSession,
        known: Option<i64>,
    ) -> Option<i64> {
        if !self.hosts.online(host).await {
            return None;
        }
        let owner = ChatIdentity::person(&session.owner_id);
        let row = self
            .store
            .observed_session(&owner, &session.id)
            .await
            .ok()?;
        let query = match known {
            Some(end) => json!({"after": end}),
            None => json!({"before": u64::MAX >> 11}),
        };
        let page = self
            .hosts
            .call(
                host,
                "record",
                json!({"op": "events", "record": crate::host_ops::RecordRef::of(&row),
                    "params": {"query": query}}),
            )
            .await
            .ok()?;
        page["end"].as_i64()
    }

    /// Whether nothing has happened in a session for long enough. A Codex turn goes on without
    /// the kernel, and its record says when it ended. One whose record is not known, as before
    /// its first turn, is not known to be still.
    fn still(&self, session: &ChatSession) -> bool {
        let live = self.live.state(&session.id);
        let quiet = session.activity.as_deref() != Some("working")
            && live.items.is_empty()
            && live.queue.is_empty()
            && live.reading.is_empty()
            && !live.compacting
            && live.goal.is_none_or(|goal| goal.status != "active");
        match session.tail.output_at {
            Some(last) => {
                quiet
                    && (session.harness != "codex" || session.tail.last_turn.is_some())
                    && crate::store::now_ms() - last >= self.rest.after.as_millis() as i64
            }
            // The record of one on a joined computer is there: what it says as it works comes
            // here, and one that used its model has a record to go on from.
            None if self.remote_host(session).is_some() => {
                // Its usage is told again and again; what it used changes as it works.
                let used = live.usage.and_then(|usage| usage.total_tokens);
                let unchanged = self.rest.unchanged(&session.id, used.filter(|_| quiet));
                used.is_some() && unchanged >= self.rest.after
            }
            None => false,
        }
    }

    /// Lets a session's process go, when its integration agrees that nothing is lost with it.
    async fn rest(&self, session: &ChatSession) -> Result<bool> {
        // Its settings are read every few seconds, for a moment; a change takes longer.
        let settings = self.settings_gate(&session.id).await;
        let Ok(_unchanged) = tokio::time::timeout(Duration::from_secs(2), settings.lock()).await
        else {
            return Ok(false);
        };
        let gate = self.rest.gate(&session.id);
        let _turn = gate.lock().await;
        let _settling = Settling::start(&self.rest, &session.id);
        let owner = ChatIdentity::person(&session.owner_id);
        let host = self.remote_host(session);
        if let Some(host) = &host
            && !self.hosts.online(host).await
        {
            return Ok(false);
        }
        let control = self.control_of(&owner, session, SETTLES).await?;
        match &control {
            Control::Claude(link) => self.rest_claude(&owner, session, link, &control).await,
            Control::Pi(record) => {
                self.rest_pi(&owner, session, record, &control, host.as_deref())
                    .await
            }
            // Codex keeps its threads itself: one nobody follows is put away by its daemon,
            // with the MCP servers it had.
            Control::Codex(thread) => {
                let beside = thread.request(json!({"method": "beside"})).await?;
                if beside["beside"]
                    .as_array()
                    .is_none_or(|all| !all.is_empty())
                {
                    tracing::debug!(
                        session_id = session.id,
                        by = "work beside it",
                        "A still session is kept awake"
                    );
                    return Ok(false);
                }
                self.remember(session, &control).await;
                if !self.store.rest_session(session).await? {
                    return Ok(false);
                }
                match &host {
                    Some(host) => self.stop_on(host, session).await?,
                    None => self.let_go(&session.id).await,
                }
                Ok(true)
            }
        }
    }

    /// What its harness holds and offers, as it says now: at rest it is asked nothing, and
    /// whoever opens the session is shown this.
    async fn remember(&self, session: &ChatSession, control: &Control) {
        for (method, kept) in [("harness", &self.known), ("commands", &self.catalog)] {
            let request = json!({"method": method, "link_id": session.id});
            let said = match control {
                Control::Claude(link) => link.request(request).await,
                Control::Pi(record) => record.control(request).await,
                Control::Codex(control) => control.request(request).await,
            };
            match said {
                Ok(said) if method == "harness" && said[method].is_object() => {
                    kept.keep(&session.id, &said[method]);
                }
                Ok(said) if method == "commands" && said[method].is_array() => {
                    kept.keep(&session.id, &json!({"commands": said[method]}));
                }
                // Its integration does not say, or not now: what it said last stays.
                _ => {}
            }
        }
    }

    /// The kernel's side of a session's link, without stopping anything native.
    async fn let_go(&self, id: &str) {
        if let Some(link) = self.agents.lock().await.remove(id) {
            link.release().await;
        }
    }

    async fn rest_claude(
        &self,
        owner: &ChatIdentity,
        session: &ChatSession,
        link: &super::remote::ClaudeControl,
        control: &Control,
    ) -> Result<bool> {
        let described = link.describe().await?;
        if !super::control::offers(&described, SETTLES) {
            return Ok(false);
        }
        let ask = |method: &str| json!({"method": method, "link_id": session.id, "rest": true});
        let ready = link.request(ask("update")).await?;
        let settled = async {
            if ready["ready"] != true {
                tracing::debug!(
                    session_id = session.id,
                    by = ready["by"].as_str(),
                    "A still session is kept awake"
                );
                return Ok(false);
            }
            self.remember(session, control).await;
            let values: AgentSettings = serde_json::from_value(ready["settings"].clone())?;
            self.store
                .observe_native_settings(&session.id, &session.native_session_id, &values)
                .await?;
            self.store
                .keep_session_rules(&session.id, &ready["rules"])
                .await?;
            // From here it is at rest for whoever needs it: they wait for its process to end,
            // then start it again.
            if !self.store.rest_session(session).await? {
                return Ok(false);
            }
            self.let_go(&session.id).await;
            if let Err(error) = link.request(ask("update_commit")).await
                && link.describe().await.is_ok()
            {
                // It began to work meanwhile, and goes on as it was.
                self.store.woke_session(&session.id).await?;
                return Err(error);
            }
            anyhow::Ok(true)
        }
        .await;
        if !matches!(settled, Ok(true)) {
            let _ = link
                .request(json!({"method": "update_cancel", "link_id": session.id}))
                .await;
            // Its monitor may have been let go: the link is taken up again as it is.
            if self.remote_host(session).is_none()
                && !self.agents.lock().await.contains_key(&session.id)
            {
                self.lost(owner, session, "Its link is being restored.")
                    .await?;
            }
        }
        settled
    }

    async fn rest_pi(
        &self,
        owner: &ChatIdentity,
        session: &ChatSession,
        record: &super::remote::PiControl,
        control: &Control,
        there: Option<&str>,
    ) -> Result<bool> {
        // A pi in a terminal has no host: it is its person's to end.
        let here = match there {
            Some(_) => None,
            None => {
                let host = self
                    .pi_runners
                    .find(&session.native_session_id, &session.workspace)
                    .await?;
                if host.is_none() {
                    return Ok(false);
                }
                host
            }
        };
        let locator = self.store.chat_session_locator(owner, &session.id).await?;
        let workspace = self.store.workspace_info().await?;
        let mut request = json!({"method": "restart", "check": true, "rest": true,
            "session_id": session.id, "workspace_id": workspace.id,
            "session_file": locator["session_file"]});
        let kept = |answer: &Value| {
            tracing::debug!(
                session_id = session.id,
                by = answer["by"].as_str(),
                "A still session is kept awake"
            );
        };
        let asked = record.control(request.clone()).await?;
        if asked["accepted"] != true {
            kept(&asked);
            return Ok(false);
        }
        self.remember(session, control).await;
        if !self.store.rest_session(session).await? {
            return Ok(false);
        }
        request["check"] = json!(false);
        let left = match record.control(request).await {
            Ok(answer) if answer["accepted"] == true => true,
            Ok(answer) => {
                kept(&answer);
                false
            }
            // No answer: what it says of itself now tells, and one that says nothing is gone.
            Err(_) => record
                .control(json!({"method": "describe"}))
                .await
                .map_or(true, |now| {
                    !now["links"]
                        .as_array()
                        .is_some_and(|links| links.iter().any(|link| link == session.id.as_str()))
                }),
        };
        if left {
            self.let_go(&session.id).await;
            match (here, there) {
                (Some(host), _) => self.end_host(&host, session).await,
                (None, Some(there)) => self.stop_on(there, session).await?,
                (None, None) => {}
            }
        } else {
            self.store.woke_session(&session.id).await?;
        }
        Ok(left)
    }

    /// A session as it is with its harness there: started again when it was at rest, and
    /// connected. Any other is answered as it is.
    pub(super) async fn awake(&self, session: &ChatSession) -> Result<ChatSession> {
        let owner = ChatIdentity::person(&session.owner_id);
        let settling = self
            .rest
            .settling
            .lock()
            .expect("rest")
            .contains(&session.id);
        // As it is now: it may have come to rest since whoever asks read it.
        let now = self.store.chat_session(&owner, &session.id).await?;
        if !now.resting && !settling {
            return Ok(now);
        }
        let gate = self.rest.gate(&session.id);
        let _turn = gate.lock().await;
        // Started again meanwhile, for something else, or not at rest after all.
        let now = self.store.chat_session(&owner, &session.id).await?;
        if !now.resting {
            return Ok(now);
        }
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        self.rest.woke(&session.id);
        let started = std::time::Instant::now();
        if let Err(error) = self.start_again(&owner, &now).await {
            // Not at rest any more: why it does not go on shows, and is tried again.
            self.lost(&owner, &now, &format!("{error:#}")).await?;
            return Err(error);
        }
        loop {
            let now = self.store.chat_session(&owner, &session.id).await?;
            if now.stopped_at.is_some() {
                return Err(Error::StoppedByOwner.into());
            }
            match now.status.as_str() {
                "connected" if !now.resting => {
                    tracing::info!(
                        session_id = session.id,
                        elapsed_ms = started.elapsed().as_millis() as u64,
                        "A session at rest goes on"
                    );
                    return Ok(now);
                }
                "attention" => bail!(
                    now.attention_reason
                        .unwrap_or_else(|| "The session did not connect".into())
                ),
                _ => {}
            }
            ensure!(
                started.elapsed() < CONNECTING,
                "The session did not connect in time"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    /// The harness of a session at rest, started on the same native session.
    fn start_again<'a>(
        &'a self,
        owner: &'a ChatIdentity,
        session: &'a ChatSession,
    ) -> futures_util::future::BoxFuture<'a, Result<()>> {
        // Boxed: a session that starts is asked for its settings, as one at rest is started.
        Box::pin(self.start_again_now(owner, session))
    }

    async fn start_again_now(&self, owner: &ChatIdentity, session: &ChatSession) -> Result<()> {
        if let Some(host) = self.remote_host(session) {
            ensure!(self.hosts.online(&host).await, "Its computer is offline");
            return match session.harness.as_str() {
                "claude-code" => self.start_claude_on(owner, session, &host).await,
                _ => self.continue_on(&host, session, true).await.map(drop),
            };
        }
        match session.harness.as_str() {
            "codex" => self.continue_codex(owner, session.clone()).await.map(drop),
            "pi" => self.continue_pi(owner, session).await.map(drop),
            _ => {
                let mode = self
                    .owned_mode(owner, &session.id)
                    .await?
                    .context("This is not an owned Claude session")?;
                self.reconnect_owned(owner, session, mode).await
            }
        }
    }

    /// The link of a session is not there: the relink takes it from here.
    async fn lost(&self, owner: &ChatIdentity, session: &ChatSession, why: &str) -> Result<()> {
        self.store.woke_session(&session.id).await?;
        self.store
            .set_chat_session_status(
                owner,
                &session.id,
                ChatSessionStatus {
                    status: "attention".into(),
                    reason: Some(why.to_owned()),
                },
            )
            .await?;
        self.changed();
        Ok(())
    }

    /// The sessions at rest that something reached since, as a chat's message, go on for it.
    pub async fn wake_awaited(&self) -> Result<()> {
        let mut reached = Vec::new();
        for session in self.store.all_sessions().await? {
            if session.resting
                && session.stopped_at.is_none()
                && session.waiting > 0
                && self.store.reached(&session.id).await?
            {
                reached.push(session);
            }
        }
        // Together: a chat's message is for all of its agents.
        futures_util::future::join_all(reached.iter().map(|session| async {
            if let Err(error) = self.awake(session).await {
                tracing::warn!(
                    session_id = session.id,
                    error = format!("{error:#}"),
                    "A session at rest did not go on for what reached it"
                );
            }
        }))
        .await;
        Ok(())
    }

    /// A session the kernel's restart left without its process, and that was still already:
    /// it is at rest, and nothing is started for it.
    pub(super) async fn found_at_rest(
        &self,
        owner: &ChatIdentity,
        session: &ChatSession,
    ) -> Result<bool> {
        if session.attention_reason.as_deref() != Some(crate::chat::RESTARTED) {
            return Ok(false);
        }
        let row = self.store.observed_session(owner, &session.id).await?;
        let Some(tail) = crate::native_output::tail_now(&row).await else {
            return Ok(false);
        };
        let session = ChatSession {
            tail,
            ..session.clone()
        };
        if !self.still(&session) || self.store.awaited(&session.id).await? {
            return Ok(false);
        }
        let there = match session.harness.as_str() {
            // Its daemon outlives the kernel: a thread it still holds may have work beside it.
            "codex" => {
                let locator = self.store.chat_session_locator(owner, &session.id).await?;
                let daemon = crate::codex::CodexRpc::connect_with_timeout(
                    locator["endpoint"].as_str().unwrap_or_default(),
                    Duration::from_secs(3),
                );
                match daemon.await {
                    Ok(rpc) => rpc
                        .all("thread/loaded/list", json!({"limit": 100}))
                        .await?
                        .iter()
                        .any(|thread| thread == session.native_session_id.as_str()),
                    Err(_) => false,
                }
            }
            "pi" => {
                let locator = self.store.chat_session_locator(owner, &session.id).await?;
                locator["kind"] != "pi-runner"
                    || sessions::resolve_linked("pi", &session.native_session_id)
                        .await
                        .is_some()
                    || self
                        .pi_runners
                        .find(&session.native_session_id, &session.workspace)
                        .await?
                        .is_some()
            }
            _ => {
                self.owned_mode(owner, &session.id).await?.is_none()
                    || self
                        .runners
                        .find_with_mode(&session.native_session_id, &session.workspace, None)
                        .await?
                        .is_some()
            }
        };
        if there || !self.store.settle_session(&session).await? {
            return Ok(false);
        }
        self.changed();
        Ok(true)
    }
}

/// What an integration offers that can say whether its process may go.
const SETTLES: &str = "rest-v1";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_session_started_again_is_not_put_to_rest_at_once() {
        let rest = Rest {
            after: Duration::from_millis(40),
            ..Default::default()
        };
        assert!(rest.recent("a"), "the kernel itself has just started");
        std::thread::sleep(Duration::from_millis(50));
        assert!(!rest.recent("a"));
        rest.woke("a");
        assert!(rest.recent("a") && !rest.recent("b"));
    }

    #[test]
    fn a_session_that_used_more_is_not_still() {
        let rest = Rest::default();
        assert_eq!(rest.unchanged("a", Some(3)), Duration::ZERO);
        std::thread::sleep(Duration::from_millis(5));
        assert!(rest.unchanged("a", Some(3)) >= Duration::from_millis(5));
        assert_eq!(rest.unchanged("a", Some(4)), Duration::ZERO);
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(rest.unchanged("a", None), Duration::ZERO);
        assert_eq!(rest.unchanged("a", Some(4)), Duration::ZERO);
    }

    #[test]
    fn what_needs_a_session_sees_that_its_process_is_going() {
        let rest = Rest::default();
        let going = |id: &str| rest.settling.lock().unwrap().contains(id);
        let settling = Settling::start(&rest, "a");
        assert!(going("a") && !going("b"));
        drop(settling);
        assert!(!going("a"));
    }
}
