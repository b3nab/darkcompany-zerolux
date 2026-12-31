//! Agent Console: what an agent does and produces, read from its native session record.
//!
//! pi's session file, Claude Code's transcript and Codex's rollout are the only source of
//! truth. The kernel reads them as they are, the same way for every harness: it keeps no
//! copy and rewrites nothing.

use std::{
    collections::HashMap,
    io::SeekFrom,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex},
    time::Duration,
};

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::Serialize;
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, BufReader},
    sync::watch,
};

use crate::{
    entity::sessions,
    livekit::LiveKit,
    model::{ChatIdentity, ChatSession},
    native_events::{Event, Item, Tail, of_chat, project, tail},
    platform::Canonical,
    store::{Error, Result, Store},
};

mod claude_edits;
mod lineage;
mod pi_tree;
mod turns;

pub(crate) use turns::turns;

/// A page reads up to this many bytes, but never splits a record.
pub const PAGE_BYTES: u64 = 512 * 1024;
/// How much of a record a page of earlier events reads: its long tool outputs travel cut,
/// so a wide page stays light and holds many events.
const BACK_BYTES: u64 = 2 * 1024 * 1024;
const WATCH_EVERY: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Serialize)]
pub struct Record {
    /// Byte offset of the record in the native file.
    pub at: u64,
    /// The native line, unchanged. A line that is not JSON is kept as a string.
    pub record: Value,
}

#[derive(Debug, Serialize)]
pub struct Page {
    pub session_id: String,
    pub harness: String,
    pub records: Vec<Record>,
    /// Pass as `after` to continue.
    pub next: u64,
    /// The native file's size when read: `next < end` means there is more.
    pub end: u64,
}

/// Paths found by searching, per harness and native identity.
static FOUND: LazyLock<Mutex<HashMap<String, PathBuf>>> = LazyLock::new(Default::default);
/// How each running session's record ends, kept by the watcher as the record grows.
static TAILS: LazyLock<Mutex<HashMap<String, Tail>>> = LazyLock::new(Default::default);

/// Its harness signed in again: of `sessions`, those whose last turn failed only because the
/// sign-in was gone no longer read as failed, until their records say anything new. With a
/// `provider`, only those that failed for that one's sign-in. Answers those that changed.
pub fn signed_in_again(sessions: &[String], provider: Option<&str>) -> Vec<String> {
    let Ok(mut tails) = TAILS.lock() else {
        return Vec::new();
    };
    sessions
        .iter()
        .filter(|id| {
            tails
                .get_mut(*id)
                .filter(|tail| {
                    tail.last_error.as_deref() == Some("signed_out")
                        && provider.is_none_or(|provider| {
                            tail.last_error_provider.as_deref() == Some(provider)
                        })
                })
                .map(|tail| {
                    tail.last_turn = None;
                    tail.last_error = None;
                    tail.last_error_provider = None;
                    tail.last_failure = None;
                })
                .is_some()
        })
        .cloned()
        .collect()
}

/// Whether the session's last turn failed, as far as the watcher has read its record.
pub fn failed_turn(session: &str) -> bool {
    TAILS
        .lock()
        .is_ok_and(|tails| tails.get(session).is_some_and(failed))
}

fn failed(tail: &Tail) -> bool {
    tail.last_turn.as_deref() == Some("error")
}

/// Sessions with how their records end, as far as the watcher has read them.
pub fn with_tails(mut sessions: Vec<ChatSession>) -> Vec<ChatSession> {
    if let Ok(tails) = TAILS.lock() {
        for session in &mut sessions {
            session.tail = tails.get(&session.id).cloned().unwrap_or_default();
        }
    }
    sessions
}

/// How a session's record ends now, read from it: for one the watcher has not looked at yet.
/// None before its harness has written any.
pub(crate) async fn tail_now(session: &sessions::Model) -> Option<Tail> {
    let known = TAILS
        .lock()
        .ok()
        .and_then(|tails| tails.get(&session.id).cloned());
    if known.is_some() {
        return known;
    }
    let row = session.clone();
    let path = tokio::task::spawn_blocking(move || locate(&row))
        .await
        .ok()??;
    size(&path).await.ok()?;
    Some(read_tail(&path, &session.harness).await)
}

/// Codex returns the active rollout on attach and revert. Reverting leaves the old file
/// in place, so its mere existence does not mean it remains the thread's current record.
pub(crate) fn codex_record(thread: &str, path: &Value) {
    if let Some(path) = path.as_str().map(PathBuf::from).filter(|p| p.is_absolute()) {
        FOUND
            .lock()
            .expect("record paths")
            .insert(format!("codex:{thread}"), path);
    }
}

/// Where the session's native record is. None until the harness has written it.
pub fn locate(session: &sessions::Model) -> Option<PathBuf> {
    let locator: Value = serde_json::from_str(&session.native_locator_json).ok()?;
    if session.harness == "pi" {
        return locator["session_file"].as_str().map(PathBuf::from);
    }
    let key = format!("{}:{}", session.harness, session.native_session_id);
    if let Some(path) = FOUND.lock().ok()?.get(&key).filter(|path| path.is_file()) {
        return Some(path.clone());
    }
    // In the harness folders the session runs with.
    let homes = crate::homes::Homes::of_locator(&locator);
    let path = match session.harness.as_str() {
        // A saved session where it was found, as in a WSL distribution; else where it is now.
        "claude-code" => locator["transcript"]
            .as_str()
            .map(PathBuf::from)
            .filter(|path| path.is_file())
            .or_else(|| crate::claude::transcript_path_in(&session.native_session_id, &homes)),
        "codex" => codex_rollout(&session.native_session_id, &homes),
        _ => None,
    }?;
    FOUND.lock().ok()?.insert(key, path.clone());
    Some(path)
}

/// Where a Codex thread's record is now, as Codex finds it by the thread's ID when its own
/// database does not say: `thread/revert` goes on in a new rollout of the same thread, in the
/// folder of its day, and keeps the old one; an archived thread's rollouts move together.
pub(crate) fn codex_rollout(thread: &str, homes: &crate::homes::Homes) -> Option<PathBuf> {
    let root = crate::sessions::codex_home(homes).ok()?;
    newest(rollouts_in(&root), |of, _| of == thread)
}

/// A Codex rollout file's name, as Codex writes it (`RolloutFileName` in codex-rs):
/// `rollout-<time>-<thread>.jsonl`, with `_<rollout>` after the thread for one `thread/revert`
/// made (codex-rs 0.148 and later) and `.zst` once Codex compressed it (0.137 and later). Its
/// time, thread and rollout, which is the thread's own ID in a name without one.
fn rollout_name(name: &str) -> Option<(&str, &str, &str)> {
    let name = name.strip_suffix(".zst").unwrap_or(name);
    let rest = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
    let time = rest.get(..19)?;
    let ids = rest.get(19..)?.strip_prefix('-')?;
    let (thread, rollout) = ids.split_once('_').unwrap_or((ids, ids));
    Some((time, thread, rollout))
}

/// Every rollout of a Codex home: `sessions/YYYY/MM/DD`, and `archived_sessions`.
fn rollouts_in(home: &Path) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: u8, found: &mut Vec<PathBuf>) {
        for path in std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
        {
            if path.is_dir() {
                if depth > 0 {
                    walk(&path, depth - 1, found);
                }
            } else if path
                .file_name()
                .and_then(|n| n.to_str())
                .and_then(rollout_name)
                .is_some()
            {
                found.push(path);
            }
        }
    }
    let mut found = Vec::new();
    walk(&home.join("sessions"), 3, &mut found);
    walk(&home.join("archived_sessions"), 0, &mut found);
    found
}

/// Of the rollouts whose thread and rollout `matches`, the one Codex goes on in: the newest by
/// time and rollout, as Codex picks it; the plain file before the compressed one, which Codex
/// unpacks to write again.
fn newest(found: Vec<PathBuf>, matches: impl Fn(&str, &str) -> bool) -> Option<PathBuf> {
    found
        .into_iter()
        .filter_map(|path| {
            let name = path.file_name()?.to_str()?.to_owned();
            let (time, thread, rollout) = rollout_name(&name)?;
            matches(thread, rollout)
                .then(|| ((time.to_owned(), rollout.to_owned(), !packed(&path)), path))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, path)| path)
}

/// The rollout with this ID: a thread's first is its thread's ID, a revert's its own.
fn rollout_file(home: &Path, rollout: &str) -> Option<PathBuf> {
    newest(rollouts_in(home), |_, of| of == rollout)
}

/// A rollout Codex compressed, as it does with one it has not written for a week when its
/// `local_thread_store_compression` feature is on or a client asks (`rollout/compress`).
fn packed(path: &Path) -> bool {
    path.extension().is_some_and(|extension| extension == "zst")
}

