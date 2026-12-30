//! Existing-runtime Codex bridge. This module never launches a Codex process.
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use anyhow::{Context, Result, anyhow, bail, ensure};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    sync::{broadcast, mpsc, oneshot, watch},
};
use tokio_tungstenite::{WebSocketStream, tungstenite::Message};
use uuid::Uuid;

use crate::{
    chat_driver::{Delivery, Kernel, is_loopback, prompt, string},
    model::{AgentSettings, CodexApprovalPolicy, CodexSandbox},
    platform::Canonical,
};

const RPC_TIMEOUT: Duration = Duration::from_secs(10);

/// A Codex start ZeroLux asked for that did not end in a linked session: what the owner is
/// told, exactly. Codex never discards or restarts a thread on its behalf.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodexStartFailure {
    /// Codex did not answer: whether it started a thread is not known.
    Uncertain,
    /// Codex started this thread, and ZeroLux could not link it; it is live in Codex.
    Unlinked { thread_id: String },
}

impl std::fmt::Display for CodexStartFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Uncertain => f.write_str(
                "Codex did not confirm the new session; check Hire before starting another.",
            ),
            Self::Unlinked { thread_id } => write!(
                f,
                "Codex started thread {thread_id} but it could not be linked; hire it from Hire"
            ),
        }
    }
}

impl std::error::Error for CodexStartFailure {}
const CLOSED: &str = "zerolux/transportClosed";
type Reply = oneshot::Sender<Result<Value>>;

enum Outbound {
    Message(Value),
    Response {
        id: Value,
        result: Value,
        written: oneshot::Sender<Result<bool>>,
    },
}

struct Shared {
    pending: Mutex<HashMap<u64, Reply>>,
    server_requests: Mutex<HashMap<String, Value>>,
    resolved_requests: Mutex<HashSet<String>>,
    events: broadcast::Sender<Value>,
}

/// One initialized JSON-RPC connection; cloning it does not create another writer.
/// Discovery can use `request` and then drop the connection without resuming a thread.
#[derive(Clone)]
pub struct CodexRpc {
    outgoing: mpsc::Sender<Outbound>,
    shared: Arc<Shared>,
    next_id: Arc<AtomicU64>,
    timeout: Duration,
    connection_id: String,
}

/// A connection through `codex app-server proxy`, which lives as long as it does.
#[cfg(windows)]
struct Proxied {
    _proxy: tokio::process::Child,
    io: tokio::io::Join<tokio::process::ChildStdout, tokio::process::ChildStdin>,
}

#[cfg(windows)]
impl AsyncRead for Proxied {
    fn poll_read(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buf: &mut tokio::io::ReadBuf<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        std::pin::Pin::new(&mut self.io).poll_read(cx, buf)
    }
}

#[cfg(windows)]
impl AsyncWrite for Proxied {
    fn poll_write(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buf: &[u8],
    ) -> std::task::Poll<std::io::Result<usize>> {
        std::pin::Pin::new(&mut self.io).poll_write(cx, buf)
    }

    fn poll_flush(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        std::pin::Pin::new(&mut self.io).poll_flush(cx)
    }

    fn poll_shutdown(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        std::pin::Pin::new(&mut self.io).poll_shutdown(cx)
    }
}

/// How Codex is read: whole. A thread grows for days, and Codex answers with all of it in one
/// message; how large that is is Codex's to say, and no limit of this connection's own ends
/// it. The library's own (16 MiB a frame, 64 MiB a message) closed the connection on a long
/// session, and nothing more reached it.
fn whole() -> tokio_tungstenite::tungstenite::protocol::WebSocketConfig {
    tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default()
        .max_message_size(None)
        .max_frame_size(None)
}

impl CodexRpc {
    #[cfg(test)]
    pub(crate) async fn fixture() -> (Self, WebSocketStream<tokio::io::DuplexStream>) {
        use tokio_tungstenite::tungstenite::protocol::Role;
        let (client, server) = tokio::io::duplex(8192);
        let socket = WebSocketStream::from_raw_socket(client, Role::Client, Some(whole())).await;
        (
            Self::from_socket(socket, RPC_TIMEOUT),
            WebSocketStream::from_raw_socket(server, Role::Server, None).await,
        )
    }

    pub async fn connect(endpoint: &str) -> Result<Self> {
        Self::connect_with_timeout(endpoint, RPC_TIMEOUT).await
    }

    pub async fn connect_with_timeout(endpoint: &str, timeout: Duration) -> Result<Self> {
        let connection = async {
            if let Some(path) = endpoint
                .strip_prefix("unix://")
                .or_else(|| endpoint.starts_with('/').then_some(endpoint))
            {
                #[cfg(unix)]
                {
                    // A socket's address is short: a long path reaches it through the short
                    // one Codex links it to.
                    let path = if path.len() > 100 {
                        dunce::canonicalize(path).map_or_else(
                            |_| path.to_owned(),
                            |real| real.to_string_lossy().into_owned(),
                        )
                    } else {
                        path.to_owned()
                    };
                    let stream = tokio::net::UnixStream::connect(&path)
                        .await
                        .context("Cannot connect to the existing Codex runtime")?;
                    let (socket, _) = tokio_tungstenite::client_async_with_config(
                        "ws://localhost/",
                        stream,
                        Some(whole()),
                    )
                    .await
                    .context("Codex WebSocket handshake failed")?;
                    Ok(Self::from_socket(socket, timeout))
                }
                // Codex's daemon listens on a Unix socket on Windows too, which Tokio cannot
                // open there: Codex's own proxy carries the connection over its input and
                // output, and ends with it.
                #[cfg(windows)]
                {
                    let mut proxy = crate::platform::command(crate::platform::executable("codex"))
                        .args(["app-server", "proxy", "--sock", path])
                        .stdin(std::process::Stdio::piped())
                        .stdout(std::process::Stdio::piped())
                        .stderr(std::process::Stdio::null())
                        .kill_on_drop(true)
                        .spawn()
                        .context("Cannot run `codex` to reach its runtime")?;
                    let (output, input) = (
                        proxy
                            .stdout
                            .take()
                            .context("No output from the Codex proxy")?,
                        proxy.stdin.take().context("No input to the Codex proxy")?,
                    );
                    let stream = Proxied {
                        _proxy: proxy,
                        io: tokio::io::join(output, input),
                    };
                    let (socket, _) = tokio_tungstenite::client_async_with_config(
                        "ws://localhost/",
                        stream,
                        Some(whole()),
                    )
                    .await
                    .context("Codex WebSocket handshake failed")?;
                    Ok(Self::from_socket(socket, timeout))
                }
            } else {
                let url = reqwest::Url::parse(endpoint)
                    .map_err(|_| anyhow!("Invalid Codex runtime endpoint"))?;
                let local = is_loopback(&url);
                ensure!(
                    url.scheme() == "ws"
                        && local
                        && url.username().is_empty()
                        && url.password().is_none(),
                    "Codex runtime endpoint must be a local WebSocket or Unix socket"
                );
                let (socket, _) =
                    tokio_tungstenite::connect_async_with_config(endpoint, Some(whole()), false)
                        .await
                        .map_err(|_| anyhow!("Cannot connect to the existing Codex runtime"))?;
                Ok(Self::from_socket(socket, timeout))
            }
        };
        let rpc: Self = tokio::time::timeout(timeout, connection)
            .await
            .context("Codex connection timed out")??;
        rpc.request("initialize", json!({"clientInfo":{"name":"zerolux","version":crate::build::version()},"capabilities":{"experimentalApi":true}})).await?;
        rpc.send(json!({"method":"initialized","params":{}}))
            .await?;
        Ok(rpc)
    }

    fn from_socket<S>(mut socket: WebSocketStream<S>, timeout: Duration) -> Self
    where
        S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    {
        let (outgoing, mut incoming) = mpsc::channel::<Outbound>(64);
        let (events, _) = broadcast::channel(512);
        let shared = Arc::new(Shared {
            pending: Mutex::new(HashMap::new()),
            server_requests: Mutex::new(HashMap::new()),
            resolved_requests: Mutex::new(HashSet::new()),
            events,
        });
        let state = shared.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    command = incoming.recv() => match command {
                        Some(Outbound::Message(value)) => {
                            if write_frame(&mut socket, Message::Text(value.to_string().into()), timeout).await.is_err() { break; }
                        }
                        Some(Outbound::Response { id, result, written }) => {
                            // The same request may already have been answered by the native UI.
                            let exists = state.server_requests.lock().unwrap().remove(&id.to_string()).is_some();
                            if !exists { let _ = written.send(Ok(false)); continue; }
                            let sent = write_frame(&mut socket, Message::Text(json!({"id":id,"result":result}).to_string().into()), timeout).await;
                            let failed = sent.is_err();
                            let _ = written.send(sent.map(|_| true).map_err(|_| anyhow!("Codex approval delivery is uncertain")));
                            if failed { break; }
                        }
                        None => { let _ = tokio::time::timeout(timeout, socket.close(None)).await; break; }
                    },
                    frame = socket.next() => {
                        let bytes = match frame {
                            Some(Ok(Message::Text(text))) => text.as_bytes().to_vec(),
                            Some(Ok(Message::Binary(bytes))) => bytes.to_vec(),
                            Some(Ok(Message::Ping(bytes))) => {
                                if write_frame(&mut socket, Message::Pong(bytes), timeout).await.is_err() { break; }
                                continue;
                            }
                            Some(Ok(Message::Pong(_))) => continue,
                            _ => break,
                        };
                        let Ok(value) = serde_json::from_slice::<Value>(&bytes) else { break; };
                        if value.get("method").is_none() {
                            if let Some(id) = value["id"].as_u64()
                                && let Some(reply) = state.pending.lock().unwrap().remove(&id) {
                                let result = if value.get("error").is_some() {
                                    Err(anyhow!(Rejected(
                                        value["error"]["code"].clone(),
                                        value["error"]["message"].as_str().unwrap_or_default().to_owned(),
                                    )))
                                } else { Ok(value["result"].clone()) };
                                let _ = reply.send(result);
                            }
                            continue;
                        }
                        if value["method"] == "serverRequest/resolved" {
                            let id = value["params"]["requestId"].to_string();
                            state.server_requests.lock().unwrap().remove(&id);
                            state.resolved_requests.lock().unwrap().insert(id);
                        } else if let Some(id) = value.get("id") {
                            state.resolved_requests.lock().unwrap().remove(&id.to_string());
                            state.server_requests.lock().unwrap().insert(id.to_string(), value.clone());
                        }
                        let _ = state.events.send(value);
                    }
                }
            }
            state.server_requests.lock().unwrap().clear();
            for (_, reply) in state.pending.lock().unwrap().drain() {
                let _ = reply.send(Err(anyhow!(
                    "Codex connection closed; request outcome may be uncertain"
                )));
            }
            let _ = state.events.send(json!({"method":CLOSED}));
        });
        Self {
            outgoing,
            shared,
            next_id: Arc::new(AtomicU64::new(1)),
            timeout,
            connection_id: Uuid::new_v4().to_string(),
        }
    }

    async fn send(&self, value: Value) -> Result<()> {
        tokio::time::timeout(self.timeout, self.outgoing.send(Outbound::Message(value)))
            .await
            .context("Codex send timed out; outcome may be uncertain")?
            .map_err(|_| anyhow!("Codex connection closed"))
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.shared.pending.lock().unwrap().insert(id, tx);
        if let Err(error) = self
            .send(json!({"id":id,"method":method,"params":params}))
            .await
        {
            self.shared.pending.lock().unwrap().remove(&id);
            return Err(error);
        }
        let result = tokio::time::timeout(self.timeout, rx).await;
        self.shared.pending.lock().unwrap().remove(&id);
        result
            .context("Codex request timed out; outcome may be uncertain")?
            .context("Codex connection closed")?
            // A refusal names what was refused; it stays a refusal for whoever checks.
            .map_err(|error| match error.downcast_ref::<Rejected>() {
                Some(_) => error.context(format!("Codex refused `{method}`")),
                None => error,
            })
    }

    /// Every item of a list Codex gives a page at a time, `params` asking for each page.
    pub async fn all(&self, method: &str, params: Value) -> Result<Vec<Value>> {
        let (mut items, mut cursor) = (Vec::new(), Value::Null);
        let mut seen = std::collections::HashSet::new();
        loop {
            let mut asked = params.clone();
            asked["cursor"] = cursor;
            let page = self.request(method, asked).await?;
            items.extend(page["data"].as_array().cloned().unwrap_or_default());
            cursor = page["nextCursor"].clone();
            if cursor.is_null() {
                return Ok(items);
            }
            ensure!(
                seen.insert(cursor.to_string()),
                "Codex repeated a cursor of `{method}`"
            );
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Value> {
        self.shared.events.subscribe()
    }

    /// The connection ended: nothing sent on it arrives any more.
    fn closed(&self) -> bool {
        self.outgoing.is_closed()
    }

    fn native_request_id(&self, id: &Value) -> String {
        format!("{}:{}", self.connection_id, id)
    }

    fn pending_server_requests(&self) -> Vec<Value> {
        self.shared
            .server_requests
            .lock()
            .unwrap()
            .values()
            .cloned()
            .collect()
    }

    fn request_was_resolved(&self, id: &Value) -> bool {
        self.shared
            .resolved_requests
            .lock()
            .unwrap()
            .contains(&id.to_string())
    }

    async fn respond(&self, id: Value, result: Value) -> Result<bool> {
        let (written, rx) = oneshot::channel();
        tokio::time::timeout(
            self.timeout,
            self.outgoing.send(Outbound::Response {
                id,
                result,
                written,
            }),
        )
        .await
        .context("Codex approval delivery is uncertain")?
        .map_err(|_| anyhow!("Codex connection closed"))?;
        tokio::time::timeout(self.timeout, rx)
            .await
            .context("Codex approval delivery is uncertain")?
            .context("Codex approval delivery is uncertain")?
    }
}

async fn write_frame<S>(
    socket: &mut WebSocketStream<S>,
    frame: Message,
    timeout: Duration,
) -> Result<()>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    tokio::time::timeout(timeout, socket.send(frame))
        .await
        .context("Codex write timed out; outcome may be uncertain")?
        .map_err(|_| anyhow!("Codex connection closed; outcome may be uncertain"))
}

