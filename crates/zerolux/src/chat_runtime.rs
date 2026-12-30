//! In-process lifecycle for the concrete native session adapters and LiveKit.

use std::{collections::HashMap, path::PathBuf, sync::Arc, time::Duration};

use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;
use tokio::{
    sync::{Mutex, Notify, broadcast, mpsc, watch},
    task::JoinHandle,
};

use crate::{
    codex::{CodexDriver, CodexStartFailure},
    harness::Harness,
    livekit::{ClientToken, LiveKit},
    model::{
        Actor, AgentSettings, ChatIdentity, ChatSession, ChatSessionStatus, CreateCodexSession,
        HireChatSession,
    },
    platform::Canonical,
    sessions,
    store::{Error, Store},
};

/// Pairing failed after the owner had already stopped the session it was for.
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct StoppedByOwner(#[source] anyhow::Error);

struct AgentTask {
    stop: watch::Sender<bool>,
    task: JoinHandle<Result<()>>,
    subscriber: Option<JoinHandle<Result<()>>>,
    stop_note: Option<&'static str>,
    settings: Option<crate::codex_settings::CodexSettings>,
}

impl AgentTask {
    async fn finish_stop(&mut self) -> (bool, Result<()>, Result<()>) {
        let gone = self.task.is_finished();
        self.stop.send_replace(true);
        let (driver, subscriber) = tokio::join!(finish(&mut self.task), async {
            if let Some(subscriber) = &mut self.subscriber {
                finish(subscriber).await
            } else {
                Ok(())
            }
        });
        // Revocation can finish an adapter before this signal reaches it. Native adapters
        // return cancellation failures before this HTTP error, so they remain failures.
        let revoked = |result: Result<()>| match result {
            Err(error) if error.is::<crate::chat_driver::Revoked>() => Ok(()),
            other => other,
        };
        (gone, revoked(driver), revoked(subscriber))
    }

    /// Drops the kernel side without cancelling native work. The subscriber is asked to stop,
    /// never aborted: an aborted subscriber leaves its LiveKit room open, and every open room
    /// keeps the sockets of a WebRTC peer until the kernel runs out of file descriptors.
    async fn release(mut self) {
        self.task.abort();
        let _ = (&mut self.task).await;
        self.stop.send_replace(true);
        if let Some(mut subscriber) = self.subscriber.take() {
            let _ = finish(&mut subscriber).await;
        }
    }
}

/// The folder a session started by ZeroLux works in: absolute, existing, canonical.
pub(crate) fn workspace_dir(path: &str) -> Result<String> {
    if !PathBuf::from(path).is_absolute() {
        return Err(Error::Invalid("Choose an absolute workspace path".into()).into());
    }
    let workspace =
        dunce::canonicalize(path).map_err(|_| Error::Invalid("Workspace does not exist".into()))?;
    if !workspace.is_dir() {
        return Err(Error::Invalid("Workspace must be a directory".into()).into());
    }
    Ok(workspace.to_string_lossy().into_owned())
}

/// Where the workspace's project is: its folder, and the same folder in each other worktree of
/// its git repository, wherever git keeps it. A worktree's sessions are the project's work.
async fn project_places(project: &std::path::Path) -> Vec<PathBuf> {
    let mut places = vec![project.to_path_buf()];
    let (Ok(top), Ok(listed)) = (
        git(project, &["rev-parse", "--show-toplevel"]).await,
        git(project, &["worktree", "list", "--porcelain", "-z"]).await,
    ) else {
        return places;
    };
    let inner = project
        .canonical()
        .ok()
        .zip(top.canonical().ok())
        .and_then(|(project, top)| project.strip_prefix(top).ok().map(PathBuf::from))
        .unwrap_or_default();
    places.extend(
        listed
            .split('\0')
            .filter_map(|line| line.strip_prefix("worktree "))
            .map(|worktree| PathBuf::from(worktree).join(&inner))
            .filter(|place| !place.same_as(project)),
    );
    places
}

/// Whether a session's folder is in one of the project's places, as `Canonical` tells.
fn in_project(folder: &str, places: &[PathBuf]) -> bool {
    places.iter().any(|place| folder.within(place))
}

/// Tells the people in the workspace when a terminal's output grows or it ends, at most every
/// 100 ms per terminal: clients then read the new output over HTTP.
async fn terminal_notices(
    store: Store,
    livekit: Arc<LiveKit>,
    terminals: Arc<crate::terminals::Terminals>,
    mut heard: mpsc::UnboundedReceiver<String>,
) {
    while let Some(first) = heard.recv().await {
        let mut grown = std::collections::HashSet::from([first]);
        tokio::time::sleep(Duration::from_millis(100)).await;
        while let Ok(id) = heard.try_recv() {
            grown.insert(id);
        }
        for id in grown {
            let Ok(info) = terminals.info(&id) else {
                continue;
            };
            let Ok(people) = store.readers(&info.session_id).await else {
                continue;
            };
            let notice = serde_json::json!({"type":"terminal.output","terminal_id":id,
                "session_id":info.session_id,"end":info.end,"ended":info.ended});
            let _ = livekit.notify(&notice, &people).await;
        }
    }
}

/// What joined computers tell about their sessions, published to whoever may read each.
async fn host_notices_task(
    store: Store,
    livekit: Arc<LiveKit>,
    mut told: mpsc::UnboundedReceiver<(String, Value)>,
) {
    while let Some((host, notice)) = told.recv().await {
        let Some(session) = notice["session_id"].as_str() else {
            continue;
        };
        // Only about the host's own sessions.
        let Ok(row) = <crate::entity::sessions::Entity as sea_orm::EntityTrait>::find_by_id(
            store.key(session),
        )
        .one(store.db())
        .await
        else {
            continue;
        };
        if row.is_none_or(|row| row.host_id.as_deref() != Some(host.as_str())) {
            continue;
        }
        // Its adapter ended there: the session waits for attention, and the computer's next
        // connection continues it.
        if notice["type"] == "session.ended" {
            if let Ok(owner) = store.session_person(session).await {
                let _ = store
                    .set_chat_session_status(
                        &owner,
                        session,
                        ChatSessionStatus {
                            status: "attention".into(),
                            reason: notice["reason"].as_str().map(str::to_owned),
                        },
                    )
                    .await;
            }
            continue;
        }
        if let Ok(people) = store.readers(session).await {
            let _ = livekit.notify(&notice, &people).await;
        }
    }
}

/// `git` in `dir`, bounded; its own message on failure.
async fn git(dir: &std::path::Path, args: &[&str]) -> Result<String> {
    let output = tokio::time::timeout(
        Duration::from_secs(60),
        crate::platform::command("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .context("git timed out")?
    .context("Cannot run git")?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(Error::Invalid(if message.is_empty() {
            "git failed".into()
        } else {
            message
        })
        .into());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

impl ChatRuntime {
    /// This workspace's canonical address on its kernel, including its workspace path.
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    /// The local transport supplied to harnesses, including integrations without path support.
    pub(crate) fn harness_url(&self) -> &str {
        &self.harness_url
    }

    /// The folder a new session works in: `workspace`, or with `worktree` the same folder in
    /// a new git worktree of its repository, on a branch of its own (`worktree` names it;
    /// empty, ZeroLux does).
    pub(crate) async fn session_dir(
        &self,
        workspace: &str,
        worktree: Option<&str>,
    ) -> Result<String> {
        session_dir_in(&self.worktrees, workspace, worktree).await
    }
}

/// A session's folder: `workspace`, or a new git worktree of its repository under `worktrees`,
/// on `worktree`'s branch (a new one named by ZeroLux when empty).
pub(crate) async fn session_dir_in(
    worktrees: &std::path::Path,
    workspace: &str,
    worktree: Option<&str>,
) -> Result<String> {
    let workspace = workspace_dir(workspace)?;
    let Some(branch) = worktree else {
        return Ok(workspace);
    };
    let folder = PathBuf::from(&workspace);
    let top = PathBuf::from(git(&folder, &["rev-parse", "--show-toplevel"]).await?);
    let branch = match branch.trim() {
        "" => format!(
            "zerolux/{}",
            &uuid::Uuid::new_v4().simple().to_string()[..8]
        ),
        name => git(&folder, &["check-ref-format", "--branch", name]).await?,
    };
    let repository = top
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "repository".into());
    let dir = worktrees.join(repository).join(branch.replace('/', "-"));
    std::fs::create_dir_all(dir.parent().context("Invalid worktree folder")?)?;
    git(
        &top,
        &[
            "worktree",
            "add",
            "-b",
            &branch,
            &dir.to_string_lossy(),
            "HEAD",
        ],
    )
    .await?;
    let inner = dunce::canonicalize(&folder)?
        .strip_prefix(dunce::canonicalize(&top)?)
        .map(PathBuf::from)
        .unwrap_or_default();
    workspace_dir(&dir.join(inner).to_string_lossy())
}

enum NativeDriver {
    Codex(Box<CodexDriver>),
    Claude(crate::claude::ClaudeSession),
}

impl NativeDriver {
    async fn run(
        self,
        base_url: String,
        session_id: String,
        token: String,
        invalidations: mpsc::Receiver<()>,
        stop: watch::Receiver<bool>,
    ) -> Result<()> {
        match self {
            Self::Codex(driver) => {
                driver
                    .run(base_url, session_id, token, invalidations, stop)
                    .await
            }
            Self::Claude(driver) => {
                driver
                    .run(base_url, session_id, token, invalidations, stop)
                    .await
            }
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum PiStartFailure {
    #[error("pi did not confirm the new session; check Hire before starting another")]
    Uncertain,
    #[error("pi started session {native_session_id} but it could not be linked; hire it from Hire")]
    Unlinked { native_session_id: String },
}

/// How often the sessions under ZeroLux's runners are looked for among those Claude Code has
/// open more than once: asking it starts its program, so not at every relink.
const REOPENED_EVERY: Duration = Duration::from_secs(30);

pub struct ChatRuntime {
    pub(crate) store: Store,
    livekit: Arc<LiveKit>,
    base_url: String,
    harness_url: String,
    runners: crate::claude_runner::Registry,
    pi_runners: crate::pi_runner::Registry,
    changed: Arc<Notify>,
    /// Wakes the adapters that run inside this process: they share the store, so a notice
    /// written to the outbox reaches them here, without LiveKit, sockets or tokens.
    wake: broadcast::Sender<()>,
    stop: watch::Sender<bool>,
    agents: Mutex<HashMap<String, AgentTask>>,
    publisher: Mutex<Option<JoinHandle<()>>>,
    /// Notices of native output growth; see `native_output`.
    watcher: Mutex<Option<JoinHandle<()>>>,
    settings_gates: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    /// Relinks that failed, by session: failures so far and when to try again.
    retries: std::sync::Mutex<HashMap<String, (u32, std::time::Instant)>>,
    /// When the sessions opened again by hand were last looked for.
    reopened_checked: std::sync::Mutex<Option<std::time::Instant>>,
    /// Installed code at kernel activation, not edits made later in a checkout.
    integration_revisions: HashMap<&'static str, String>,
    /// Where sessions started in a worktree of their own work.
    worktrees: PathBuf,
    /// Images the owner sent with their input, per session, for its harness to read.
    attachments: PathBuf,
    /// What each session is producing right now; see `live`.
    live: crate::live::Live,
    /// What each session's harness last said it holds; see `holds`.
    known: holds::Known,
    catalog: holds::Known,
<<<<<<< HEAD
=======
    /// What each session last used, for one whose harness has no process to say it.
    used: holds::Known,
    /// The sessions whose harness has no process while they are still.
    rest: rest::Rest,
>>>>>>> origin/main
    /// The budget, in cents, each session last reached: its work was stopped for it once.
    budgets_reached: std::sync::Mutex<HashMap<String, i64>>,
    /// Sessions sent an input of their queue whose turn has not shown it started yet, and
    /// those whose last send failed: when, so the queue waits a while before going on.
    queue_sent: std::sync::Mutex<HashMap<String, std::time::Instant>>,
    queue_failed: std::sync::Mutex<HashMap<String, std::time::Instant>>,
    /// Why each session's harness did not take what waits in its queue, the last time.
    queue_refused: std::sync::Mutex<HashMap<String, String>>,
    /// Sessions whose queue waits because they could not go on (be linked or started again),
    /// not because their harness refused it: once linked, the queue is handed at once.
    queue_unlinked: std::sync::Mutex<std::collections::HashSet<String>>,
    /// Since when a harness that is linked no longer lists an input it said it held, and
    /// its session's record does not say it read it: a little later, it lost it.
    queue_unlisted: std::sync::Mutex<HashMap<String, std::time::Instant>>,
    /// Since when a session's inputs that were handed over before wait for its harness to
    /// say what it still holds.
    queue_unreported: std::sync::Mutex<HashMap<String, std::time::Instant>>,
    /// The sessions whose queue is being handed to their harness right now.
    queue_handing: control::InFlight,
    /// When inputs left handed over and unconfirmed were last looked for.
    queue_settled: std::sync::Mutex<Option<std::time::Instant>>,
    /// Terminals the owner opened in sessions' folders.
    pub terminals: Arc<crate::terminals::Terminals>,
    terminal_notices: Mutex<Option<JoinHandle<()>>>,
    /// The people's computers joined to the workspace and connected now.
    pub hosts: Arc<crate::host_link::Links>,
    /// Terminals opened on those computers, by ID: the computer and the session.
    pub remote_terminals: std::sync::Mutex<HashMap<String, (String, String)>>,
    /// The workspace's extensions.
    pub extensions: Arc<crate::extensions::Extensions>,
    /// The processes of the background commands of this computer's sessions.
    pub background_processes: crate::background_processes::BackgroundProcesses,
    /// What those computers tell, to publish to whoever may read it.
    pub host_notices: mpsc::UnboundedSender<(String, Value)>,
    host_notice_task: Mutex<Option<JoinHandle<()>>>,
    /// The harness subscriptions people asked about; see `plans`.
    plans: plans::Plans,
    /// The workspace's live meetings, with the kernel in their rooms.
    pub meetings: crate::meetings::Meetings,
}

impl ChatRuntime {
    pub async fn start(
        store: Store,
        livekit: Arc<LiveKit>,
        base_url: String,
        links: PathBuf,
    ) -> Result<Arc<Self>> {
        Self::start_hosted(
            store,
            livekit,
            base_url.clone(),
            base_url,
            links,
            None,
            None,
        )
        .await
    }

    pub async fn start_with_runner(
        store: Store,
        livekit: Arc<LiveKit>,
        base_url: String,
        links: PathBuf,
        program: crate::claude_runner::RunnerProgram,
    ) -> Result<Arc<Self>> {
        Self::start_hosted(
            store,
            livekit,
            base_url.clone(),
            base_url,
            links,
            Some(program),
            None,
        )
        .await
    }

    /// `computer` is the kernel's data folder, where this computer's own marketplace is: by
    /// default the workspace's.
    pub(crate) async fn start_hosted(
        store: Store,
        livekit: Arc<LiveKit>,
        base_url: String,
        harness_url: String,
        links: PathBuf,
        program: Option<crate::claude_runner::RunnerProgram>,
        computer: Option<PathBuf>,
    ) -> Result<Arc<Self>> {
        // Without its run, the kernel serves the workspace and keeps no Shift: as on a database
        // not yet aligned with this version's tables.
        if let Err(error) = store.start_run().await {
            tracing::warn!(
                error = format!("{error:#}"),
                "The Shift keeps nothing this run"
            );
        }
        store.recover_sessions().await?;
        let worktrees = links.with_file_name("worktrees");
        let (grown, heard) = mpsc::unbounded_channel();
        let terminals = Arc::new(crate::terminals::Terminals::new(grown));
        let terminal_notices = tokio::spawn(terminal_notices(
            store.clone(),
            livekit.clone(),
            terminals.clone(),
            heard,
        ));
        let attachments = links.with_file_name("attachments");
        let extensions = crate::extensions::Extensions::new(
            store.clone(),
            links.with_file_name("extensions"),
            computer.unwrap_or_else(|| {
                links
                    .parent()
                    .map(std::path::Path::to_path_buf)
                    .unwrap_or_default()
            }),
            Box::new({
                let (store, livekit) = (store.clone(), livekit.clone());
                move |notice: serde_json::Value| {
                    let (store, livekit) = (store.clone(), livekit.clone());
                    tokio::spawn(async move {
                        if let Ok(people) = store.everyone().await {
                            let _ = livekit.notify(&notice, &people).await;
                        }
                    });
                }
            }),
        );
        let (host_notices, told) = mpsc::unbounded_channel();
        let host_notice_task =
            tokio::spawn(host_notices_task(store.clone(), livekit.clone(), told));
        let (stop, stopped) = watch::channel(false);
        let changed = Arc::new(Notify::new());
        let (wake, _) = broadcast::channel(16);
        let publisher = tokio::spawn(crate::livekit::run_publisher(
            store.clone(),
            livekit.clone(),
            changed.clone(),
            wake.clone(),
            stopped.clone(),
        ));
        // While it runs, the kernel says so: what it saw holds until it last did.
        tokio::spawn({
            let (store, mut stopped) = (store.clone(), stopped.clone());
            async move {
                loop {
                    tokio::select! {
                        _ = tokio::time::sleep(crate::shift::BEAT) => {}
                        _ = stopped.wait_for(|stopped| *stopped) => break,
                    }
                    if let Err(error) = store.beat().await {
                        tracing::warn!(
                            error = format!("{error:#}"),
                            "The kernel's run was not kept"
                        );
                    }
                }
            }
        });
        let (observed, mut observations) = mpsc::unbounded_channel();
        let watcher = tokio::spawn(crate::native_output::run_watcher(
            store.clone(),
            livekit.clone(),
            observed,
            stopped,
        ));
        let meetings =
            crate::meetings::Meetings::new(store.clone(), livekit.clone(), changed.clone());
        let program = program.unwrap_or_default();
        let integration_revisions = {
            let mut revisions = HashMap::new();
            if let Ok(revision) = crate::integration_code::revision(&program.entry) {
                revisions.insert("claude-code", revision);
            }
            if let Some(entry) = &program.pi_entry {
                let extension =
                    entry.with_file_name(if entry.extension().is_some_and(|ext| ext == "ts") {
                        "chat-extension.ts"
                    } else {
                        "chat-extension.js"
                    });
                if let Ok(revision) = crate::integration_code::revision(&extension) {
                    revisions.insert("pi", revision);
                }
            }
            revisions
        };
        let runtime = Arc::new(Self {
            store,
            livekit,
            base_url,
            harness_url,
            runners: crate::claude_runner::Registry::new(links.join("claude"), program.clone()),
            pi_runners: crate::pi_runner::Registry::new(links.join("pi"), program),
            changed,
            wake,
            stop,
            agents: Mutex::new(HashMap::new()),
            publisher: Mutex::new(Some(publisher)),
            watcher: Mutex::new(Some(watcher)),
            settings_gates: Mutex::new(HashMap::new()),
            retries: std::sync::Mutex::new(HashMap::new()),
            reopened_checked: std::sync::Mutex::new(None),
            integration_revisions,
            worktrees,
            attachments,
            live: crate::live::Live::default(),
            known: holds::Known::new(links.with_file_name("harness")),
            catalog: holds::Known::new(links.with_file_name("commands")),
<<<<<<< HEAD
=======
            used: holds::Known::new(links.with_file_name("used")),
            rest: rest::Rest::default(),
>>>>>>> origin/main
            budgets_reached: std::sync::Mutex::new(HashMap::new()),
            queue_sent: Default::default(),
            queue_failed: Default::default(),
            queue_refused: Default::default(),
            queue_unlinked: Default::default(),
            queue_unlisted: Default::default(),
            queue_unreported: Default::default(),
            queue_handing: Default::default(),
            queue_settled: Default::default(),
            terminals,
            terminal_notices: Mutex::new(Some(terminal_notices)),
            hosts: Arc::default(),
            remote_terminals: Default::default(),
            extensions,
            background_processes: crate::background_processes::BackgroundProcesses::new(
                links.with_file_name("background"),
            ),
            host_notices,
            host_notice_task: Mutex::new(Some(host_notice_task)),
            plans: plans::Plans::default(),
            meetings,
        });
        runtime.meetings.serve_runtime(Arc::downgrade(&runtime));
        // Meetings left live by the kernel's last run: those its people left end, the kernel
        // enters the others again.
        tokio::spawn({
            let meetings = runtime.meetings.clone();
            async move { meetings.resume().await }
        });
        runtime.extensions.serve_runtime(Arc::downgrade(&runtime));
        Self::watch_plans(Arc::downgrade(&runtime));
        // A running turn's record can already know what it took and what it works toward.
        let weak = Arc::downgrade(&runtime);
        tokio::spawn(async move {
            use crate::native_output::Observed;
            while let Some(observation) = observations.recv().await {
                let Some(runtime) = weak.upgrade() else {
                    return;
                };
                match observation {
                    Observed::Taken(session, ids) => {
                        if let Some(applied) = runtime.live.absorb(&session, &ids) {
                            runtime.publish_live(&session, applied).await;
                        }
                    }
                    Observed::Goal(session, goal) => {
                        let change = crate::live::Change::Goal { goal };
                        let _ = runtime.live_changes(&session, vec![change]).await;
                    }
                }
            }
        });
        Ok(runtime)
    }

    /// A session's live changes, from its integration: applied, then sent to the people in
    /// the workspace as `session.live` notices numbered like the changes.
    pub async fn live_changes(&self, id: &str, changes: Vec<crate::live::Change>) -> Result<u64> {
        let cost = changes.iter().rev().find_map(|change| match change {
            crate::live::Change::Usage(usage) => usage.cost_usd,
            _ => None,
        });
        let used = changes
            .iter()
            .any(|change| matches!(change, crate::live::Change::Usage(_)));
        let applied = self.live.apply(id, changes)?;
        if let Some(cost) = cost {
            self.check_budget(id, cost).await;
        }
        if used {
            self.used
                .keep(id, &serde_json::json!({"usage": self.live.state(id).usage}));
            self.plans_after_turn(id).await;
        }
        self.publish_live(id, applied).await;
        Ok(self.live.state(id).seq)
    }

    /// Tells every person of the workspace that the kernel's computer is on its networks
    /// another way: served or not, at other addresses, by another name.
    pub async fn network_changed(&self) {
        if let Some(host) = self.store.host() {
            self.host_changed(host).await;
        }
    }

    /// Tells every person of the workspace that a computer is reached another way: the
    /// kernel's on its networks, or a joined one that came online or went.
    pub async fn host_changed(&self, host: &str) {
        let Ok(workspace) = self.store.workspace().await else {
            return;
        };
        let people: Vec<String> = workspace
            .actors
            .into_iter()
            .filter(|actor| actor.kind == "human" && !actor.archived)
            .map(|actor| actor.id)
            .collect();
        let notice = serde_json::json!({"type": "network.changed", "host_id": host});
        if let Err(error) = self.livekit.notify(&notice, &people).await {
            tracing::debug!(error = format!("{error:#}"), "Network notice not sent");
        }
    }

    /// Live changes applied, sent to whoever may read the session as `session.live` notices.
    async fn publish_live(&self, id: &str, applied: crate::live::Applied) {
        let Ok(people) = self.store.readers(id).await else {
            return;
        };
        for notice in applied.notices() {
            let payload = serde_json::json!({"type":"session.live","session_id":id,
                "first":notice.first,"changes":notice.changes});
            if let Err(error) = self.livekit.notify(&payload, &people).await {
                tracing::debug!(error = format!("{error:#}"), "Live notice not sent");
            }
        }
    }

    /// At its budget, a session's work stops: the turn in progress is interrupted and the
    /// owner told, once for that budget. A higher budget lets it go on.
    async fn check_budget(&self, id: &str, cost: f64) {
        let Ok(owner) = self.store.session_person(id).await else {
            return;
        };
        let Ok(session) = self.store.chat_session(&owner, id).await else {
            return;
        };
        let Some(budget) = session.budget_usd else {
            return;
        };
        let cents = (budget * 100.0).round() as i64;
        if cost < budget
            || self
                .budgets_reached
                .lock()
                .expect("budgets")
                .insert(id.to_owned(), cents)
                == Some(cents)
        {
            return;
        }
        let interrupted = self.interrupt(&owner, id).await;
        let reason = format!(
            "Budget of ${budget:.2} reached (${cost:.2} spent){}. Raise it to continue.",
            match interrupted {
                Ok(true) => "; its turn was stopped",
                Ok(false) => "",
                Err(_) => "; its turn could not be stopped",
            }
        );
        let _ = self
            .store
            .set_chat_session_status(
                &owner,
                id,
                ChatSessionStatus {
                    status: "attention".into(),
                    reason: Some(reason),
                },
            )
            .await;
        self.changed();
    }

    /// A new budget for a session stopped at its old one: above what it has cost, it goes on.
    pub async fn budget_changed(&self, who: &ChatIdentity, session: &ChatSession) -> Result<()> {
        let reached = self
            .budgets_reached
            .lock()
            .expect("budgets")
            .get(&session.id)
            .copied();
        let Some(reached) = reached else {
            return Ok(());
        };
        let cost = self
            .live
            .state(&session.id)
            .usage
            .and_then(|usage| usage.cost_usd);
        let room = match session.budget_usd {
            None => true,
            Some(budget) => {
                (budget * 100.0).round() as i64 > reached && cost.is_none_or(|cost| cost < budget)
            }
        };
        if !room {
            return Ok(());
        }
        self.budgets_reached
            .lock()
            .expect("budgets")
            .remove(&session.id);
        if session.status == "attention" && session.stopped_at.is_none() {
            self.store
                .set_chat_session_status(
                    who,
                    &session.id,
                    ChatSessionStatus {
                        status: "connected".into(),
                        reason: None,
                    },
                )
                .await?;
            self.changed();
        }
        Ok(())
    }

    /// The schedules whose time has come: each one's words reach its session as the owner's
    /// input, after the turn in progress. A session that is not running misses the run, and
    /// the schedule says why.
    pub async fn run_schedules(&self) -> Result<()> {
        let now = crate::store::now_ms();
        for schedule in self.store.due_schedules(now).await? {
            // As the person whose session it is.
            let owner = self.store.session_person(&schedule.session_id).await?;
            let sent = self
                .input(
                    &owner,
                    &schedule.session_id,
                    &schedule.prompt,
                    crate::model::InputMode::Queue,
                    &[],
                )
                .await;
            let error = sent.err().map(|error| format!("{error:#}"));
            self.store.schedule_ran(&schedule.id, now, error).await?;
        }
        Ok(())
    }

    /// Triggers whose event happened: their session is told what happened, with their words,
    /// into the turn it is working on or as a turn of its own, once. Only this host's running sessions are watched; one that is
    /// not running is told when it runs again, if its commit's runs are still the latest.
    pub async fn run_triggers(&self) -> Result<()> {
        for trigger in self.store.enabled_triggers().await? {
            let owner = self.store.session_person(&trigger.session_id).await?;
            let Ok(session) = self.store.chat_session(&owner, &trigger.session_id).await else {
                continue;
            };
            if session.stopped_at.is_some() || session.status != "connected" {
                continue;
            }
            // Asked where the session's folder is: here, or on its joined computer.
            let ci = match self.remote_host(&session) {
                None => crate::triggers::ci(std::path::Path::new(&session.workspace)).await,
                Some(host) => self
                    .hosts
                    .call(
                        &host,
                        "folder",
                        serde_json::json!({"op": "ci", "folder": session.workspace, "params": {}}),
                    )
                    .await
                    .map(|ended| {
                        (!ended.is_null()).then(|| crate::triggers::Ended {
                            seen: ended["seen"].as_str().unwrap_or_default().to_owned(),
                            failed: ended["failed"] == true,
                            report: ended["report"].as_str().unwrap_or_default().to_owned(),
                        })
                    }),
            };
            let ended = match ci {
                Ok(Some(ended)) if trigger.last_seen.as_ref() != Some(&ended.seen) => ended,
                Ok(_) => continue,
                Err(error) => {
                    let error = format!("{error:#}");
                    if trigger.last_error.as_ref() != Some(&error) {
                        self.store
                            .trigger_saw(&trigger.id, None, None, Some(error))
                            .await?;
                    }
                    continue;
                }
            };
            if trigger.failures_only && !ended.failed {
                self.store
                    .trigger_saw(&trigger.id, Some(ended.seen), None, None)
                    .await?;
                continue;
            }
            // What ZeroLux tells the session, as how a background command ended: into the turn
            // in progress or as a turn of its own, never through its person's queue.
            let text = if trigger.prompt.trim().is_empty() {
                format!("[ZeroLux] {}", ended.report)
            } else {
                format!("[ZeroLux] {}\n\n{}", ended.report, trigger.prompt.trim())
            };
            let sent = self
                .input(
                    &owner,
                    &session.id,
                    &text,
                    crate::model::InputMode::Steer,
                    &[],
                )
                .await;
            // Never sent twice: input whose delivery is uncertain is not tried again.
            let error = sent.err().map(|error| format!("{error:#}"));
            let told = error.is_none().then(crate::store::now_ms);
            self.store
                .trigger_saw(&trigger.id, Some(ended.seen), told, error)
                .await?;
        }
        Ok(())
    }

    /// What a session is producing right now.
    /// What a session used, as it last said: a kernel that started again may have no process
    /// of it to say so.
    pub(crate) fn last_used(&self, id: &str) -> Option<crate::live::Usage> {
        serde_json::from_value(self.used.of(id)?["usage"].take()).ok()
    }

    pub fn live_state(&self, id: &str) -> crate::live::State {
        self.live.state(id)
    }

    /// Each change of the workspace, as it happens: what in the kernel follows it subscribes.
    pub fn changes(&self) -> broadcast::Receiver<()> {
        self.wake.subscribe()
    }

    pub fn changed(&self) {
        // The in-process adapters first, directly: a publisher stuck on LiveKit must not
        // delay them. Then the publisher, for the clients outside.
        let _ = self.wake.send(());
        self.hosts.wake_all();
        self.changed.notify_one();
    }

    pub fn client_token(&self, actor_id: &str) -> Result<ClientToken> {
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        self.livekit.client_token(actor_id)
    }

    /// After a sign-out or a revocation: the person's devices reconnect only if still signed in.
    pub async fn disconnect_clients(&self, actor_id: &str) -> Result<()> {
        self.livekit.disconnect_clients(actor_id).await
    }

    pub async fn discover(&self) -> Result<Value> {
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        Ok(serde_json::to_value(sessions::discover_sessions().await)?)
    }

    /// The harnesses' own sessions in the workspace's project folder that are not in the
    /// workspace yet, running or saved, read where the harnesses keep them.
    pub async fn native_sessions(&self) -> Result<sessions::Discovery> {
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        let Some(project) = self.store.project_folder().await? else {
            return Ok(sessions::Discovery::default());
        };
        let linked = self.store.linked_native().await?;
        let places = project_places(&project).await;
        let mut found = sessions::discover_sessions().await;
        found.sessions.retain(|session| {
            in_project(&session.workspace, &places)
                && !linked.contains(&(
                    session.harness.id().to_owned(),
                    session.native_session_id.clone(),
                ))
        });
        Ok(found)
    }

    /// What a native session of the workspace's project says, read without opening it.
    pub async fn native_record(&self, id: &str, op: &str, params: &Value) -> Result<Value> {
        let project = self.store.project_folder().await?.ok_or(Error::NotFound)?;
        let (target, _) = sessions::resolve_any(id)
            .await
            .map_err(|_| Error::NotFound)?;
        ensure!(
            in_project(&target.workspace, &project_places(&project).await),
            Error::NotFound
        );
        let record = crate::host_ops::RecordRef {
            id: id.to_owned(),
            harness: target.harness.id().to_owned(),
            native_session_id: target.native_session_id,
            native_locator_json: target.native_locator.to_string(),
            workspace: target.workspace,
        };
        crate::host_ops::record(op, &record, params).await
    }

    /// A session's message as one who reads the session refers to it: the words of its record
    /// at `at`, the person's or the agent's, with who wrote them, when, and the session's title.
    pub async fn session_message(&self, who: &ChatIdentity, id: &str, at: u64) -> Result<Value> {
        let row = self.store.observed_session(who, id).await?;
        let record = crate::host_ops::RecordRef::of(&row);
        let params = serde_json::json!({ "at": at });
        let read = match row.host_id.as_deref() {
            host if host == self.store.host() => {
                crate::host_ops::record("events_at", &record, &params).await?
            }
            Some(host) => {
                self.hosts
                    .call(
                        host,
                        "record",
                        serde_json::json!({"op": "events_at", "record": record, "params": params}),
                    )
                    .await?
            }
            None => bail!(Error::NotFound),
        };
        let said: Vec<&Value> = read["events"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|event| matches!(event["type"].as_str(), Some("input" | "text")))
            .collect();
        let first = said.first().ok_or(Error::NotFound)?;
        let text: Vec<&str> = said
            .iter()
            .filter_map(|event| event["text"].as_str())
            .collect();
        // The person's own input, or the agent's words; an envelope from a chat is the chat's.
        let author = match first["type"].as_str() {
            Some("input") if first["chat"].is_null() => Some(row.owner_id.clone()),
            Some("input") => None,
            _ => Some(row.actor_id.clone().unwrap_or(row.owner_id.clone())),
        };
        let created_at = first["time"]
            .as_str()
            .and_then(|time| chrono::DateTime::parse_from_rfc3339(time).ok())
            .map(|time| time.timestamp_millis());
        Ok(
            serde_json::json!({"session_id": id, "at": at, "title": row.title, "author_id": author,
            "text": text.join("\n\n"), "created_at": created_at}),
        )
    }

    /// A discovered session in ZeroLux: a running one is linked as it is; a saved one is
    /// opened again under ZeroLux, with its own history and folder. No input is sent.
    pub async fn attach(
        &self,
        who: &ChatIdentity,
        discovered_session_id: &str,
        name: &str,
        actor_id: Option<String>,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        if discovered_session_id.len() != 64
            || !discovered_session_id
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit())
        {
            return Err(Error::Invalid("Invalid discovered session ID".into()).into());
        }
        let (target, running) = sessions::resolve_any(discovered_session_id).await?;
        if running {
            return self.link(who, target, name, actor_id, false).await;
        }
        self.store
            .check_hire(who, target.harness, actor_id.as_deref(), name)
            .await?;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        match target.harness {
            Harness::Codex => {
                let endpoint = sessions::ensure_codex_daemon().await?;
                let driver = CodexDriver::resume(
                    &endpoint,
                    &target.native_session_id,
                    &target.workspace,
                    || async { Ok(true) },
                )
                .await?;
                let target = sessions::NativeSessionTarget {
                    native_locator: serde_json::json!({"endpoint": endpoint}),
                    ..target
                };
                self.bind(
                    who,
                    target,
                    name,
                    actor_id,
                    false,
                    Some(NativeDriver::Codex(Box::new(driver))),
                )
                .await
            }
            Harness::Pi => {
                let file = target.native_locator["session_file"]
                    .as_str()
                    .context("The saved pi session has no file")?;
                let host = self
                    .pi_runners
                    .open(
                        &target.native_session_id,
                        &target.workspace,
                        file,
                        &crate::homes::Homes::own(),
                    )
                    .await?;
                let result = async {
                    let opened = host.target().await?;
                    self.link(who, opened, name, actor_id, false).await
                }
                .await;
                if result.is_err() {
                    host.discard_unstarted().await;
                }
                result
            }
            Harness::ClaudeCode => {
                ensure!(
                    target.native_locator["wsl"].is_null(),
                    Error::Invalid(
                        "This Claude Code session runs in WSL; open it in Claude Desktop".into()
                    )
                );
                self.open_claude(who, target, name, actor_id, &crate::homes::Homes::own())
                    .await
            }
        }
    }

    async fn link(
        &self,
        who: &ChatIdentity,
        mut target: sessions::NativeSessionTarget,
        name: &str,
        actor_id: Option<String>,
        resume: bool,
    ) -> Result<(Option<Actor>, ChatSession)> {
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        // Verify native identity before creating a link. No prompt is submitted.
        let driver = match target.harness {
            Harness::Codex => {
                let endpoint = target.native_locator["endpoint"]
                    .as_str()
                    .context("The Codex discovery target has no endpoint")?;
                // A first hire joins a live thread only; a relink continues the session
                // ZeroLux held, loading it again under the same identity if the runtime lost it.
                let driver = if resume {
                    let store = self.store.clone();
                    let wanted_for = target.native_session_id.clone();
                    CodexDriver::resume(
                        endpoint,
                        &target.native_session_id,
                        &target.workspace,
                        || async move { Ok(store.relink_wanted("codex", &wanted_for).await?) },
                    )
                    .await?
                } else {
                    CodexDriver::attach(endpoint, &target.native_session_id).await?
                };
                Some(NativeDriver::Codex(Box::new(driver)))
            }
            Harness::ClaudeCode => {
                let driver = crate::claude::ClaudeSession::attach(
                    &target.native_session_id,
                    &target.workspace,
                )
                .await?;
                target.native_locator["pid"] = serde_json::json!(driver.pid());
                target.native_locator["socket"] =
                    serde_json::json!(format!("/tmp/cc-socks/{}.sock", driver.pid()));
                Some(NativeDriver::Claude(driver))
            }
            Harness::Pi => None,
        };
        self.bind(who, target, name, actor_id, resume, driver).await
    }

    /// Issues the link for a verified native session and pairs it: a native driver already
    /// attached, or pi's own extension.
    async fn bind(
        &self,
        who: &ChatIdentity,
        target: sessions::NativeSessionTarget,
        name: &str,
        actor_id: Option<String>,
        resume: bool,
        driver: Option<NativeDriver>,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let issued = match self
            .store
            .hire_chat_session(
                who,
                HireChatSession {
                    name: name.into(),
                    actor_id,
                    harness: target.harness,
                    native_session_id: target.native_session_id.clone(),
                    title: target.title.clone(),
                    workspace: target.workspace.clone(),
                    native_locator: target.native_locator.clone(),
                    resume,
                },
            )
            .await
        {
            Ok(issued) => issued,
            Err(Error::StoppedByOwner) => {
                return Err(StoppedByOwner(Error::StoppedByOwner.into()).into());
            }
            Err(error) => return Err(error.into()),
        };
        self.changed();
        self.live.forget(&issued.session.id);
        let paired = async {
            let Some(driver) = driver else {
                return self
                    .connect_pi(&target, &issued.session, issued.token, resume)
                    .await;
            };
            if let NativeDriver::Codex(codex) = &driver {
                let locator = self
                    .store
                    .chat_session_locator(who, &issued.session.id)
                    .await?;
                codex
                    .settings_control()
                    .restore_ways(&locator["harness"]["ways"])
                    .await;
            }
            self.connect_native(driver, &issued.session, issued.token)
                .await
        }
        .await;
        if let Err(error) = paired {
            let error = if target.harness == Harness::Pi {
                crate::pi_runner::PiFailure::StartUnconfirmed.context(error)
            } else {
                error
            };
            // Why, as it is: the session waits for its person with the reason in view.
            let note = format!("{error:#}");
            // Pairing may have reached the external extension even if its ACK
            // was lost. Revoke the issued token; never retry native handoff.
            if self
                .store
                .fail_chat_link(who, &issued.session.id, &note)
                .await?
            {
                // The owner pressed Stop while pairing was pending: their decision stands.
                return Err(StoppedByOwner(error).into());
            }
            self.changed();
            return Err(error);
        }
        // What it runs with, confirmed by its harness, for a later relaunch. Without waiting
        // for its settings' turn: whoever changes them may be the one starting it.
        let linked = self.store.chat_session(who, &issued.session.id).await?;
        let _ = self.observe_session_settings(who, &linked).await;
        // As it is now: the owner may have stopped it while it was pairing.
        let session = self.store.chat_session(who, &issued.session.id).await?;
        Ok((issued.actor, session))
    }

    /// A new Codex session in a folder, as a new agent or another session of an existing one.
    /// Everything is checked before the one `thread/start`; no prompt is submitted. A thread
    /// Codex created but ZeroLux could not link is reported by ID, never discarded or started
    /// again: it is live in Codex and can be hired from discovery. An unanswered start is
    /// reported as uncertain.
    pub async fn create_codex(
        &self,
        who: &ChatIdentity,
        input: CreateCodexSession,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        self.store
            .check_hire(who, Harness::Codex, input.actor_id.as_deref(), &input.name)
            .await?;
        let workspace = self
            .session_dir(&input.workspace, input.worktree.as_deref())
            .await?;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        let chosen = self
            .launch_choices(
                who,
                input.actor_id.as_deref(),
                "codex",
                AgentSettings {
                    model: input.model,
                    effort: input.effort,
                    approval_policy: serde_json::to_value(input.approval_policy)?
                        .as_str()
                        .map(str::to_owned),
                    sandbox: serde_json::to_value(input.sandbox)?
                        .as_str()
                        .map(str::to_owned),
                    ..AgentSettings::default()
                },
            )
            .await?;
        let initial = AgentSettings {
            model: chosen.model,
            effort: chosen.effort,
            ..AgentSettings::default()
        };
        let policy = serde_json::from_value(serde_json::json!(chosen.approval_policy))?;
        let sandbox = serde_json::from_value(serde_json::json!(chosen.sandbox))?;
        // With the person's own Codex: the computer's for its person, a guest's own otherwise.
        let homes = self.store.homes(who).await?;
        let endpoint = sessions::ensure_codex_daemon_in(&homes).await?;
        // Hired as an agent, named or chosen; a nameless session is the person's own.
        let agent = input.actor_id.is_some() || !input.name.trim().is_empty();
        let driver =
            CodexDriver::start(&endpoint, &workspace, policy, sandbox, &initial, agent).await?;
        let thread_id = driver.thread_id().to_owned();
        let mut native_locator = serde_json::json!({"endpoint": endpoint});
        homes.record(&mut native_locator);
        let target = sessions::NativeSessionTarget {
            harness: Harness::Codex,
            native_session_id: thread_id.clone(),
            title: "Codex".into(),
            workspace,
            native_locator,
        };
        let (actor, session) = self
            .bind(
                who,
                target,
                &input.name,
                input.actor_id,
                false,
                Some(NativeDriver::Codex(Box::new(driver))),
            )
            .await
            .context(CodexStartFailure::Unlinked { thread_id })?;
        Ok((actor, session))
    }

    pub async fn create_pi(
        &self,
        who: &ChatIdentity,
        input: crate::model::CreatePiSession,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        self.store
            .check_hire(who, Harness::Pi, input.actor_id.as_deref(), &input.name)
            .await?;
        let workspace = self
            .session_dir(&input.workspace, input.worktree.as_deref())
            .await?;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        let initial = self
            .launch_choices(
                who,
                input.actor_id.as_deref(),
                "pi",
                AgentSettings {
                    model: input.model,
                    effort: input.effort,
                    ..AgentSettings::default()
                },
            )
            .await?;
        let homes = self.store.homes(who).await?;
        let host = self
            .pi_runners
            .create(&workspace, &initial, &homes)
            .await
            .context(PiStartFailure::Uncertain)?;
        let native_session_id = host.native_id().to_owned();
        let result = async {
            let mut target = host.target().await?;
            homes.record(&mut target.native_locator);
            self.link(who, target, &input.name, input.actor_id, false)
                .await
        }
        .await;
        // A failed response is not permission to start another identity or kill native work.
        if result.is_err() {
            host.discard_unstarted().await;
        }
        result.context(PiStartFailure::Unlinked { native_session_id })
    }

    /// The owner's Resume of a stopped session, or of one whose link was lost, through its
    /// harness: the same native session, continued.
    pub async fn resume(
        &self,
        who: &ChatIdentity,
        id: &str,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let session = self.store.chat_session(who, id).await?;
        if session.resting {
            return Ok((None, self.awake(&session).await?));
        }
        if let Some(host) = self.remote_host(&session) {
            ensure!(
                session.stopped_at.is_some() || session.status == "attention",
                "Stop the running session before resuming it"
            );
            return self.continue_on(&host, &session, false).await;
        }
        match session.harness.as_str() {
            "codex" => self.resume_codex(who, session).await,
            "pi" => self.resume_pi(who, id).await,
            _ => self.resume_claude(who, id).await,
        }
    }

    async fn resume_codex(
        &self,
        who: &ChatIdentity,
        session: ChatSession,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        ensure!(
            session.stopped_at.is_some() || session.status == "attention",
            "Stop the running session before resuming it"
        );
        self.continue_codex(who, session).await
    }

    async fn continue_codex(
        &self,
        who: &ChatIdentity,
        session: ChatSession,
    ) -> Result<(Option<Actor>, ChatSession)> {
        self.store
            .check_hire(who, Harness::Codex, session.actor_id.as_deref(), "")
            .await?;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        let homes = crate::homes::Homes::of_locator(
            &self.store.chat_session_locator(who, &session.id).await?,
        );
        let endpoint = sessions::ensure_codex_daemon_in(&homes).await?;
        if let Some(previous) = self.agents.lock().await.remove(&session.id) {
            previous.release().await;
        }
        let driver = CodexDriver::resume(
            &endpoint,
            &session.native_session_id,
            &session.workspace,
            || async { Ok(true) },
        )
        .await?;
        let mut native_locator = serde_json::json!({"endpoint": endpoint});
        homes.record(&mut native_locator);
        let target = sessions::NativeSessionTarget {
            harness: Harness::Codex,
            native_session_id: session.native_session_id.clone(),
            title: session.title.clone(),
            workspace: session.workspace.clone(),
            native_locator,
        };
        let reconnect = session.stopped_at.is_none();
        self.bind(
            who,
            target,
            "",
            session.actor_id,
            reconnect,
            Some(NativeDriver::Codex(Box::new(driver))),
        )
        .await
    }

    pub async fn resume_pi(
        &self,
        who: &ChatIdentity,
        id: &str,
    ) -> Result<(Option<Actor>, ChatSession)> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let session = self.store.chat_session(who, id).await?;
        ensure!(session.harness == "pi", "This is not a pi session");
        ensure!(
            session.stopped_at.is_some() || session.status == "attention",
            "Stop the running session before resuming it"
        );
        self.continue_pi(who, &session).await
    }

    async fn continue_pi(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
    ) -> Result<(Option<Actor>, ChatSession)> {
        let id = session.id.as_str();
        self.store
            .check_hire(who, Harness::Pi, session.actor_id.as_deref(), "")
            .await?;
        let live = sessions::resolve_linked("pi", &session.native_session_id).await;
        let target = match self.pi_target(who, session, live).await {
            Ok(target) => target,
            Err(error) => {
                let why = format!("{error:#}");
                if session.stopped_at.is_some() {
                    self.store.note_chat_stop(who, id, &why).await?;
                } else {
                    self.store.fail_chat_link(who, id, &why).await?;
                }
                self.changed();
                return Err(error);
            }
        };
        let reconnect = session.stopped_at.is_none();
        if let Some(previous) = self.agents.lock().await.remove(id) {
            previous.release().await;
        }
        // Explicit Resume after an owner's Stop transfers only never-attempted deliveries.
        self.bind(who, target, "", session.actor_id.clone(), reconnect, None)
            .await
    }

    /// Cooperative handover: native pi closes its idle terminal. Ordinary recovery owns
    /// the later launch and still requires proof of native death; this request starts none.
    pub async fn takeover_pi(&self, who: &ChatIdentity, id: &str) -> Result<ChatSession> {
        if !who.is_person() {
            return Err(Error::Forbidden.into());
        }
        let session = self.store.chat_session(who, id).await?;
        if session.harness != "pi" || session.stopped_at.is_some() {
            return Err(
                Error::Invalid("Takeover requires a live terminal pi session".into()).into(),
            );
        }
        self.store
            .check_hire(who, Harness::Pi, session.actor_id.as_deref(), "")
            .await?;
        let live = sessions::resolve_linked("pi", &session.native_session_id)
            .await
            .context("The terminal pi is unavailable")?;
        let target = self.pi_target(who, &session, Some(live)).await?;
        let path = target.native_locator["descriptor"]
            .as_str()
            .context("Missing native pi control")?;
        let record = sessions::descriptor(std::path::Path::new(path)).await?;
        ensure!(
            record.native_session_id == session.native_session_id
                && record.workspace.same_as(&session.workspace),
            "Native pi control changed"
        );
        let state = sessions::control(&record, serde_json::json!({"method":"describe"})).await?;
        ensure!(
            state["instance_id"] == record.instance_id && state["takeover"] == 1,
            "Update pi's ZeroLux extension to take over its terminal"
        );
        let workspace = self.store.workspace_info().await?;
        let mut request = serde_json::json!({"method":"takeover", "check":true,
            "session_id":id, "workspace_id":workspace.id,
            "native_session_id":session.native_session_id, "workspace":session.workspace,
            "session_file":target.native_locator["session_file"]});
        if sessions::control(&record, request.clone()).await?["accepted"] != true {
            return Err(Error::Invalid(
                "Finish pi's work, queue, drafts and dialogs in its terminal first".into(),
            )
            .into());
        }
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        // Durable recovery intent precedes shutdown. Owner Stop wins this write and the
        // extension's final authenticated inbox check. No token or input is replayed.
        self.store
            .set_chat_session_status(
                who,
                id,
                ChatSessionStatus {
                    status: "attention".into(),
                    reason: Some("Taking over: waiting for pi to exit in its terminal.".into()),
                },
            )
            .await?;
        self.changed();
        request["check"] = serde_json::json!(false);
        let outcome = sessions::control(&record, request)
            .await
            .context("pi did not confirm the takeover; check the session before trying again")?;
        if outcome["accepted"] != true {
            return Err(Error::Invalid("pi did not confirm the takeover".into()).into());
        }
        self.store.chat_session(who, id).await.map_err(Into::into)
    }

    async fn pi_target(
        &self,
        who: &ChatIdentity,
        session: &ChatSession,
        live: Option<sessions::NativeSessionTarget>,
    ) -> Result<sessions::NativeSessionTarget> {
        let saved = self.store.chat_session_locator(who, &session.id).await?;
        // The pi that runs it now, as it is; else it is started again on its saved file.
        let mut target = if let Some(target) = live {
            target
        } else {
            let mut locator = saved.clone();
            locator["cold"] = serde_json::json!(true);
            sessions::NativeSessionTarget {
                harness: Harness::Pi,
                native_session_id: session.native_session_id.clone(),
                title: session.title.clone(),
                workspace: session.workspace.clone(),
                native_locator: locator,
            }
        };
        // Still with the person's own pi.
        crate::homes::Homes::of_locator(&saved).record(&mut target.native_locator);
        Ok(target)
    }

    /// Reconnects entrusted sessions after kernel/link loss, resuming saved native contexts
    /// when their processes ended. Tokens are reissued; no startup prompt or attempted input
    /// is resent. Sessions explicitly stopped by their owner remain stopped.
    pub async fn reconnect(&self) -> Result<()> {
        self.relink(false).await
    }

    /// The periodic relink: a session whose relinks keep failing waits longer each time.
    pub async fn reconnect_due(&self) -> Result<()> {
        self.relink(true).await
    }

    async fn relink(&self, backoff: bool) -> Result<()> {
        // A Claude Code under ZeroLux that its person opened again by hand: looked for every
        // while, not at every pass, as it asks Claude Code for what it runs.
        let due = {
            let mut checked = self.reopened_checked.lock().expect("reopened check");
            let due = checked.is_none_or(|at| at.elapsed() >= REOPENED_EVERY);
            if due {
                *checked = Some(std::time::Instant::now());
            }
            due
        };
        if due && let Err(error) = self.let_reopened_go().await {
            tracing::warn!(
                error = format!("{error:#}"),
                "Sessions opened again by hand were not looked for"
            );
        }
        // A pi whose integration restarted (reloaded for an update, or crashed) no longer
        // has the control its link went through: the link is lost, though nobody said so.
        for session in self.store.all_sessions().await?.into_iter().filter(|s| {
            s.attached() && s.harness == "pi" && s.host_id.as_deref() == self.store.host()
        }) {
            let owner = ChatIdentity::person(&session.owner_id);
            let locator = self.store.chat_session_locator(&owner, &session.id).await?;
            let lost = match locator["descriptor"].as_str().map(std::path::Path::new) {
                Some(path) if !path.exists() => {
                    Some("pi restarted its ZeroLux integration; linking it again")
                }
                // A pi that ended without a word, as one that was killed or whose computer
                // lost power, left its descriptor behind: its process is no longer there.
                Some(path) => sessions::descriptor(path)
                    .await
                    .ok()
                    .and_then(|record| record.pid)
                    .and_then(|pid| u32::try_from(pid).ok())
                    .filter(|pid| !crate::platform::alive(*pid))
                    .map(|_| "pi ended; starting it again"),
                None => None,
            };
            if let Some(reason) = lost {
                self.store
                    .set_chat_session_status(
                        &owner,
                        &session.id,
                        ChatSessionStatus {
                            status: "attention".into(),
                            reason: Some(reason.into()),
                        },
                    )
                    .await?;
                self.changed();
            }
        }
        let linked = self.store.all_sessions().await?;
        // This host's sessions only: their native processes are here.
        for session in linked.into_iter().filter(|s| {
            s.stopped_at.is_none()
                && s.status == "attention"
                && s.host_id.as_deref() == self.store.host()
        }) {
            // The kernel acts for the person whose session it is.
            let owner = ChatIdentity::person(&session.owner_id);
            // A notice on a live link is for the owner: relinking would replace the link
            // and erase it. Only a lost link is relinked, and a failing one less often; never
            // one its person turned off, unless what they wrote to it since waits in its queue
            // (their writing is their asking it to go on, and its first try may have failed).
            if self.link_alive(&owner, &session).await
                || (backoff && !self.retry_due(&session.id))
                || (self.turned_off(&owner, &session).await
                    && !self.store.has_queue(&session.id).await.unwrap_or(false))
            {
                continue;
            }
            match self.found_at_rest(&owner, &session).await {
                Ok(true) => {
                    self.retried(&session.id, true);
                    continue;
                }
                Ok(false) => {}
                Err(error) => tracing::debug!(
                    session_id = session.id,
                    error = format!("{error:#}"),
                    "Whether a session is at rest is not known"
                ),
            }
            if let Some(mode) = self.owned_mode(&owner, &session.id).await? {
                // One its person opened again by hand meanwhile goes on where it is open: its
                // runner is not started beside that Claude Code.
                match self
                    .back_in_terminal(&owner, &session, owned::REOPENED_PATIENCE)
                    .await
                {
                    Ok(true) => {
                        self.retried(&session.id, true);
                        continue;
                    }
                    Ok(false) => {}
                    Err(error) => tracing::warn!(
                        session_id = session.id,
                        error = format!("{error:#}"),
                        "Whether its Claude Code was opened again by hand is not known"
                    ),
                }
                // A settings change may already be awaiting this same native update.
                // Its cold recovery owns the session until it has rebound the new helper.
                let gate = self.settings_gate(&session.id).await;
                let Ok(_guard) = gate.try_lock() else {
                    continue;
                };
                match self.reconnect_owned(&owner, &session, mode).await {
                    Ok(()) => self.retried(&session.id, true),
                    Err(error) => {
                        self.retried(&session.id, false);
                        self.owned_attention(&owner, &session.id, &error).await;
                        tracing::warn!(
                            session_id = session.id,
                            error = format!("{error:#}"),
                            "Owned runner was not rebound"
                        );
                    }
                }
                continue;
            }
            // A Claude Code in a terminal that what its person wrote is taking under ZeroLux
            // right now is left to that.
            let taking = match session.harness.as_str() {
                "claude-code" => Some(self.settings_gate(&session.id).await),
                _ => None,
            };
            let _taking = match &taking {
                Some(gate) => {
                    let Ok(guard) = gate.try_lock() else {
                        continue;
                    };
                    Some(guard)
                }
                None => None,
            };
            let target = match sessions::resolve_linked(
                &session.harness,
                &session.native_session_id,
            )
            .await
            {
                target if session.harness == "pi" => {
                    match self.pi_target(&owner, &session, target).await {
                        Ok(target) => target,
                        Err(error) => {
                            self.retried(&session.id, false);
                            tracing::warn!(session_id=session.id, error=%error, "pi's saved session is unavailable");
                            continue;
                        }
                    }
                }
                Some(target) => target,
                None if session.harness == "claude-code" => {
                    let restored = self.restore_claude_terminal(&owner, &session).await;
                    self.retried(&session.id, restored.is_ok());
                    if let Err(error) = restored {
                        tracing::warn!(
                            session_id = session.id,
                            error = format!("{error:#}"),
                            "Entrusted Claude terminal could not be resumed"
                        );
                    }
                    continue;
                }
                // Codex keeps its threads: one the runtime no longer holds is still this
                // session, continued through Codex's own daemon.
                None if session.harness == "codex" => {
                    let homes = match self.store.chat_session_locator(&owner, &session.id).await {
                        Ok(locator) => crate::homes::Homes::of_locator(&locator),
                        Err(_) => continue,
                    };
                    let endpoint = match sessions::ensure_codex_daemon_in(&homes).await {
                        Ok(endpoint) => endpoint,
                        Err(error) => {
                            self.retried(&session.id, false);
                            tracing::warn!(
                                session_id = session.id,
                                error = format!("{error:#}"),
                                "Codex daemon unavailable; the session waits"
                            );
                            continue;
                        }
                    };
                    let mut native_locator = serde_json::json!({"endpoint": endpoint});
                    homes.record(&mut native_locator);
                    sessions::NativeSessionTarget {
                        harness: Harness::Codex,
                        native_session_id: session.native_session_id.clone(),
                        title: session.title.clone(),
                        workspace: session.workspace.clone(),
                        native_locator,
                    }
                }
                None => continue,
            };
            if let Some(lost) = self.agents.lock().await.remove(&session.id) {
                lost.release().await;
            }
            match self
                .link(&owner, target, "", session.actor_id.clone(), true)
                .await
            {
                // The owner stopped the relinking session while it was pairing: torn down.
                Ok((_, relinked)) if relinked.stopped_at.is_some() => {
                    self.retried(&session.id, true);
                    let _ = self.stop_session(&relinked.id).await;
                }
                Ok(_) => self.retried(&session.id, true),
                Err(error) => {
                    // An empty Codex session goes on in a new thread, as it was.
                    if session.harness == "codex"
                        && error.downcast_ref::<crate::codex::Rejected>().is_some()
                    {
                        match self.restart_unstarted_codex(&owner, &session).await {
                            Ok(true) => {
                                self.retried(&session.id, true);
                                continue;
                            }
                            Ok(false) => {}
                            Err(restart) => tracing::warn!(
                                session_id = session.id,
                                error = format!("{restart:#}"),
                                "Empty Codex session was not started again"
                            ),
                        }
                    }
                    self.retried(&session.id, false);
                    if error.downcast_ref::<StoppedByOwner>().is_some() {
                        tracing::info!(
                            session_id = session.id,
                            "Relink abandoned: the owner stopped the session"
                        );
                        continue;
                    }
                    tracing::warn!(
                        session_id = session.id,
                        error = format!("{error:#}"),
                        "Session was not relinked; retrying"
                    );
                    // A busy or restarting harness is not a reason to lose the agent: the
                    // session waits for attention and the next pass tries again.
                    self.store
                        .fail_chat_link(
                            &owner,
                            &session.id,
                            &format!("The link could not be restored ({error:#}); retrying."),
                        )
                        .await?;
                    self.changed();
                }
            }
        }
        Ok(())
    }

    /// A Codex session that never had a message, whose thread Codex cannot resume: it holds
    /// nothing, so the session goes on in a new thread, in the same folder and with the same
    /// model, effort, approvals and sandbox. False when the thread has had a message.
    async fn restart_unstarted_codex(
        &self,
        owner: &ChatIdentity,
        session: &ChatSession,
    ) -> Result<bool> {
        let locator = self.store.chat_session_locator(owner, &session.id).await?;
        let homes = crate::homes::Homes::of_locator(&locator);
        let endpoint = sessions::ensure_codex_daemon_in(&homes).await?;
        let Some(thread) = CodexDriver::unstarted(&endpoint, &session.native_session_id).await?
        else {
            return Ok(false);
        };
        ensure!(
            self.store
                .relink_wanted("codex", &session.native_session_id)
                .await?,
            "The session was stopped before it was started again"
        );
        // As last recorded; model and effort as Codex keeps them, if not recorded.
        let settings = &locator["settings"];
        let text = |key: &str| settings[key].as_str().map(str::to_owned);
        let initial = AgentSettings {
            model: text("model").or_else(|| thread["model"].as_str().map(str::to_owned)),
            effort: text("effort")
                .or_else(|| thread["reasoningEffort"].as_str().map(str::to_owned)),
            ..AgentSettings::default()
        };
        let policy = serde_json::from_value(settings["approval_policy"].clone()).unwrap_or(None);
        let sandbox = serde_json::from_value(settings["sandbox"].clone()).unwrap_or(None);
        let driver = CodexDriver::start(
            &endpoint,
            &session.workspace,
            policy,
            sandbox,
            &initial,
            session.actor_id.is_some(),
        )
        .await?;
        let thread_id = driver.thread_id().to_owned();
        self.store
            .replace_native_session(owner, &session.id, &session.native_session_id, &thread_id)
            .await?;
        tracing::info!(
            session_id = session.id,
            previous = session.native_session_id,
            thread_id,
            "Empty Codex session continues in a new thread"
        );
        let mut native_locator = serde_json::json!({"endpoint": endpoint});
        homes.record(&mut native_locator);
        let target = sessions::NativeSessionTarget {
            harness: Harness::Codex,
            native_session_id: thread_id,
            title: session.title.clone(),
            workspace: session.workspace.clone(),
            native_locator,
        };
        self.bind(
            owner,
            target,
            "",
            session.actor_id.clone(),
            true,
            Some(NativeDriver::Codex(Box::new(driver))),
        )
        .await?;
        Ok(true)
    }

    /// Whether the session's link is still up: its kernel-side adapter runs and a managed
    /// Claude runner or pi extension still holds the binding. A live process alone is not
    /// a working link; a notice on an actually bound link remains for the owner.
    async fn link_alive(&self, owner: &ChatIdentity, session: &ChatSession) -> bool {
        let running = self
            .agents
            .lock()
            .await
            .get(&session.id)
            .is_some_and(|agent| !agent.task.is_finished());
        if !running {
            return false;
        }
        match self.owned_mode(owner, &session.id).await {
            Ok(Some(mode)) => {
                return self
                    .runners
                    .find(&session.native_session_id, &session.workspace, mode)
                    .await
                    .is_ok_and(|link| link.is_some_and(|link| link.bound));
            }
            Err(_) => return false,
            Ok(None) => {}
        }
        if session.harness != "pi" {
            return running;
        }
        self.pi_described(owner, session)
            .await
            .is_some_and(|actual| {
                actual["links"]
                    .as_array()
                    .is_some_and(|links| links.iter().any(|link| link == session.id.as_str()))
            })
    }

    /// Its person turned ZeroLux off in the pi itself: only they link it again.
    async fn turned_off(&self, owner: &ChatIdentity, session: &ChatSession) -> bool {
        session.harness == "pi"
            && self
                .pi_described(owner, session)
                .await
                .is_some_and(|actual| {
                    actual["off"] == true
                        && actual["native_session_id"] == session.native_session_id.as_str()
                })
    }

    /// What the live pi of a session's link says of itself, when it answers.
    async fn pi_described(
        &self,
        owner: &ChatIdentity,
        session: &ChatSession,
    ) -> Option<serde_json::Value> {
        let locator = self
            .store
            .chat_session_locator(owner, &session.id)
            .await
            .ok()?;
        let path = locator["descriptor"].as_str()?;
        let record = sessions::descriptor(std::path::Path::new(path))
            .await
            .ok()?;
        sessions::control(&record, serde_json::json!({"method":"describe"}))
            .await
            .ok()
    }

    /// A failing relink is retried after 2 s, then less and less often, up to 5 minutes: a relink
    /// tried as soon as a link is lost may find its native process still ending.
    fn retry_due(&self, id: &str) -> bool {
        self.retries
            .lock()
            .unwrap()
            .get(id)
            .is_none_or(|(_, next)| std::time::Instant::now() >= *next)
    }

    fn retried(&self, id: &str, succeeded: bool) {
        let mut retries = self.retries.lock().unwrap();
        if succeeded {
            retries.remove(id);
            return;
        }
        let failures = retries.get(id).map_or(0, |(failures, _)| *failures) + 1;
        let wait = Duration::from_secs(2u64.pow(failures.min(9))).min(Duration::from_secs(300));
        retries.insert(id.to_owned(), (failures, std::time::Instant::now() + wait));
    }

    /// Called only after discovery verified the target and the owner hired it.
    /// The driver receives its token privately and cannot read its inbox until
    /// the LiveKit subscription has produced the first invalidation.
    pub async fn connect_codex(
        &self,
        driver: CodexDriver,
        session: &ChatSession,
        token: String,
    ) -> Result<()> {
        self.connect_native(NativeDriver::Codex(Box::new(driver)), session, token)
            .await
    }

    async fn connect_native(
        &self,
        driver: NativeDriver,
        session: &ChatSession,
        token: String,
    ) -> Result<()> {
        let mut agents = self.agents.lock().await;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        match &driver {
            NativeDriver::Codex(driver) => {
                ensure!(
                    session.harness == "codex" && driver.thread_id() == session.native_session_id,
                    "The native driver does not match the hired session"
                );
                let native_cwd = driver.settings()["cwd"]
                    .as_str()
                    .context("Codex did not report its workspace")?;
                ensure!(
                    native_cwd.same_as(&session.workspace),
                    "The Codex workspace changed before pairing"
                );
            }
            NativeDriver::Claude(driver) => {
                ensure!(
                    session.harness == "claude-code"
                        && driver.session_id() == session.native_session_id,
                    "The native driver does not match the hired session"
                );
            }
        }
        ensure!(
            !agents.contains_key(&session.id),
            "This session already has a native driver"
        );
        let identity = self.store.chat_identity(Some(&token)).await?;
        ensure!(
            identity.session_id.as_deref() == Some(&session.id)
                && identity.actor_id == session.actor_id,
            "The adapter token does not match the hired session"
        );
        let settings = match &driver {
            NativeDriver::Codex(driver) => Some(driver.settings_control()),
            NativeDriver::Claude(_) => None,
        };
        let (stopper, mut stop) = watch::channel(false);
        let (invalidate, mut invalidations) = mpsc::channel(1);
        // In-process: woken from the outbox directly. The first signal says "ready", like a
        // joined subscription would; a lagged receiver just re-reads its inbox.
        let mut woken = self.wake.subscribe();
        let mut stopping = stop.clone();
        let subscriber = tokio::spawn(async move {
            let _ = invalidate.try_send(());
            loop {
                tokio::select! {
                    received = woken.recv() => match received {
                        Ok(()) | Err(broadcast::error::RecvError::Lagged(_)) => {
                            let _ = invalidate.try_send(());
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    },
                    _ = stopping.wait_for(|stopped| *stopped) => break,
                }
            }
            Ok::<(), anyhow::Error>(())
        });
        let base_url = self.harness_url().to_owned();
        let session_id = session.id.clone();
        let store = self.store.clone();
        let changed = self.changed.clone();
        let finished = stopper.clone();
        let task = tokio::spawn(async move {
            let result = async {
                if *stop.borrow() { return Ok(()); }
                tokio::select! {
                    ready = tokio::time::timeout(Duration::from_secs(30), invalidations.recv()) => {
                        ready.context("The adapter did not become ready")?.context("The adapter's wake-up channel closed before it was ready")?;
                    }
                    _ = stop.wait_for(|stopped| *stopped) => return Ok(()),
                }
                driver.run(base_url, session_id.clone(), token, invalidations, stop.clone()).await
            }.await;
            if let Err(error) = &result {
                tracing::warn!(
                    session_id,
                    error = format!("{error:#}"),
                    "Native chat adapter ended with an error"
                );
            }
            if result.is_err()
                && !*stop.borrow()
                && let Ok(owner) = store.session_person(&session_id).await
            {
                let _ = store
                    .set_chat_session_status(
                        &owner,
                        &session_id,
                        ChatSessionStatus {
                            status: "attention".into(),
                            reason: Some(
                                "Needs attention. Unconfirmed messages were not sent again.".into(),
                            ),
                        },
                    )
                    .await;
                changed.notify_one();
            }
            finished.send_replace(true);
            result
        });
        agents.insert(
            session.id.clone(),
            AgentTask {
                stop: stopper,
                task,
                subscriber: Some(subscriber),
                stop_note: None,
                settings,
            },
        );
        Ok(())
    }

    async fn connect_pi(
        &self,
        target: &sessions::NativeSessionTarget,
        session: &ChatSession,
        token: String,
        resume: bool,
    ) -> Result<()> {
        // Started again on its saved file while a host of its own is still there: one that
        // was asked to stop and whose pi takes its time to end, or one whose pi has let the
        // session go and takes no link. That host is never given the session again: it is
        // waited for, then asked to stop, then ended; the new one starts once it is gone,
        // never beside it. A host that only just started is left to go on.
        if target.native_locator["cold"] == true {
            let (native, folder) = (&session.native_session_id, &session.workspace);
            let mut asked = false;
            for waited in 0..=250u32 {
                let Some(host) = self.pi_runners.find(native, folder).await? else {
                    break;
                };
                let phase = host
                    .describe()
                    .await
                    .ok()
                    .and_then(|described| described["phase"].as_str().map(str::to_owned));
                let leaving = match phase.as_deref() {
                    Some("stopping") => true,
                    Some("running") => sessions::resolve_linked("pi", native).await.is_none(),
                    _ => false,
                };
                if !leaving {
                    break;
                }
                // Ten seconds for a pi that lets go to be ended by whoever asked it; then
                // this asks; fifteen more for the host to end, as it does within eight.
                if waited == 100 && !asked && phase.as_deref() == Some("running") {
                    asked = true;
                    let _ = host.stop(&session.id).await;
                }
                if waited == 250 {
                    host.end().await;
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        }
        let mut agents = self.agents.lock().await;
        ensure!(!*self.stop.borrow(), "The kernel is stopping");
        let workspace = self.store.workspace_info().await?;
        let mut target = target.clone();
        let mut runner = self
            .pi_runners
            .find(&session.native_session_id, &session.workspace)
            .await?;
        if target.native_locator["cold"] == true {
            runner = Some(
                self.pi_runners
                    .get_or_launch(
                        &session.native_session_id,
                        &session.workspace,
                        &target.native_locator,
                    )
                    .await?,
            );
        }
        if let Some(host) = &runner {
            let pid = match host.bind(self.harness_url(), &token).await {
                Ok(pid) => pid,
                Err(error) => {
                    // A host that will not take its session, and runs no pi that could
                    // go on, is in nobody's way after this: the next start finds none
                    // and starts another. One whose pi runs is left as it is.
                    if !host
                        .describe()
                        .await
                        .is_ok_and(|described| described["phase"] == "running")
                    {
                        let _ = host.stop(&session.id).await;
                        if !self
                            .pi_runners
                            .gone(
                                &session.native_session_id,
                                &session.workspace,
                                std::time::Duration::from_secs(10),
                            )
                            .await
                        {
                            host.end().await;
                        }
                    }
                    return Err(error);
                }
            };
            let description = host.describe().await?;
            let homes = crate::homes::Homes::of_locator(&target.native_locator);
            let agent = match (target.native_locator["agent_dir"].as_str(), homes.pi()) {
                (Some(dir), _) => std::path::PathBuf::from(dir),
                (None, Some(dir)) => dir,
                (None, None) => sessions::agent_dir()?,
            };
            let mut actual = sessions::running_pi(&agent, &session.native_session_id, pid).await?;
            actual.native_locator["session_file"] = description["session_file"].clone();
            // How its terminal started it stays with it, to start it that way again.
            for key in ["args", "profile"] {
                if actual.native_locator[key].is_null() {
                    actual.native_locator[key] = target.native_locator[key].clone();
                }
            }
            actual.native_locator["runner"] = serde_json::json!(host.path);
            actual.native_locator["kind"] = serde_json::json!("pi-runner");
            crate::homes::Homes::of_locator(&target.native_locator)
                .record(&mut actual.native_locator);
            target = actual;
        }
        let owner = self.store.session_person(&session.id).await?;
        if self
            .store
            .chat_session(&owner, &session.id)
            .await?
            .stopped_at
            .is_some()
        {
            if let Some(host) = &runner {
                let _ = host.stop(&session.id).await;
            }
            return Err(StoppedByOwner(Error::StoppedByOwner.into()).into());
        }
        self.store
            .remember_pi_locator(
                &session.id,
                &session.native_session_id,
                &target.native_locator,
            )
            .await?;
        let link =
            sessions::pair_pi(&target, self.harness_url(), &workspace.id, token, resume).await?;
        let (stopper, mut stop) = watch::channel(false);
        let owned = runner.is_some();
        let session_id = session.id.clone();
        let task = tokio::spawn(async move {
            let _ = stop.wait_for(|stopped| *stopped).await;
            let last = link.shutdown(owned).await?;
            if last && let Some(host) = runner {
                host.stop(&session_id).await?;
            }
            Ok(())
        });
        agents.insert(
            session.id.clone(),
            AgentTask {
                stop: stopper,
                task,
                subscriber: None,
                stop_note: if owned {
                    None
                } else {
                    Some("Stopped. pi did not confirm it stopped working.")
                },
                settings: None,
            },
        );
        Ok(())
    }

    pub async fn stop_session(&self, id: &str) -> Result<Option<&'static str>> {
        self.live.forget(id);
        self.terminals.close_all(id);
        // On a joined computer: it stops its adapter there.
        let owner = self.store.session_person(id).await?;
        let session = self.store.chat_session(&owner, id).await?;
        if let Some(host) = self.remote_host(&session) {
            // Offline, its computer cannot be asked: the session is stopped here, and its token
            // no longer works there.
            if !self.hosts.online(&host).await {
                return Ok(Some(
                    "Stopped. Its computer is offline, so its harness did not confirm it stopped working.",
                ));
            }
            self.stop_on(&host, &session).await?;
            return Ok(None);
        }
        let agent = self.agents.lock().await.remove(id);
        let Some(mut agent) = agent else {
            if self.stop_untracked_owned(id).await? {
                return Ok(None);
            }
            {
                let owner = self.store.session_person(id).await?;
                let session = self.store.chat_session(&owner, id).await?;
                if session.harness == "pi"
                    && let Some(host) = self
                        .pi_runners
                        .find(&session.native_session_id, &session.workspace)
                        .await?
                {
                    host.stop(id).await?;
                    return Ok(None);
                }
            }
            return Ok(Some(
                "Stopped. Its harness did not confirm it stopped working.",
            ));
        };
        // An adapter that had already ended (its link lost) before the owner's Stop is not a
        // stop that failed: there was nothing live to cancel, and the note says so.
        let (gone, driver, subscriber) = agent.finish_stop().await;
        // An owned runner can outlive its failed connection monitor, including a monitor
        // that ends while Stop is waiting. Stop must still reach that authenticated process.
        if driver.is_err() && self.stop_untracked_owned(id).await? {
            subscriber?;
            return Ok(None);
        }
        if gone && let Err(error) = &driver {
            tracing::warn!(
                session_id = id,
                error = format!("{error:#}"),
                "Stopped a link that had already ended"
            );
            subscriber?;
            return Ok(Some(
                "Stopped. Its harness did not confirm it stopped working.",
            ));
        }
        driver?;
        subscriber?;
        Ok(agent.stop_note)
    }

    /// Stops the kernel side only. Native work keeps running: the owner did not press Stop,
    /// and the next start relinks the sessions and reconciles what happened meanwhile.
    pub async fn shutdown(&self) -> Result<()> {
        self.stop.send_replace(true);
        let mut error = None;
        // What it saw holds until now, and no longer. A database that cannot take it, as one
        // already gone, keeps nothing of the kernel from stopping: the Shift alone knows less.
        if let Err(beat) = self.store.beat().await {
            tracing::warn!(
                error = format!("{beat:#}"),
                "The kernel's run was not kept as it stopped"
            );
        }
        self.meetings.shutdown().await;
        self.extensions.shutdown().await;
        if let Some(notices) = self.host_notice_task.lock().await.take() {
            notices.abort();
        }
        if let Some(notices) = self.terminal_notices.lock().await.take() {
            notices.abort();
            let _ = notices.await;
        }
        for (_, agent) in self.agents.lock().await.drain() {
            agent.release().await;
        }
        if let Some(mut publisher) = self.publisher.lock().await.take() {
            match tokio::time::timeout(Duration::from_secs(10), &mut publisher).await {
                Ok(Ok(())) => {}
                Ok(result) => {
                    error.get_or_insert_with(|| {
                        anyhow::anyhow!("Publisher shutdown failed: {result:?}")
                    });
                }
                Err(_) => {
                    publisher.abort();
                    let _ = publisher.await;
                    error.get_or_insert_with(|| {
                        anyhow::anyhow!("Publisher did not stop within its deadline")
                    });
                }
            }
        }
        if let Some(mut watcher) = self.watcher.lock().await.take()
            && tokio::time::timeout(Duration::from_secs(5), &mut watcher)
                .await
                .is_err()
        {
            watcher.abort();
            let _ = watcher.await;
        }
        error.map_or(Ok(()), Err)
    }
}

mod agents;
mod control;
pub(crate) use control::localize_images;
pub(crate) use holds::keep as keep_choice;
pub mod background;
mod fork;
mod holds;
mod owned;
mod plans;
pub mod programs;
mod remote;
mod rest;
mod settings;
#[cfg(test)]
mod stop_tests;
mod subagents;
pub use control::{GoalReply, Taken};
pub use subagents::Subagent;
pub(crate) use subagents::{events as subagent_events_of, list as subagents_of};

async fn finish(task: &mut JoinHandle<Result<()>>) -> Result<()> {
    match tokio::time::timeout(Duration::from_secs(10), &mut *task).await {
        Ok(Ok(result)) => result,
        Ok(Err(error)) => Err(error).context("Native adapter task stopped unexpectedly"),
        Err(_) => {
            task.abort();
            let _ = task.await;
            bail!("Stopped. Its harness did not confirm it stopped working.");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{in_project, project_places};
    use crate::platform::Canonical;

    fn git(dir: &std::path::Path, args: &[&str]) {
        let status = crate::platform::std_command("git")
            .args([
                "-c",
                "user.name=fixture",
                "-c",
                "user.email=fixture@example.test",
            ])
            .args(["-c", "init.defaultBranch=main", "-C"])
            .arg(dir)
            .args(args)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }

    /// A session's folder is its project's when it is in the project, even once gone, as a
    /// worktree Claude Desktop made inside it and removed; and when it is in another worktree of
    /// the project's repository, wherever that is, as Desktop's "Worktree location" puts them:
    /// the same folder of that worktree, when the project is a folder of the repository.
    #[tokio::test]
    async fn a_sessions_folder_is_its_projects_in_it_and_in_its_repositorys_worktrees() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonical().unwrap();
        let repository = root.join("repository");
        let project = repository.join("apps").join("web");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("README.md"), "web\n").unwrap();
        git(&repository, &["init", "-q"]);
        git(&repository, &["add", "."]);
        git(&repository, &["commit", "-q", "-m", "start"]);
        let elsewhere = root.join("worktrees").join("brave-fox");
        let elsewhere_text = elsewhere.to_string_lossy().into_owned();
        git(
            &repository,
            &["worktree", "add", "-q", "-b", "brave-fox", &elsewhere_text],
        );
        let other = root.join("other");
        std::fs::create_dir_all(&other).unwrap();
        git(&other, &["init", "-q"]);
        let places = project_places(&project).await;
        let theirs = elsewhere.join("apps").join("web");
        for folder in [
            project.clone(),
            project.join(".claude").join("worktrees").join("gone"),
            theirs.clone(),
            theirs.join("src"),
        ] {
            assert!(
                in_project(&folder.to_string_lossy(), &places),
                "{}",
                folder.display()
            );
        }
        if cfg!(windows) {
            let written = theirs.to_string_lossy().to_lowercase().replace('\\', "/");
            assert!(in_project(&written, &places), "{written}");
        }
        // The rest of that worktree is not this project, nor is another repository.
        for folder in [elsewhere.clone(), elsewhere.join("apps"), repository, other] {
            assert!(
                !in_project(&folder.to_string_lossy(), &places),
                "{}",
                folder.display()
            );
        }
        // A folder in no repository is only itself.
        let plain = root.join("plain");
        std::fs::create_dir(&plain).unwrap();
        assert_eq!(project_places(&plain).await, [plain]);
    }
}