/// Every zstd frame of a compressed rollout, unpacked, in order.
fn unpack(packed: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut input = packed;
    let mut bytes = Vec::new();
    while !input.is_empty() {
        let mut frame = ruzstd::decoding::StreamingDecoder::new(&mut input).map_err(|error| {
            std::io::Error::new(std::io::ErrorKind::InvalidData, error.to_string())
        })?;
        std::io::Read::read_to_end(&mut frame, &mut bytes)?;
    }
    Ok(bytes)
}

/// Compressed rollouts last unpacked, by path, size and time: Codex writes none again before it
/// has unpacked it back into a plain file.
type Unpacked = (PathBuf, u64, Option<std::time::SystemTime>, Arc<Vec<u8>>);
static UNPACKED: LazyLock<Mutex<std::collections::VecDeque<Unpacked>>> =
    LazyLock::new(Default::default);

fn unpacked(path: &Path) -> std::io::Result<Arc<Vec<u8>>> {
    let metadata = std::fs::metadata(path)?;
    let (len, written) = (metadata.len(), metadata.modified().ok());
    if let Some((.., bytes)) = UNPACKED
        .lock()
        .expect("unpacked rollouts")
        .iter()
        .find(|(at, size, time, _)| at == path && *size == len && *time == written)
    {
        return Ok(bytes.clone());
    }
    let bytes = Arc::new(unpack(&std::fs::read(path)?)?);
    let mut kept = UNPACKED.lock().expect("unpacked rollouts");
    kept.retain(|(at, ..)| at != path);
    if kept.len() == 4 {
        kept.pop_front();
    }
    kept.push_back((path.to_owned(), len, written, bytes.clone()));
    Ok(bytes)
}

/// A record's bytes, shared: a compressed rollout's, unpacked.
struct Shared(Arc<Vec<u8>>);

impl AsRef<[u8]> for Shared {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}

pub(crate) trait Body: tokio::io::AsyncRead + tokio::io::AsyncSeek + Send + Unpin {}
impl<T: tokio::io::AsyncRead + tokio::io::AsyncSeek + Send + Unpin> Body for T {}

/// A native record to read and its size: its file, or a compressed rollout's records unpacked.
pub(crate) async fn open(path: &Path) -> std::io::Result<(Box<dyn Body>, u64)> {
    if packed(path) {
        let at = path.to_owned();
        let bytes = tokio::task::spawn_blocking(move || unpacked(&at))
            .await
            .map_err(std::io::Error::other)??;
        let len = bytes.len() as u64;
        return Ok((Box::new(std::io::Cursor::new(Shared(bytes))), len));
    }
    let file = tokio::fs::File::open(path).await?;
    let len = file.metadata().await?.len();
    Ok((Box::new(file), len))
}

/// The same, read without a runtime.
pub(crate) fn open_blocking(path: &Path) -> std::io::Result<Box<dyn std::io::Read + Send>> {
    Ok(if packed(path) {
        Box::new(std::io::Cursor::new(Shared(unpacked(path)?)))
    } else {
        Box::new(std::fs::File::open(path)?)
    })
}

/// A native record's size, as read: a compressed rollout's unpacked.
pub(crate) async fn size(path: &Path) -> std::io::Result<u64> {
    if packed(path) {
        return Ok(open(path).await?.1);
    }
    Ok(tokio::fs::metadata(path).await?.len())
}

/// Complete records from `after`, up to `PAGE_BYTES`. A line still being written is left
/// for the next read.
pub async fn read(path: &Path, after: u64) -> std::io::Result<(Vec<Record>, u64, u64)> {
    lineage::forward(path, after).await
}

/// Every complete record from `after` to the end, and where the next begins: a line still being
/// written is read once it is whole.
pub(crate) async fn read_on(path: &Path, after: u64) -> (Vec<Record>, u64) {
    let (mut records, mut at) = (Vec::new(), after);
    while let Ok((page, next, end)) = read(path, at).await {
        records.extend(page);
        if next <= at {
            break;
        }
        at = next;
        if next >= end {
            break;
        }
    }
    (records, at)
}

async fn read_file(
    path: &Path,
    after: u64,
    cutoff: Option<u64>,
) -> std::io::Result<(Vec<Record>, u64, u64)> {
    let (mut file, len) = open(path).await?;
    let end = cutoff.unwrap_or(len);
    if after > end {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "cursor past the end",
        ));
    }
    file.seek(SeekFrom::Start(after)).await?;
    let mut reader = BufReader::new(file.take(end - after));
    let (mut records, mut next, mut line) = (Vec::new(), after, Vec::new());
    while next < end && next - after < PAGE_BYTES {
        line.clear();
        let read = reader.read_until(b'\n', &mut line).await?;
        if read == 0 || line.last() != Some(&b'\n') {
            break;
        }
        records.extend(record(next, &line));
        next += read as u64;
    }
    Ok((records, next, end.max(next)))
}

/// One native line; a line that is not JSON is kept as a string, an empty one is nothing.
fn record(at: u64, line: &[u8]) -> Option<Record> {
    let text = String::from_utf8_lossy(line);
    let text = text.trim_end();
    (!text.is_empty()).then(|| Record {
        at,
        record: serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.to_owned())),
    })
}

/// Complete records that end at or before `before`, reading back about `budget` bytes but
/// never splitting a record; a line still being written is left out. Returns them in order,
/// with the offset where they start, where the last one ends, and the file's size.
pub async fn read_back(
    path: &Path,
    before: u64,
    budget: u64,
) -> std::io::Result<(Vec<Record>, u64, u64, u64)> {
    lineage::backward(path, before, budget).await
}

async fn back_file(
    path: &Path,
    before: u64,
    budget: u64,
) -> std::io::Result<(Vec<Record>, u64, u64, u64)> {
    let (mut file, end) = open(path).await?;
    let stop = before.min(end);
    let mut start = stop.saturating_sub(budget.max(1));
    loop {
        file.seek(SeekFrom::Start(start)).await?;
        let mut bytes = vec![0; (stop - start) as usize];
        file.read_exact(&mut bytes).await?;
        // Only whole lines: up to the last newline, from the first one unless at the start.
        let tail = bytes.iter().rposition(|b| *b == b'\n').map(|i| i + 1);
        let head = if start == 0 {
            Some(0)
        } else {
            bytes.iter().position(|b| *b == b'\n').map(|i| i + 1)
        };
        match (head, tail) {
            (Some(head), Some(tail)) if head < tail => {
                let mut records = Vec::new();
                let mut at = head;
                for line in bytes[head..tail].split_inclusive(|b| *b == b'\n') {
                    records.extend(record(start + at as u64, line));
                    at += line.len();
                }
                return Ok((records, start + head as u64, start + tail as u64, end));
            }
            // Nothing complete before `stop`.
            _ if start == 0 => return Ok((Vec::new(), 0, 0, end)),
            // A record longer than the window: look further back.
            _ => start = start.saturating_sub((stop - start).max(budget)),
        }
    }
}

impl Store {
    /// The session and where its native record is, for any workspace identity, from the
    /// kernel host that runs it. None until the harness has written it.
    async fn native_record(
        &self,
        who: &ChatIdentity,
        id: &str,
    ) -> Result<(sessions::Model, Option<PathBuf>)> {
        let session = self.observed_session(who, id).await?;
        if session.host_id.as_deref() != self.host() {
            return Err(Error::Invalid(
                "This session runs on another kernel host; read its output there".into(),
            ));
        }
        let path = locate(&session);
        Ok((session, path))
    }

    /// Any workspace identity can read any session's native record, from this host.
    pub async fn native_output(&self, who: &ChatIdentity, id: &str, after: u64) -> Result<Page> {
        let (session, path) = self.native_record(who, id).await?;
        let page = |records, next, end| Page {
            session_id: session.id.clone(),
            harness: session.harness.clone(),
            records,
            next,
            end,
        };
        let Some(path) = path else {
            return if after == 0 {
                Ok(page(Vec::new(), 0, 0))
            } else {
                Err(Error::NotFound)
            };
        };
        let (records, next, end) = read(&path, after).await.map_err(|e| unreadable(e, after))?;
        Ok(page(records, next, end))
    }

    /// The same records in the Agent Console's common model, the same for every harness:
    /// forward from `after`, or back from `before`; with `chat`, only the turns a message of
    /// that chat opened.
    pub async fn native_events(
        &self,
        who: &ChatIdentity,
        id: &str,
        query: EventQuery,
    ) -> Result<EventPage> {
        if query.after.is_some() && query.before.is_some() {
            return Err(Error::Invalid("Read after or before, not both".into()));
        }
        let (session, path) = self.native_record(who, id).await?;
        events_of(&session.id, &session.harness, path, query).await
    }
}