/// Codex answered and refused: the request had no effect. Anything else is uncertain.
#[derive(Debug)]
pub(crate) struct Rejected(pub(crate) Value, pub(crate) String);

impl std::fmt::Display for Rejected {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Codex request rejected (code {})", self.0)?;
        if !self.1.is_empty() {
            write!(f, ": {}", self.1)?;
        }
        Ok(())
    }
}

/// A thread with its turns. Codex lists none before the thread's first message, and says so
/// by refusing: such a thread, with nothing in its preview yet, has no turns.
async fn thread_history(rpc: &CodexRpc, thread_id: &str) -> Result<Value> {
    let refused = match rpc
        .request(
            "thread/read",
            json!({"threadId":thread_id,"includeTurns":true}),
        )
        .await
    {
        Ok(history) => return Ok(history),
        Err(error) if error.downcast_ref::<Rejected>().is_some() => error,
        Err(error) => return Err(error),
    };
    let mut thread = rpc
        .request(
            "thread/read",
            json!({"threadId":thread_id,"includeTurns":false}),
        )
        .await?;
    if thread["thread"]["preview"] != "" {
        return Err(refused);
    }
    thread["thread"]["turns"] = json!([]);
    Ok(thread)
}

impl std::error::Error for Rejected {}

/// What a native thread status says; None when it says nothing about working or waiting.
fn activity(status: &Value) -> Option<&'static str> {
    match status["type"].as_str() {
        Some("active") => Some("working"),
        Some("idle") => Some("idle"),
        _ => None,
    }
}

/// JSON-RPC: the request was not valid for the current state and was not applied.
pub(crate) const INVALID_REQUEST: i64 = -32600;

/// Native request ID of a message that joined a running turn, followed by the turn ID.
const STEERED: &str = "turn:";

#[derive(Default)]
struct TurnState {
    items: Vec<Value>,
}

impl TurnState {
    fn add(&mut self, item: Value) {
        if let Some(existing) = self.items.iter_mut().find(|old| old["id"] == item["id"]) {
            *existing = item;
        } else {
            self.items.push(item);
        }
    }

    fn delivery<'a>(&self, deliveries: &'a HashMap<String, Delivery>) -> Option<&'a Delivery> {
        let mut opener: Option<&Delivery> = None;
        for user in self
            .items
            .iter()
            .filter(|item| item["type"] == "userMessage")
        {
            let id = user["clientId"].as_str()?;
            let delivery = deliveries.get(id)?;
            let first = *opener.get_or_insert(delivery);
            // More than one input is fine, but every message in every envelope must be
            // from this chat. Keep the opener, never the mutable "latest delivery".
            if envelope(deliveries, id)
                .any(|d| d.message.conversation_id != first.message.conversation_id)
            {
                return None;
            }
        }
        opener
    }
}

/// One native input can carry several chat envelopes. Its last delivery is the native
/// client ID; the others name it durably before the native call, including across chats.
fn envelope<'a>(
    deliveries: &'a HashMap<String, Delivery>,
    id: &'a str,
) -> impl Iterator<Item = &'a Delivery> {
    deliveries
        .values()
        .filter(move |d| d.id == id || d.native_request_id.as_deref() == Some(id))
}

struct Approval {
    id: String,
    request: Value,
    dispatched: bool,
}

/// Owns one subscribed native thread. Tokens are passed only to `run`, never Debug/logged.
pub struct CodexDriver {
    rpc: CodexRpc,
    events: broadcast::Receiver<Value>,
    thread_id: String,
    settings: Value,
    native_settings: crate::codex_settings::CodexSettings,
    deliveries: HashMap<String, Delivery>,
    turns: HashMap<String, TurnState>,
    settled: HashSet<String>,
    /// The turn Codex is running now, if any: messages join it instead of waiting for its end.
    active_turn: Option<String>,
    /// Chats of the envelopes registered in the active turn, and whether another input
    /// (typed in Codex, or not ours) joined it: the turn is "about" one chat only when every
    /// input belongs to it.
    turn_chats: HashSet<String>,
    turn_private: bool,
    approvals: HashMap<String, Approval>,
    /// ZeroLux's tools Codex asked this link to run, by request: each is run once.
    calls: HashSet<String>,
    /// The questions Codex left with the owner and went on, each by the item that asked: the
    /// request waiting for the answer.
    left: HashMap<String, String>,
    /// What only the Codex session itself can answer, by request: while one waits, the session
    /// says it needs attention there.
    asked_there: HashSet<String>,
    /// Streamed output not yet reported, and when it is due.
    live: Vec<crate::live::Change>,
    live_due: Option<tokio::time::Instant>,
    /// The commands started whose output has not come yet, by item: the first piece says
    /// which command it is.
    tools: HashMap<String, crate::live::Tool>,
    /// The turns that ended, latest last: what a command they left running prints after
    /// that is no turn's work in progress.
    ended: std::collections::VecDeque<String>,
}

/// How many ended turns the driver remembers.
const ENDED_TURNS: usize = 64;
/// Why the session needs attention while Codex waits on what only its own session answers.
const VERIFICATION: &str = "An MCP server asks for verification: answer it in the Codex session.";
const ASKED_THERE: &str = "Codex asks for input: answer it in the Codex session.";

/// How often streamed output reaches the kernel.
const LIVE_EVERY: std::time::Duration = std::time::Duration::from_millis(150);

/// What a Codex notification streams: text, reasoning or a tool's output as it grows, the end
/// of an item, the end of a turn, and how full the context is.
fn live_change(event: &Value) -> Option<crate::live::Change> {
    use crate::live::{Change, Kind};
    let params = &event["params"];
    let append = |kind| {
        Some(Change::Append {
            item: params["itemId"].as_str()?.to_owned(),
            kind,
            text: params["delta"].as_str()?.to_owned(),
            tool: None,
        })
    };
    match event["method"].as_str()? {
        "item/agentMessage/delta" => append(Kind::Text),
        "item/reasoning/textDelta" | "item/reasoning/summaryTextDelta" => append(Kind::Thinking),
        "item/commandExecution/outputDelta" | "item/fileChange/outputDelta" => append(Kind::Output),
        "item/started" if params["item"]["type"] == "contextCompaction" => {
            Some(Change::Compacting { active: true })
        }
        "item/completed" if params["item"]["type"] == "contextCompaction" => {
            Some(Change::Compacting { active: false })
        }
        "item/completed" => Some(Change::Done {
            item: params["item"]["id"].as_str()?.to_owned(),
        }),
        "turn/completed" => Some(Change::Clear),
        "thread/goal/updated" => Some(Change::Goal {
            goal: Some(crate::live::Goal::from_codex(&params["goal"])?),
        }),
        "thread/goal/cleared" => Some(Change::Goal { goal: None }),
        "thread/tokenUsage/updated" => {
            let usage = &params["tokenUsage"];
            Some(Change::Usage(crate::live::Usage {
                context_tokens: usage["last"]["totalTokens"].as_u64(),
                context_window: usage["modelContextWindow"].as_u64(),
                total_tokens: usage["total"]["totalTokens"].as_u64(),
                cost_usd: None,
            }))
        }
        _ => None,
    }
}

