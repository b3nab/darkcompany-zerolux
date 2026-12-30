//! Read-only native discovery, running and saved, and private handoff to an already-running
//! pi extension. No process launch of an agent or model request lives here.
use crate::platform::Canonical;
use crate::{codex::CodexRpc, harness::Harness};
use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};

const IO_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Serialize, Deserialize)]
pub struct DiscoveredSession {
    pub id: String,
    pub harness: Harness,
    pub title: String,
    pub workspace: String,
    pub last_activity_at: Option<i64>,
    pub native_session_id: String,
    pub availability: String,
    pub can_create_context: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Serialize)]
pub struct DiscoveryError {
    pub harness: Harness,
    pub message: String,
}
#[derive(Serialize, Default)]
pub struct Discovery {
    pub sessions: Vec<DiscoveredSession>,
    pub errors: Vec<DiscoveryError>,
}

// Never Serialize/Debug: only the kernel/adapter may see control endpoints and locator data.
#[derive(Clone)]
pub struct NativeSessionTarget {
    pub harness: Harness,
    pub native_session_id: String,
    pub title: String,
    pub workspace: String,
    pub native_locator: Value,
}
#[derive(Clone)]
struct Candidate {
    public: DiscoveredSession,
    target: NativeSessionTarget,
    /// A session this kernel had linked can be relinked after a restart.
    resumable: bool,
}

fn candidate(
    target: NativeSessionTarget,
    last_activity_at: Option<i64>,
    attachable: bool,
    reason: &str,
) -> Candidate {
    // Opaque identity, stable across list calls. Never trust a browser-supplied path or endpoint.
    let identity = json!([
        target.harness.id(),
        target.native_session_id,
        target.native_locator
    ]);
    let id = format!("{:x}", Sha256::digest(identity.to_string().as_bytes()));
    Candidate {
        public: DiscoveredSession {
            id,
            harness: target.harness,
            title: target.title.clone(),
            workspace: target.workspace.clone(),
            last_activity_at,
            native_session_id: target.native_session_id.clone(),
            availability: if attachable {
                "attachable"
            } else {
                "attention"
            }
            .into(),
            can_create_context: false,
            reason: Some(reason.into()),
        },
        target,
        resumable: attachable,
    }
}
fn text(value: &Value, key: &str) -> Result<String> {
    let value = value[key].as_str().context("Missing native metadata")?;
    ensure!(
        !value.is_empty() && value.len() <= 4096 && !value.chars().any(char::is_control),
        "Invalid native metadata"
    );
    Ok(value.to_owned())
}
fn title(value: &Value, key: &str, fallback: &str) -> String {
    value[key]
        .as_str()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or(fallback)
        .chars()
        .filter(|c| !c.is_control())
        .collect()
}
fn home() -> Result<PathBuf> {
    crate::platform::home().context("Home directory unavailable")
}
pub(crate) fn agent_dir() -> Result<PathBuf> {
    let path = match std::env::var("PI_CODING_AGENT_DIR") {
        Ok(value) if value.starts_with("~/") => home()?.join(&value[2..]),
        Ok(value) => PathBuf::from(value),
        Err(_) => home()?.join(".pi/agent"),
    };
    ensure!(path.is_absolute(), "Pi agent directory must be absolute");
    Ok(path)
}

async fn command_json(program: &str, args: &[&str]) -> Result<Value> {
    let mut child = crate::platform::command(crate::platform::executable(program))
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .context("Metadata command unavailable")?;
    let result = tokio::time::timeout(IO_TIMEOUT, async {
        let mut bytes = Vec::new();
        child
            .stdout
            .take()
            .context("Metadata stdout unavailable")?
            .read_to_end(&mut bytes)
            .await?;
        ensure!(
            child.wait().await?.success(),
            "Native metadata command failed"
        );
        serde_json::from_slice(&bytes).context("Invalid native metadata response")
    })
    .await;
    match result {
        Ok(Ok(value)) => Ok(value),
        other => {
            let _ = child.kill().await;
            match other {
                Ok(Err(error)) => Err(error),
                _ => bail!("Native metadata discovery timed out"),
            }
        }
    }
}

#[derive(Clone, Deserialize)]
pub(crate) struct PiDescriptor {
    version: u32,
    pub(crate) instance_id: String,
    pub(crate) endpoint: String,
    nonce: String,
    #[serde(default)]
    pub(crate) pid: Option<i32>,
    pub(crate) native_session_id: String,
    pub(crate) workspace: String,
}
pub(crate) async fn descriptor(path: &Path) -> Result<PiDescriptor> {
    let metadata = tokio::fs::symlink_metadata(path).await?;
    ensure!(
        metadata.is_file() && !metadata.file_type().is_symlink(),
        "Invalid pi descriptor"
    );
    ensure!(
        crate::platform::is_private(&metadata),
        "Pi descriptor is not private"
    );
    let record: PiDescriptor = serde_json::from_slice(&tokio::fs::read(path).await?)?;
    ensure!(
        record.version == 1
            && record.nonce.len() == 64
            && record.nonce.bytes().all(|c| c.is_ascii_hexdigit()),
        "Unsupported pi descriptor"
    );
    Ok(record)
}

/// A control exchange with a live pi. Pairing and handing over may wait for the extension;
/// the SDK's session catalogue takes a while; other messages are quick.
pub(crate) async fn control(record: &PiDescriptor, mut request: Value) -> Result<Value> {
    let deadline = match request["method"].as_str() {
        Some("pair" | "bind" | "takeover" | "restart") => Duration::from_secs(60),
        // A host ends its pi before it answers: as long as pi takes when its input closes,
        // then as long as it takes to be ended, eight seconds at most.
        Some("stop") => Duration::from_secs(15),
        // Its page is written and read whole.
        Some("sessions" | "harness_page") => Duration::from_secs(15),
        Some("settings") => Duration::from_secs(10),
        _ => Duration::from_secs(5),
    };
    request["nonce"] = Value::String(record.nonce.clone());
    // Its control checks a request's folder against its own words, and pi may write its folder
    // in a form other than ZeroLux's (`\\?\C:\work` on Windows): `Canonical` tells them as one.
    if request.get("workspace").is_some() {
        request["workspace"] = Value::String(record.workspace.clone());
    }
    let exchange =
        async {
            let mut stream = crate::platform::Local::connect(&record.endpoint)
                .await
                .context("Pi control endpoint unavailable")?;
            stream.write_all(format!("{request}\n").as_bytes()).await?;
            let mut bytes = Vec::new();
            stream.read_to_end(&mut bytes).await?;
            let response: Value =
                serde_json::from_slice(&bytes).context("Invalid pi control response")?;
            if response["ok"] != true && response["code"] == "pi_runtime_unavailable" {
                // Why pi could not start, as its host says it.
                return Err(crate::pi_runner::PiFailure::RuntimeUnavailable.context(
                    anyhow::anyhow!("{}", response["error"].as_str().unwrap_or_default()),
                ));
            }
            ensure!(
                response["ok"] == true,
                "{}",
                response["error"]
                    .as_str()
                    .unwrap_or("Pi is busy, changed, or unavailable; refresh the session list")
            );
            Ok(response)
        };
    tokio::time::timeout(deadline, exchange)
        .await
        .context("Pi control timed out; do not blindly repeat pairing")?
}

#[cfg(all(test, unix))]
async fn live_pi(registry: &Path) -> Result<Vec<Candidate>> {
    Ok(live_pi_with_descriptors(registry).await?.0)
}