/// The events of a native record at `path`, of `harness`, as `native_events` reads them; for a
/// session's own record or one of its subagents'.
pub(crate) async fn events_of(
    session: &str,
    harness: &str,
    path: Option<PathBuf>,
    query: EventQuery,
) -> Result<EventPage> {
    if query.after.is_some() && query.before.is_some() {
        return Err(Error::Invalid("Read after or before, not both".into()));
    }
    let page = |events, first, next, end, branched| EventPage {
        session_id: session.to_owned(),
        harness: harness.to_owned(),
        events,
        first,
        next,
        end,
        branched,
    };
    let Some(path) = path else {
        return if query.after.unwrap_or(0) == 0 {
            Ok(page(Vec::new(), 0, 0, 0, None))
        } else {
            Err(Error::NotFound)
        };
    };
    let chat = query.chat.as_deref();
    let cursor = query.before.or(query.after).unwrap_or(0);
    // pi keeps every branch in its file: its reader is given the one it stands on.
    let sight = if harness == "pi" {
        Some(
            pi_tree::sight(&path)
                .await
                .map_err(|e| unreadable(e, cursor))?,
        )
    } else {
        None
    };
    let (sight, branched) = (sight.as_deref(), sight.as_ref().map(|sight| sight.branched));
    match query.before {
        None => {
            let after = query.after.unwrap_or(0);
            let (mut records, mut next, end) = seen(&path, sight, after)
                .await
                .map_err(|e| unreadable(e, after))?;
            if harness == "claude-code" {
                claude_edits::together(&path, &mut records, None, &mut next, end)
                    .await
                    .map_err(|e| unreadable(e, after))?;
            }
            let mut events = if harness == "claude-code" && chat.is_none() {
                claude_edits::page(&path, &records)
                    .await
                    .map_err(|e| unreadable(e, after))?
            } else {
                project(harness, &records)
            };
            if let Some(chat) = chat {
                let opened = opening_chat(&path, harness, sight, after)
                    .await
                    .map_err(|e| unreadable(e, after))?;
                events = of_chat(events, chat, opened);
            }
            Ok(page(events, after, next, end, branched))
        }
        Some(before) => {
            let (events, first, stop, end) = back(&path, harness, sight, before, chat, BACK_BYTES)
                .await
                .map_err(|e| unreadable(e, before))?;
            Ok(page(events, first, stop, end, branched))
        }
    }
}

/// `read`, as a session's reader is given its record: of pi's, the branch in sight alone.
async fn seen(
    path: &Path,
    sight: Option<&pi_tree::Sight>,
    after: u64,
) -> std::io::Result<(Vec<Record>, u64, u64)> {
    match sight {
        Some(sight) => sight.forward(path, after).await,
        None => read(path, after).await,
    }
}

/// `read_back`, the same way.
async fn seen_back(
    path: &Path,
    sight: Option<&pi_tree::Sight>,
    before: u64,
    budget: u64,
) -> std::io::Result<(Vec<Record>, u64, u64, u64)> {
    match sight {
        Some(sight) => sight.backward(path, before, budget).await,
        None => read_back(path, before, budget).await,
    }
}

pub(crate) fn unreadable(error: std::io::Error, cursor: u64) -> Error {
    if error.kind() == std::io::ErrorKind::NotFound {
        Error::NotFound
    } else if cursor > 0
        && matches!(
            error.kind(),
            std::io::ErrorKind::InvalidInput | std::io::ErrorKind::UnexpectedEof
        )
    {
        Error::Invalid("The native record changed; read it again from the start".into())
    } else {
        Error::RecordUnavailable(error)
    }
}

/// How far back a request may look for the input that opened a turn.
const SCAN_BYTES: u64 = 32 * 1024 * 1024;

/// The chat of the turn already in progress at `at`: the last input before it.
async fn opening_chat(
    path: &Path,
    harness: &str,
    sight: Option<&pi_tree::Sight>,
    at: u64,
) -> std::io::Result<Option<String>> {
    let mut before = at;
    while before > 0 && at - before < SCAN_BYTES {
        let (records, first, _, _) = seen_back(path, sight, before, PAGE_BYTES).await?;
        if let Some(chat) =
            project(harness, &records)
                .iter()
                .rev()
                .find_map(|item| match &item.event {
                    Event::Input { chat, .. } => Some(chat.clone()),
                    _ => None,
                })
        {
            return Ok(chat);
        }
        if first >= before {
            break;
        }
        before = first;
    }
    Ok(None)
}

/// A page back from `before`. With a chat, only whole turns of it: a page ends at the input
/// that opened its first turn, and reading continues further back, within `SCAN_BYTES`,
/// until a turn of that chat is found. Every record is read and projected once.
async fn back(
    path: &Path,
    harness: &str,
    sight: Option<&pi_tree::Sight>,
    before: u64,
    chat: Option<&str>,
    budget: u64,
) -> std::io::Result<(Vec<Item>, u64, u64, u64)> {
    // A page ends where its last whole record does, never inside a line still being written.
    let (mut records, mut first, mut stop, end) = seen_back(path, sight, before, budget).await?;
    if harness == "claude-code" {
        claude_edits::together(path, &mut records, Some(&mut first), &mut stop, end).await?;
    }
    let Some(chat) = chat else {
        let events = if harness == "claude-code" {
            claude_edits::page(path, &records).await?
        } else {
            project(harness, &records)
        };
        return Ok((events, first, stop, end));
    };
    let mut events = project(harness, &records);
    loop {
        if let Some(index) = events
            .iter()
            .position(|item| matches!(item.event, Event::Input { .. }))
        {
            let from = events[index].at;
            let found = of_chat(events[index..].to_vec(), chat, None);
            if !found.is_empty() || from == 0 || stop - from >= SCAN_BYTES {
                return Ok((found, from, stop, end));
            }
            // Only other chats' turns from here on: what precedes still needs its opener.
            events.truncate(index);
        }
        if first == 0 || stop - first >= SCAN_BYTES {
            return Ok((Vec::new(), first, stop, end));
        }
        let (older, older_first, _, _) = seen_back(path, sight, first, budget).await?;
        let mut older = project(harness, &older);
        older.append(&mut events);
        (events, first) = (older, older_first);
    }
}

#[derive(Debug, Default, Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EventQuery {
    pub after: Option<u64>,
    pub before: Option<u64>,
    pub chat: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct EventPage {
    pub session_id: String,
    pub harness: String,
    pub events: Vec<Item>,
    /// Where this page starts: pass as `before` for earlier events; 0 at the beginning.
    pub first: u64,
    /// Where this page ends: pass as `after` for later events.
    pub next: u64,
    /// The native file's size when read: `next < end` means there is more.
    pub end: u64,
    /// Of pi's record, served by the branch it stands on: where it last took another one.
    /// Whoever holds events read under another value reads again from the end, as what
    /// they hold may no longer be in sight.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branched: Option<u64>,
}

/// How a native record ends, from its last page: unreadable reads as nothing known.
async fn read_tail(path: &Path, harness: &str) -> Tail {
    let output_at = tokio::fs::metadata(path)
        .await
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|since| since.as_millis() as i64);
    let mut records = read_back(path, u64::MAX, PAGE_BYTES)
        .await
        .map(|(records, ..)| records)
        .unwrap_or_default();
    // Output from a skill running separately belongs in history, but does not
    // start a turn in its parent or replace that turn's failure.
    if harness == "claude-code" {
        records.retain(|row| row.record["subtype"] != "local_command");
    }
    let items = project(harness, &records);
    // When its last step was written: a harness adds bookkeeping to its record long after,
    // so the file's own time is only the last resort.
    let last_step = items.iter().rev().find_map(|item| {
        let time = chrono::DateTime::parse_from_rfc3339(item.time.as_deref()?).ok()?;
        Some(time.timestamp_millis())
    });
    tail(&items, last_step.or(output_at))
}

/// Which of `ids`, inputs ZeroLux handed the session, its record says it read: read back from
/// its end until it is older than `since`, or all of them are found. A note of inputs read
/// counts once the input it is about follows it: one that pi ended before recording says
/// nothing.
pub async fn inputs_read(
    harness: &str,
    path: &Path,
    ids: &[String],
    since: i64,
) -> std::io::Result<Vec<String>> {
    let mut read: Vec<String> = Vec::new();
    let mut before = u64::MAX;
    // Whether the message that follows what is being read, later in the record, is an input.
    let mut input_follows = false;
    loop {
        let (records, start, ..) = read_back(path, before, BACK_BYTES).await?;
        for record in records.iter().rev() {
            if let Some(input) = crate::native_events::message_is_input(harness, &record.record) {
                input_follows = input;
                continue;
            }
            let Some((noted, settled)) =
                crate::native_events::inputs_noted(harness, &record.record)
            else {
                continue;
            };
            if !settled && !input_follows {
                continue;
            }
            for id in noted {
                if ids.iter().any(|asked| asked == id) && !read.iter().any(|found| found == id) {
                    read.push(id.to_owned());
                }
            }
        }
        // The oldest record read with a time says how far back this is.
        let older = records
            .iter()
            .find_map(|record| {
                chrono::DateTime::parse_from_rfc3339(record.record["timestamp"].as_str()?).ok()
            })
            .is_some_and(|time| time.timestamp_millis() < since);
        if records.is_empty() || start == 0 || start >= before || older || read.len() == ids.len() {
            return Ok(read);
        }
        before = start;
    }
}