/// The command a Codex item runs, as its record names it once it ends: what it runs, without
/// its shell when Codex reads it as one command, and where.
fn live_tool(item: &Value) -> Option<crate::live::Tool> {
    if item["type"] != "commandExecution" {
        return None;
    }
    let actions: Vec<&str> = item["commandActions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|action| action["command"].as_str())
        .collect();
    let cmd = if actions.is_empty() {
        item["command"].as_str()?.to_owned()
    } else {
        actions.join(" && ")
    };
    Some(crate::live::Tool {
        name: "exec_command".into(),
        input: json!({"cmd": cmd, "workdir": item["cwd"]}),
    })
}

/// The threads spawned from `thread`, at any depth, newest first: its subagents.
pub(crate) async fn spawned(rpc: &CodexRpc, thread: &str) -> Result<Vec<Value>> {
    const KINDS: [&str; 5] = [
        "subAgent",
        "subAgentReview",
        "subAgentCompact",
        "subAgentThreadSpawn",
        "subAgentOther",
    ];
    rpc.all(
        "thread/list",
        json!({"ancestorThreadId": thread, "sourceKinds": KINDS, "limit": 100}),
    )
    .await
    .context("Codex did not list the thread's subagents")
}

/// A thread that keeps the list of its steps, which today's models are given only where it is
/// asked for: ZeroLux shows how far a session is by it.
fn with_steps(mut params: Value) -> Value {
    if !params["config"].is_object() {
        params["config"] = json!({});
    }
    params["config"]["tools.update_plan.enabled"] = json!(true);
    params
}

impl CodexDriver {
    pub async fn attach(endpoint: &str, thread_id: &str) -> Result<Self> {
        let rpc = CodexRpc::connect(endpoint).await?;
        Self::attach_with_rpc(rpc, thread_id).await
    }

    /// Reuses an initialized connection, including for deterministic protocol fixtures.
    pub async fn attach_with_rpc(rpc: CodexRpc, thread_id: &str) -> Result<Self> {
        Self::join_with_rpc::<fn() -> std::future::Ready<Result<bool>>, _>(rpc, thread_id, None)
            .await
    }

    /// Keep the live thread returned by thread/fork. Before the first input its history
    /// is empty, so a separate thread/resume would fail.
    pub(crate) async fn fork_with_rpc(
        rpc: CodexRpc,
        parent: &str,
        before: Option<&str>,
        workspace: &str,
    ) -> Result<Self> {
<<<<<<< HEAD
        let mut params = json!({"threadId":parent});
=======
        let mut params = with_steps(json!({"threadId":parent}));
>>>>>>> origin/main
        if let Some(turn) = before {
            params["beforeTurnId"] = json!(turn);
        }
        let events = rpc.subscribe();
        let forked = rpc.request("thread/fork", params).await?;
        ensure!(
            forked["thread"]["id"] != parent,
            "Codex returned the parent thread"
        );
        Self::check_new_thread(&forked, workspace)?;
        Self::attached(rpc, events, forked, None)
    }

    fn check_new_thread(created: &Value, workspace: &str) -> Result<()> {
        ensure!(
            created["thread"]["cwd"]
                .as_str()
                .is_some_and(|cwd| cwd.same_as(workspace)),
            "Codex started the thread in another folder"
        );
        ensure!(
            created["thread"]["canAcceptDirectInput"] != false
                && created["thread"]["ephemeral"] != true,
            "The new Codex session cannot receive queued messages"
        );
        Ok(())
    }

    /// A new thread in `workspace`, started by ZeroLux: one `thread/start`, no prompt. Only
    /// what the owner chose is sent; the rest follows the user's Codex configuration. The
    /// thread has ZeroLux's tools, kept in its record for good: an `agent`'s session has all of
    /// them.
    pub async fn start(
        endpoint: &str,
        workspace: &str,
        approval_policy: Option<CodexApprovalPolicy>,
        sandbox: Option<CodexSandbox>,
        initial: &AgentSettings,
        agent: bool,
    ) -> Result<Self> {
        let rpc = CodexRpc::connect(endpoint).await?;
        Self::start_configured_with_rpc(rpc, workspace, approval_policy, sandbox, initial, agent)
            .await
    }

    pub async fn start_with_rpc(
        rpc: CodexRpc,
        workspace: &str,
        approval_policy: Option<CodexApprovalPolicy>,
        sandbox: Option<CodexSandbox>,
    ) -> Result<Self> {
        Self::start_configured_with_rpc(
            rpc,
            workspace,
            approval_policy,
            sandbox,
            &AgentSettings::default(),
            false,
        )
        .await
    }

    pub async fn start_configured_with_rpc(
        rpc: CodexRpc,
        workspace: &str,
        approval_policy: Option<CodexApprovalPolicy>,
        sandbox: Option<CodexSandbox>,
        initial: &AgentSettings,
        agent: bool,
    ) -> Result<Self> {
        let models = if initial.model.is_some() || initial.effort.is_some() {
            Some(crate::codex_settings::models(&rpc).await?)
        } else {
            None
        };
        if initial.model.is_some() {
            crate::agent_settings::NativeSettings {
                values: AgentSettings::default(),
                models: models.clone().unwrap_or_default(),
                editable: vec!["model".into(), "effort".into()],
            }
            .validate(initial)?;
        }
        let mut params = json!({"cwd":workspace,"ephemeral":false,
            "dynamicTools":crate::agent_tools::declared(agent, std::path::Path::new(workspace))});
        if let Some(model) = &initial.model {
            params["model"] = json!(model);
        }
        if let Some(effort) = &initial.effort {
            params["config"] = json!({"model_reasoning_effort":effort});
        }
        if let Some(policy) = approval_policy {
            params["approvalPolicy"] = serde_json::to_value(policy)?;
        }
        if let Some(sandbox) = sandbox {
            params["sandbox"] = serde_json::to_value(sandbox)?;
        }
        let events = rpc.subscribe();
        // No answer is no knowledge: the thread may or may not exist in Codex.
        let created = rpc
            .request("thread/start", with_steps(params))
            .await
            .context(CodexStartFailure::Uncertain)?;
        // From here the thread exists: whatever is wrong, its ID is reported, never lost.
        let thread_id = created["thread"]["id"]
            .as_str()
            .unwrap_or("<unknown>")
            .to_owned();
        (|| {
            Self::check_new_thread(&created, workspace)?;
            let snapshot = crate::agent_settings::NativeSettings {
                values: crate::agent_settings::codex_values(&created),
                models: models.unwrap_or_default(),
                editable: vec!["model".into(), "effort".into()],
            };
            if initial.model.is_some() || initial.effort.is_some() {
                snapshot.validate(initial)?;
            }
            let mut chosen = initial.clone();
            chosen.approval_policy = serde_json::to_value(approval_policy)?
                .as_str()
                .map(str::to_owned);
            chosen.sandbox = serde_json::to_value(sandbox)?.as_str().map(str::to_owned);
            snapshot.confirm(&chosen)?;
            Self::attached(rpc, events, created, None)
        })()
        .context(CodexStartFailure::Unlinked { thread_id })
    }

    /// The thread, if it never had a message: Codex cannot resume such a thread, and it holds
    /// nothing to continue.
    pub async fn unstarted(endpoint: &str, thread_id: &str) -> Result<Option<Value>> {
        let rpc = CodexRpc::connect(endpoint).await?;
        let read = rpc
            .request(
                "thread/read",
                json!({"threadId":thread_id,"includeTurns":false}),
            )
            .await?;
        let thread = &read["thread"];
        Ok((thread["id"] == thread_id && thread["preview"] == "").then(|| thread.clone()))
    }

    /// Continues a session ZeroLux already held, live or not (see `resume_with_rpc`).
    pub async fn resume<F, Fut>(
        endpoint: &str,
        thread_id: &str,
        workspace: &str,
        still_wanted: F,
    ) -> Result<Self>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<bool>>,
    {
        let rpc = CodexRpc::connect(endpoint).await?;
        Self::resume_with_rpc(rpc, thread_id, workspace, still_wanted).await
    }

    /// The same session, continued by ZeroLux: a thread the runtime no longer holds (the
    /// daemon restarted, the machine crashed) is loaded again from its persisted history,
    /// with the same identity and in the same workspace. Its turns are not read back into
    /// the kernel. `still_wanted` is asked right before the load: a Stop that arrived
    /// meanwhile means no native work starts.
    pub async fn resume_with_rpc<F, Fut>(
        rpc: CodexRpc,
        thread_id: &str,
        workspace: &str,
        still_wanted: F,
    ) -> Result<Self>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<bool>>,
    {
        Self::join_with_rpc(rpc, thread_id, Some((workspace, still_wanted))).await
    }

    async fn join_with_rpc<F, Fut>(
        rpc: CodexRpc,
        thread_id: &str,
        cold: Option<(&str, F)>,
    ) -> Result<Self>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<bool>>,
    {
        let events = rpc.subscribe();
        let metadata = rpc
            .request(
                "thread/read",
                json!({"threadId":thread_id,"includeTurns":false}),
            )
            .await?;
        ensure!(
            metadata["thread"]["id"] == thread_id,
            "Codex returned a different thread"
        );
        let status = metadata["thread"]["status"]["type"].as_str();
        ensure!(
            matches!(status, Some("active" | "idle"))
                || (cold.is_some() && status == Some("notLoaded")),
            if cold.is_some() {
                "The Codex session cannot be resumed in this state"
            } else {
                "The selected Codex session is not running"
            }
        );
        ensure!(
            metadata["thread"]["canAcceptDirectInput"] != false
                && metadata["thread"]["ephemeral"] != true,
            "The selected Codex session cannot receive queued messages"
        );
        // A live thread is joined as before; a cold one is loaded without its turns, in the
        // workspace it was hired in, and only if nobody stopped it meanwhile.
        let params = match cold {
            Some((workspace, still_wanted)) => {
                ensure!(
                    metadata["thread"]["cwd"]
                        .as_str()
                        .is_some_and(|cwd| cwd.same_as(workspace)),
                    "The Codex session's workspace changed; it is not resumed"
                );
                ensure!(
                    still_wanted().await?,
                    "The session was stopped before it was resumed"
                );
                with_steps(json!({"threadId":thread_id,"excludeTurns":true}))
            }
            None => json!({"threadId":thread_id}),
        };
        let settings = rpc.request("thread/resume", params).await?;
        Self::attached(rpc, events, settings, Some(thread_id))
    }

    fn attached(
        rpc: CodexRpc,
        events: broadcast::Receiver<Value>,
        mut settings: Value,
        expected: Option<&str>,
    ) -> Result<Self> {
        let thread_id = string(&settings["thread"], "id")?.to_owned();
        ensure!(
            expected.is_none_or(|id| id == thread_id),
            "Codex returned a different thread"
        );
        crate::native_output::codex_record(&thread_id, &settings["thread"]["path"]);
        settings["thread"]["turns"] = json!([]);
        let native_settings = crate::codex_settings::CodexSettings {
            rpc: rpc.clone(),
            thread_id: thread_id.clone(),
            workspace: settings["thread"]["cwd"]
                .as_str()
                .unwrap_or_default()
                .to_owned(),
            state: watch::channel(settings.clone()).0,
            turn: watch::channel(None).0,
            ready: watch::channel(false).0,
            steered: watch::channel(Vec::new()).0,
            held: watch::channel(Default::default()).0,
        };
        Ok(Self {
            rpc,
            events,
            thread_id,
            settings,
            native_settings,
            deliveries: HashMap::new(),
            turns: HashMap::new(),
            settled: HashSet::new(),
            active_turn: None,
            turn_chats: HashSet::new(),
            turn_private: false,
            approvals: HashMap::new(),
            calls: HashSet::new(),
            left: HashMap::new(),
            asked_there: HashSet::new(),
            live: Vec::new(),
            live_due: None,
            tools: HashMap::new(),
            ended: std::collections::VecDeque::new(),
        })
    }

    /// What a notification of this thread streams. A command's first output says which
    /// command it is; once its turn has ended, a command the turn left running streams no
    /// more of that turn's work.
    fn streamed(&mut self, event: &Value) -> Option<crate::live::Change> {
        use crate::live::{Change, Kind};
        let params = &event["params"];
        match event["method"].as_str() {
            Some("item/started") => {
                if let (Some(id), Some(tool)) =
                    (params["item"]["id"].as_str(), live_tool(&params["item"]))
                {
                    self.tools.insert(id.to_owned(), tool);
                }
            }
            Some("item/completed") => {
                if let Some(id) = params["item"]["id"].as_str() {
                    self.tools.remove(id);
                }
            }
            Some("turn/completed") => {
                self.tools.clear();
                if let Some(turn) = params["turn"]["id"].as_str() {
                    if self.ended.len() == ENDED_TURNS {
                        self.ended.pop_front();
                    }
                    self.ended.push_back(turn.to_owned());
                }
            }
            _ => {}
        }
        let mut change = live_change(event)?;
        let ended = params["turnId"]
            .as_str()
            .is_some_and(|turn| self.ended.iter().any(|ended| ended == turn));
        match &mut change {
            Change::Append { .. } | Change::Done { .. } if ended => return None,
            Change::Append {
                item,
                kind: Kind::Output,
                tool,
                ..
            } => *tool = self.tools.remove(item.as_str()),
            _ => {}
        }
        Some(change)
    }

    pub fn thread_id(&self) -> &str {
        &self.thread_id
    }
    pub fn settings(&self) -> &Value {
        &self.settings
    }
    pub(crate) fn settings_control(&self) -> crate::codex_settings::CodexSettings {
        self.native_settings.clone()
    }
    pub fn can_create_context(&self) -> bool {
        context_params(&self.settings).is_ok()
    }

    /// Creates a fresh, idle thread without copying history or submitting a prompt.
    pub async fn create_context(&self) -> Result<Self> {
        let current = self
            .rpc
            .request("thread/resume", json!({"threadId":self.thread_id}))
            .await?;
        let params = context_params(&current)?;
        let events = self.rpc.subscribe();
        let created = self.rpc.request("thread/start", with_steps(params)).await?;
        ensure!(
            created["thread"]["id"] != self.thread_id,
            "Codex did not create a distinct context"
        );
        for field in [
            "cwd",
            "model",
            "modelProvider",
            "serviceTier",
            "approvalPolicy",
            "approvalsReviewer",
            "sandbox",
            "runtimeWorkspaceRoots",
            "reasoningEffort",
        ] {
            ensure!(
                created[field] == current[field],
                "Codex did not keep {field} in the new session"
            );
        }
        ensure!(
            created["thread"]["environments"] == current["thread"]["environments"],
            "Codex did not keep the environments in the new session"
        );
        Self::attached(self.rpc.clone(), events, created, None)
    }

    pub async fn run(
        mut self,
        kernel_url: String,
        session_id: String,
        token: String,
        mut changed: mpsc::Receiver<()>,
        mut stop: watch::Receiver<bool>,
    ) -> Result<()> {
        let kernel = Kernel::new(kernel_url, session_id, token)?;
        let result = async {
            if *stop.borrow() { return Ok(()); }
            kernel.status("connected", None).await?;
            let mut steered = self.native_settings.steered.subscribe();
            let mut held = self.native_settings.held.subscribe();
            self.report_queue(&kernel).await;
            if !self.refresh(&kernel, true, true).await? { return Ok(()); }
            loop {
                tokio::select! {
                    value = stop.changed() => {
                        if value.is_err() || *stop.borrow() { return Ok(()); }
                    }
                    _ = tokio::time::sleep_until(self.live_due.unwrap_or_else(tokio::time::Instant::now)), if self.live_due.is_some() => {
                        self.report_live(&kernel).await;
                    }
                    Ok(()) = steered.changed() => {
                        self.report_queue(&kernel).await;
                    }
                    // What it holds changed by itself: whoever shows it reads it again. A
                    // kernel from before this hears nothing of it.
                    Ok(()) = held.changed() => {
                        let path = format!("/chat/sessions/{}/harness", kernel.session_id);
                        let _ = kernel.post(&path, json!({})).await;
                    }
                    event = self.events.recv() => match event {
                        Ok(event) if event["method"] == CLOSED => bail!("Codex connection closed; pending prompts will not be resent"),
                        Ok(event) => {
                            self.native_settings.observe(&event);
                            if event["method"] == "thread/queue/changed"
                                && event["params"]["threadId"] == self.thread_id
                            {
                                self.report_queue(&kernel).await;
                            }
                            if event["params"]["threadId"] == self.thread_id
                                && let Some(change) = self.streamed(&event)
                            {
                                let done = !matches!(change, crate::live::Change::Append { .. });
                                self.live.push(change);
                                if done {
                                    self.report_live(&kernel).await;
                                } else {
                                    self.live_due.get_or_insert_with(|| tokio::time::Instant::now() + LIVE_EVERY);
                                }
                            }
                            let method = event["method"].as_str().map(str::to_owned);
                            let ours = event["params"]["threadId"] == self.thread_id;
                            let turn = event["params"]["turn"]["id"].as_str().map(str::to_owned);
                            match method.as_deref() {
                                Some("turn/started") if ours => {
                                    self.active_turn = turn;
                                    self.native_settings.turn.send_replace(self.active_turn.clone());
                                    self.turn_chats.clear();
                                    self.turn_private = false;
                                    kernel.activity(Some("working"), None).await?;
                                }
                                Some("turn/completed") if ours => {
                                    if self.active_turn == turn {
                                        self.active_turn = None;
                                        self.native_settings.turn.send_replace(None);
                                    }
                                    self.turn_chats.clear();
                                    self.turn_private = false;
                                    kernel.activity(Some("idle"), None).await?;
                                    if event["params"]["turn"]["status"] == "interrupted" {
                                        self.native_settings.start_held().await;
                                    }
                                }
                                Some("thread/status/changed")
                                    if ours && event["params"]["status"]["type"].is_string() =>
                                {
                                    let status = activity(&event["params"]["status"]);
                                    let chat = self.turn_conversation();
                                    kernel.activity(status, chat.as_deref()).await?;
                                }
                                _ => {}
                            }
                            let settled = self.settled.len();
                            self.event(&kernel, event).await?;
                            // Starting a turn releases any new input held while its opener
                            // was in the native queue. Reading that opener is not a gate.
                            let turned = matches!(method.as_deref(), Some("turn/started" | "turn/completed")) && ours;
                            if (turned || self.settled.len() != settled)
                                && !self.refresh(&kernel, false, false).await?
                            {
                                return Ok(());
                            }
                        }
                        Err(broadcast::error::RecvError::Lagged(_)) => {
                            self.reconcile(&kernel).await?;
                            if !self.refresh(&kernel, false, true).await? { return Ok(()); }
                        }
                        Err(broadcast::error::RecvError::Closed) => bail!("Codex connection closed"),
                    },
                    notification = changed.recv() => {
                        ensure!(notification.is_some(), "LiveKit adapter notifications stopped");
                        if !self.refresh(&kernel, false, true).await? { return Ok(()); }
                    }
                }
            }
        }.await;
        // Revocation may make an in-flight HTTP call fail before the stop signal is polled.
        // Every exit attempts cancellation, scoped to this link's known native delivery IDs.
        let cancellation = self.cancel_owned().await;
        if result.is_err() || cancellation.is_err() {
            let _ = kernel
                .status(
                    "attention",
                    Some(
                        "Needs attention. Unconfirmed messages and decisions were not sent again.",
                    ),
                )
                .await;
        }
        cancellation?;
        if *stop.borrow() { Ok(()) } else { result }
    }

    /// What waits in Codex's queue for this thread, to the kernel, whole.
    async fn report_queue(&mut self, kernel: &Kernel) {
        match self.native_settings.queue().await {
            Ok((items, reading)) => {
                self.live.push(crate::live::Change::Queue {
                    items,
                    reading,
                    taken: Vec::new(),
                });
                self.report_live(kernel).await;
            }
            Err(error) => tracing::debug!(error = format!("{error:#}"), "Codex queue not read"),
        }
    }

    /// Streamed output, to the kernel. It is shown while it streams and never stored: a lost
    /// report is not sent again, since the native record will have the step.
    async fn report_live(&mut self, kernel: &Kernel) {
        self.live_due = None;
        if self.live.is_empty() {
            return;
        }
        let changes = std::mem::take(&mut self.live);
        let path = format!("/chat/sessions/{}/live", kernel.session_id);
        if let Err(error) = kernel.post(&path, json!({ "changes": changes })).await {
            tracing::debug!(error = format!("{error:#}"), "Live output not reported");
        }
    }

    /// `approvals` is false when only the next envelope is due: a native event may still be
    /// on its way, and an approval recorded before it would lack its details.
    async fn refresh(&mut self, kernel: &Kernel, recover: bool, approvals: bool) -> Result<bool> {
        let inbox = kernel.get("/chat/inbox").await?;
        ensure!(
            inbox["session"]["id"] == kernel.session_id,
            "Kernel returned a different chat session"
        );
        if inbox["session"]["status"] == "stopped" {
            return Ok(false);
        }
        let mut pending: Vec<Delivery> =
            serde_json::from_value(inbox["deliveries"].clone()).context("Invalid chat inbox")?;
        pending.retain(|delivery| delivery.session_id == kernel.session_id);
        // The inbox orders arrivals across chats; seq is local to each conversation.
        // Sort only each chat's occupied slots (e.g. timestamp ties), never chats against
        // each other: the main chat's seq 100 can precede the newer side chat's seq 1.
        let order: Vec<_> = pending
            .iter()
            .map(|d| d.message.conversation_id.clone())
            .collect();
        let mut chats: HashMap<String, Vec<Delivery>> = HashMap::new();
        for delivery in pending {
            chats
                .entry(delivery.message.conversation_id.clone())
                .or_default()
                .push(delivery);
        }
        for chat in chats.values_mut() {
            chat.sort_by_key(|d| std::cmp::Reverse(d.message.seq));
        }
        let pending: Vec<_> = order
            .into_iter()
            .map(|chat| chats.get_mut(&chat).unwrap().pop().unwrap())
            .collect();
        for delivery in &pending {
            self.deliveries
                .insert(delivery.id.clone(), delivery.clone());
        }
        if recover {
            self.reconcile(kernel).await?;
        }
        if approvals {
            self.reconcile_approvals(kernel).await?;
            for approval in inbox["approvals"].as_array().into_iter().flatten() {
                self.decision(kernel, approval).await?;
            }
        }
        // Before Codex starts a queued opener there is no turn to steer. Leave arrivals
        // unclaimed until turn/started instead of creating one future turn per notification.
        // Once a turn exists, accepted inputs never block new ones waiting for Read.
        if self.active_turn.is_none()
            && self
                .deliveries
                .values()
                .any(|d| d.status != "stored" && !self.settled.contains(&d.id) && !self.carried(d))
        {
            return Ok(true);
        }
        {
            // Claim the whole snapshot. Consecutive chat runs retain their own envelope
            // and roster, in sequence order, inside one native input.
            let mut batch = Vec::new();
            for mut delivery in pending
                .into_iter()
                .filter(|d| d.status == "stored" && !self.settled.contains(&d.id))
            {
                let path = format!("/chat/deliveries/{}/dispatch", delivery.id);
                let Some(dispatch) = kernel.post_conflict(&path, json!({})).await? else {
                    continue;
                };
                ensure!(
                    dispatch["delivery"]["id"] == delivery.id,
                    "Kernel dispatched a different delivery"
                );
                delivery.message = serde_json::from_value(dispatch["message"].clone())
                    .context("Invalid dispatch message")?;
                delivery.status = "uncertain".into();
                batch.push(delivery);
            }
            let Some(delivery) = batch.last().cloned() else {
                return Ok(true);
            };
            let prompt = batch
                .chunk_by(|a, b| a.message.conversation_id == b.message.conversation_id)
                .map(|run| prompt(run, &inbox))
                .collect::<Result<Vec<_>>>()?
                .join("\n\n");
            for mut carried in batch {
                if carried.id != delivery.id {
                    carried.native_request_id = Some(delivery.id.clone());
                    kernel
                        .receipt(
                            &carried.id,
                            json!({"status":"uncertain","native_request_id":delivery.id}),
                        )
                        .await?;
                }
                self.deliveries.insert(carried.id.clone(), carried);
            }
            let input = json!([{"type":"text","text":prompt}]);
            // A running turn reads the message at its next step. Codex refuses to steer some
            // turns, such as a review: the message then waits in the queue for the turn to end.
            let steered = match &self.active_turn {
                Some(turn) => match self.rpc.request("turn/steer", json!({"threadId":self.thread_id,"expectedTurnId":turn,"clientUserMessageId":delivery.id,"input":input})).await {
                    Ok(steered) => {
                        ensure!(
                            steered["turnId"] == **turn,
                            "Codex steered a different turn; the message was not sent again"
                        );
                        Some(format!("{STEERED}{turn}"))
                    }
                    // Only an invalid request proves that nothing was delivered: the turn ended
                    // or cannot be steered. A lost answer or an internal error may hide an
                    // accepted message: it stays uncertain and is never sent twice.
                    Err(error)
                        if error
                            .downcast_ref::<Rejected>()
                            .is_some_and(|refusal| refusal.0 == INVALID_REQUEST) =>
                    {
                        None
                    }
                    Err(error) => return Err(error),
                },
                None => None,
            };
            let queue_id = match steered {
                Some(steered) => steered,
                None => {
                    let queued = self.rpc.request("thread/queue/add", json!({"threadId":self.thread_id,"clientUserMessageId":delivery.id,"input":input})).await?;
                    ensure!(
                        queued["queuedSubmission"]["clientUserMessageId"] == delivery.id,
                        "Codex returned a different queued message"
                    );
                    let queue_id = string(&queued["queuedSubmission"], "id")?.to_owned();
                    // Codex holds its queue after an interrupted turn until it is started
                    // again: with no turn running, the message starts one now. A refusal
                    // means Codex started it by itself.
                    if self.active_turn.is_none()
                        && let Err(error) = self
                            .rpc
                            .request(
                                "thread/queue/start",
                                json!({"threadId":self.thread_id,"queuedSubmissionId":queue_id}),
                            )
                            .await
                    {
                        tracing::debug!(
                            error = format!("{error:#}"),
                            "Codex's queue was not started"
                        );
                    }
                    queue_id
                }
            };
            self.notified(kernel, &delivery.id, &queue_id).await?;
        }
        Ok(true)
    }

    /// Acceptance applies to every message carried by the native input, not just its ID.
    /// A correlated chat reply can make Read durable before the Notified acknowledgement.
    async fn notified(&mut self, kernel: &Kernel, id: &str, native_id: &str) -> Result<()> {
        // Remember the accepted native ID even if the first receipt fails or is revoked:
        // Stop must still be able to cancel exactly this queue entry/turn.
        if let Some(local) = self.deliveries.get_mut(id) {
            local.native_request_id = Some(native_id.to_owned());
        }
        let mut ids: Vec<_> = envelope(&self.deliveries, id)
            .map(|d| d.id.clone())
            .collect();
        ids.sort_by_key(|carried| (carried == id, self.deliveries[carried].message.seq));
        for carried_id in ids {
            if self.deliveries[&carried_id].status == "read" {
                continue;
            }
            let native = if carried_id == id { native_id } else { id };
            let response = kernel
                .post_conflict(
                    &format!("/chat/deliveries/{carried_id}/receipt"),
                    json!({"status":"notified","native_request_id":native}),
                )
                .await?;
            if response.is_none() {
                // The inbox retains all attempted/unread deliveries, even after Pause/Close.
                // Only absence (Read) reconciles this race; other conflicts remain errors.
                let inbox = kernel.get("/chat/inbox").await?;
                ensure!(
                    inbox["session"]["id"] == kernel.session_id,
                    "Kernel returned a different chat session"
                );
                let pending = inbox["deliveries"]
                    .as_array()
                    .context("Invalid chat inbox")?;
                ensure!(
                    !pending
                        .iter()
                        .any(|d| d["id"] == carried_id && d["status"] != "read"),
                    "Codex delivery receipt conflicted before Read"
                );
                self.registered(kernel, &carried_id).await?;
            } else if let Some(local) = self.deliveries.get_mut(&carried_id) {
                local.native_request_id = Some(native.to_owned());
                local.status = "notified".into();
            }
        }
        Ok(())
    }

    /// Carried by the envelope of another delivery of this link, and settled together with it.
    fn carried(&self, delivery: &Delivery) -> bool {
        delivery
            .native_request_id
            .as_ref()
            .is_some_and(|envelope| self.deliveries.contains_key(envelope))
    }

    async fn reconcile(&mut self, kernel: &Kernel) -> Result<()> {
        let mut held = HashSet::new();
        let mut opener = None;
        let mut cursor = Value::Null;
        loop {
            let page = self
                .rpc
                .request(
                    "thread/queue/list",
                    json!({"threadId":self.thread_id,"limit":100,"cursor":cursor}),
                )
                .await?;
            for queued in page["data"].as_array().into_iter().flatten() {
                let Some(id) = queued["clientUserMessageId"].as_str() else {
                    continue;
                };
                held.insert(id.to_owned());
                if self.deliveries.contains_key(id) {
                    let item = string(queued, "id")?;
                    self.notified(kernel, id, item).await?;
                    opener.get_or_insert_with(|| item.to_owned());
                }
            }
            let next = page["nextCursor"].clone();
            if next.is_null() {
                break;
            }
            ensure!(next != cursor, "Codex queue cursor did not advance");
            cursor = next;
        }
        let history = thread_history(&self.rpc, &self.thread_id).await?;
        ensure!(
            history["thread"]["id"] == self.thread_id,
            "Codex returned a different thread"
        );
        // Events may have been lost: the thread itself says what Codex is doing now.
        self.active_turn = None;
        self.turn_chats.clear();
        self.turn_private = false;
        for turn in history["thread"]["turns"].as_array().into_iter().flatten() {
            if turn["status"] == "inProgress" {
                self.active_turn = turn["id"].as_str().map(str::to_owned);
                // The running turn's inputs so far: ours by their delivery, anything else
                // (typed in Codex, or not ours) makes it nobody's chat.
                for item in turn["items"].as_array().into_iter().flatten() {
                    if item["type"] != "userMessage" {
                        continue;
                    }
                    self.track_input(item);
                }
            }
            held.extend(
                turn["items"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|item| item["clientId"].as_str())
                    .map(str::to_owned),
            );
            self.consume_turn(kernel, turn).await?;
        }
        self.native_settings
            .turn
            .send_replace(self.active_turn.clone());
        // A crash can land between queue/add and queue/start. Wake a queued delivery
        // on initial recovery, never a private queue already present at first hire.
        if let Some(item) = opener
            && !*self.native_settings.ready.borrow()
            && self.active_turn.is_none()
            && history["thread"]["status"]["type"] == "idle"
        {
            let _ = self.native_settings.start_queue(Some(&item)).await;
        }
        self.native_settings.ready.send_replace(true);
        let chat = self.turn_conversation();
        kernel
            .activity(activity(&history["thread"]["status"]), chat.as_deref())
            .await?;
        // Neither queued nor consumed: Codex no longer holds it, so it cannot block the rest.
        let lost: Vec<_> = self
            .deliveries
            .values()
            .filter(|d| {
                d.status != "stored"
                    && !self.settled.contains(&d.id)
                    && !self.carried(d)
                    && !held.contains(&d.id)
                    // Steered into the turn that is still running: Codex has not reached it yet.
                    && !d.native_request_id.as_deref().is_some_and(|native| {
                        self.active_turn.is_some()
                            && native.strip_prefix(STEERED) == self.active_turn.as_deref()
                    })
            })
            .map(|d| d.id.clone())
            .collect();
        for id in lost {
            kernel.receipt(&id, json!({"status":"uncertain","reason":"Codex dropped this message before reading it; it was not sent again."})).await?;
            for carried in self.deliveries.values_mut() {
                if carried.native_request_id.as_ref() == Some(&id) {
                    self.settled.insert(carried.id.clone());
                }
            }
            self.settled.insert(id);
        }
        Ok(())
    }

    async fn consume_turn(&mut self, kernel: &Kernel, turn: &Value) -> Result<()> {
        let id = string(turn, "id")?.to_owned();
        if turn["itemsView"]
            .as_str()
            .is_some_and(|view| view != "full")
        {
            return Ok(());
        }
        // Native history is inspected only for known delivery IDs, never retained wholesale.
        let related = turn["items"].as_array().into_iter().flatten().any(|item| {
            item["type"] == "userMessage"
                && item["clientId"]
                    .as_str()
                    .is_some_and(|id| self.deliveries.contains_key(id))
        });
        if !related {
            self.turns.remove(&id);
            return Ok(());
        }
        let state = self.turns.entry(id.clone()).or_default();
        for item in turn["items"].as_array().into_iter().flatten() {
            state.add(item.clone());
        }
        self.finish(kernel, &id).await
    }

    async fn event(&mut self, kernel: &Kernel, event: Value) -> Result<()> {
        let params = &event["params"];
        if params["threadId"] != self.thread_id {
            return Ok(());
        }
        if event.get("id").is_some() {
            return self.approval(kernel, event).await;
        }
        match event["method"].as_str() {
            Some("item/started" | "item/completed") => {
                let turn_id = string(params, "turnId")?.to_owned();
                self.turns
                    .entry(turn_id.clone())
                    .or_default()
                    .add(params["item"].clone());
                if event["method"] == "item/completed" {
                    match params["item"]["type"].as_str() {
                        Some("agentMessage") => {
                            self.left(kernel, &turn_id, &params["item"]).await?
                        }
                        Some("userMessage") => self.replied(kernel, &params["item"]).await?,
                        _ => {}
                    }
                }
                if params["item"]["type"] == "userMessage" {
                    let ours = params["item"]["clientId"]
                        .as_str()
                        .filter(|id| self.deliveries.contains_key(*id))
                        .map(str::to_owned);
                    if self.active_turn.as_deref() == Some(&turn_id) {
                        self.track_input(&params["item"]);
                        let chat = self.turn_conversation();
                        kernel.activity(Some("working"), chat.as_deref()).await?;
                    }
                    if let Some(id) = ours {
                        self.registered(kernel, &id).await?;
                    }
                }
            }
            Some("turn/completed") => {
                let turn_id = string(&params["turn"], "id")?;
                // Obtain complete native items if the notification only carries a summary.
                if params["turn"]["items"]
                    .as_array()
                    .is_some_and(|items| !items.is_empty())
                    && params["turn"]["itemsView"]
                        .as_str()
                        .is_none_or(|view| view == "full")
                {
                    self.consume_turn(kernel, &params["turn"]).await?;
                } else {
                    let history = thread_history(&self.rpc, &self.thread_id).await?;
                    if let Some(turn) = history["thread"]["turns"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .find(|turn| turn["id"] == turn_id)
                    {
                        self.consume_turn(kernel, turn).await?;
                    }
                }
            }
            Some("serverRequest/resolved") => {
                let native_id = self.rpc.native_request_id(&params["requestId"]);
                if let Some(approval) = self.approvals.remove(&native_id) {
                    kernel.approval_receipt(&approval.id, "resolved").await?;
                }
                // Answered in the Codex session: what its notice held, every chat message
                // written to it, may go now, unless the kernel holds it for another reason.
                if self.asked_there.remove(&native_id) && self.asked_there.is_empty() {
                    let inbox = kernel.get("/chat/inbox").await?;
                    let reason = inbox["session"]["attention_reason"].as_str();
                    if inbox["session"]["status"] == "attention"
                        && reason
                            .is_some_and(|reason| [VERIFICATION, ASKED_THERE].contains(&reason))
                    {
                        kernel.status("connected", None).await?;
                    }
                }
            }
            Some("thread/settings/updated") => {
                // Refresh settings through resume when creating a new context, not guessed from deltas.
            }
            _ => {}
        }
        Ok(())
    }

    fn track_input(&mut self, item: &Value) {
        match item["clientId"]
            .as_str()
            .filter(|id| self.deliveries.contains_key(*id))
        {
            Some(id) => self
                .turn_chats
                .extend(envelope(&self.deliveries, id).map(|d| d.message.conversation_id.clone())),
            None => self.turn_private = true,
        }
    }

    /// The chat the active turn is about: one chat for every input, else none.
    fn turn_conversation(&self) -> Option<String> {
        if self.turn_private || self.turn_chats.len() != 1 {
            return None;
        }
        self.turn_chats.iter().next().cloned()
    }

    /// Nothing of the turn is published: only which envelopes it registered.
    async fn finish(&mut self, kernel: &Kernel, turn_id: &str) -> Result<()> {
        let related: Vec<_> = self.turns[turn_id]
            .items
            .iter()
            .filter(|item| item["type"] == "userMessage")
            .filter_map(|item| item["clientId"].as_str())
            .filter(|id| self.deliveries.contains_key(*id))
            .map(str::to_owned)
            .collect();
        for id in related {
            self.registered(kernel, &id).await?;
        }
        Ok(())
    }

    /// Codex registered the envelope in a turn: the model has it in front, as a person who
    /// opened the chat, so the envelope is read (the kernel marks what it carried).
    /// Replying stays the agent's own choice; Read never gates further steering.
    async fn registered(&mut self, kernel: &Kernel, id: &str) -> Result<()> {
        if let Some(local) = self.deliveries.get_mut(id)
            && local.status != "read"
        {
            kernel.receipt(id, json!({"status":"read"})).await?;
            local.status = "read".into();
        }
        let carried: Vec<_> = self
            .deliveries
            .values()
            .filter(|d| d.native_request_id.as_deref() == Some(id))
            .map(|d| d.id.clone())
            .collect();
        for id in carried {
            if let Some(local) = self.deliveries.get_mut(&id) {
                local.status = "read".into();
            }
            self.settled.insert(id);
        }
        self.settled.insert(id.to_owned());
        Ok(())
    }

    /// What Codex asks: a permission, a question, or an MCP server's form. The owner is asked
    /// for the session, and for the chat delivery that started the turn when one did. One of
    /// ZeroLux's tools is run instead.
    async fn approval(&mut self, kernel: &Kernel, request: Value) -> Result<()> {
        let params = &request["params"];
        if params["threadId"] != self.thread_id {
            return Ok(());
        }
        let request_id = request.get("id").context("Missing native approval ID")?;
        let native_id = self.rpc.native_request_id(request_id);
        if request["method"] == "item/tool/call"
            && params["namespace"].is_null()
            && params["tool"]
                .as_str()
                .is_some_and(crate::agent_tools::ours)
        {
            if self.calls.insert(native_id) {
                self.tool(kernel, request);
            }
            return Ok(());
        }
        if self.approvals.contains_key(&native_id) {
            return Ok(());
        }
        let state = params["turnId"]
            .as_str()
            .and_then(|turn| self.turns.get(turn));
        let delivery = state
            .and_then(|state| state.delivery(&self.deliveries))
            .map(|d| d.id.clone());
        let method = request["method"].as_str().unwrap_or("");
        let (kind, summary, details) = match method {
            "item/commandExecution/requestApproval"
            | "item/fileChange/requestApproval"
            | "item/permissions/requestApproval" => {
                let Some(state) = state else {
                    return Ok(());
                };
                let item = state
                    .items
                    .iter()
                    .find(|item| item["id"] == params["itemId"]);
                (
                    "permission",
                    "Codex requests your permission".to_owned(),
                    json!({"method":method,"params":params,"item":item,"scopes":approval_scopes(&request)}),
                )
            }
            "item/tool/requestUserInput" => {
                let questions = codex_questions(params);
                let summary = match questions.as_slice() {
                    [one] => one["question"].as_str().unwrap_or_default().to_owned(),
                    _ => "Codex asks you".to_owned(),
                };
                (
                    "question",
                    summary,
                    json!({"method":method,"questions":questions}),
                )
            }
            "mcpServer/elicitation/request" => {
                let Some(form) = codex_form(params) else {
                    self.asked_there.insert(native_id);
                    kernel.status("attention", Some(VERIFICATION)).await?;
                    return Ok(());
                };
                (
                    "form",
                    format!(
                        "{} asks: {}",
                        form["server"].as_str().unwrap_or_default(),
                        form["message"].as_str().unwrap_or_default()
                    ),
                    form,
                )
            }
            _ => {
                self.asked_there.insert(native_id);
                kernel.status("attention", Some(ASKED_THERE)).await?;
                return Ok(());
            }
        };
        let id = Uuid::new_v4().to_string();
        kernel.post("/chat/approvals", json!({"id":id,"delivery_id":delivery,"native_request_id":native_id,"kind":kind,"summary":summary,"details":details})).await?;
        self.approvals.insert(
            native_id,
            Approval {
                id,
                request,
                dispatched: false,
            },
        );
        Ok(())
    }

    /// One of ZeroLux's tools, run with the session's token while the turn goes on, and always
    /// answered: done, or why not. Asked again under the same call, as Codex does after a
    /// resume, it writes nothing twice. A token no longer valid answers nothing: the session's
    /// next link is handed the call again.
    fn tool(&self, kernel: &Kernel, request: Value) {
        let (rpc, kernel) = (self.rpc.clone(), kernel.clone());
        let workspace = self.native_settings.workspace.clone();
        tokio::spawn(async move {
            let params = &request["params"];
            let key = format!(
                "{}:{}",
                params["threadId"].as_str().unwrap_or_default(),
                params["callId"].as_str().unwrap_or_default()
            );
            let call = crate::agent_tools::Call {
                tool: params["tool"].as_str().unwrap_or_default(),
                arguments: &params["arguments"],
                key: &key,
                workspace: &workspace,
            };
            let Some(answer) = crate::agent_tools::call(&kernel, &call, || rpc.closed()).await
            else {
                return;
            };
            let result = json!({"contentItems":[{"type":"inputText","text":answer.text}],
                "success":answer.success});
            if let Err(error) = rpc.respond(request["id"].clone(), result).await {
                tracing::debug!(
                    error = format!("{error:#}"),
                    "A ZeroLux tool's answer did not reach Codex"
                );
            }
        });
    }

    async fn reconcile_approvals(&mut self, kernel: &Kernel) -> Result<()> {
        for request in self.rpc.pending_server_requests() {
            self.approval(kernel, request).await?;
        }
        let resolved: Vec<_> = self
            .approvals
            .iter()
            .filter(|(_, approval)| self.rpc.request_was_resolved(&approval.request["id"]))
            .map(|(native_id, approval)| (native_id.clone(), approval.id.clone()))
            .collect();
        for (native_id, id) in resolved {
            kernel.approval_receipt(&id, "resolved").await?;
            self.approvals.remove(&native_id);
        }
        Ok(())
    }

    /// Codex's `request_user_input_async`: questions it leaves with the owner while it goes on
    /// working. They wait as a request of the session; nothing in Codex waits for them.
    async fn left(&mut self, kernel: &Kernel, turn_id: &str, item: &Value) -> Result<()> {
        let questions = left_questions(item);
        let Some(item_id) = item["id"].as_str().filter(|_| !questions.is_empty()) else {
            return Ok(());
        };
        let delivery = self
            .turns
            .get(turn_id)
            .and_then(|state| state.delivery(&self.deliveries))
            .map(|d| d.id.clone());
        let summary = match questions.as_slice() {
            [one] => one["question"].as_str().unwrap_or_default(),
            _ => "Codex asks you",
        };
        // Asked again, as when the thread is read anew, it is the same request. One the kernel
        // does not take stays in the session's record, and the session goes on.
        match kernel.post("/chat/approvals", json!({"id":Uuid::new_v4().to_string(),"delivery_id":delivery,"native_request_id":format!("{LEFT_QUESTION}{item_id}"),"kind":"question","summary":summary,"details":{"method":"request_user_input_async","questions":questions}})).await {
            Ok(asked) => {
                let asked = &asked["approval"];
                if asked["status"] == "pending"
                    && let Some(id) = asked["id"].as_str()
                {
                    self.left.insert(item_id.to_owned(), id.to_owned());
                }
            }
            Err(error) => tracing::warn!(
                error = format!("{error:#}"),
                "Codex's questions did not reach the owner"
            ),
        }
        Ok(())
    }

    /// An answer to questions Codex left, written in Codex itself: they wait no longer.
    async fn replied(&mut self, kernel: &Kernel, item: &Value) -> Result<()> {
        let said = item["content"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|part| part["type"] == "text")
            .and_then(|part| part["text"].as_str());
        for (item_id, _, _) in said.and_then(left_replies).unwrap_or_default() {
            if let Some(id) = self.left.remove(&item_id) {
                kernel.approval_receipt(&id, "resolved").await?;
            }
        }
        Ok(())
    }

    /// The owner's answer to questions Codex left reaches it as their own input, in the reply
    /// Codex's apps write; declined, nothing is said.
    async fn answer_left(
        &mut self,
        kernel: &Kernel,
        decision: &Value,
        item_id: &str,
    ) -> Result<()> {
        let id = string(decision, "id")?;
        match decision["status"].as_str() {
            Some("pending") => {
                self.left.insert(item_id.to_owned(), id.to_owned());
                return Ok(());
            }
            Some("decided") => {}
            // Sent, without knowing whether it arrived: never said twice.
            Some("uncertain") => {
                self.left.remove(item_id);
                return kernel.approval_receipt(id, "resolved").await;
            }
            _ => return Ok(()),
        }
        if kernel
            .post_conflict(&format!("/chat/approvals/{id}/dispatch"), json!({}))
            .await?
            .is_none()
        {
            return Ok(());
        }
        self.left.remove(item_id);
        if let Some(reply) = left_reply(item_id, &decision["details"], &decision["answer"])
            && let Err(error) = self
                .native_settings
                .input(&reply, crate::model::InputMode::Steer, &[], None)
                .await
        {
            tracing::warn!(
                error = format!("{error:#}"),
                "The answer to Codex's questions did not reach it"
            );
        }
        kernel.approval_receipt(id, "resolved").await
    }

    async fn decision(&mut self, kernel: &Kernel, decision: &Value) -> Result<()> {
        let native_id = string(decision, "native_request_id")?;
        if let Some(item_id) = native_id.strip_prefix(LEFT_QUESTION) {
            return self.answer_left(kernel, decision, item_id).await;
        }
        let Some(approval) = self.approvals.get_mut(native_id) else {
            if !native_id.starts_with(&format!("{}:", self.rpc.connection_id))
                && matches!(
                    decision["status"].as_str(),
                    Some("pending" | "decided" | "uncertain")
                )
            {
                kernel
                    .approval_receipt(string(decision, "id")?, "resolved")
                    .await?;
            }
            return Ok(());
        };
        if approval.dispatched || decision["status"] != "decided" {
            return Ok(());
        }
        ensure!(decision["id"] == approval.id, "Approval identity changed");
        let result = match decision["kind"].as_str().unwrap_or("permission") {
            "permission" => approval_result(
                &approval.request,
                string(decision, "decision")?,
                decision["scope"].as_str().unwrap_or("once"),
            )?,
            "question" => question_result(&decision["answer"]),
            // The owner's answer is the MCP elicitation result itself.
            _ => decision["answer"].clone(),
        };
        if kernel
            .post_conflict(
                &format!("/chat/approvals/{}/dispatch", approval.id),
                json!({}),
            )
            .await?
            .is_none()
        {
            return Ok(());
        }
        approval.dispatched = true;
        let sent = self
            .rpc
            .respond(approval.request["id"].clone(), result)
            .await?;
        // JSON-RPC responses have no acknowledgement. Keep uncertain until native resolution.
        if !sent {
            kernel.approval_receipt(&approval.id, "resolved").await?;
            return Ok(());
        }
        // Codex declines without a reason: the owner's reason follows as their own words.
        if let Some(reason) = decision["reason"]
            .as_str()
            .filter(|_| decision["decision"] == "deny")
            && let Err(error) = self
                .native_settings
                .input(reason, crate::model::InputMode::Steer, &[], None)
                .await
        {
            tracing::warn!(
                error = format!("{error:#}"),
                "The reason for a denial did not reach Codex"
            );
        }
        Ok(())
    }

    async fn cancel_owned(&self) -> Result<()> {
        let owned: HashSet<_> = self
            .deliveries
            .iter()
            // A read message may still have its turn running: Stop must find that turn too.
            .filter(|(_, delivery)| delivery.status != "stored" && !self.carried(delivery))
            .map(|(id, _)| id.as_str())
            .collect();
        if owned.is_empty() {
            return Ok(());
        }
        let mut turns = HashSet::new();
        let mut consumed = HashSet::new();
        let mut failed = false;
        // A queued item can become a turn just before Stop. Read native state once so deleting
        // an already-consumed queue entry cannot be mistaken for stopping its running turn.
        match thread_history(&self.rpc, &self.thread_id).await {
            Ok(history) if history["thread"]["id"] == self.thread_id => {
                for turn in history["thread"]["turns"].as_array().into_iter().flatten() {
                    let items: Vec<_> = turn["items"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|item| item["type"] == "userMessage")
                        .collect();
                    let related: Vec<_> = items
                        .iter()
                        .filter_map(|item| item["clientId"].as_str())
                        .filter(|id| owned.contains(id))
                        .collect();
                    consumed.extend(related.iter().map(|id| (*id).to_owned()));
                    if turn["status"] == "inProgress" && !related.is_empty() {
                        // Every input of the turn belongs to the chat: nothing private is lost.
                        if items.len() == related.len()
                            && let Some(id) = turn["id"].as_str()
                        {
                            turns.insert(id.to_owned());
                        } else {
                            failed = true;
                        } // Mixed private input must not be interrupted.
                    }
                }
            }
            _ => failed = true,
        }
        for (id, delivery) in &self.deliveries {
            if owned.contains(id.as_str()) && !consumed.contains(id) && !self.settled.contains(id) {
                let Some(queue_id) = &delivery.native_request_id else {
                    failed = true;
                    continue;
                };
                if let Some(turn) = queue_id.strip_prefix(STEERED) {
                    // An accepted steer is pending input of this turn, not a queue entry.
                    // Its cancellation is covered by interrupt only if native history proved
                    // the turn contains solely our input. Mixed/private turns stay untouched.
                    if !turns.contains(turn) {
                        failed = true;
                    }
                    continue;
                }
                if !self
                    .rpc
                    .request(
                        "thread/queue/delete",
                        json!({"threadId":self.thread_id,"queuedSubmissionId":queue_id}),
                    )
                    .await
                    .is_ok_and(|result| result["deleted"] == true)
                {
                    failed = true;
                }
            }
        }
        for turn_id in turns {
            if self
                .rpc
                .request(
                    "turn/interrupt",
                    json!({"threadId":self.thread_id,"turnId":turn_id}),
                )
                .await
                .is_err()
            {
                failed = true;
            }
        }
        ensure!(
            !failed,
            "Stopped. Codex did not confirm it stopped working."
        );
        Ok(())
    }
}

fn context_params(settings: &Value) -> Result<Value> {
    let profile = settings["activePermissionProfile"]["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .context("This Codex session has no permission profile to reuse")?;
    for field in [
        "cwd",
        "model",
        "modelProvider",
        "approvalPolicy",
        "approvalsReviewer",
        "sandbox",
    ] {
        ensure!(
            !settings[field].is_null(),
            "Codex context settings are incomplete"
        );
    }
    let mut params = json!({"permissions":profile,"ephemeral":false});
    if settings["thread"]["environments"].is_array() {
        params["environments"] = settings["thread"]["environments"].clone();
    }
    for field in [
        "cwd",
        "model",
        "modelProvider",
        "serviceTier",
        "approvalPolicy",
        "approvalsReviewer",
        "runtimeWorkspaceRoots",
    ] {
        if let Some(value) = settings.get(field) {
            params[field] = value.clone();
        }
    }
    if let Some(effort) = settings["reasoningEffort"].as_str() {
        params["config"] = json!({"model_reasoning_effort":effort});
    }
    Ok(params)
}

/// Codex's `requestUserInput` questions in ZeroLux's shape.
fn codex_questions(params: &Value) -> Vec<Value> {
    params["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|q| {
            let options = q["options"].as_array().cloned().unwrap_or_default();
            json!({
                "id": q["id"],
                "header": q["header"],
                "question": q["question"],
                "options": options,
                "multiple": false,
                "other": q["isOther"] == true || options.is_empty(),
                "secret": q["isSecret"] == true,
            })
        })
        .collect()
}

/// An MCP elicitation in ZeroLux's shape: fields to fill in, or a link to open. None for a
/// verification only the user's own device can sign.
fn codex_form(params: &Value) -> Option<Value> {
    let base = json!({"server": params["serverName"], "message": params["message"]});
    match params["mode"].as_str()? {
        "form" | "openai/form" | "openaiForm"
            if params["requestedSchema"]["properties"].is_object() =>
        {
            let mut form = base;
            form["mode"] = json!("form");
            form["schema"] = params["requestedSchema"].clone();
            Some(form)
        }
        "url" => {
            let mut form = base;
            form["mode"] = json!("url");
            form["url"] = params["url"].clone();
            Some(form)
        }
        _ => None,
    }
}

/// The native ID of a request for questions Codex left with the owner: the item that asked.
const LEFT_QUESTION: &str = "question:";
/// How Codex's apps mark an input that answers questions it left.
const REPLY: (&str, &str) = (
    "<send_user_message_question_reply>",
    "</send_user_message_question_reply>",
);

/// The questions of Codex's `request_user_input_async` in ZeroLux's shape: each its whole
/// text, with the answers it suggests if any. The owner may always write their own.
fn left_questions(item: &Value) -> Vec<Value> {
    item["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(at, question)| {
            let title = question["title"]
                .as_str()
                .filter(|t| !t.trim().is_empty())?;
            let options: Vec<Value> = question["options"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(|label| json!({ "label": label }))
                .collect();
            Some(json!({
                "id": at.to_string(),
                "header": null,
                "question": title,
                "options": options,
                "multiple": false,
                "other": true,
            }))
        })
        .collect()
}

/// The owner's answers as Codex takes them for questions it left: the reply its own apps
/// write, naming the item that asked, each question in one line of at most 512 bytes.
fn left_reply(item_id: &str, details: &Value, answer: &Value) -> Option<String> {
    let answers = answer["answers"].as_object()?;
    let replies: Vec<Value> = details["questions"]
        .as_array()?
        .iter()
        .filter_map(|question| {
            let said: Vec<&str> = answers
                .get(question["id"].as_str()?)?
                .as_array()?
                .iter()
                .filter_map(Value::as_str)
                .collect();
            let mut asked = String::new();
            for letter in question["question"].as_str()?.chars() {
                let letter = if matches!(letter, '\n' | '\r') {
                    ' '
                } else {
                    letter
                };
                if asked.len() + letter.len_utf8() > 512 {
                    break;
                }
                asked.push(letter);
            }
            Some(json!({"answer": said.join(", "), "question": asked, "questionItemId": item_id}))
        })
        .collect();
    (!replies.is_empty()).then(|| format!("{}\n{}\n{}", REPLY.0, Value::Array(replies), REPLY.1))
}

/// The answers in an input that replies to questions Codex left, as its apps write it, alone
/// or after an editor's context: each the item that asked, the question and the answer.
pub(crate) fn left_replies(text: &str) -> Option<Vec<(String, String, String)>> {
    let text = text.trim();
    let text = if text.starts_with("# Context from my IDE setup:\n") {
        text.rsplit_once("\n## My request for Codex:\n")?.1.trim()
    } else {
        text
    };
    let body = text.strip_prefix(REPLY.0)?.strip_suffix(REPLY.1)?;
    let replies = match serde_json::from_str(body.trim()).ok()? {
        Value::Array(replies) => replies,
        one @ Value::Object(_) => vec![one],
        _ => return None,
    };
    let replies: Vec<_> = replies
        .iter()
        .map(|reply| {
            Some((
                reply["questionItemId"].as_str()?.to_owned(),
                reply["question"].as_str()?.to_owned(),
                reply["answer"].as_str()?.to_owned(),
            ))
        })
        .collect::<Option<_>>()?;
    (!replies.is_empty()).then_some(replies)
}

/// The owner's answers as Codex expects them; declined, no answers.
fn question_result(answer: &Value) -> Value {
    let answers: serde_json::Map<String, Value> = answer["answers"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(id, values)| (id.clone(), json!({ "answers": values })))
        .collect();
    json!({ "answers": answers })
}

/// How far Codex lets this permission go: once, for the session, or always (an amendment of
/// its command policy it proposes).
fn approval_scopes(request: &Value) -> Vec<&'static str> {
    let params = &request["params"];
    if request["method"] == "item/permissions/requestApproval" {
        return vec!["once", "session"];
    }
    let offered = |name: &str| {
        params["availableDecisions"]
            .as_array()
            .is_some_and(|available| {
                available
                    .iter()
                    .any(|choice| choice == name || choice.get(name).is_some())
            })
    };
    let mut scopes = vec!["once"];
    if offered("acceptForSession") {
        scopes.push("session");
    }
    if offered("acceptWithExecpolicyAmendment") && params["proposedExecpolicyAmendment"].is_array()
    {
        scopes.push("always");
    }
    scopes
}

fn approval_result(request: &Value, decision: &str, scope: &str) -> Result<Value> {
    ensure!(
        matches!(decision, "allow" | "deny"),
        "Unknown approval decision"
    );
    ensure!(
        decision == "deny" || approval_scopes(request).contains(&scope),
        "Codex did not offer this approval decision"
    );
    if request["method"] == "item/permissions/requestApproval" {
        return Ok(
            json!({"permissions":if decision == "allow" { request["params"]["permissions"].clone() } else { json!({}) },
                "scope": if scope == "session" { "session" } else { "turn" }}),
        );
    }
    let native = match (decision, scope) {
        ("deny", _) => json!("decline"),
        (_, "session") => json!("acceptForSession"),
        (_, "always") => json!({"acceptWithExecpolicyAmendment":
            {"execpolicy_amendment": request["params"]["proposedExecpolicyAmendment"]}}),
        _ => json!("accept"),
    };
    if let (Some(available), Some(name)) = (
        request["params"]["availableDecisions"].as_array(),
        native.as_str(),
    ) {
        ensure!(
            available.iter().any(|choice| choice == name),
            "Codex did not offer this approval decision"
        );
    }
    Ok(json!({"decision":native}))
}

#[cfg(test)]
mod size_tests {
    use super::*;

    /// A Codex whose every answer but the first is a thread of `megabytes`, in one message.
    async fn answers<S>(mut socket: WebSocketStream<S>, megabytes: usize)
    where
        S: AsyncRead + AsyncWrite + Unpin,
    {
        while let Some(Ok(Message::Text(frame))) = socket.next().await {
            let request: Value = serde_json::from_str(&frame).unwrap();
            let Some(id) = request.get("id") else {
                continue;
            };
            let result = if request["method"] == "initialize" {
                json!({"userAgent": "fixture"})
            } else {
                json!({"thread": {"turns": "a".repeat(megabytes << 20)}})
            };
            let answer = json!({"id": id, "result": result}).to_string();
            if socket.send(Message::Text(answer.into())).await.is_err() {
                break;
            }
        }
    }

    /// The thread is read whole, and what is asked next is answered too: the connection held.
    async fn reads_whole(endpoint: &str) {
        let rpc = CodexRpc::connect(endpoint).await.unwrap();
        for _ in 0..2 {
            let read = rpc
                .request(
                    "thread/read",
                    json!({"threadId": "t", "includeTurns": true}),
                )
                .await
                .unwrap();
            assert_eq!(read["thread"]["turns"].as_str().unwrap().len(), 18 << 20);
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_thread_grown_past_sixteen_megabytes_is_read_whole_over_codex_own_socket() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("codex.sock");
        let listener = tokio::net::UnixListener::bind(&path).unwrap();
        tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            answers(tokio_tungstenite::accept_async(stream).await.unwrap(), 18).await;
        });
        reads_whole(path.to_str().unwrap()).await;
    }

    #[tokio::test]
    async fn a_thread_grown_past_sixteen_megabytes_is_read_whole_over_a_local_address() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            answers(tokio_tungstenite::accept_async(stream).await.unwrap(), 18).await;
        });
        reads_whole(&endpoint).await;
    }
}

