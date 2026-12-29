use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tempfile::TempDir;
use tokio::{
    net::UnixListener,
    sync::{Notify, broadcast},
    task::{JoinHandle, JoinSet},
};
use tokio_tungstenite::tungstenite::Message;
pub(crate) const THREAD: &str = "native-thread";

pub(crate) fn settings() -> Value {
    json!({"thread":{"id":THREAD,"sessionId":THREAD,"status":{"type":"idle"},"canAcceptDirectInput":true,"ephemeral":false,"environments":[],"turns":[]},"cwd":"/fixture","model":"fixture-model","modelProvider":"fixture","serviceTier":null,"approvalPolicy":"on-request","approvalsReviewer":"user","sandbox":{"type":"workspaceWrite","writableRoots":["/fixture"],"networkAccess":false,"excludeTmpdirEnvVar":false,"excludeSlashTmp":false},"activePermissionProfile":{"id":":workspace"},"runtimeWorkspaceRoots":["/fixture"],"reasoningEffort":"medium"})
}

#[derive(Default)]
pub(crate) struct NativeState {
    pub(crate) requests: Vec<Value>,
    pub(crate) queue: Vec<Value>,
    pub(crate) history: Vec<Value>,
    pub(crate) drop_queue_ack: bool,
    pub(crate) drop_cancel_ack: bool,
    /// thread/start happens, but its answer is lost.
    pub(crate) drop_start_ack: bool,
    /// "refuse" and "internal" answer turn/steer with an error; "drop" loses the answer.
    pub(crate) steer: Option<&'static str>,
    /// The runtime restarted: its thread is persisted but not loaded until resumed.
    pub(crate) unloaded: bool,
    /// Hold the next thread/read response until the test permits it.
    pub(crate) paused_read: Option<Arc<Notify>>,
    /// After thread/start the runtime also holds the new thread; reads of it answer.
    pub(crate) started: bool,
    /// After thread/fork the runtime also holds the fork.
    pub(crate) forked: bool,
    /// Threads no message has reached yet: Codex lists none of their turns and cannot
    /// resume them.
    pub(crate) fresh: Vec<String>,
    /// The ID of the thread the next `thread/start` creates, instead of `STARTED`.
    pub(crate) next_start: Option<&'static str>,
    /// The ChatGPT account currently signed in, when it has changed.
    pub(crate) account_id: Option<&'static str>,
    /// Earned resets of the ChatGPT plan used so far; the plan has one.
    pub(crate) resets_used: usize,
    /// The thread's record, when the test reads it: each input Codex takes is written there as
    /// Codex writes it, named by the `clientUserMessageId` it was sent with.
    pub(crate) rollout: Option<std::path::PathBuf>,
    /// Queued inputs a turn took, already in the record.
    recorded: Vec<Value>,
    cwd: Option<String>,
    thread_settings: HashMap<String, Value>,
}

/// The thread a `thread/start` creates.
pub(crate) const STARTED: &str = "new-context";
/// The thread a `thread/fork` creates.
pub(crate) const FORKED: &str = "forked-context";

pub(crate) struct Runtime {
    _dir: TempDir,
    pub(crate) endpoint: String,
    pub(crate) state: Arc<Mutex<NativeState>>,
    events: broadcast::Sender<Value>,
    notify: Arc<Notify>,
    task: JoinHandle<()>,
}