/// Queued inputs a Claude Code record says the running turn took: `queue-operation` removes
/// with `absorbed_mid_turn`, by the ID their sender gave them.
pub fn absorbed(records: &[Record]) -> Vec<String> {
    records
        .iter()
        .filter(|record| {
            record.record["type"] == "queue-operation"
                && record.record["operation"] == "remove"
                && record.record["reason"] == "absorbed_mid_turn"
        })
        .filter_map(|record| record.record["commandUuid"].as_str().map(str::to_owned))
        .collect()
}

/// The offset distinguishes a new setting of the same objective from a
/// previous judgment. A clear has an offset but no goal.
#[derive(Clone, Default, Serialize, serde::Deserialize)]
pub(crate) struct RecordedGoal {
    pub at: Option<u64>,
    pub goal: Option<crate::live::Goal>,
}

fn clears_goal(r: &Record) -> bool {
    // Avoid projecting tool results and pictures when the watcher scans new rows.
    let content = &r.record["message"]["content"];
    let candidate = |text: &Value| text.as_str().is_some_and(|s| s.contains("/goal"));
    if !candidate(content)
        && !content
            .as_array()
            .is_some_and(|blocks| blocks.iter().any(|b| candidate(&b["text"])))
    {
        return false;
    }
    project("claude-code", std::slice::from_ref(r))
        .iter()
        .any(|item| match &item.event {
            Event::Command { text }
            | Event::Input {
                text, images: None, ..
            } => text.trim() == "/goal clear",
            _ => false,
        })
}

fn goal_status(records: &[Record]) -> Option<RecordedGoal> {
    records.iter().rev().find_map(|r| {
        let row = &r.record;
        if row["isSidechain"] == true {
            return None;
        }
        // After success Claude has already retired the goal. The person's clear
        // command is then the last change on record, with no status attachment.
        if row["type"] == "user" && clears_goal(r) {
            return Some(RecordedGoal {
                at: Some(r.at),
                goal: None,
            });
        }
        let status = &row["attachment"];
        if row["type"] != "attachment" || status["type"] != "goal_status" {
            return None;
        }
        let objective = status["condition"].as_str()?.trim();
        let met = status["met"].as_bool()?;
        if objective.is_empty() {
            return None;
        }
        let cleared = met && status["sentinel"] == true;
        let goal = (!cleared).then(|| crate::live::Goal {
            objective: objective.into(),
            status: if met { "complete" } else { "active" }.into(),
            token_budget: None,
            tokens_used: status["tokens"].as_i64(),
            time_used_seconds: status["durationMs"]
                .as_u64()
                .and_then(|ms| serde_json::Number::from_f64(ms as f64 / 1000.0)),
        });
        Some(RecordedGoal {
            at: Some(r.at),
            goal,
        })
    })
}

/// How much of the record to check just before resuming the scan.
const GOAL_CHECK: usize = 128;

/// The last status (including no goal), and the unfinished line at the end of the file.
struct GoalCursor {
    file: std::fs::Metadata,
    tail: Vec<u8>,
    partial: Vec<u8>,
    last: RecordedGoal,
}

type GoalReader = Arc<tokio::sync::Mutex<Option<GoalCursor>>>;

#[cfg(test)]
tokio::task_local! { static GOAL_BYTES: std::cell::Cell<(usize, usize)>; }

#[cfg(test)]
fn goal_bytes(scanned: usize, checked: usize) {
    let _ = GOAL_BYTES.try_with(|count| {
        let (s, c) = count.get();
        count.set((s + scanned, c + checked));
    });
}

/// A session opened again can have a whole turn of output after its last status.
/// Look back once, then only through what has been added, even if no goal was found.
pub(crate) async fn claude_goal(path: &Path) -> std::io::Result<RecordedGoal> {
    static READERS: LazyLock<Mutex<HashMap<PathBuf, GoalReader>>> = LazyLock::new(Default::default);
    let reader = READERS
        .lock()
        .expect("goal readers")
        .entry(path.to_owned())
        .or_default()
        .clone();
    let mut saved = reader.lock().await;
    let mut file = tokio::fs::File::open(path).await?;
    let meta = file.metadata().await?;
    let mut old = saved.as_ref().filter(|old| {
        crate::platform::same_file(&old.file, &meta)
            && old.file.created().ok() == meta.created().ok()
            && (old.file.len() < meta.len()
                || (old.file.len() == meta.len()
                    && old.file.modified().ok() == meta.modified().ok()))
    });
    // A rewrite can keep the same timestamp, or grow past the old end between reads.
    let mut tail = Vec::with_capacity(GOAL_CHECK);
    if let Some(cursor) = old {
        tail.resize(cursor.tail.len(), 0);
        file.seek(SeekFrom::Start(cursor.file.len() - tail.len() as u64))
            .await?;
        file.read_exact(&mut tail).await?;
        #[cfg(test)]
        goal_bytes(0, tail.len());
        if tail != cursor.tail {
            old = None;
            tail.clear();
        }
    }
    let from = old.map_or(0, |old| old.file.len());
    let mut before = meta.len();
    if let Some(old) = old
        && before == from
    {
        return Ok(old.last.clone());
    }

    let mut partial = None;
    let mut carry = Vec::new();
    let mut last = old.map(|old| old.last.clone()).unwrap_or_default();
    while before > from {
        // Keep a line spanning pages intact, without reading any page twice.
        let start = before
            .saturating_sub(PAGE_BYTES.max(carry.len() as u64))
            .max(from);
        let prefix = old
            .filter(|_| start == from)
            .map_or(&[][..], |old| old.partial.as_slice());
        let size = (before - start) as usize;
        let mut bytes = Vec::with_capacity(prefix.len() + size + carry.len());
        bytes.extend_from_slice(prefix);
        bytes.resize(prefix.len() + size, 0);
        file.seek(SeekFrom::Start(start)).await?;
        file.read_exact(&mut bytes[prefix.len()..]).await?;
        #[cfg(test)]
        goal_bytes(size, 0);
        if before == meta.len() {
            // A short append keeps part of the checked tail. The partial line is already in it.
            let added = &bytes[bytes.len() - size.min(GOAL_CHECK)..];
            tail.drain(..(tail.len() + added.len()).saturating_sub(GOAL_CHECK));
            tail.extend_from_slice(added);
        }
        before = start;
        bytes.extend_from_slice(&carry);
        let head = if start == from {
            0
        } else if let Some(nl) = bytes.iter().position(|b| *b == b'\n') {
            nl + 1
        } else {
            carry = bytes;
            continue;
        };
        if partial.is_none() {
            let end = bytes.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1);
            partial = Some(bytes.split_off(end));
        }
        let mut at = start - prefix.len() as u64 + bytes.len() as u64;
        let found = bytes[head..]
            .split_inclusive(|b| *b == b'\n')
            .rev()
            .find_map(|line| {
                at -= line.len() as u64;
                if !std::str::from_utf8(line)
                    .is_ok_and(|s| s.contains("\"goal_status\"") || s.contains("/goal"))
                {
                    return None;
                }
                goal_status(&[record(at, line)?])
            });
        if let Some(status) = found {
            last = status;
            break;
        }
        bytes.truncate(head);
        carry = bytes;
    }
    *saved = Some(GoalCursor {
        file: meta,
        tail,
        partial: partial.unwrap_or_default(),
        last: last.clone(),
    });
    Ok(last)
}

/// Changes in the transcript that reach the viewer before the integration hears them.
pub(crate) enum Observed {
    Taken(String, Vec<String>),
    Goal(String, Option<crate::live::Goal>),
}

/// Tells the people in the workspace when an agent's native record grows, with how it now
/// ends; clients read the new records over HTTP.
pub(crate) async fn run_watcher(
    store: Store,
    livekit: Arc<LiveKit>,
    observed: tokio::sync::mpsc::UnboundedSender<Observed>,
    mut stop: watch::Receiver<bool>,
) {
    if let Err(error) = store.name_unnamed().await {
        tracing::warn!(
            error = format!("{error:#}"),
            "Sessions kept their harness's name"
        );
    }
    let mut sizes = HashMap::new();
    while !*stop.borrow() {
        if let Err(error) = watch_once(&store, &livekit, &observed, &mut sizes).await {
            tracing::debug!(error = format!("{error:#}"), "Native output watch failed");
        }
        tokio::select! {
            _ = tokio::time::sleep(WATCH_EVERY) => {}
            _ = stop.wait_for(|stopped| *stopped) => break,
        }
    }
}