#[cfg(test)]
mod approval_tests {
    use super::*;

    #[test]
    fn a_compaction_item_reports_compacting_while_it_runs() {
        use crate::live::Change;
        let item = |method: &str, kind: &str| json!({"method": method, "params": {"item": {"id": "i", "type": kind}}});
        assert_eq!(
            live_change(&item("item/started", "contextCompaction")),
            Some(Change::Compacting { active: true })
        );
        assert_eq!(
            live_change(&item("item/completed", "contextCompaction")),
            Some(Change::Compacting { active: false })
        );
        assert_eq!(
            live_change(&item("item/completed", "agentMessage")),
            Some(Change::Done { item: "i".into() })
        );
        assert_eq!(live_change(&item("item/started", "agentMessage")), None);
    }

    #[test]
    fn a_command_says_what_it_runs_as_codex_reads_it() {
        // A command a Codex script runs, as Codex 0.177 starts it.
        let mut item = json!({"type":"commandExecution","id":"exec-77fe9c38-2efc-4ed8-945e-71c953cd2934","pluginId":null,"scriptPath":null,
            "command":"/bin/zsh -lc 'for i in 1 2 3; do echo first-$i; sleep 0.5; done'","cwd":"/fixture/work","processId":"97638",
            "source":"unifiedExecStartup","status":"inProgress",
            "commandActions":[{"type":"unknown","command":"for i in 1 2 3; do echo first-$i; sleep 0.5; done"}],
            "aggregatedOutput":null,"exitCode":null,"durationMs":null});
        let tool = live_tool(&item).unwrap();
        assert_eq!(tool.name, "exec_command");
        assert_eq!(
            tool.input,
            json!({"cmd":"for i in 1 2 3; do echo first-$i; sleep 0.5; done","workdir":"/fixture/work"})
        );
        // Read as several commands, it says each; read as none, the command line itself.
        item["commandActions"] = json!([{"type":"read","command":"cat a.rs","name":"a.rs","path":"/fixture/work/a.rs"},
            {"type":"search","command":"rg main","query":"main","path":null}]);
        assert_eq!(
            live_tool(&item).unwrap().input["cmd"],
            "cat a.rs && rg main"
        );
        item["commandActions"] = json!([]);
        assert_eq!(
            live_tool(&item).unwrap().input["cmd"],
            "/bin/zsh -lc 'for i in 1 2 3; do echo first-$i; sleep 0.5; done'"
        );
        assert_eq!(live_tool(&json!({"type":"agentMessage","id":"m"})), None);
    }