impl Runtime {
    pub(crate) async fn new() -> Self {
        let dir = tempfile::tempdir_in("/tmp").unwrap();
        let path = dir.path().join("codex.sock");
        let listener = UnixListener::bind(&path).unwrap();
        let state = Arc::new(Mutex::new(NativeState::default()));
        let (events, _) = broadcast::channel::<Value>(128);
        let notify = Arc::new(Notify::new());
        let server_state = state.clone();
        let server_events = events.clone();
        let server_notify = notify.clone();
        let task = tokio::spawn(async move {
            let mut clients = JoinSet::new();
            loop {
                tokio::select! {
                    accepted = listener.accept() => {
                        let (stream, _) = accepted.unwrap();
                        let mut events = server_events.subscribe();
                        let state = server_state.clone();
                        let notify = server_notify.clone();
                        clients.spawn(async move {
                            let mut socket = tokio_tungstenite::accept_async(stream).await.unwrap();
                            loop {
                                tokio::select! {
                                    event = events.recv() => {
                                        let Ok(event) = event else { break; };
                                        if socket.send(Message::Text(event.to_string().into())).await.is_err() { break; }
                                    }
                                    frame = socket.next() => {
                                        let Some(Ok(Message::Text(text))) = frame else { break; };
                                        let value: Value = serde_json::from_str(&text).unwrap();
                                        let (result, paused) = {
                                            let mut state = state.lock().unwrap();
                                            state.requests.push(value.clone());
                                            let paused = if value["method"] == "thread/read" {
                                                state.paused_read.take()
                                            } else { None };
                                            (native_response(&mut state, &value), paused)
                                        };
                                        notify.notify_waiters();
                                        if let Some(paused) = paused { paused.notified().await; }
                                        let Some(result) = result else { continue; };
                                        let answer = if result.get("refused").is_some() {
                                            json!({"id":value["id"],"error":{"code":result["refused"],"message":"fixture refusal"}})
                                        } else {
                                            json!({"id":value["id"],"result":result})
                                        };
                                        if socket.send(Message::Text(answer.to_string().into())).await.is_err() { break; }
                                        if value["method"] == "thread/settings/update" {
                                            let mut settings = value["params"].clone();
                                            let thread = settings["threadId"].take();
                                            let notice = json!({"method":"thread/settings/updated",
                                                "params":{"threadId":thread,"threadSettings":settings}});
                                            if socket.send(Message::Text(notice.to_string().into())).await.is_err() { break; }
                                        }
                                    }
                                }
                            }
                        });
                    }
                    _ = clients.join_next(), if !clients.is_empty() => {}
                }
            }
        });
        Self {
            _dir: dir,
            endpoint: format!("unix://{}", path.display()),
            state,
            events,
            notify,
            task,
        }
    }

    pub(crate) async fn new_in(cwd: &std::path::Path) -> Self {
        let runtime = Self::new().await;
        runtime.state.lock().unwrap().cwd = Some(cwd.to_str().unwrap().into());
        runtime
    }

    pub(crate) fn emit(&self, event: Value) {
        self.events.send(event).unwrap();
    }

    pub(crate) async fn wait(&self, predicate: impl Fn(&NativeState) -> bool) {
        tokio::time::timeout(Duration::from_secs(60), async {
            loop {
                let changed = self.notify.notified();
                if predicate(&self.state.lock().unwrap()) {
                    return;
                }
                changed.await;
            }
        })
        .await
        .expect("native fixture did not reach expected state");
    }