/// A session's record as last looked at: its file, its size then, and how far its complete
/// records were read.
type Seen = (PathBuf, u64, u64);

async fn watch_once(
    store: &Store,
    livekit: &LiveKit,
    observed: &tokio::sync::mpsc::UnboundedSender<Observed>,
    sizes: &mut HashMap<String, Seen>,
) -> anyhow::Result<()> {
    let sessions = {
        let tx = store.read().await?;
        sessions::Entity::find()
            .filter(sessions::Column::WorkspaceId.eq(store.workspace_id()))
            .filter(sessions::Column::StoppedAt.is_null())
            .all(&tx)
            .await?
    };
    let mut seen = HashMap::new();
    let mut tails = HashMap::new();
    // Sessions whose last turn failed, or no longer did: their history hears it.
    let mut turned = Vec::new();
    for session in sessions
        .into_iter()
        .filter(|s| s.host_id.as_deref() == store.host())
    {
        let Some(path) = tokio::task::spawn_blocking({
            let session = session.clone();
            move || locate(&session)
        })
        .await?
        else {
            continue;
        };
        let Ok(size) = size(&path).await else {
            continue;
        };
        let Ok(end) = lineage::len(&path, size).await else {
            continue;
        };
        // Measured in the same file only: a session can go on in another one.
        let last = sizes
            .get(&session.id)
            .filter(|(seen, ..)| *seen == path)
            .map(|(_, end, read)| (*end, *read));
        let (last, read) = last.unzip();
        let current = TAILS.lock().ok().and_then(|t| t.get(&session.id).cloned());
        let was_failed = current.as_ref().is_some_and(failed);
        let ending = match current {
            Some(ending) if last == Some(end) => ending,
            // Read again only when the record grew, or at first sight.
            _ => read_tail(&path, &session.harness).await,
        };
        // Its new records: since the last look, or at first sight the end of it.
        let named = crate::titles::automatic(&session);
        let mut whole = read.unwrap_or(end);
        if last != Some(end) && (named || session.harness == "claude-code") {
            let from = read
                .filter(|read| *read <= end)
                .unwrap_or_else(|| end.saturating_sub(crate::titles::TAIL));
            let (records, next) = read_on(&path, from).await;
            whole = next;
            let ids = absorbed(&records);
            if read.is_some() && !ids.is_empty() {
                let _ = observed.send(Observed::Taken(session.id.clone(), ids));
            }
            if session.harness == "claude-code"
                && let Some(RecordedGoal { goal, .. }) = goal_status(&records)
            {
                let _ = observed.send(Observed::Goal(session.id.clone(), goal));
            }
            // Named by its harness, or by its first words, until someone names it.
            if named {
                store.follow_title(&session, &path, &records).await?;
            }
        } else if last != Some(end) {
            whole = end;
        }
        // Claude Code moved it (`/cd`, a worktree it entered or left): its folder from now on.
        if session.harness == "claude-code"
            && last != Some(end)
            && let Some(folder) = crate::claude::moved_to(&path).await
            && !folder.same_as(&session.workspace)
        {
            store.follow_session_folder(&session.id, &folder).await?;
        }
        // Grown, or first seen since the kernel started: a client that read before then hears it.
        if last != Some(end) {
            let mut notice = serde_json::to_value(&ending)?;
            notice["type"] = json!("session.output");
            notice["session_id"] = json!(session.id);
            notice["end"] = json!(end);
            livekit
                .notify(&notice, &store.readers(&session.id).await?)
                .await?;
        }
        // pi just failed to renew a sign-in: what it said of its credentials a moment ago no
        // longer stands, and whoever shows its accounts hears it.
        if last != Some(end)
            && session.harness == "pi"
            && ending.last_error.as_deref() == Some("signed_out")
        {
            if let Ok(locator) = serde_json::from_str::<Value>(&session.native_locator_json) {
                crate::accounts::pi_refused(&crate::homes::Homes::of_locator(&locator));
            }
            let mut notice = json!({"type": "accounts.changed", "harness": "pi",
                "host_id": session.host_id, "signed_in": false});
            if let Some(provider) = &ending.last_error_provider {
                notice["provider"] = json!(provider);
            }
            livekit
                .notify(&notice, &store.readers(&session.id).await?)
                .await?;
        }
        if was_failed != failed(&ending) {
            turned.push(session.id.clone());
        }
        tails.insert(session.id.clone(), ending);
        seen.insert(session.id, (path, end, whole));
    }
    if let Ok(mut all) = TAILS.lock() {
        keep_tails(&mut all, sizes.keys(), tails);
    }
    *sizes = seen;
    for id in turned {
        if let Err(error) = store.observe(&id).await {
            tracing::warn!(error = format!("{error:#}"), "Shift kept no turn's end");
        }
    }
    Ok(())
}