/// Live pi processes: their candidates, and the verified descriptors that reached them.
async fn live_pi_with_descriptors(registry: &Path) -> Result<(Vec<Candidate>, Vec<PiDescriptor>)> {
    let mut candidates: Vec<(std::time::SystemTime, Candidate)> = Vec::new();
    let mut live = Vec::new();
    let mut entries = match tokio::fs::read_dir(registry).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok((Vec::new(), live));
        }
        Err(error) => return Err(error.into()),
    };
    while let Some(entry) = entries.next_entry().await? {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(record) = descriptor(&path).await else {
            continue;
        };
        let Ok(actual) = control(&record, json!({"method":"describe"})).await else {
            continue;
        };
        if actual["instance_id"] != record.instance_id
            || actual["native_session_id"] != record.native_session_id
            || !actual["workspace"]
                .as_str()
                .is_some_and(|said| said.same_as(&record.workspace))
        {
            continue;
        }
        // A folder that is there, kept in pi's own words: pi says it as its runtime resolves it,
        // which can differ from ZeroLux's form (`\\?\C:\work` on Windows), and its side of the
        // link compares those words.
        if record.workspace.canonical().is_err() {
            continue;
        }
        let workspace = record.workspace.clone();
        // A live pi is hireable and relinkable as it is, even mid-turn or linked elsewhere:
        // the extension takes a new token for its live link as a relink.
        let taking_over = actual["taking_over"] == true;
        let ready = !taking_over;
        let mut found = candidate(
            NativeSessionTarget {
                harness: Harness::Pi,
                native_session_id: record.native_session_id.clone(),
                title: title(&actual, "title", "pi session"),
                workspace,
                native_locator: json!({"descriptor":path,"instance_id":record.instance_id,
                    "pid":record.pid,"session_file":actual["session_file"],"agent_dir":actual["agent_dir"],
                    "args":actual["args"],"profile":actual["profile"],"runner":actual["runner"],
                    "model":actual["model"],"effort":actual["effort"]}),
            },
            None,
            ready,
            if taking_over {
                "Taking over: waiting for pi to exit in its terminal."
            } else {
                "Ready"
            },
        );
        found.resumable = !taking_over;
        let started = entry
            .metadata()
            .await
            .and_then(|m| m.modified())
            .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        // When the process started, as its activity until the catalogue says more: the
        // newest pi on a session comes first wherever candidates are ordered.
        found.public.last_activity_at = started
            .duration_since(std::time::SystemTime::UNIX_EPOCH)
            .ok()
            .map(|d| d.as_millis() as i64);
        candidates.push((started, found));
        live.push(record);
    }
    // Several live pi on one session (a terminal opened on a session the kernel also runs,
    // for instance): the newest one is the one to link; nothing is refused.
    candidates.sort_by_key(|(started, _)| std::cmp::Reverse(*started));
    Ok((candidates.into_iter().map(|(_, c)| c).collect(), live))
}

/// The pi catalogue comes from a live pi: its extension lists the machine's sessions with
/// pi's own SDK, in-process. Without a live pi the catalogue is unavailable, not empty; a live
/// pi that cannot list keeps its own candidate and is reported.
async fn discover_pi() -> Result<(Vec<Candidate>, Option<String>)> {
    discover_pi_in(&agent_dir()?.join("zerolux-links")).await
}

async fn discover_pi_in(registry: &Path) -> Result<(Vec<Candidate>, Option<String>)> {
    let (mut candidates, live) = live_pi_with_descriptors(registry).await?;
    ensure!(!live.is_empty(), "No live pi with the ZeroLux extension");
    let mut listed = None;
    for record in &live {
        match control(record, json!({"method":"sessions"})).await {
            Ok(value) if value["sessions"].is_array() => {
                listed = Some(value);
                break;
            }
            Ok(_) | Err(_) => continue,
        }
    }
    let Some(value) = listed else {
        return Ok((
            candidates,
            Some("pi is running but could not list this computer's sessions; only its live sessions are shown".into()),
        ));
    };
    for info in value["sessions"].as_array().into_iter().flatten() {
        let Ok(id) = text(info, "native_session_id") else {
            continue;
        };
        if let Some(live) = candidates
            .iter_mut()
            .find(|c| c.target.native_session_id == id)
        {
            if info["workspace"]
                .as_str()
                .is_some_and(|said| said.same_as(&live.target.workspace))
            {
                live.public.last_activity_at = info["last_activity_at"].as_i64();
            }
            continue;
        }
        let Ok(path) = text(info, "path") else {
            continue;
        };
        let workspace = info["workspace"].as_str().unwrap_or("").to_owned();
        candidates.push(candidate(
            NativeSessionTarget {
                harness: Harness::Pi,
                native_session_id: id,
                title: title(info, "title", "pi session"),
                workspace,
                native_locator: json!({"session_file":path}),
            },
            info["last_activity_at"].as_i64(),
            false,
            "ZeroLux's pi extension is not loaded in this session",
        ));
    }
    Ok((candidates, None))
}

fn claude_candidates(value: &Value) -> Result<Vec<Candidate>> {
    value.as_array().context("Invalid Claude session list")?.iter().map(|info| {
        let id = text(info, "sessionId")?;
        let pid = info["pid"].as_u64();
        let socket = pid.map(|pid| format!("/tmp/cc-socks/{pid}.sock"));
        Ok(candidate(NativeSessionTarget {
            harness: Harness::ClaudeCode, native_session_id: id.clone(),
            title: title(info, "name", "Claude Code session"), workspace: text(info, "cwd")?,
            native_locator: json!({"session_id":id,"name":info["name"],"pid":pid,"socket":socket}),
        }, None, false, "This Claude Code session was not verified"))
    }).collect()
}

/// What is read of a saved transcript to list it: its folder and first words near the start,
/// its title and last message near the end, where Claude Code writes the latest title again.
const TRANSCRIPT_HEAD: u64 = 256 * 1024;
const TRANSCRIPT_TAIL: u64 = 64 * 1024;

/// Claude Code's saved sessions, from their transcripts: this computer's, and on Windows those
/// Claude Desktop runs in a WSL distribution running now.
async fn claude_history() -> Result<Vec<Candidate>> {
    let found = claude_history_in(&crate::claude::projects()?, here).await?;
    #[cfg(windows)]
    let found = [found, wsl_history().await].concat();
    Ok(found)
}

/// A folder Claude Code recorded on this computer, as it is.
fn here(cwd: &str) -> Option<String> {
    Path::new(cwd).is_absolute().then(|| cwd.to_owned())
}

/// The saved sessions of a Claude Code folder of projects, each in its folder as `place` reaches
/// the one Claude Code recorded; none in a folder it does not reach.
async fn claude_history_in(
    projects: &Path,
    place: impl Fn(&str) -> Option<String>,
) -> Result<Vec<Candidate>> {
    use tokio::io::AsyncSeekExt;
    let mut found = Vec::new();
    let mut projects = match tokio::fs::read_dir(projects).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(found),
        Err(error) => return Err(error.into()),
    };
    while let Some(project) = projects.next_entry().await? {
        let Ok(mut files) = tokio::fs::read_dir(project.path()).await else {
            continue;
        };
        while let Some(file) = files.next_entry().await? {
            let path = file.path();
            let Some(id) = path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .filter(|stem| uuid::Uuid::parse_str(stem).is_ok())
                .map(str::to_owned)
            else {
                continue;
            };
            if path.extension().and_then(|ext| ext.to_str()) != Some("jsonl") {
                continue;
            }
            let Ok(mut handle) = tokio::fs::File::open(&path).await else {
                continue;
            };
            let metadata = handle.metadata().await?;
            let (mut workspace, mut first, mut command, mut agent) = (None, None, None, None);
            let mut lines = tokio::io::BufReader::new((&mut handle).take(TRANSCRIPT_HEAD)).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(record) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if workspace.is_none() {
                    workspace = record["cwd"].as_str().map(str::to_owned);
                }
                if agent.is_none() {
                    agent = record["agentName"]
                        .as_str()
                        .filter(|name| !name.trim().is_empty())
                        .map(str::to_owned);
                }
                match claude_words(&record) {
                    Some(Words::Said(said)) if first.is_none() => first = Some(said),
                    Some(Words::Command(typed)) if command.is_none() => command = Some(typed),
                    _ => {}
                }
                if workspace.is_some() && (first.is_some() || agent.is_some()) {
                    break;
                }
            }
            drop(lines);
            handle
                .seek(std::io::SeekFrom::Start(
                    metadata.len().saturating_sub(TRANSCRIPT_TAIL),
                ))
                .await?;
            let mut tail = Vec::new();
            handle.take(TRANSCRIPT_TAIL).read_to_end(&mut tail).await?;
            let records: Vec<Value> = String::from_utf8_lossy(&tail)
                .lines()
                .filter_map(|line| serde_json::from_str(line).ok())
                .collect();
            // Where it is now, as Claude Code places it: where it moved it last, else where it
            // began. A session Claude Desktop prepared in advance begins in a folder of its own
            // and moves to the project at once.
            let Some(workspace) = crate::claude::relocated(&records)
                .or(workspace)
                .and_then(|cwd| place(&cwd))
            else {
                continue;
            };
            let named = |kind: &str, key: &str| {
                records
                    .iter()
                    .rev()
                    .find(|record| record["type"] == kind)
                    .map(|record| title(record, key, ""))
                    .filter(|name| !name.is_empty())
            };
            // As Claude Code names it: the name given, its own title, or the first words; a
            // team's member by its name.
            let name = named("custom-title", "customTitle")
                .or_else(|| named("ai-title", "aiTitle"))
                .or_else(|| named("agent-name", "agentName"))
                .or(agent)
                .or(first)
                .or(command)
                .map(|name| title(&json!({ "name": name }), "name", ""))
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| "Claude Code session".into());
            // When its last message was written. Claude Code adds bookkeeping to a transcript
            // long after, so the file's own time is only the last resort.
            let at = |kinds: &[&str]| {
                records
                    .iter()
                    .rev()
                    .filter(|record| {
                        kinds.is_empty() || kinds.iter().any(|kind| record["type"] == *kind)
                    })
                    .find_map(|record| record["timestamp"].as_str())
                    .and_then(|time| chrono::DateTime::parse_from_rfc3339(time).ok())
                    .map(|time| time.timestamp_millis())
            };
            let modified = at(&["user", "assistant"]).or_else(|| at(&[])).or_else(|| {
                metadata
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|time| time.as_millis() as i64)
            });
            found.push(candidate(
                NativeSessionTarget {
                    harness: Harness::ClaudeCode,
                    native_session_id: id.clone(),
                    title: name,
                    workspace,
                    native_locator: json!({"session_id":id,"transcript":path}),
                },
                modified,
                false,
                "Saved Claude Code session",
            ));
        }
    }
    Ok(found)
}