    fn command(available: Value, amendment: Option<Value>) -> Value {
        let mut params = json!({"availableDecisions": available});
        if let Some(amendment) = amendment {
            params["proposedExecpolicyAmendment"] = amendment;
        }
        json!({"method":"item/commandExecution/requestApproval","params":params})
    }

    #[test]
    fn a_permission_goes_as_far_as_codex_offers() {
        let full = command(
            json!(["accept", "acceptForSession", {"acceptWithExecpolicyAmendment": {}}, "decline"]),
            Some(json!(["cargo", "test"])),
        );
        assert_eq!(approval_scopes(&full), vec!["once", "session", "always"]);
        assert_eq!(
            approval_result(&full, "allow", "session").unwrap(),
            json!({"decision":"acceptForSession"})
        );
        assert_eq!(
            approval_result(&full, "allow", "always").unwrap(),
            json!({"decision":{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":["cargo","test"]}}})
        );
        assert_eq!(
            approval_result(&full, "deny", "once").unwrap(),
            json!({"decision":"decline"})
        );
        let plain = command(json!(["accept", "decline"]), None);
        assert_eq!(approval_scopes(&plain), vec!["once"]);
        assert!(approval_result(&plain, "allow", "session").is_err());
        let permissions = json!({"method":"item/permissions/requestApproval",
            "params":{"permissions":{"network":true}}});
        assert_eq!(
            approval_result(&permissions, "allow", "session").unwrap(),
            json!({"permissions":{"network":true},"scope":"session"})
        );
    }
}

#[cfg(test)]
mod folder_tests {
    use super::*;

    #[tokio::test]
    async fn a_fork_before_the_first_input_is_usable_without_resuming_an_empty_thread() {
        let folder = tempfile::tempdir().unwrap();
        let (rpc, mut socket) = CodexRpc::fixture().await;
        let cwd = folder.path().to_owned();
        let daemon = tokio::spawn(async move {
            let mut requests = Vec::new();
            while let Some(Ok(Message::Text(frame))) = socket.next().await {
                let request: Value = serde_json::from_str(&frame).unwrap();
                let thread = json!({"id":"child","cwd":cwd,"status":{"type":"idle"},
                    "canAcceptDirectInput":true,"ephemeral":false,"turns":[],"preview":""});
                let response = match request["method"].as_str() {
                    Some("thread/fork" | "thread/read") => {
                        json!({"id":request["id"],"result":{"thread":thread,"cwd":cwd}})
                    }
                    _ => {
                        json!({"id":request["id"],"error":{"code":-32601,"message":"empty thread"}})
                    }
                };
                requests.push(request);
                socket
                    .send(Message::Text(response.to_string().into()))
                    .await
                    .unwrap();
            }
            requests
        });
        let forked = CodexDriver::fork_with_rpc(
            rpc,
            "parent",
            Some("first"),
            folder.path().to_str().unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(forked.thread_id(), "child");
        drop(forked);
        let asked = daemon.await.unwrap();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0]["method"], "thread/fork");
        assert_eq!(
            asked[0]["params"],
<<<<<<< HEAD
            json!({"threadId":"parent","beforeTurnId":"first"})
=======
            json!({"threadId":"parent","beforeTurnId":"first",
                "config":{"tools.update_plan.enabled":true}})
>>>>>>> origin/main
        );
    }

    /// A Codex app-server stand-in on a loopback WebSocket, as Codex serves one: every thread it
    /// starts, reads or resumes, it says is in `cwd`.
    async fn codex_in(cwd: String) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}/", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let cwd = cwd.clone();
                tokio::spawn(async move {
                    let mut socket = tokio_tungstenite::accept_async(stream).await.unwrap();
                    while let Some(Ok(Message::Text(text))) = socket.next().await {
                        let request: Value = serde_json::from_str(&text).unwrap();
                        let thread = json!({"id":"thread","cwd":cwd,"status":{"type":"notLoaded"},
                            "canAcceptDirectInput":true,"ephemeral":false});
                        let result = match request["method"].as_str() {
                            Some("thread/start" | "thread/read" | "thread/resume") => {
                                json!({"thread": thread})
                            }
                            _ if request.get("id").is_some() => json!({}),
                            _ => continue,
                        };
                        let answer = json!({"id": request["id"], "result": result});
                        if socket
                            .send(Message::Text(answer.to_string().into()))
                            .await
                            .is_err()
                        {
                            break;
                        }
                    }
                });
            }
        });
        endpoint
    }

    /// Codex says a thread's folder as it normalized it (`AbsolutePathBuf` in codex-rs
    /// 0.177): on Windows without `\\?\`, also past 260 characters, where the kernel's own
    /// resolution keeps it, and a plain comparison refused to link the thread Codex had just
    /// started, or to resume one it holds. Codex 0.136 to 0.154 could also give it with the
    /// prefix (openai/codex#27243). Another folder is still refused.
    #[tokio::test]
    async fn a_thread_codex_says_is_in_the_folder_written_another_way_is_in_that_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonical().unwrap();
        // The folder as the kernel names it, and as Codex says it.
        let mut folders = Vec::new();
        if cfg!(windows) {
            let mut deep = root.clone();
            while deep.as_os_str().len() <= 300 {
                deep.push("a-folder-of-a-project-deep-in-its-tree");
            }
            std::fs::create_dir_all(&deep).unwrap();
            let kernel = deep.canonical().unwrap().to_string_lossy().into_owned();
            let codex = deep.to_string_lossy().into_owned();
            // The control: written otherwise, as plain text.
            assert_ne!(kernel, codex);
            folders.push((kernel, codex));
            let work = root.join("work");
            std::fs::create_dir(&work).unwrap();
            let extended = std::fs::canonicalize(&work).unwrap();
            folders.push((
                work.to_string_lossy().into_owned(),
                extended.to_string_lossy().into_owned(),
            ));
        } else {
            let work = root.join("work");
            std::fs::create_dir(&work).unwrap();
            let real = work.to_string_lossy().into_owned();
            folders.push((real.clone(), format!("{real}/.")));
        }
        for (real, said) in &folders {
            let endpoint = codex_in(said.clone()).await;
            let rpc = CodexRpc::connect(&endpoint).await.unwrap();
            if let Err(error) = CodexDriver::start_with_rpc(rpc, real, None, None).await {
                panic!("started in {said}: {error:#}");
            }
            let rpc = CodexRpc::connect(&endpoint).await.unwrap();
            let resumed =
                CodexDriver::resume_with_rpc(rpc, "thread", real, || async { Ok(true) }).await;
            if let Err(error) = resumed {
                panic!("resumed in {said}: {error:#}");
            }
        }
        let real = &folders[0].0;
        let other = root.join("other");
        std::fs::create_dir(&other).unwrap();
        let endpoint = codex_in(other.to_string_lossy().into_owned()).await;
        let rpc = CodexRpc::connect(&endpoint).await.unwrap();
        assert!(
            CodexDriver::start_with_rpc(rpc, real, None, None)
                .await
                .is_err()
        );
        let rpc = CodexRpc::connect(&endpoint).await.unwrap();
        assert!(
            CodexDriver::resume_with_rpc(rpc, "thread", real, || async { Ok(true) })
                .await
                .is_err()
        );
    }
}