/// Every workspace's watcher keeps its own sessions' tails in the one map: it replaces those it
/// saw before with those it sees now, and never touches another workspace's.
fn keep_tails<'a>(
    all: &mut HashMap<String, Tail>,
    before: impl Iterator<Item = &'a String>,
    now: HashMap<String, Tail>,
) {
    for id in before {
        all.remove(id);
    }
    all.extend(now);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_clear_dismisses_a_reached_goal_without_another_status() -> std::io::Result<()> {
        use std::io::Write;
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("goal.jsonl");
        let mut file = std::fs::File::create(&path)?;
        let met = json!({"type":"attachment","attachment":{"type":"goal_status",
            "condition":"finish","met":true,"tokens":24}});
        let command = "<command-name>/goal</command-name>\n<command-message>goal</command-message>\n<command-args>clear</command-args>";
        let clear = json!({"type":"user","message":{"content":command}});
        let output = json!({"type":"system","subtype":"local_command",
            "content":"<local-command-stdout>No goal set</local-command-stdout>"});
        for row in [
            met.clone(),
            output,
            json!({"type":"user","isMeta":true,"message":{"content":command}}),
            json!({"type":"user","isSidechain":true,"message":{"content":command}}),
            json!({"type":"assistant","message":{"content":command}}),
            json!({"type":"user","message":{"content":[{"type":"tool_result","content":command}]}}),
            json!({"type":"user","message":{"content":"explain /goal clear"}}),
            json!({"type":"user","message":{"content":command.replace("clear","clear later")}}),
        ] {
            writeln!(file, "{row}")?;
        }
        let at = file.metadata()?.len();
        write!(file, "{clear}")?;
        let prior = claude_goal(&path).await?;
        assert_eq!(prior.at, Some(0));
        assert_eq!(prior.goal.unwrap().status, "complete");
        writeln!(file)?;
        let cleared = claude_goal(&path).await?;
        assert_eq!(cleared.at, Some(at));
        assert!(cleared.goal.is_none());
        // Live watcher and a cold read both see the command, even with unrelated output.
        writeln!(
            file,
            "{}",
            json!({"type":"system","subtype":"local_command","content":"other"})
        )?;
        let (records, ..) = read_file(&path, 0, None).await?;
        let reopened = dir.path().join("reopened.jsonl");
        std::fs::copy(&path, &reopened)?;
        for seen in [
            goal_status(&records).unwrap(),
            claude_goal(&path).await?,
            claude_goal(&reopened).await?,
        ] {
            assert_eq!(seen.at, Some(at));
            assert!(seen.goal.is_none());
        }
        writeln!(file, "{met}")?;
        assert_eq!(claude_goal(&path).await?.goal.unwrap().status, "complete");
        let typed =
            json!({"type":"user","message":{"content":[{"type":"text","text":"/goal clear"}]}});
        writeln!(file, "{typed}")?;
        assert!(claude_goal(&path).await?.goal.is_none());
        Ok(())
    }

    fn goal_line(condition: &str) -> String {
        let status = json!({"type":"goal_status","condition":condition,"met":false});
        format!("{}\n", json!({"type":"attachment","attachment":status}))
    }

    #[tokio::test]
    async fn goal_rewritten_at_the_same_length_and_time() -> std::io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("goal.jsonl");
        let stamp = std::time::UNIX_EPOCH + Duration::from_secs(100);
        for objective in ["New", "End"] {
            std::fs::write(&path, goal_line(objective))?;
            std::fs::File::options()
                .write(true)
                .open(&path)?
                .set_modified(stamp)?;
            assert_eq!(claude_goal(&path).await?.goal.unwrap().objective, objective);
        }
        Ok(())
    }

    #[tokio::test]
    async fn goal_rewritten_before_the_record_grows_past_the_cursor() -> std::io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("goal.jsonl");
        std::fs::write(&path, goal_line("Old") + &"{}\n".repeat(200))?;
        assert_eq!(claude_goal(&path).await?.goal.unwrap().objective, "Old");
        std::fs::write(&path, goal_line("New") + &"[]\n".repeat(400))?;
        let seen = claude_goal(&path).await?;
        assert_eq!(seen.at, Some(0));
        assert_eq!(seen.goal.unwrap().objective, "New");
        Ok(())
    }

    #[tokio::test]
    async fn repeated_goal_reads_scan_only_new_bytes() -> std::io::Result<()> {
        use std::io::Write;
        GOAL_BYTES
            .scope(std::cell::Cell::default(), async {
                let count = || GOAL_BYTES.with(std::cell::Cell::take);
                let dir = tempfile::tempdir()?;
                let path = dir.path().join("goal.jsonl");
                let mut file = std::fs::File::create(&path)?;
                let setup = "{\"type\":\"assistant\"}\n".repeat(90_000);
                file.write_all(setup.as_bytes())?;
                assert!(claude_goal(&path).await?.at.is_none());
                assert_eq!(count(), (setup.len(), 0));
                assert!(claude_goal(&path).await?.at.is_none());
                assert_eq!(count(), (0, GOAL_CHECK));
                let first = goal_line("One");
                file.write_all(&first.as_bytes()[..20])?;
                assert!(claude_goal(&path).await?.at.is_none());
                assert_eq!(count(), (20, GOAL_CHECK));
                assert!(claude_goal(&path).await?.at.is_none());
                assert_eq!(count(), (0, GOAL_CHECK));
                file.write_all(&first.as_bytes()[20..])?;
                let seen = claude_goal(&path).await?;
                assert_eq!(seen.at, Some(setup.len() as u64));
                assert_eq!(seen.goal.unwrap().objective, "One");
                assert_eq!(count(), (first.len() - 20, GOAL_CHECK));
                writeln!(file, "{{}}")?;
                assert_eq!(claude_goal(&path).await?.goal.unwrap().objective, "One");
                assert_eq!(count(), (3, GOAL_CHECK));
                // A status straddles the page boundary. Two readers share the scan.
                let at = file.metadata()?.len();
                let tail = "{}\n".repeat((PAGE_BYTES as usize - first.len() / 2) / 3);
                let added = goal_line("Mid") + &tail;
                file.write_all(added.as_bytes())?;
                let (a, b) = tokio::try_join!(claude_goal(&path), claude_goal(&path))?;
                for seen in [a, b] {
                    assert_eq!(seen.at, Some(at));
                    assert_eq!(seen.goal.unwrap().objective, "Mid");
                }
                assert_eq!(count(), (added.len(), 2 * GOAL_CHECK));
                drop(file);
                // Same path with a different file of greater length.
                std::fs::rename(&path, dir.path().join("old.jsonl"))?;
                std::fs::write(&path, format!("{}{setup}{setup}", goal_line("Two")))?;
                assert_eq!(claude_goal(&path).await?.goal.unwrap().objective, "Two");
                std::fs::write(&path, goal_line("New"))?;
                assert_eq!(claude_goal(&path).await?.goal.unwrap().objective, "New");
                Ok(())
            })
            .await
    }

    #[tokio::test]
    async fn a_forked_skills_output_is_not_a_new_running_turn() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("command.jsonl");
        let done = json!({"type":"system","subtype":"turn_duration"});
        let command = json!({"type":"user","message":{"content":"<command-name>/code-review</command-name>"}});
        let result = json!({"type":"system","subtype":"local_command",
            "content":"<local-command-stdout>No changes</local-command-stdout>"});
        std::fs::write(&path, format!("{done}\n{command}\n{result}\n")).unwrap();
        let ending = read_tail(&path, "claude-code").await;
        assert_eq!(ending.last_turn.as_deref(), Some("completed"));
    }

    #[test]
    fn open_failure_preserves_the_io_error_at_any_cursor() {
        for cursor in [0, 100, u64::MAX] {
            let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
            assert!(
                matches!(unreadable(denied, cursor), Error::RecordUnavailable(e) if e.kind() == std::io::ErrorKind::PermissionDenied)
            );
            #[cfg(unix)]
            {
                let full = std::io::Error::from_raw_os_error(nix::libc::EMFILE);
                assert!(
                    matches!(unreadable(full, cursor), Error::RecordUnavailable(e) if e.raw_os_error() == Some(nix::libc::EMFILE))
                );
            }
        }
        assert!(matches!(
            unreadable(std::io::ErrorKind::InvalidInput.into(), 100),
            Error::Invalid(_)
        ));
    }

    #[tokio::test]
    async fn a_session_is_dated_by_its_last_step_not_by_its_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.jsonl");
        let lines = [
            json!({"type":"message","timestamp":"2026-10-01T10:00:00Z","message":{"role":"user","content":[{"type":"text","text":"hi"}]}}),
            json!({"type":"message","timestamp":"2026-10-01T10:05:00Z","message":{"role":"assistant","content":[{"type":"text","text":"done"}],"stopReason":"stop"}}),
            // Bookkeeping written later, which is no step.
            json!({"type":"session_info","name":"later"}),
        ];
        let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
        std::fs::write(&path, text).unwrap();
        let ending = read_tail(&path, "pi").await;
        assert_eq!(
            ending.output_at,
            Some(
                chrono::DateTime::parse_from_rfc3339("2026-10-01T10:05:00Z")
                    .unwrap()
                    .timestamp_millis()
            )
        );
        assert_eq!(ending.summary.as_deref(), Some("done"));
    }

    #[test]
    fn a_session_failed_only_for_its_sign_in_is_no_longer_failed_once_signed_in() {
        let failed = |error: Option<&str>, provider: Option<&str>| Tail {
            output_at: Some(1),
            last_turn: Some("error".into()),
            last_error: error.map(str::to_owned),
            last_error_provider: provider.map(str::to_owned),
            last_failure: Some("The sign-in is gone".into()),
            summary: None,
        };
        let (signed_out, other) = (
            "signed-in-again-a".to_owned(),
            "signed-in-again-b".to_owned(),
        );
        TAILS.lock().unwrap().extend([
            (signed_out.clone(), failed(Some("signed_out"), None)),
            (other.clone(), failed(None, None)),
        ]);
        let changed = signed_in_again(&[signed_out.clone(), other.clone(), "unknown".into()], None);
        assert_eq!(changed, std::slice::from_ref(&signed_out));
        {
            let tails = TAILS.lock().unwrap();
            assert_eq!(tails[&signed_out].last_turn, None);
            assert_eq!(tails[&signed_out].last_error, None);
            assert_eq!(tails[&signed_out].last_failure, None);
            assert_eq!(tails[&other].last_turn.as_deref(), Some("error"));
            assert!(tails[&other].last_failure.is_some());
        }
        // One provider's sign-in leaves the sessions that wait for another's as they are.
        let (one, two) = (
            "signed-in-again-c".to_owned(),
            "signed-in-again-d".to_owned(),
        );
        TAILS.lock().unwrap().extend([
            (one.clone(), failed(Some("signed_out"), Some("first"))),
            (two.clone(), failed(Some("signed_out"), Some("second"))),
        ]);
        let changed = signed_in_again(&[one.clone(), two.clone()], Some("first"));
        assert_eq!(changed, std::slice::from_ref(&one));
        let tails = TAILS.lock().unwrap();
        assert_eq!(tails[&one].last_error_provider, None);
        assert_eq!(tails[&two].last_error.as_deref(), Some("signed_out"));
        assert_eq!(tails[&two].last_error_provider.as_deref(), Some("second"));
    }

    #[test]
    fn each_workspace_keeps_its_own_sessions_tails() {
        let tail = |summary: &str| Tail {
            output_at: Some(1),
            last_turn: None,
            last_error: None,
            last_error_provider: None,
            last_failure: None,
            summary: Some(summary.into()),
        };
        let mut all = HashMap::new();
        let first = HashMap::from([("a".to_owned(), tail("a")), ("b".to_owned(), tail("b"))]);
        keep_tails(&mut all, [].iter(), first.clone());
        let other = HashMap::from([("x".to_owned(), tail("x"))]);
        keep_tails(&mut all, [].iter(), other.clone());
        // The first workspace looks again: `b` has stopped, `a` goes on.
        keep_tails(
            &mut all,
            first.keys(),
            HashMap::from([("a".to_owned(), tail("a2"))]),
        );
        let mut ids: Vec<_> = all.keys().cloned().collect();
        ids.sort();
        assert_eq!(ids, ["a", "x"]);
        assert_eq!(all["a"].summary.as_deref(), Some("a2"));
    }

    #[test]
    fn a_claude_record_says_which_queued_inputs_its_turn_took() {
        let records: Vec<Record> = [
            json!({"type":"queue-operation","operation":"enqueue","content":"x"}),
            json!({"type":"queue-operation","operation":"remove","reason":"absorbed_mid_turn","commandUuid":"u1"}),
            json!({"type":"queue-operation","operation":"remove","reason":"cancelled","commandUuid":"u2"}),
            json!({"type":"attachment","attachment":{"type":"queued_command","prompt":"x","source_uuid":"u1"}}),
        ]
        .into_iter()
        .enumerate()
        .map(|(at, record)| Record {
            at: at as u64,
            record,
        })
        .collect();
        assert_eq!(absorbed(&records), ["u1"]);
    }

    #[tokio::test]
    async fn reads_whole_native_records_and_leaves_a_partial_line() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.jsonl");
        std::fs::write(&path, "{\"a\":1}\nnot json\n\n{\"b\":2}\n{\"partial\"").unwrap();
        let (records, next, end) = read(&path, 0).await.unwrap();
        assert_eq!(records.len(), 3);
        assert_eq!(records[0].record, json!({"a": 1}));
        assert_eq!(records[1].record, json!("not json"));
        assert_eq!(records[2].at, 18);
        assert_eq!(next, 26);
        assert_eq!(end, 36);
        let (again, same, _) = read(&path, next).await.unwrap();
        assert!(again.is_empty());
        assert_eq!(same, next);
        assert!(read(&path, end + 1).await.is_err());
    }

    #[tokio::test]
    async fn a_page_never_splits_a_record() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.jsonl");
        let big = format!("\"{}\"\n", "x".repeat(PAGE_BYTES as usize));
        std::fs::write(&path, format!("{big}{{\"after\":true}}\n")).unwrap();
        let (records, next, _) = read(&path, 0).await.unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(next, big.len() as u64);
        let (rest, _, _) = read(&path, next).await.unwrap();
        assert_eq!(rest[0].record, json!({"after": true}));
    }

    #[tokio::test]
    async fn reads_back_whole_records_page_by_page() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.jsonl");
        let line = |i: usize| format!("{{\"n\":{i}}}\n");
        let body: String = (0..10).map(line).collect();
        std::fs::write(&path, format!("{body}{{\"partial\"")).unwrap();
        // From past the end: the last whole records, never the line still being written.
        let (records, first, last, end) = read_back(&path, u64::MAX, 20).await.unwrap();
        assert_eq!(end, body.len() as u64 + 10);
        // Reading on from the page's end starts at the line still being written, whole.
        assert_eq!(last, body.len() as u64);
        assert_eq!(
            records
                .iter()
                .map(|r| r.record["n"].as_u64().unwrap())
                .collect::<Vec<_>>(),
            [9]
        );
        assert_eq!(first, records[0].at);
        // Page by page to the start, with every record exactly once.
        let (mut seen, mut before) = (Vec::new(), u64::MAX);
        loop {
            let (records, first, _, _) = read_back(&path, before, 20).await.unwrap();
            if records.is_empty() {
                break;
            }
            seen.splice(
                0..0,
                records.iter().map(|r| r.record["n"].as_u64().unwrap()),
            );
            before = first;
        }
        assert_eq!(seen, (0..10).collect::<Vec<u64>>());
        // A record longer than the window is still read whole.
        let long = format!("\"{}\"\n", "x".repeat(100));
        std::fs::write(&path, format!("{long}{{\"after\":1}}\n")).unwrap();
        let (records, first, _, _) = read_back(&path, u64::MAX, 10).await.unwrap();
        assert_eq!(first, records[0].at);
        let (earlier, start, _, _) = read_back(&path, first, 10).await.unwrap();
        assert_eq!((earlier.len(), start), (1, 0));
    }

    #[tokio::test]
    async fn a_chat_reads_only_the_turns_its_messages_opened() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pi.jsonl");
        let user = |chat: &str| {
            json!({"type":"message","message":{"role":"user","content":[
            {"type":"text","text":format!("[ZeroLux] \"x\"\nChat: {chat}; delivery: d")}]}})
        };
        let text = |t: &str| {
            json!({"type":"message","message":{"role":"assistant","content":[
            {"type":"text","text":t}],"stopReason":"stop"}})
        };
        let lines = [
            user("a"),
            text("a1"),
            user("b"),
            text("b1"),
            text("b2"),
            user("a"),
            text("a2"),
        ];
        let body: String = lines.iter().map(|l| format!("{l}\n")).collect();
        std::fs::write(&path, &body).unwrap();
        let texts = |items: &[Item]| -> Vec<String> {
            items
                .iter()
                .filter_map(|i| match &i.event {
                    Event::Text { text } => Some(text.clone()),
                    _ => None,
                })
                .collect()
        };
        // Small pages: each one ends at the input that opened its first turn.
        let pages = |chat: &'static str| {
            let path = path.clone();
            async move {
                let (mut out, mut before) = (Vec::new(), u64::MAX);
                loop {
                    let (events, first, _, _) = back(&path, "pi", None, before, Some(chat), 1)
                        .await
                        .unwrap();
                    out.push(texts(&events));
                    if first == 0 {
                        return out;
                    }
                    before = first;
                }
            }
        };
        // A page goes back past other chats' turns to the next turn of its own.
        assert_eq!(pages("a").await, [vec!["a2"], vec!["a1"]]);
        assert_eq!(pages("b").await, [vec!["b1", "b2"], vec![]]);
        // One page for the whole file: both of a's turns.
        let (all, first, _, _) = back(&path, "pi", None, u64::MAX, Some("a"), PAGE_BYTES)
            .await
            .unwrap();
        assert_eq!(texts(&all), ["a1", "a2"]);
        assert_eq!(first, 0);
        // Forward from the middle of b's turn: the turn in progress is known to be b's.
        let middle = (lines[..4]
            .iter()
            .map(|l| l.to_string().len() + 1)
            .sum::<usize>()) as u64;
        assert_eq!(
            opening_chat(&path, "pi", None, middle)
                .await
                .unwrap()
                .as_deref(),
            Some("b")
        );
    }

    #[tokio::test]
    async fn the_tail_comes_from_the_end_of_the_record_and_its_time() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pi.jsonl");
        let lines = [
            json!({"type":"message","message":{"role":"assistant","content":[
                {"type":"text","text":"Reading the tests"}],"stopReason":"toolUse"}}),
            json!({"type":"message","message":{"role":"assistant","content":[
                {"type":"text","text":"All green."}],"stopReason":"stop"}}),
        ];
        let body: String = lines.iter().map(|l| format!("{l}\n")).collect();
        std::fs::write(&path, body).unwrap();
        let ending = read_tail(&path, "pi").await;
        assert_eq!(ending.last_turn.as_deref(), Some("completed"));
        assert_eq!(ending.summary.as_deref(), Some("All green."));
        assert!(ending.output_at.is_some_and(|at| at > 0));
        assert_eq!(
            read_tail(&dir.path().join("missing.jsonl"), "pi").await,
            Tail::default()
        );
    }

    #[tokio::test]
    async fn a_pi_record_says_which_inputs_it_read_once_their_message_follows() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pi.jsonl");
        let at = |seconds: i64| {
            chrono::DateTime::from_timestamp(1_800_000_000 + seconds, 0)
                .unwrap()
                .to_rfc3339()
        };
        let note = |ids: Value, settled: bool, time: i64| json!({"type":"custom","customType":"zerolux-input","timestamp":at(time),"data":{"ids":ids,"settled":settled}});
        let message = |role: &str, time: i64| json!({"type":"message","timestamp":at(time),"message":{"role":role,"content":"words"}});
        let lines = [
            note(json!(["old"]), false, 0),
            message("user", 0),
            note(json!(["a", "b"]), false, 100),
            json!({"type":"custom","customType":"other-extension","timestamp":at(100),"data":{}}),
            message("user", 100),
            message("assistant", 101),
            // pi's queue was empty at the end of a turn: no message names these.
            note(json!(["c"]), true, 102),
            // pi ended before it recorded the message this one is about.
            note(json!(["lost"]), false, 103),
        ];
        let body: String = lines.iter().map(|l| format!("{l}\n")).collect();
        std::fs::write(&path, body).unwrap();
        let asked: Vec<String> = ["old", "a", "b", "c", "lost", "never"]
            .map(str::to_owned)
            .to_vec();
        let since = (1_800_000_000 + 50) * 1000;
        let mut read = inputs_read("pi", &path, &asked, since).await.unwrap();
        read.sort();
        // Each one noted, once its input follows; `since` only says how far back to look.
        assert_eq!(read, ["a", "b", "c", "old"]);
        // Another harness's record says nothing of them.
        assert!(
            inputs_read("codex", &path, &asked, 0)
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn a_claude_record_names_the_inputs_it_took_by_the_ids_zerolux_keeps_them_by() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("claude.jsonl");
        let lines = [
            json!({"type":"user","uuid":"a","timestamp":"2027-01-15T08:00:00Z","message":{"role":"user","content":"words"}}),
            json!({"type":"queue-operation","operation":"enqueue","timestamp":"2027-01-15T08:00:01Z","commandUuid":"queued"}),
            json!({"type":"queue-operation","operation":"remove","reason":"absorbed_mid_turn","timestamp":"2027-01-15T08:00:02Z","commandUuid":"b"}),
            json!({"type":"queue-operation","operation":"remove","reason":"cancelled","timestamp":"2027-01-15T08:00:03Z","commandUuid":"gone"}),
            json!({"type":"assistant","uuid":"c","timestamp":"2027-01-15T08:00:04Z","message":{"role":"assistant","content":[]}}),
        ];
        let body: String = lines.iter().map(|l| format!("{l}\n")).collect();
        std::fs::write(&path, body).unwrap();
        let asked: Vec<String> = ["a", "b", "c", "queued", "gone", "never"]
            .map(str::to_owned)
            .to_vec();
        let mut read = inputs_read("claude-code", &path, &asked, 0).await.unwrap();
        read.sort();
        // Its own messages, those waiting and those taken back are not inputs it took.
        assert_eq!(read, ["a", "b"]);
    }

    #[tokio::test]
    async fn a_codex_record_names_the_inputs_it_took_by_the_ids_zerolux_sent_them_with() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rollout.jsonl");
        // As Codex 0.177.1 records them: each input a user message, then the item that names it
        // by the `clientUserMessageId` it was sent with. Two steered into one turn are two.
        let user = |time: &str, text: &str| json!({"timestamp":time,"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":text}]}});
        let item = |time: &str, turn: &str, kind: &str, client: Option<&str>| {
            let mut item = json!({"type":kind,"id":format!("item-{time}"),"content":[{"type":"text","text":"same words","text_elements":[]}]});
            if let Some(client) = client {
                item["client_id"] = json!(client);
            }
            json!({"timestamp":time,"type":"event_msg","payload":{"type":"item_completed","thread_id":"thread","turn_id":turn,"item":item}})
        };
        let lines = [
            user("2026-12-13T17:14:53.948Z", "same words"),
            item(
                "2026-12-13T17:14:53.951Z",
                "turn-1",
                "UserMessage",
                Some("a"),
            ),
            item("2026-12-13T17:14:53.999Z", "turn-1", "AgentMessage", None),
            user("2026-12-13T17:14:57.147Z", "same words"),
            item(
                "2026-12-13T17:14:57.150Z",
                "turn-2",
                "UserMessage",
                Some("b"),
            ),
            user("2026-12-13T17:14:57.160Z", "same words"),
            item(
                "2026-12-13T17:14:57.162Z",
                "turn-2",
                "UserMessage",
                Some("c"),
            ),
        ];
        let body: String = lines.iter().map(|l| format!("{l}\n")).collect();
        std::fs::write(&path, body).unwrap();
        let asked: Vec<String> = ["a", "b", "c", "never"].map(str::to_owned).to_vec();
        let mut read = inputs_read("codex", &path, &asked, 0).await.unwrap();
        read.sort();
        assert_eq!(read, ["a", "b", "c"]);
    }

    #[test]
    fn a_codex_rollout_is_named_as_codex_names_it() {
        let thread = "019a0b3c-0000-7000-8000-000000000001";
        let rollout = "019a0b3c-0000-7000-8000-0000000000f1";
        let time = "2026-12-05T09-00-00";
        assert_eq!(
            rollout_name(&format!("rollout-{time}-{thread}.jsonl")),
            Some((time, thread, thread))
        );
        assert_eq!(
            rollout_name(&format!("rollout-{time}-{thread}_{rollout}.jsonl.zst")),
            Some((time, thread, rollout))
        );
        assert_eq!(rollout_name(&format!("{thread}.jsonl")), None);
        assert_eq!(rollout_name(&format!("rollout-{time}-{thread}.json")), None);
    }

    /// After `thread/revert`, which ZeroLux asks for to edit an input, Codex goes on in a new
    /// rollout of the same thread, named with its own ID after the thread's
    /// (`rollout-<time>-<thread>_<rollout>.jsonl`, codex-rs 0.148, `rollout_file_name.rs`), in
    /// the folder of the day it was made, and keeps the old one; a revert of that one names it
    /// by its rollout ID in `history_base`. After a restart the thread's record is still the
    /// newest rollout, read with what it inherits, wherever each part is.
    #[tokio::test]
    async fn a_codex_thread_is_read_from_the_rollout_it_went_on_in_after_a_revert() {
        let dir = tempfile::tempdir().unwrap();
        let homes = crate::homes::Homes::of_locator(&json!({"home": dir.path()}));
        let sessions = dir.path().join("codex/sessions");
        let thread = "019a0b3c-0000-7000-8000-000000000001";
        let (first, second) = (
            "019a0b3c-0000-7000-8000-0000000000f1",
            "019a0b3c-0000-7000-8000-0000000000f2",
        );
        let write = |day: &str, name: String, text: String| {
            let folder = sessions.join(day);
            std::fs::create_dir_all(&folder).unwrap();
            let path = folder.join(name);
            std::fs::write(&path, text).unwrap();
            path
        };
        let meta = |base: Value| {
            format!(
                "{}\n",
                json!({"type":"session_meta","payload":{"id":thread,"history_base":base}})
            )
        };
        let said = |text: &str| {
            format!(
                "{}\n",
                json!({"type":"event_msg","payload":{"type":"agent_message","message":text}})
            )
        };
        let kept = meta(Value::Null) + &said("kept");
        let name = |time: &str, ids: &str| format!("rollout-{time}-{ids}.jsonl");
        write(
            "2026/12/01",
            name("2026-12-01T10-00-00", thread),
            kept.clone() + &said("reverted"),
        );
        let middle =
            meta(json!({"thread_id":thread,"end_byte_offset":kept.len()})) + &said("again");
        write(
            "2026/12/05",
            name("2026-12-05T09-00-00", &format!("{thread}_{first}")),
            middle.clone() + &said("reverted again"),
        );
        let tip = write(
            "2026/12/06",
            name("2026-12-06T08-00-00", &format!("{thread}_{second}")),
            meta(json!({"thread_id":first,"end_byte_offset":middle.len()})) + &said("now"),
        );
        write(
            "2026/12/07",
            name(
                "2026-12-07T08-00-00",
                "019a0b3c-0000-7000-8000-0000000000aa",
            ),
            said("another thread"),
        );
        assert_eq!(codex_rollout(thread, &homes), Some(tip.clone()));
        let (mut from, mut told) = (0, Vec::new());
        loop {
            let (records, next, end) = read(&tip, from).await.unwrap();
            told.extend(
                records
                    .iter()
                    .filter_map(|r| r.record["payload"]["message"].as_str().map(str::to_owned)),
            );
            if next == end {
                break;
            }
            from = next;
        }
        assert_eq!(told, ["kept", "again", "now"]);
    }

    /// Codex compresses a rollout it has not written for a week (`.jsonl.zst`, codex-rs 0.137,
    /// `compression.rs`, with its `local_thread_store_compression` feature on or a client asking
    /// `rollout/compress`) and deletes the plain file; it unpacks it to write again. The thread's
    /// record is read all the same, as its records; a plain one beside it is the one Codex writes.
    #[tokio::test]
    async fn a_compressed_codex_rollout_is_read_as_its_records() {
        let dir = tempfile::tempdir().unwrap();
        let homes = crate::homes::Homes::of_locator(&json!({"home": dir.path()}));
        let day = dir.path().join("codex/sessions/2026/11/20");
        std::fs::create_dir_all(&day).unwrap();
        let thread = "019a0b3c-0000-7000-8000-000000000002";
        let lines: String = [
            json!({"type":"session_meta","payload":{"id":thread}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"done"}}),
        ]
        .iter()
        .map(|line| format!("{line}\n"))
        .collect();
        let plain = day.join(format!("rollout-2026-11-20T10-00-00-{thread}.jsonl"));
        let packed = day.join(format!("rollout-2026-11-20T10-00-00-{thread}.jsonl.zst"));
        let compressed = ruzstd::encoding::compress_to_vec(
            lines.as_bytes(),
            ruzstd::encoding::CompressionLevel::Fastest,
        );
        std::fs::write(&packed, compressed).unwrap();
        assert_eq!(codex_rollout(thread, &homes), Some(packed.clone()));
        let whole = lines.len() as u64;
        let (records, next, end) = read(&packed, 0).await.unwrap();
        assert_eq!((records.len(), next, end), (2, whole, whole));
        assert_eq!(records[1].record["payload"]["message"], "done");
        assert_eq!(size(&packed).await.unwrap(), whole);
        let (back, first, ..) = read_back(&packed, u64::MAX, PAGE_BYTES).await.unwrap();
        assert_eq!((back.len(), first), (2, 0));
        // Unpacked again to be written: the plain one is the thread's.
        std::fs::write(&plain, &lines).unwrap();
        assert_eq!(codex_rollout(thread, &homes), Some(plain));
    }
}