/// Sessions Claude Desktop runs in a WSL distribution: Claude Code runs inside it and keeps their
/// transcripts there (code.claude.com/docs/en/desktop-wsl), which this computer reaches as
/// `\\wsl.localhost\<distribution>\…`; each in its folder as reached from here. Only those of
/// a distribution running now: opening a stopped one's files starts it, with WSL's virtual machine
/// (`doc/docs/technical-documentation/plan9.md` of microsoft/WSL).
#[cfg_attr(not(windows), allow(dead_code))]
async fn wsl_history() -> Vec<Candidate> {
    let mut found = Vec::new();
    for distribution in running_wsl().await {
        let root = PathBuf::from(format!(r"\\wsl.localhost\{distribution}"));
        let mut homes = vec![root.join("root")];
        if let Ok(mut entries) = tokio::fs::read_dir(root.join("home")).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                homes.push(entry.path());
            }
        }
        let place = |cwd: &str| cwd.starts_with('/').then(|| wsl_folder(&root, cwd));
        for home in homes {
            let projects = home.join(".claude").join("projects");
            let Ok(saved) = claude_history_in(&projects, place).await else {
                continue;
            };
            for mut session in saved {
                session.target.native_locator["wsl"] = json!(distribution);
                session.public.reason = Some("Saved Claude Code session in WSL".into());
                found.push(session);
            }
        }
    }
    found
}

/// A distribution's Linux folder, as this computer reaches it.
#[cfg_attr(not(windows), allow(dead_code))]
fn wsl_folder(root: &Path, linux: &str) -> String {
    linux
        .split('/')
        .filter(|part| !part.is_empty())
        .fold(root.to_path_buf(), |folder, part| folder.join(part))
        .to_string_lossy()
        .into_owned()
}

/// The WSL distributions running now, as `wsl.exe` lists them, which starts none of them; none
/// without WSL.
#[cfg_attr(not(windows), allow(dead_code))]
async fn running_wsl() -> Vec<String> {
    let listing = crate::platform::command(crate::platform::executable("wsl"))
        .args(["--list", "--running", "--quiet"])
        // UTF-8 rather than its UTF-16 (WSL 0.64 and later).
        .env("WSL_UTF8", "1")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    match tokio::time::timeout(IO_TIMEOUT, listing).await {
        Ok(Ok(output)) if output.status.success() => String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|line| line.trim_matches(|c: char| c.is_whitespace() || c == '\0'))
            .filter(|line| !line.is_empty())
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    }
}