    pub(crate) fn count(&self, method: &str) -> usize {
        self.state
            .lock()
            .unwrap()
            .requests
            .iter()
            .filter(|request| request["method"] == method)
            .count()
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn native_response(state: &mut NativeState, request: &Value) -> Option<Value> {
    let method = request["method"].as_str()?;
    request.get("id")?;
    if state.drop_cancel_ack && matches!(method, "thread/queue/delete" | "turn/interrupt") {
        return None;
    }
    // The started thread is a thread of its own: asked for it, the runtime answers for it.
    let asked = request["params"]["threadId"].as_str();
    let mut current = state
        .thread_settings
        .get(asked.unwrap_or(THREAD))
        .cloned()
        .unwrap_or_else(settings);
    if state.started && asked == Some(STARTED) {
        current["thread"]["id"] = json!(STARTED);
        current["thread"]["sessionId"] = json!(STARTED);
    }
    let fresh = asked.is_some_and(|asked| state.fresh.iter().any(|thread| thread == asked));
    if let Some(rollout) = &state.rollout {
        current["thread"]["path"] = json!(rollout);
    }
    if let Some(cwd) = &state.cwd {
        current["cwd"] = json!(cwd);
        current["thread"]["cwd"] = json!(cwd);
        current["runtimeWorkspaceRoots"] = json!([cwd]);
        current["sandbox"]["writableRoots"] = json!([cwd]);
    }
    Some(match method {
        "initialize" => json!({"userAgent":"fixture/0.159.0"}),
        "account/read" => {
            json!({"account":{"type":"chatgpt","email":"ines@example.com","planType":"pro"},"requiresOpenaiAuth":true})
        }
        "account/rateLimits/read" => {
            let available = 1 - state.resets_used.min(1) as i64;
            json!({"accountId":state.account_id.unwrap_or("acct-1"),"ordinaryUsageAllowed":true,
                "rateLimits":{"limitId":"codex","planType":"pro",
                    "primary":{"usedPercent":if available == 1 { 80 } else { 0 },"windowDurationMins":300,"resetsAt":1_800_000_000},
                    "secondary":{"usedPercent":20,"windowDurationMins":10080,"resetsAt":1_800_500_000},
                    "credits":{"hasCredits":false,"unlimited":false,"balance":null}},
                "rateLimitResetCredits":{"availableCount":available,"credits":[]}})
        }
        "account/usage/read" => {
            json!({"summary":{"lifetimeTokens":900,"peakDailyTokens":500,"longestRunningTurnSec":60,
                    "currentStreakDays":2,"longestStreakDays":4},
                "dailyUsageBuckets":[{"startDate":"2026-12-28","tokens":500},{"startDate":"2026-12-27","tokens":400}]})
        }
        "account/rateLimitResetCredit/consume" => {
            if state.resets_used == 0 {
                state.resets_used += 1;
                json!({"outcome":"reset"})
            } else {
                json!({"outcome":"noCredit"})
            }
        }
        "model/list" if request["params"]["cursor"].is_null() => {
            json!({"data":[{"model":"fixture-model","displayName":"Fixture model","supportedReasoningEfforts":[{"reasoningEffort":"medium"},{"reasoningEffort":"high"}]}],"nextCursor":"second"})
        }
        // What a thread holds besides its words: one server signed out, one skill, no hooks.
        "mcpServerStatus/list" => json!({"data":[{"name":"sentry",
            "runtimeStatus":"authenticationRequired","authStatus":"notLoggedIn","tools":{},
            "toolsError":null}],"nextCursor":null}),
        "skills/list" => json!({"data":[{"cwd":"/fixture","errors":[],"skills":[
            {"name":"imagegen","description":"Makes images","enabled":true}]}]}),
        "hooks/list" => json!({"data":[]}),
        "config/read" => json!({"config":{}}),
        "thread/shellCommand" => json!({}),
        "thread/prediction/request" => json!({}),
        // A new connection gets the original defaults again on thread/resume.
        "thread/settings/update" => json!({}),
        "model/list" => {
            json!({"data":[{"model":"fixture-alternate","displayName":"Fixture alternate","supportedReasoningEfforts":[{"reasoningEffort":"low"},{"reasoningEffort":"high"}]}],"nextCursor":null})
        }
        "thread/read" if fresh && request["params"]["includeTurns"] == true => {
            json!({"refused":-32601})
        }
        "thread/resume" if fresh => json!({"refused":-32601}),
        "thread/read" => {
            let mut thread = current["thread"].clone();
            thread["model"] = current["model"].clone();
            thread["reasoningEffort"] = current["reasoningEffort"].clone();
            if fresh {
                thread["preview"] = json!("");
            }
            if state.unloaded {
                thread["status"] = json!({"type":"notLoaded"});
                thread["canAcceptDirectInput"] = Value::Null;
            }
            if request["params"]["includeTurns"] == true {
                thread["turns"] = json!(state.history);
            }
            json!({"thread":thread})
        }
        // A thread's subagents: one reviewer, spawned from it.
        "thread/list" if request["params"]["ancestorThreadId"].is_string() => json!({"data":[{
            "id":"fixture-subagent","agentNickname":"Ada","agentRole":"reviewer",
            "preview":"Review the change","parentThreadId":request["params"]["ancestorThreadId"],
            "updatedAt":7}],"nextCursor":null}),
        "thread/list" => json!({"data":[current["thread"]],"nextCursor":null}),
        "thread/loaded/list" => {
            let mut loaded = Vec::new();
            if !state.unloaded {
                loaded.push(THREAD);
                if state.started {
                    loaded.push(STARTED);
                }
                if state.forked {
                    loaded.push(FORKED);
                }
            }
            json!({"data":loaded,"nextCursor":null})
        }
        "thread/resume" => {
            // A cold resume loads the persisted thread again, under the same identity.
            state.unloaded = false;
            current
        }
        "thread/fork" => {
            state.forked = true;
            let mut value = current;
            value["thread"]["id"] = json!(FORKED);
            value["thread"]["sessionId"] = json!(FORKED);
            state.thread_settings.insert(FORKED.into(), value.clone());
            value
        }
        "thread/start" => {
            state.started = true;
            if state.drop_start_ack {
                return None;
            }
            let id = state.next_start.take().unwrap_or(STARTED);
            let mut value = current;
            value["thread"]["id"] = json!(id);
            value["thread"]["sessionId"] = json!(id);
            for field in ["model", "approvalPolicy"] {
                if let Some(choice) = request["params"].get(field) {
                    value[field] = choice.clone();
                }
            }
            if let Some(effort) = request["params"]["config"].get("model_reasoning_effort") {
                value["reasoningEffort"] = effort.clone();
            }
            if let Some(sandbox) = request["params"]["sandbox"].as_str() {
                value["sandbox"] = json!({"type":match sandbox {
                    "read-only" => "readOnly", "workspace-write" => "workspaceWrite", "danger-full-access" => "dangerFullAccess", _ => panic!("Unexpected fixture sandbox"),
                }});
            }
            state.thread_settings.insert(id.into(), value.clone());
            record(
                state,
                json!({"type":"session_meta","payload":{"id":id,"cwd":value["cwd"]}}),
            );
            value
        }
        "thread/queue/list" => json!({"data":state.queue,"nextCursor":null}),
        "thread/queue/add" => {
            let queued = json!({"id":format!("queue-{}",state.queue.len()+1),"clientUserMessageId":request["params"]["clientUserMessageId"],"input":request["params"]["input"]});
            state.queue.push(queued.clone());
            if state.drop_queue_ack {
                return None;
            }
            json!({"queuedSubmission":queued})
        }
        // Codex holds its queue after an interrupted turn until it is started again; the
        // fixture keeps the queued input for the test to read.
        "thread/queue/start" => {
            let taken: Vec<Value> = state
                .queue
                .iter()
                .filter(|queued| !state.recorded.contains(&queued["id"]))
                .cloned()
                .collect();
            for queued in taken {
                state.recorded.push(queued["id"].clone());
                took(state, &queued["clientUserMessageId"], &queued["input"]);
            }
            json!({"turn":{"id":"queued-turn","status":"inProgress","items":[]}})
        }
        "thread/queue/delete" => {
            let before = state.queue.len();
            state
                .queue
                .retain(|queued| queued["id"] != request["params"]["queuedSubmissionId"]);
            json!({"deleted":state.queue.len() != before})
        }
        "turn/steer" => match state.steer {
            Some("refuse") => json!({"refused":-32600}),
            Some("internal") => json!({"refused":-32603}),
            Some(_) => return None,
            None => {
                took(
                    state,
                    &request["params"]["clientUserMessageId"],
                    &request["params"]["input"],
                );
                json!({"turnId":request["params"]["expectedTurnId"]})
            }
        },
        "turn/interrupt" => json!({}),
        "thread/compact/start" => json!({}),
        "thread/goal/get" => json!({"goal":null}),
        "thread/goal/set" => json!({"goal":{"threadId":request["params"]["threadId"],
            "objective":request["params"]["objective"],"status":"active",
            "tokenBudget":request["params"]["tokenBudget"],"tokensUsed":0,"timeUsedSeconds":0,
            "createdAt":1,"updatedAt":1}}),
        "thread/goal/clear" => json!({"cleared":true}),
        other => panic!("unexpected native method: {other}"),
    })
}

/// A line of the thread's record, timed as Codex times them.
fn record(state: &NativeState, mut line: Value) {
    use std::io::Write;
    let Some(path) = &state.rollout else {
        return;
    };
    line["timestamp"] =
        json!(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .unwrap();
    writeln!(file, "{line}").unwrap();
}

/// An input Codex took, as Codex 0.177.1 records it: a user message, then the item that names
/// it by the ID it was sent with.
fn took(state: &NativeState, client: &Value, input: &Value) {
    let texts: Vec<&Value> = input
        .as_array()
        .into_iter()
        .flatten()
        .filter(|part| part["type"] == "text")
        .map(|part| &part["text"])
        .collect();
    record(
        state,
        json!({"type":"response_item","payload":{"type":"message","role":"user",
            "content":texts.iter().map(|text| json!({"type":"input_text","text":text})).collect::<Vec<_>>()}}),
    );
    record(
        state,
        json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage",
            "id":uuid::Uuid::new_v4().to_string(),"client_id":client,
            "content":texts.iter().map(|text| json!({"type":"text","text":text,"text_elements":[]})).collect::<Vec<_>>()}}}),
    );
}