/// What a person wrote in a Claude Code session's record, never Claude Code's own notes.
fn claude_words(record: &Value) -> Option<Words> {
    if record["type"] != "user" || record["isMeta"] == true || record["isCompactSummary"] == true {
        return None;
    }
    let content = &record["message"]["content"];
    let text = match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter(|block| block["type"] == "text")
            .filter_map(|block| block["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    first_words(&text)
}

/// A person's message as one line.
enum Words {
    /// What they asked, a team lead's message without its envelope.
    Said(String),
    /// A command, as typed.
    Command(String),
}

impl Words {
    fn said(self) -> Option<String> {
        match self {
            Words::Said(text) => Some(text),
            Words::Command(_) => None,
        }
    }
    fn command(self) -> Option<String> {
        match self {
            Words::Command(text) => Some(text),
            Words::Said(_) => None,
        }
    }
}

/// A message's words as one line; nothing for a harness's own notes.
fn first_words(text: &str) -> Option<Words> {
    let text = text.trim();
    let inside = |tag: &str| {
        let open = text.find(&format!("<{tag}"))?;
        let start = open + text[open..].find('>')? + 1;
        // A preview may be cut before the envelope closes.
        let end = text[start..]
            .find(&format!("</{tag}>"))
            .map_or(text.len(), |end| start + end);
        Some(text[start..end].trim().to_owned())
    };
    let line = |text: &str| {
        text.lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .map(str::to_owned)
    };
    if text.starts_with("<command-name>") {
        let command = inside("command-name")?;
        let args = inside("command-args").unwrap_or_default();
        line(&format!("{command} {args}")).map(Words::Command)
    } else if text.starts_with("<teammate-message") {
        line(&inside("teammate-message")?).map(Words::Said)
    } else if text.starts_with('<') {
        None
    } else {
        line(text).map(Words::Said)
    }
}

/// What a connected Claude Code session can and cannot do, stated up front.
const CLAUDE_READY: &str = "Ready";

async fn discover_claude(saved: bool) -> Result<(Vec<Candidate>, Option<String>)> {
    let listed = command_json("claude", &["agents", "--json"]).await;
    let saved = if saved {
        claude_history().await.unwrap_or_default()
    } else {
        Vec::new()
    };
    claude_sessions(listed, saved).await
}

/// The running sessions `claude agents` listed and the saved ones of the transcripts. The
/// transcripts are files: they are listed even when Claude Code cannot list its running
/// sessions, as when agent view is off or Claude Code is not on the PATH.
async fn claude_sessions(
    listed: Result<Value>,
    saved: Vec<Candidate>,
) -> Result<(Vec<Candidate>, Option<String>)> {
    let (mut candidates, partial) = match listed.and_then(|listed| claude_candidates(&listed)) {
        Ok(candidates) => (candidates, None),
        Err(error) if saved.is_empty() => return Err(error),
        Err(_) => (
            Vec::new(),
            Some(
                "Claude Code could not list its running sessions; only saved sessions are shown"
                    .into(),
            ),
        ),
    };
    let running: HashSet<String> = candidates
        .iter()
        .map(|c| c.target.native_session_id.clone())
        .collect();
    for entry in &mut candidates {
        // Reuse the driver's read-only verifier, rather than diverging on socket/identity rules.
        // A refusal shows its reason: the owner learns what is missing, not a generic notice.
        match crate::claude::ClaudeSession::attach(
            &entry.target.native_session_id,
            &entry.target.workspace,
        )
        .await
        {
            Ok(_) => {
                entry.resumable = true;
                entry.public.availability = "attachable".into();
                entry.public.reason = Some(CLAUDE_READY.into());
            }
            Err(error) => entry.public.reason = Some(format!("{error}")),
        }
    }
    // A running session is named and dated by its transcript, as a saved one.
    let (same, others): (Vec<_>, Vec<_>) = saved
        .into_iter()
        .partition(|c| running.contains(&c.target.native_session_id));
    for entry in &mut candidates {
        if let Some(saved) = same
            .iter()
            .find(|c| c.target.native_session_id == entry.target.native_session_id)
        {
            entry.target.title = saved.target.title.clone();
            entry.public.title = saved.public.title.clone();
            entry.public.last_activity_at = saved.public.last_activity_at;
        }
    }
    candidates.extend(others);
    Ok((candidates, partial))
}

/// As Codex names a thread: the name given, or the first line of its first message. A
/// preview that holds only an envelope is read on in the thread's own record.
async fn codex_title(thread: &Value, record: Option<&str>) -> String {
    let named = title(thread, "name", "");
    if !named.is_empty() {
        return named;
    }
    let preview = thread["preview"].as_str().unwrap_or_default();
    let mut first = first_words(preview).and_then(Words::said);
    if first.is_none()
        && preview.trim_start().starts_with('<')
        && let Some(path) = record
    {
        first = codex_first_words(Path::new(path)).await;
    }
    let first = first
        .or_else(|| first_words(preview).and_then(Words::command))
        .or_else(|| {
            preview
                .lines()
                .map(str::trim)
                .find(|line| !line.is_empty())
                .map(str::to_owned)
        })
        .unwrap_or_default();
    title(&json!({ "name": first }), "name", "Codex thread")
}

/// The first thing a person asked a Codex thread, from the start of its rollout.
async fn codex_first_words(path: &Path) -> Option<String> {
    let file = tokio::fs::File::open(path).await.ok()?;
    let mut lines = tokio::io::BufReader::new(file.take(TRANSCRIPT_HEAD)).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(record) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let payload = &record["payload"];
        if record["type"] == "event_msg"
            && payload["type"] == "user_message"
            && let Some(said) = payload["message"]
                .as_str()
                .and_then(first_words)
                .and_then(Words::said)
        {
            return Some(said);
        }
    }
    None
}

async fn codex_candidates(endpoint: &str) -> Result<Vec<Candidate>> {
    let rpc = CodexRpc::connect(endpoint).await?;
    let mut loaded = HashSet::new();
    let mut cursor = Value::Null;
    let mut cursors = HashSet::new();
    loop {
        let page = rpc
            .request("thread/loaded/list", json!({"limit":100,"cursor":cursor}))
            .await?;
        for id in page["data"]
            .as_array()
            .context("Invalid loaded thread list")?
        {
            loaded.insert(
                id.as_str()
                    .context("Invalid loaded thread identity")?
                    .to_owned(),
            );
        }
        cursor = page["nextCursor"].clone();
        if cursor.is_null() {
            break;
        }
        ensure!(
            cursors.insert(cursor.to_string()),
            "Repeated native pagination cursor"
        );
    }
    let mut candidates = Vec::new();
    let mut seen = HashSet::new();
    cursor = Value::Null;
    cursors.clear();
    loop {
        let page = rpc.request("thread/list", json!({"limit":100,"cursor":cursor,"modelProviders":[],"useStateDbOnly":true,"sortKey":"updated_at"})).await?;
        for info in page["data"]
            .as_array()
            .context("Invalid native thread list")?
        {
            let id = text(info, "id")?; // NOT sessionId, which is shared by forks.
            if !seen.insert(id.clone()) {
                continue;
            }
            let read = rpc
                .request("thread/read", json!({"threadId":id,"includeTurns":false}))
                .await?;
            let actual = &read["thread"];
            ensure!(actual["id"] == id, "Codex returned another native identity");
            let ready = loaded.contains(&id)
                && matches!(actual["status"]["type"].as_str(), Some("idle" | "active"))
                && actual["canAcceptDirectInput"] == true
                && actual["ephemeral"] == false;
            candidates.push(candidate(
                NativeSessionTarget {
                    harness: Harness::Codex,
                    native_session_id: id,
                    title: codex_title(info, actual["path"].as_str()).await,
                    workspace: text(actual, "cwd")?,
                    native_locator: json!({"endpoint":endpoint}),
                },
                info["recencyAt"]
                    .as_i64()
                    .or_else(|| info["updatedAt"].as_i64())
                    .and_then(|time| time.checked_mul(1000)),
                ready,
                if ready {
                    "Running in Codex"
                } else {
                    "Not available in Codex now"
                },
            ));
        }
        cursor = page["nextCursor"].clone();
        if cursor.is_null() {
            break;
        }
        ensure!(
            cursors.insert(cursor.to_string()),
            "Repeated native pagination cursor"
        );
    }
    Ok(candidates)
}
/// The control socket of the user's Codex app-server daemon, as `codex` itself finds it.
pub fn codex_endpoint() -> Result<String> {
    codex_endpoint_in(&crate::homes::Homes::own())
}

/// Codex's home for a person's harness folders: a guest's own, else `CODEX_HOME`, else
/// `~/.codex`, as Codex finds it.
pub(crate) fn codex_home(homes: &crate::homes::Homes) -> Result<PathBuf> {
    match (homes.codex(), std::env::var_os("CODEX_HOME")) {
        (Some(root), _) => Ok(root),
        (None, Some(root)) if !root.is_empty() => Ok(PathBuf::from(root)),
        _ => Ok(home()?.join(".codex")),
    }
}

/// The control socket of the Codex daemon of a person's harness folders.
pub fn codex_endpoint_in(homes: &crate::homes::Homes) -> Result<String> {
    let endpoint = codex_home(homes)?.join("app-server-control/app-server-control.sock");
    ensure!(endpoint.is_absolute(), "Codex home must be absolute");
    Ok(format!("unix://{}", endpoint.to_string_lossy()))
}

/// Codex's own daemon, through its own lifecycle: `codex app-server daemon start` starts it
/// only if it is not running, and never restarts or reconfigures a running one. Returns the
/// endpoint once it answers. The daemon outlives the kernel: it is never stopped by ZeroLux.
pub async fn ensure_codex_daemon() -> Result<String> {
    ensure_codex_daemon_in(&crate::homes::Homes::own()).await
}

/// The Codex daemon of a person's harness folders: a guest's runs with their own Codex home,
/// account and threads.
pub async fn ensure_codex_daemon_in(homes: &crate::homes::Homes) -> Result<String> {
    let endpoint = codex_endpoint_in(homes)?;
    ensure_codex_daemon_with(&crate::platform::executable("codex"), &endpoint, homes).await?;
    Ok(endpoint)
}

/// One attempt to start, bounded; the daemon's own output never reaches the API.
pub async fn ensure_codex_daemon_with(
    program: &Path,
    endpoint: &str,
    homes: &crate::homes::Homes,
) -> Result<()> {
    if CodexRpc::connect(endpoint).await.is_ok() {
        return Ok(());
    }
    let mut launcher = crate::platform::command(program);
    homes
        .apply(&mut launcher)
        .args(["app-server", "daemon", "start"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        // The launcher only; the daemon it starts detaches and is Codex's to keep.
        .kill_on_drop(true);
    let status = tokio::time::timeout(Duration::from_secs(30), launcher.status())
        .await
        .context("Starting the Codex daemon timed out")?
        .context("Cannot run `codex`; install Codex or put it on PATH")?;
    ensure!(status.success(), "Codex daemon did not start ({status})");
    tokio::time::timeout(Duration::from_secs(15), async {
        while CodexRpc::connect(endpoint).await.is_err() {
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    })
    .await
    .context("Codex's server does not answer")?;
    Ok(())
}

async fn discover_codex() -> Result<Vec<Candidate>> {
    codex_candidates(&codex_endpoint()?).await
}

/// Running sessions, and with `saved` the ones that can be opened again.
async fn scan(saved: bool) -> (Vec<Candidate>, Vec<DiscoveryError>) {
    let (pi, claude, codex) = tokio::join!(discover_pi(), discover_claude(saved), discover_codex());
    let mut candidates = Vec::new();
    let mut errors = Vec::new();
    for (harness, result) in [
        (Harness::Pi, pi),
        (Harness::ClaudeCode, claude),
        (Harness::Codex, codex.map(|found| (found, None))),
    ] {
        match result {
            // What could be listed, and what could not, said.
            Ok((found, partial)) => {
                candidates.extend(found);
                if let Some(message) = partial {
                    errors.push(DiscoveryError { harness, message });
                }
            }
            // Don't surface CLI/RPC errors containing personal paths, content, or credentials.
            Err(_) => errors.push(DiscoveryError {
                harness,
                message: format!(
                    "{} discovery is unavailable; no agent was started",
                    harness.id()
                ),
            }),
        }
    }
    candidates.sort_by(|a, b| {
        b.public
            .last_activity_at
            .cmp(&a.public.last_activity_at)
            .then(a.public.id.cmp(&b.public.id))
    });
    (candidates, errors)
}

/// The last look at this computer's sessions. Looking takes seconds, since the harnesses
/// list their own, so one look runs at a time and every caller shares it: a recent one is
/// reused, an older one is given at once while a new look runs.
struct Look {
    at: std::time::Instant,
    candidates: Vec<Candidate>,
    errors: Vec<DiscoveryError>,
}

static LAST: std::sync::LazyLock<std::sync::Mutex<Option<Look>>> =
    std::sync::LazyLock::new(Default::default);
static LOOKING: std::sync::LazyLock<tokio::sync::Mutex<()>> =
    std::sync::LazyLock::new(Default::default);
/// How long a look stands for the computer as it is.
const FRESH: Duration = Duration::from_secs(10);

fn last(within: Option<Duration>) -> Option<(Vec<Candidate>, Vec<DiscoveryError>)> {
    let last = LAST.lock().expect("last look");
    last.as_ref()
        .filter(|look| within.is_none_or(|age| look.at.elapsed() < age))
        .map(|look| (look.candidates.clone(), look.errors.clone()))
}

async fn look_now() -> (Vec<Candidate>, Vec<DiscoveryError>) {
    let _looking = LOOKING.lock().await;
    // Another caller may have just looked.
    if let Some(look) = last(Some(FRESH)) {
        return look;
    }
    let (candidates, errors) = scan(true).await;
    *LAST.lock().expect("last look") = Some(Look {
        at: std::time::Instant::now(),
        candidates: candidates.clone(),
        errors: errors.clone(),
    });
    (candidates, errors)
}

/// The computer's sessions: the last look when recent; an older one at once, looking again
/// meanwhile; a new look only when there was none.
async fn looked() -> (Vec<Candidate>, Vec<DiscoveryError>) {
    if let Some(look) = last(Some(FRESH)) {
        return look;
    }
    if let Some(look) = last(None) {
        tokio::spawn(look_now());
        return look;
    }
    look_now().await
}

pub async fn discover_sessions() -> Discovery {
    let (candidates, errors) = looked().await;
    Discovery {
        sessions: candidates.into_iter().map(|c| c.public).collect(),
        errors,
    }
}
/// A discovered session, running or saved: its target, and whether it is running and can be
/// linked as it is.
pub async fn resolve_any(id: &str) -> Result<(NativeSessionTarget, bool)> {
    ensure!(
        id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit()),
        "Invalid discovery selection"
    );
    let find = |candidates: Vec<Candidate>| candidates.into_iter().find(|c| c.public.id == id);
    // A session listed a moment ago is found in that look; one not in it, in a new one.
    let candidate = match find(looked().await.0) {
        Some(candidate) => candidate,
        None => find(look_now().await.0)
            .context("The selected session is no longer available; refresh the list")?,
    };
    let running = candidate.public.availability == "attachable";
    Ok((candidate.target, running))
}

/// The live session that a link stopped by a kernel restart pointed to, if it can be relinked.
pub async fn resolve_linked(harness: &str, native_session_id: &str) -> Option<NativeSessionTarget> {
    let (candidates, _) = scan(false).await;
    candidates
        .into_iter()
        .find(|c| {
            c.resumable
                && c.target.harness.id() == harness
                && c.target.native_session_id == native_session_id
        })
        .map(|c| c.target)
}

/// The pi that runs this session now, as its extension answers: the one its host just
/// started, by its process; else, after a moment, the newest one there is.
pub(crate) async fn running_pi(
    agent: &Path,
    native: &str,
    pid: i32,
) -> Result<NativeSessionTarget> {
    // Its extension opens its control as pi starts: a moment after its host says it runs.
    for attempt in 0..100 {
        let (candidates, _) = live_pi_with_descriptors(&agent.join("zerolux-links")).await?;
        let running: Vec<_> = candidates
            .into_iter()
            .map(|c| c.target)
            .filter(|target| target.native_session_id == native)
            .collect();
        if let Some(target) = running
            .iter()
            .find(|target| target.native_locator["pid"] == pid)
        {
            return Ok(target.clone());
        }
        // Started through a command file, its process is not the one its host knows.
        if attempt >= 20
            && let Some(newest) = running.into_iter().next()
        {
            return Ok(newest);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    anyhow::bail!("pi started without ZeroLux's extension")
}

/// Owns the private control link, NOT the externally launched pi process.
pub struct PiLink {
    descriptor: PiDescriptor,
    link_id: String,
}
impl PiLink {
    /// A control request to the paired pi integration.
    pub async fn control(&self, request: Value) -> Result<Value> {
        control(&self.descriptor, request).await
    }
    /// Close this link and say whether the native process serves no other workspace.
    pub async fn shutdown(self, runner_stops: bool) -> Result<bool> {
        let reply = control(
            &self.descriptor,
            json!({"method":"stop","link_id":self.link_id,"runner_stops":runner_stops}),
        )
        .await?;
        Ok(reply["remaining"].as_u64().unwrap_or(0) == 0)
    }
}
pub async fn pair_pi(
    target: &NativeSessionTarget,
    base_url: &str,
    workspace_id: &str,
    token: String,
    resume: bool,
) -> Result<PiLink> {
    ensure!(target.harness == Harness::Pi, "This target is not pi");
    let path = target.native_locator["descriptor"]
        .as_str()
        .context("No live pi descriptor")?;
    let record = descriptor(Path::new(path)).await?;
    ensure!(
        record.instance_id == target.native_locator["instance_id"]
            && record.native_session_id == target.native_session_id
            && record.workspace.same_as(&target.workspace),
        "The pi process changed before pairing"
    );
    let actual = control(&record, json!({"method":"describe"})).await?;
    ensure!(
        actual["instance_id"] == record.instance_id
            && actual["native_session_id"] == target.native_session_id
            && actual["workspace"]
                .as_str()
                .is_some_and(|said| said.same_as(&target.workspace))
            && (resume || actual["busy"] == false),
        "The pi session changed or is busy"
    );
    let executable = crate::platform::subscriber(
        &std::env::current_exe()?.canonical()?,
        &actual,
        crate::platform::carried(),
    )?;
    let paired = control(
        &record,
        // The workspace identity lets pi tell a relink by the same kernel from a different
        // workspace claiming a session it already serves.
        json!({"method":"pair","native_session_id":target.native_session_id,
        "workspace":target.workspace,"workspace_id":workspace_id,"base_url":base_url,"token":token,"executable":executable}),
    )
    .await?;
    let link_id = text(&paired, "link_id")?;
    Ok(PiLink {
        descriptor: record,
        link_id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_found_session_keeps_its_whole_title() {
        let long = "Release notes ".repeat(40);
        assert_eq!(title(&json!({"name": long}), "name", "Session"), long);
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn a_pi_descriptor_is_read_whatever_its_size() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pi.json");
        std::fs::write(
            &path,
            json!({"version": 1, "instance_id": "instance", "endpoint": "/control.sock",
                "nonce": "a".repeat(64), "native_session_id": "native", "workspace": "/work",
                "described": "x".repeat(100_000)})
            .to_string(),
        )
        .unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(descriptor(&path).await.unwrap().native_session_id, "native");
    }
    #[test]
    fn claude_projects_only_metadata_and_does_not_invent_activity_or_attach() {
        let input = json!([
            {"sessionId":"a","cwd":"/work","name":"aspen","pid":123,"kind":"interactive","status":"idle","startedAt":100,"secret":"never"},
            {"sessionId":"b","cwd":"/work","name":"birch","id":"bg","kind":"background","state":"blocked","startedAt":200}
        ]);
        let candidates = claude_candidates(&input).unwrap();
        let public =
            serde_json::to_string(&candidates.iter().map(|c| &c.public).collect::<Vec<_>>())
                .unwrap();
        assert!(!public.contains("never") && !public.contains("socket") && !public.contains("pid"));
        assert_eq!(
            candidates[0].target.native_locator["socket"],
            "/tmp/cc-socks/123.sock"
        );
        assert!(candidates[1].target.native_locator["pid"].is_null());
        assert!(
            candidates
                .iter()
                .all(|c| c.public.last_activity_at.is_none()
                    && c.public.availability == "attention"
                    && !c.public.can_create_context)
        );
    }
    #[test]
    fn ids_are_stable_and_distinguish_native_runtime_and_thread() {
        let make = |native: &str, endpoint: &str| {
            candidate(
                NativeSessionTarget {
                    harness: Harness::Codex,
                    native_session_id: native.into(),
                    title: "friendly".into(),
                    workspace: "/work".into(),
                    native_locator: json!({"endpoint":endpoint}),
                },
                None,
                true,
                "test",
            )
            .public
            .id
        };
        assert_eq!(make("thread-a", "runtime-a"), make("thread-a", "runtime-a"));
        assert_ne!(make("thread-a", "runtime-a"), make("thread-b", "runtime-a"));
        assert_ne!(make("thread-a", "runtime-a"), make("thread-a", "runtime-b"));
    }
    /// Each harness keeps its sessions in the home Node's `os.homedir()` gives: `USERPROFILE`
    /// on Windows, where `HOME` is usually not set, `HOME` elsewhere, else the user's own
    /// record; unless its own setting names a folder.
    #[test]
    fn each_harness_folder_is_found_in_the_home_it_uses() {
        let home = crate::platform::home().unwrap();
        if let Some(named) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
            assert_eq!(home.as_os_str(), named);
        }
        let own = |setting: &str, default: PathBuf| {
            std::env::var_os(setting)
                .filter(|value| !value.is_empty())
                .map_or(default, PathBuf::from)
        };
        assert_eq!(
            crate::claude::projects().unwrap(),
            own("CLAUDE_CONFIG_DIR", home.join(".claude")).join("projects")
        );
        assert_eq!(
            codex_home(&crate::homes::Homes::own()).unwrap(),
            own("CODEX_HOME", home.join(".codex"))
        );
        assert_eq!(
            agent_dir().unwrap(),
            own("PI_CODING_AGENT_DIR", home.join(".pi").join("agent"))
        );
    }

    /// A stand-in for a live pi's control, as its extension serves it: each connection reads one
    /// request line and gets `answer`'s reply, on a Unix socket or a Windows named pipe. The
    /// requests are kept, in order.
    async fn fake_pi(
        dir: &Path,
        answer: impl Fn(&Value) -> Value + Send + Sync + 'static,
    ) -> (
        String,
        std::sync::Arc<std::sync::Mutex<Vec<Value>>>,
        tokio::task::JoinHandle<()>,
    ) {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let asked = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let kept = asked.clone();
        let reply = move |line: &str| {
            let request: Value = serde_json::from_str(line).unwrap();
            kept.lock().unwrap().push(request.clone());
            format!("{}\n", answer(&request))
        };
        #[cfg(unix)]
        {
            let endpoint = dir.join("pi.sock");
            let listener = tokio::net::UnixListener::bind(&endpoint).unwrap();
            let server = tokio::spawn(async move {
                loop {
                    let (stream, _) = listener.accept().await.unwrap();
                    let mut stream = BufReader::new(stream);
                    let mut line = String::new();
                    stream.read_line(&mut line).await.unwrap();
                    let text = reply(&line);
                    stream.get_mut().write_all(text.as_bytes()).await.unwrap();
                    let _ = stream.get_mut().shutdown().await;
                }
            });
            (endpoint.to_string_lossy().into_owned(), asked, server)
        }
        #[cfg(windows)]
        {
            use tokio::net::windows::named_pipe::ServerOptions;
            let _ = dir;
            let endpoint = format!(r"\\.\pipe\zerolux-test-pi-{}", uuid::Uuid::new_v4());
            let name = endpoint.clone();
            let mut pipe = ServerOptions::new()
                .first_pipe_instance(true)
                .create(&name)
                .unwrap();
            let server = tokio::spawn(async move {
                loop {
                    pipe.connect().await.unwrap();
                    let connected = pipe;
                    pipe = ServerOptions::new().create(&name).unwrap();
                    let mut stream = BufReader::new(connected);
                    let mut line = String::new();
                    stream.read_line(&mut line).await.unwrap();
                    let text = reply(&line);
                    // Closed once written: the client reads it, then the end.
                    stream.get_mut().write_all(text.as_bytes()).await.unwrap();
                }
            });
            (endpoint, asked, server)
        }
    }

    /// pi says its folder as its runtime resolves it, and the kernel compared that, as text, with
    /// its own resolution: on Windows Bun's `realpath` (libuv's) drops `\\?\` at any length,
    /// where the kernel keeps it past 260 characters (on a share it keeps `\\?\UNC\`), so the
    /// live pi of such a folder was never found and its session never linked. It is found, and
    /// paired, in its own words, which its side of the link compares.
    #[tokio::test]
    async fn a_live_pi_is_found_and_paired_whatever_form_it_says_its_folder_in() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonical().unwrap();
        let said = if cfg!(windows) {
            // A folder past 260 characters, as libuv writes it: without the prefix.
            let mut deep = root.clone();
            while deep.as_os_str().len() <= 300 {
                deep.push("a-folder-of-a-project-deep-in-its-tree");
            }
            std::fs::create_dir_all(&deep).unwrap();
            let said = deep.to_string_lossy().into_owned();
            // The control: the kernel's own resolution writes it otherwise.
            assert_ne!(deep.canonical().unwrap().to_string_lossy(), said);
            said
        } else {
            let work = root.join("work");
            std::fs::create_dir(&work).unwrap();
            format!("{}/.", work.display())
        };
        let described = json!({"ok":true,"instance_id":"instance","native_session_id":"native",
            "workspace":said,"title":"pi test","busy":false,"paired":false});
        let (endpoint, asked, server) = fake_pi(&root, move |request| {
            match request["method"].as_str() {
                Some("describe") => described.clone(),
                // Its control refuses a request that names a folder other than its own words.
                Some("pair") if request["workspace"] == described["workspace"] => {
                    json!({"ok":true,"link_id":"link"})
                }
                _ => json!({"ok":false,"error":"Native session changed"}),
            }
        })
        .await;
        let registry = root.join("registry");
        std::fs::create_dir(&registry).unwrap();
        let descriptor = registry.join("instance.json");
        std::fs::write(
            &descriptor,
            json!({"version":1,"instance_id":"instance","endpoint":endpoint,
                "nonce":"a".repeat(64),"native_session_id":"native","workspace":said})
            .to_string(),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&descriptor, std::fs::Permissions::from_mode(0o600)).unwrap();
        }
        let (candidates, _) = live_pi_with_descriptors(&registry).await.unwrap();
        assert_eq!(candidates.len(), 1, "the live pi is found");
        assert_eq!(candidates[0].target.workspace, said);
        assert_eq!(candidates[0].public.availability, "attachable");
        pair_pi(
            &candidates[0].target,
            "http://127.0.0.1:9",
            "workspace",
            "token".into(),
            false,
        )
        .await
        .unwrap();
        assert!(asked.lock().unwrap().iter().any(|r| r["method"] == "pair"));
        server.abort();
    }

    #[tokio::test]
    async fn malformed_selection_is_rejected_before_any_discovery_io() {
        assert!(resolve_any("../../personal").await.is_err());
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn pi_discovery_proves_liveness_without_pairing_or_exposing_nonce() {
        use tokio::net::UnixListener;
        let dir = tempfile::tempdir().unwrap();
        let socket = dir.path().join("p.sock");
        let listener = UnixListener::bind(&socket).unwrap();
        let registry = dir.path().join("registry");
        tokio::fs::create_dir(&registry).await.unwrap();
        let descriptor = registry.join("instance.json");
        let workspace = dir
            .path()
            .canonical()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        tokio::fs::write(&descriptor, json!({"version":1,"instance_id":"instance","endpoint":socket,"nonce":"a".repeat(64),"native_session_id":"native","workspace":workspace}).to_string()).await.unwrap();
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(&descriptor, std::fs::Permissions::from_mode(0o600))
            .await
            .unwrap();
        let actual = json!({"ok":true,"instance_id":"instance","native_session_id":"native","workspace":workspace,"title":"pi test","busy":false,"paired":false});
        let server = tokio::spawn(async move {
            use tokio::io::{AsyncBufReadExt, BufReader};
            let (stream, _) = listener.accept().await.unwrap();
            let mut stream = BufReader::new(stream);
            let mut line = String::new();
            stream.read_line(&mut line).await.unwrap();
            let request: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(request["method"], "describe");
            assert_eq!(request["nonce"], "a".repeat(64));
            stream
                .get_mut()
                .write_all(format!("{actual}\n").as_bytes())
                .await
                .unwrap();
        });
        let candidates = live_pi(&registry).await.unwrap();
        server.await.unwrap();
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].public.availability, "attachable");
        let public = serde_json::to_string(&candidates[0].public).unwrap();
        assert!(
            !public.contains(&"a".repeat(64))
                && !public.contains("descriptor")
                && !public.contains("endpoint")
        );
        assert!(live_pi(&registry).await.unwrap().is_empty()); // stale socket is never attachable
    }

    /// The catalogue comes from a live pi and can be large; a live pi that cannot list keeps
    /// its own candidate and is reported; without a live pi the catalogue is unavailable.
    #[cfg(unix)]
    #[tokio::test]
    async fn pi_catalogue_comes_from_a_live_pi_and_may_exceed_a_control_message() {
        use std::sync::{
            Arc,
            atomic::{AtomicBool, Ordering},
        };
        use tokio::net::UnixListener;
        let dir = tempfile::tempdir().unwrap();
        let socket = dir.path().join("p.sock");
        let listener = UnixListener::bind(&socket).unwrap();
        let registry = dir.path().join("registry");
        tokio::fs::create_dir(&registry).await.unwrap();
        let workspace = dir
            .path()
            .canonical()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        tokio::fs::write(registry.join("instance.json"), json!({"version":1,"instance_id":"instance","endpoint":socket,"nonce":"a".repeat(64),"native_session_id":"native","workspace":workspace}).to_string()).await.unwrap();
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(
            registry.join("instance.json"),
            std::fs::Permissions::from_mode(0o600),
        )
        .await
        .unwrap();
        let describe = json!({"ok":true,"instance_id":"instance","native_session_id":"native","workspace":workspace,"title":"pi test","busy":false,"paired":false});
        // 1500 past sessions of other projects plus the live one: well over 64 KiB.
        let mut sessions: Vec<Value> = (0..1500)
            .map(|i| json!({"native_session_id":format!("past-{i}"),"title":format!("Past session {i}"),"workspace":format!("/projects/{i}"),"last_activity_at":1000+i,"path":format!("/sessions/past-{i}.jsonl")}))
            .collect();
        sessions.push(json!({"native_session_id":"native","title":"pi test","workspace":workspace,"last_activity_at":777,"path":"/sessions/native.jsonl"}));
        let catalogue = json!({"ok":true,"sessions":sessions}).to_string();
        assert!(catalogue.len() > 64 * 1024);
        let refuse_listing = Arc::new(AtomicBool::new(false));
        let refuse_flag = refuse_listing.clone();
        let server = tokio::spawn(async move {
            use tokio::io::{AsyncBufReadExt, BufReader};
            loop {
                let (stream, _) = listener.accept().await.unwrap();
                let mut stream = BufReader::new(stream);
                let mut line = String::new();
                stream.read_line(&mut line).await.unwrap();
                let request: Value = serde_json::from_str(&line).unwrap();
                assert_eq!(request["nonce"], "a".repeat(64));
                let reply = match request["method"].as_str().unwrap() {
                    "describe" => describe.to_string(),
                    // The socket closes without an answer.
                    "sessions" if refuse_flag.load(Ordering::SeqCst) => continue,
                    "sessions" => catalogue.clone(),
                    other => panic!("unexpected method {other}"),
                };
                stream
                    .get_mut()
                    .write_all(format!("{reply}\n").as_bytes())
                    .await
                    .unwrap();
                let _ = stream.get_mut().shutdown().await;
            }
        });
        let (candidates, partial) = discover_pi_in(&registry).await.unwrap();
        assert!(partial.is_none());
        assert_eq!(candidates.len(), 1501);
        let live = candidates
            .iter()
            .find(|c| c.target.native_session_id == "native")
            .unwrap();
        assert_eq!(live.public.availability, "attachable");
        assert_eq!(
            live.public.last_activity_at,
            Some(777),
            "activity merged from the catalogue"
        );
        let past = candidates
            .iter()
            .find(|c| c.target.native_session_id == "past-7")
            .unwrap();
        assert_eq!(past.public.availability, "attention");
        assert_eq!(past.public.workspace, "/projects/7");
        assert!(
            !serde_json::to_string(&past.public)
                .unwrap()
                .contains("/sessions/")
        );

        // The live pi cannot list: its own candidate stays, and the gap is reported.
        refuse_listing.store(true, Ordering::SeqCst);
        let (candidates, partial) = discover_pi_in(&registry).await.unwrap();
        assert_eq!(candidates.len(), 1);
        assert!(partial.is_some());
        server.abort();

        // No live pi: the catalogue is unavailable, not empty.
        tokio::fs::remove_file(registry.join("instance.json"))
            .await
            .unwrap();
        assert!(discover_pi_in(&registry).await.is_err());
    }

    #[tokio::test]
    async fn saved_claude_sessions_are_listed_with_their_folder_and_latest_title() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("-work");
        std::fs::create_dir(&project).unwrap();
        let id = "3aad9b7c-8834-4fd0-bad4-db1e33573f3d";
        let work = if cfg!(windows) { r"C:\work" } else { "/work" };
        let lines = [
            json!({"type":"mode","sessionId":id}),
            json!({"type":"user","cwd":work,"sessionId":id}),
            json!({"type":"ai-title","aiTitle":"First","sessionId":id}),
            json!({"type":"custom-title","customTitle":"Release","sessionId":id}),
            json!({"type":"ai-title","aiTitle":"Later","sessionId":id}),
        ];
        let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
        std::fs::write(project.join(format!("{id}.jsonl")), text).unwrap();
        std::fs::write(project.join("notes.jsonl"), "{}\n").unwrap();
        std::fs::write(
            project.join("4be6ac03-dbca-45f4-9ef5-1ee0ff9f783b.jsonl"),
            "{\"type\":\"mode\"}\n",
        )
        .unwrap();
        let found = claude_history_in(root.path(), here).await.unwrap();
        assert_eq!(found.len(), 1);
        let saved = &found[0];
        assert_eq!(saved.target.native_session_id, id);
        assert_eq!(saved.target.workspace, work);
        assert_eq!(saved.public.title, "Release");
        assert_eq!(saved.public.availability, "attention");
        assert!(saved.public.last_activity_at.is_some());
        assert!(
            claude_history_in(&root.path().join("missing"), here)
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn saved_claude_sessions_without_a_title_are_named_by_their_first_words_and_dated_by_their_last_message()
     {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("-work");
        std::fs::create_dir(&project).unwrap();
        let work = if cfg!(windows) { r"C:\work" } else { "/work" };
        let write = |id: &str, lines: &[Value]| {
            let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
            std::fs::write(project.join(format!("{id}.jsonl")), text).unwrap();
        };
        let command = json!({"type":"user","cwd":work,"message":{"role":"user","content":"<command-name>/model</command-name>\n<command-args>opus</command-args>"}});
        let asked = "11111111-1111-4111-8111-111111111111";
        write(
            asked,
            &[
                json!({"type":"user","cwd":work,"isMeta":true,"message":{"role":"user","content":"<local-command-caveat>notes</local-command-caveat>"}}),
                command.clone(),
                json!({"type":"user","cwd":work,"timestamp":"2026-10-01T10:00:00Z","message":{"role":"user","content":[{"type":"text","text":"\n  Fix the login  \nthen deploy"}]}}),
                json!({"type":"assistant","cwd":work,"timestamp":"2026-10-02T12:30:00Z","message":{"role":"assistant","content":[]}}),
                json!({"type":"mode","mode":"normal"}),
                json!({"type":"permission-mode","permissionMode":"auto"}),
            ],
        );
        let typed = "22222222-2222-4222-8222-222222222222";
        write(typed, &[command]);
        let member = "33333333-3333-4333-8333-333333333333";
        write(
            member,
            &[
                json!({"type":"user","cwd":work,"agentName":"reviewer","message":{"role":"user","content":"<teammate-message teammate_id=\"lead\">\nReview it</teammate-message>"}}),
            ],
        );
        let found = claude_history_in(root.path(), here).await.unwrap();
        let of = |id: &str| {
            found
                .iter()
                .find(|c| c.target.native_session_id == id)
                .unwrap()
                .public
                .clone()
        };
        assert_eq!(of(asked).title, "Fix the login");
        assert_eq!(
            of(asked).last_activity_at,
            Some(
                chrono::DateTime::parse_from_rfc3339("2026-10-02T12:30:00Z")
                    .unwrap()
                    .timestamp_millis()
            )
        );
        assert_eq!(of(typed).title, "/model opus");
        assert_eq!(of(member).title, "reviewer");
    }

    /// The saved sessions are files: they are listed when Claude Code cannot list its running
    /// ones, as with agent view off or no `claude` on the PATH, and that is said. Here a
    /// session of Claude Desktop's Code tab, in the worktree Desktop made for it.
    #[tokio::test]
    async fn saved_claude_sessions_are_listed_when_its_running_ones_cannot_be() {
        let root = tempfile::tempdir().unwrap();
        let (worktree, folder) = if cfg!(windows) {
            (
                r"C:\Users\owner\work\.claude\worktrees\brave-fox",
                "C--Users-owner-work--claude-worktrees-brave-fox",
            )
        } else {
            (
                "/home/owner/work/.claude/worktrees/brave-fox",
                "-home-owner-work--claude-worktrees-brave-fox",
            )
        };
        let project = root.path().join(folder);
        std::fs::create_dir(&project).unwrap();
        let id = "3aad9b7c-8834-4fd0-bad4-db1e33573f3d";
        let line = json!({"type":"user","cwd":worktree,"entrypoint":"claude-desktop",
            "sessionId":id,"message":{"role":"user","content":"Fix the build"}});
        std::fs::write(project.join(format!("{id}.jsonl")), format!("{line}\n")).unwrap();
        let refused = || Err(anyhow::anyhow!("agent view is off"));
        let saved = claude_history_in(root.path(), here).await.unwrap();
        let (found, partial) = claude_sessions(refused(), saved.clone()).await.unwrap();
        let ids: Vec<&str> = found
            .iter()
            .map(|c| c.target.native_session_id.as_str())
            .collect();
        assert_eq!(ids, [id]);
        assert_eq!(found[0].public.workspace, worktree);
        assert!(partial.is_some());
        let (found, partial) = claude_sessions(Ok(json!([])), saved).await.unwrap();
        assert_eq!(found.len(), 1);
        assert!(partial.is_none());
        // Nothing to show at all: Claude Code's discovery is unavailable.
        assert!(claude_sessions(refused(), Vec::new()).await.is_err());
    }

    /// A saved session is where Claude Code says it is: where it moved it last (`/cd`, a
    /// worktree), else where it began. A session Claude Desktop prepared in advance begins in a
    /// folder of its own and moves to the chosen one at once: it is that project's. Records as
    /// issues of anthropics/claude-code show them (#87958, #111060), read the way the official
    /// TypeScript SDK reads them: the last `relocated` of the transcript's end, else the first
    /// `cwd`.
    #[tokio::test]
    async fn saved_claude_sessions_are_where_claude_code_moved_them() {
        let root = tempfile::tempdir().unwrap();
        let base = PathBuf::from(if cfg!(windows) {
            r"C:\Users\owner"
        } else {
            "/home/owner"
        });
        let place = |parts: &[&str]| {
            parts
                .iter()
                .fold(base.clone(), |path, part| path.join(part))
                .to_string_lossy()
                .into_owned()
        };
        let (spare, project, other) = (
            place(&[".claude", "spares", "spare-x7k2"]),
            place(&["work"]),
            place(&["elsewhere"]),
        );
        let write = |id: &str, lines: &[Value]| {
            let folder = root.path().join("-somewhere");
            std::fs::create_dir_all(&folder).unwrap();
            let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
            std::fs::write(folder.join(format!("{id}.jsonl")), text).unwrap();
        };
        let said = |cwd: &str, id: &str, text: &str| json!({"type":"user","cwd":cwd,"sessionId":id,"message":{"role":"user","content":text}});
        let moved =
            |cwd: &str, id: &str| json!({"type":"relocated","relocatedCwd":cwd,"sessionId":id});
        let prepared = "11111111-1111-4111-8111-111111111111";
        write(
            prepared,
            &[
                json!({"type":"mode","sessionId":prepared,"cwd":spare}),
                moved(&project, prepared),
                said(&project, prepared, "Fix the login"),
            ],
        );
        let back = "22222222-2222-4222-8222-222222222222";
        write(
            back,
            &[
                said(&project, back, "Look elsewhere"),
                moved(&other, back),
                said(&other, back, "Now here"),
                moved(&project, back),
            ],
        );
        let away = "33333333-3333-4333-8333-333333333333";
        write(away, &[said(&project, away, "Go"), moved(&other, away)]);
        let stayed = "44444444-4444-4444-8444-444444444444";
        write(stayed, &[said(&project, stayed, "Stay")]);
        let found = claude_history_in(root.path(), here).await.unwrap();
        let folder = |id: &str| {
            found
                .iter()
                .find(|c| c.target.native_session_id == id)
                .unwrap()
                .public
                .workspace
                .clone()
        };
        assert_eq!(folder(prepared), project);
        assert_eq!(folder(back), project);
        assert_eq!(folder(away), other);
        assert_eq!(folder(stayed), project);
    }

    /// Claude Desktop runs a session in a WSL distribution, where Claude Code keeps its transcript
    /// (code.claude.com/docs/en/desktop-wsl). While the distribution runs, the session is listed
    /// in its folder as this computer reaches it, and its record reads from here; once the
    /// distribution is stopped, nothing of it is opened, not even to compare its folder, so
    /// nothing starts it again. The CI installs the distribution it names in `ZEROLUX_TEST_WSL`.
    #[tokio::test]
    async fn claude_sessions_in_a_running_wsl_are_listed_and_a_stopped_one_stays_stopped() {
        use std::io::Write;
        let Some(distribution) = std::env::var("ZEROLUX_TEST_WSL")
            .ok()
            .filter(|name| cfg!(windows) && !name.is_empty())
        else {
            return;
        };
        let wsl = |args: &[&str], input: &str| {
            let mut child = crate::platform::std_command(crate::platform::executable("wsl"))
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .spawn()
                .unwrap();
            child
                .stdin
                .take()
                .unwrap()
                .write_all(input.as_bytes())
                .unwrap();
            assert!(child.wait().unwrap().success(), "wsl {args:?}");
        };
        let id = uuid::Uuid::new_v4().to_string();
        let line = json!({"type":"user","cwd":"/root/proj","sessionId":id,
            "message":{"role":"user","content":"Fix the build"}});
        let folder = "/root/.claude/projects/-root-proj";
        let write = format!("mkdir -p /root/proj {folder} && cat > {folder}/{id}.jsonl");
        wsl(
            &["-d", &distribution, "-u", "root", "--", "sh", "-c", &write],
            &format!("{line}\n"),
        );
        let found = wsl_history().await;
        let session = found
            .iter()
            .find(|candidate| candidate.target.native_session_id == id)
            .expect("listed while its distribution runs");
        let reached = format!(r"\\wsl.localhost\{distribution}\root\proj");
        assert_eq!(session.public.workspace, reached);
        assert_eq!(session.target.native_locator["wsl"], distribution.as_str());
        let transcript = session.target.native_locator["transcript"]
            .as_str()
            .unwrap();
        assert!(std::fs::read_to_string(transcript).unwrap().contains(&id));
        wsl(&["--terminate", &distribution], "");
        assert!(!running_wsl().await.contains(&distribution));
        assert!(
            wsl_history()
                .await
                .iter()
                .all(|candidate| candidate.target.native_session_id != id)
        );
        assert!(reached.within(format!(r"\\wsl.localhost\{distribution}")));
        assert!(reached.same_as(format!(r"\\?\UNC\wsl.localhost\{distribution}\root\proj")));
        assert!(
            !running_wsl().await.contains(&distribution),
            "looking at a stopped distribution started it"
        );
    }

    #[tokio::test]
    async fn codex_threads_without_a_name_are_named_by_their_first_words() {
        assert_eq!(
            codex_title(&json!({"name":"Release","preview":"ship"}), None).await,
            "Release"
        );
        assert_eq!(
            codex_title(&json!({"name":null,"preview":"\nShip it\nnow"}), None).await,
            "Ship it"
        );
        let dir = tempfile::tempdir().unwrap();
        let rollout = dir.path().join("rollout.jsonl");
        let lines = [
            json!({"type":"session_meta","payload":{"id":"t"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"<teammate-message teammate_id=\"lead\">\nAudit the cache\nfully"}}),
        ];
        let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
        std::fs::write(&rollout, text).unwrap();
        let envelope = json!({"preview":"<teammate-message teammate_id=\"lead\">"});
        assert_eq!(
            codex_title(&envelope, rollout.to_str()).await,
            "Audit the cache"
        );
        assert_eq!(
            codex_title(
                &json!({"preview":"<command-name>/model</command-name>"}),
                None
            )
            .await,
            "/model"
        );
    }
}
