#![cfg(unix)]
//! ZeroLux's tools in a Codex session: declared when ZeroLux starts the thread, run by the
//! kernel's Codex driver with the session's token, always answered, and each call's effect
//! made once.
use std::{path::PathBuf, sync::Arc, time::Duration};

use serde_json::{Value, json};
use tokio::{
    sync::{mpsc, watch},
    task::JoinHandle,
};
use zerolux::{
    api,
    chat_runtime::ChatRuntime,
    codex::{CodexDriver, CodexRpc},
    harness::Harness,
    livekit::{LiveKit, LiveKitConfig},
    model::{
        AgentSettings, ChatIdentity, Conversation, ConversationMemberInput, CreateConversation,
        HireChatSession, IssuedChatSession, SetOwnerName,
    },
    store::Store,
};

use crate::codex_runtime::{Runtime, STARTED, THREAD};
use crate::db;

const BACKGROUND: [&str; 4] = [
    "zerolux_background_run",
    "zerolux_background_read",
    "zerolux_background_stop",
    "zerolux_background_list",
];
const AGENT: [&str; 7] = [
    "zerolux_send",
    "zerolux_thread",
    "zerolux_close_thread",
    "zerolux_session_start",
    "zerolux_session_read",
    "zerolux_session_send",
    "zerolux_session_stop",
];

struct Kernel {
    _dir: tempfile::TempDir,
    _db: db::TestDatabase,
    store: Store,
    owner: ChatIdentity,
    url: String,
    folder: PathBuf,
    /// The native runtime, and what watches its commands in the background end.
    native: Option<(Arc<LiveKit>, Arc<ChatRuntime>, JoinHandle<()>)>,
    server: JoinHandle<()>,
}

impl Drop for Kernel {
    fn drop(&mut self) {
        self.server.abort();
        if let Some((_, _, watcher)) = &self.native {
            watcher.abort();
        }
    }
}

/// A kernel over HTTP; with its native runtime when `native`, which needs LiveKit.
async fn kernel(native: bool) -> Kernel {
    let dir = tempfile::tempdir_in("/tmp").unwrap();
    let folder = dunce::canonicalize(dir.path()).unwrap();
    let database = db::TestDatabase::new(dir.path().join("chat.db")).await;
    let store = database.open().await;
    store
        .set_owner_name(SetOwnerName {
            name: "Owner".into(),
        })
        .await
        .unwrap();
    let owner = store.chat_identity(None).await.unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (app, runtime) = if native {
        let livekit = Arc::new(
            LiveKit::start(LiveKitConfig {
                url: None,
                api_key: None,
                api_secret: None,
                data_dir: dir.path().join("livekit"),
            })
            .await
            .unwrap(),
        );
        let runtime = ChatRuntime::start(
            store.clone(),
            livekit.clone(),
            url.clone(),
            dir.path().join("links"),
        )
        .await
        .unwrap();
        let watcher = tokio::spawn(zerolux::chat_runtime::background::watch(Arc::downgrade(
            &runtime,
        )));
        (
            api::router_with_runtime(store.clone(), dir.path().join("web"), runtime.clone()),
            Some((livekit, runtime, watcher)),
        )
    } else {
        (api::router(store.clone(), dir.path().join("web")), None)
    };
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    Kernel {
        _dir: dir,
        _db: database,
        store,
        owner,
        url,
        folder,
        native: runtime,
        server,
    }
}

impl Kernel {
    /// A Codex session of a new agent, on `thread`; its link again when `relink`.
    async fn hire(&self, name: &str, thread: &str, actor: Option<String>) -> IssuedChatSession {
        self.store
            .hire_chat_session(
                &self.owner,
                HireChatSession {
                    name: if actor.is_some() { "" } else { name }.into(),
                    actor_id: actor.clone(),
                    harness: Harness::Codex,
                    native_session_id: thread.into(),
                    title: "Codex".into(),
                    workspace: self.folder.to_string_lossy().into_owned(),
                    native_locator: json!({}),
                    resume: actor.is_some(),
                },
            )
            .await
            .unwrap()
    }

    async fn chat(&self, members: &[&IssuedChatSession]) -> String {
        self.store
            .create_conversation(
                &self.owner,
                CreateConversation {
                    kind: "group".into(),
                    title: "General".into(),
                    members: members
                        .iter()
                        .map(|issued| ConversationMemberInput {
                            actor_id: issued.actor.as_ref().unwrap().id.clone(),
                            session_id: Some(issued.session.id.clone()),
                        })
                        .collect(),
                },
            )
            .await
            .unwrap()
            .id
    }

    async fn messages(&self, chat: &str) -> Vec<zerolux::model::ChatMessage> {
        self.store
            .chat_messages(&self.owner, chat, 0, 100)
            .await
            .unwrap()
            .messages
    }

    /// The thread under `parent`, as the owner reads it.
    async fn thread_under(&self, parent: &str) -> Conversation {
        self.store
            .conversations(&self.owner)
            .await
            .unwrap()
            .into_iter()
            .find(|c| c.parent_id.as_deref() == Some(parent))
            .expect("a thread is open under it")
    }

    async fn connected(&self, session: &str) {
        tokio::time::timeout(Duration::from_secs(30), async {
            loop {
                let current = self.store.chat_session(&self.owner, session).await.unwrap();
                if current.status == "connected" {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("the session was linked");
    }
}

struct Link {
    stop: watch::Sender<bool>,
    task: JoinHandle<anyhow::Result<()>>,
    _changed: mpsc::Sender<()>,
}

impl Link {
    async fn finish(self) {
        // A link that ended by itself has no one left to tell; how it ended is still checked.
        let _ = self.stop.send(true);
        tokio::time::timeout(Duration::from_secs(30), self.task)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
    }
}

fn link(kernel: &Kernel, driver: CodexDriver, issued: &IssuedChatSession) -> Link {
    let (changed, rx) = mpsc::channel(16);
    let (stop, stop_rx) = watch::channel(false);
    let task = tokio::spawn(driver.run(
        kernel.url.clone(),
        issued.session.id.clone(),
        issued.token.clone(),
        rx,
        stop_rx,
    ));
    Link {
        stop,
        task,
        _changed: changed,
    }
}

/// A thread ZeroLux starts for an agent's session, linked.
async fn started(kernel: &Kernel, runtime: &Runtime, issued: &IssuedChatSession) -> Link {
    let rpc = CodexRpc::connect(&runtime.endpoint).await.unwrap();
    let driver = CodexDriver::start_configured_with_rpc(
        rpc,
        &kernel.folder.to_string_lossy(),
        None,
        None,
        &AgentSettings::default(),
        true,
    )
    .await
    .unwrap();
    let link = link(kernel, driver, issued);
    kernel.connected(&issued.session.id).await;
    link
}

/// Codex asks the client to run a tool, as request `id`.
fn call(id: u64, call_id: &str, tool: &str, arguments: Value) -> Value {
    json!({"id":id,"method":"item/tool/call","params":{"threadId":STARTED,"turnId":"turn-1",
        "callId":call_id,"namespace":null,"tool":tool,"arguments":arguments}})
}

/// The client's answers to request `id`, once there is one.
async fn answers(runtime: &Runtime, id: u64) -> Vec<Value> {
    let answered = |requests: &[Value]| -> Vec<Value> {
        requests
            .iter()
            .filter(|r| r.get("method").is_none() && r["id"] == id)
            .map(|r| r["result"].clone())
            .collect()
    };
    runtime
        .wait(|state| !answered(&state.requests).is_empty())
        .await;
    answered(&runtime.state.lock().unwrap().requests)
}

/// Codex asks for a tool's call, and the client answers that it did it.
async fn done(runtime: &Runtime, id: u64, tool: &str, arguments: Value) {
    runtime.emit(call(id, &format!("call-{id}"), tool, arguments));
    assert_eq!(answers(runtime, id).await[0]["success"], true);
}

fn names(tools: &Value) -> Vec<&str> {
    tools
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn a_thread_zerolux_starts_declares_its_tools_once_and_a_resume_does_not() {
    let runtime = Runtime::new_in(std::path::Path::new("/fixture")).await;
    let starts = |runtime: &Runtime| -> Vec<Value> {
        runtime
            .state
            .lock()
            .unwrap()
            .requests
            .iter()
            .filter(|r| r["method"] == "thread/start")
            .map(|r| r["params"].clone())
            .collect()
    };
    let rpc = CodexRpc::connect(&runtime.endpoint).await.unwrap();
    CodexDriver::start_configured_with_rpc(
        rpc,
        "/fixture",
        None,
        None,
        &AgentSettings::default(),
        true,
    )
    .await
    .unwrap();
    let agent = &starts(&runtime)[0]["dynamicTools"];
    let mut expected: Vec<&str> = AGENT.to_vec();
    expected.extend(BACKGROUND);
    let mut declared = names(agent);
    declared.sort_unstable();
    expected.sort_unstable();
    assert_eq!(declared, expected);
    for tool in agent.as_array().unwrap() {
        assert_eq!(tool["type"], "function");
        assert_eq!(tool["inputSchema"]["type"], "object");
        assert!(tool["description"].as_str().is_some_and(|d| !d.is_empty()));
    }
    // A session of the person's own runs commands in the background, and has no chat.
    let rpc = CodexRpc::connect(&runtime.endpoint).await.unwrap();
    CodexDriver::start_with_rpc(rpc, "/fixture", None, None)
        .await
        .unwrap();
    assert_eq!(names(&starts(&runtime)[1]["dynamicTools"]), BACKGROUND);
    // Codex keeps them in the thread's record: going on with it declares nothing.
    let rpc = CodexRpc::connect(&runtime.endpoint).await.unwrap();
    CodexDriver::resume_with_rpc(rpc, STARTED, "/fixture", || async { Ok(true) })
        .await
        .unwrap();
    let state = runtime.state.lock().unwrap();
    let resume = state
        .requests
        .iter()
        .rfind(|r| r["method"] == "thread/resume")
        .unwrap();
    assert!(resume["params"].get("dynamicTools").is_none());
}

#[tokio::test]
async fn an_agent_writes_opens_and_closes_a_thread_through_its_tools() {
    let kernel = kernel(false).await;
    let runtime = Runtime::new_in(&kernel.folder).await;
    let cedar = kernel.hire("cedar", STARTED, None).await;
    let birch = kernel.hire("birch", "birch-thread", None).await;
    let chat = kernel.chat(&[&cedar, &birch]).await;
    let link = started(&kernel, &runtime, &cedar).await;
    let cedar_id = cedar.actor.as_ref().unwrap().id.clone();

    runtime.emit(call(
        9001,
        "call-1",
        "zerolux_send",
        json!({"chat":chat,"text":"Done."}),
    ));
    let answer = &answers(&runtime, 9001).await[0];
    assert_eq!(answer["success"], true);
    assert_eq!(answer["contentItems"][0]["type"], "inputText");
    let written = kernel.messages(&chat).await;
    assert_eq!(written.len(), 1);
    assert_eq!(written[0].author_id, cedar_id);
    assert_eq!(written[0].text, "Done.");
    // The answer names the message written.
    let named = answer["contentItems"][0]["text"]
        .as_str()
        .unwrap()
        .split(|c: char| !(c.is_ascii_hexdigit() || c == '-'))
        .find(|word| uuid::Uuid::parse_str(word).is_ok())
        .expect("the message's ID")
        .to_owned();
    assert_eq!(named, written[0].id);

    // A thread on that message, by the ID the answer gave, with the other agent of the chat.
    runtime.emit(call(
        9002,
        "call-2",
        "zerolux_thread",
        json!({"chat":chat,"on":named,"title":"Review","with":["birch"]}),
    ));
    assert_eq!(answers(&runtime, 9002).await[0]["success"], true);
    let thread = kernel
        .store
        .conversations(&kernel.owner)
        .await
        .unwrap()
        .into_iter()
        .find(|c| c.parent_id.as_deref() == Some(chat.as_str()))
        .expect("the thread is open");
    let birch_id = &birch.actor.as_ref().unwrap().id;
    assert!(thread.members.iter().any(|m| &m.actor_id == birch_id));
    assert!(thread.members.iter().any(|m| m.actor_id == cedar_id));

    runtime.emit(call(
        9003,
        "call-3",
        "zerolux_send",
        json!({"chat":thread.id,"text":"Looks right."}),
    ));
    assert_eq!(answers(&runtime, 9003).await[0]["success"], true);
    assert_eq!(kernel.messages(&thread.id).await.len(), 1);

    runtime.emit(call(
        9004,
        "call-4",
        "zerolux_close_thread",
        json!({"chat":thread.id}),
    ));
    assert_eq!(answers(&runtime, 9004).await[0]["success"], true);
    let closed = kernel
        .store
        .conversations(&kernel.owner)
        .await
        .unwrap()
        .into_iter()
        .find(|c| c.id == thread.id)
        .unwrap();
    assert!(closed.closed_at.is_some());
    link.finish().await;
}

#[tokio::test]
async fn an_agent_opens_and_closes_a_thread_in_a_thread_through_its_tools() {
    let kernel = kernel(false).await;
    let runtime = Runtime::new_in(&kernel.folder).await;
    let cedar = kernel.hire("cedar", STARTED, None).await;
    let birch = kernel.hire("birch", "birch-thread", None).await;
    let chat = kernel.chat(&[&cedar, &birch]).await;
    let link = started(&kernel, &runtime, &cedar).await;
    let birch_id = birch.actor.as_ref().unwrap().id.clone();
    done(
        &runtime,
        9201,
        "zerolux_send",
        json!({"chat":chat,"text":"Plan."}),
    )
    .await;
    let planned = kernel.messages(&chat).await.remove(0);
    done(
        &runtime,
        9202,
        "zerolux_thread",
        json!({"chat":chat,"on":planned.id,"title":"Plan","with":["birch"]}),
    )
    .await;
    let plan = kernel.thread_under(&chat).await;
    done(
        &runtime,
        9203,
        "zerolux_send",
        json!({"chat":plan.id,"text":"Tests first."}),
    )
    .await;
    let proposed = kernel.messages(&plan.id).await.remove(0);

    // A thread in that thread, on its message, with the same tool and its participant.
    done(
        &runtime,
        9204,
        "zerolux_thread",
        json!({"chat":plan.id,"on":proposed.id,"title":"Tests","with":["birch"]}),
    )
    .await;
    let tests = kernel.thread_under(&plan.id).await;
    assert_eq!(tests.root_message_id.as_deref(), Some(proposed.id.as_str()));
    assert!(tests.members.iter().any(|m| m.actor_id == birch_id));
    done(
        &runtime,
        9205,
        "zerolux_send",
        json!({"chat":tests.id,"text":"Two fail."}),
    )
    .await;
    let written = kernel.messages(&tests.id).await;
    assert_eq!(written.len(), 1);
    assert!(written[0].deliveries.iter().any(|d| d.actor_id == birch_id));
    done(
        &runtime,
        9206,
        "zerolux_close_thread",
        json!({"chat":tests.id}),
    )
    .await;
    assert!(kernel.thread_under(&plan.id).await.closed_at.is_some());
    assert!(kernel.thread_under(&chat).await.closed_at.is_none());
    link.finish().await;
}

#[tokio::test]
async fn a_call_that_cannot_be_done_is_answered_as_failed_and_writes_nothing() {
    let kernel = kernel(false).await;
    let runtime = Runtime::new_in(&kernel.folder).await;
    let cedar = kernel.hire("cedar", STARTED, None).await;
    let birch = kernel.hire("birch", "birch-thread", None).await;
    let chat = kernel.chat(&[&cedar]).await;
    let elsewhere = kernel.chat(&[&birch]).await;
    let link = started(&kernel, &runtime, &cedar).await;

    let failed = [
        // A chat the agent is not in.
        call(
            9101,
            "call-1",
            "zerolux_send",
            json!({"chat":elsewhere,"text":"Hello."}),
        ),
        // No text.
        call(9102, "call-2", "zerolux_send", json!({"chat":chat})),
        // A tool this kernel does not have.
        call(9103, "call-3", "zerolux_unknown", json!({})),
        // A path that is not a chat's.
        call(
            9104,
            "call-4",
            "zerolux_send",
            json!({"chat":"..","text":"Hello."}),
        ),
    ];
    for request in failed {
        let id = request["id"].as_u64().unwrap();
        runtime.emit(request);
        let answer = &answers(&runtime, id).await[0];
        assert_eq!(answer["success"], false, "{answer}");
        assert!(
            answer["contentItems"][0]["text"]
                .as_str()
                .is_some_and(|why| !why.is_empty())
        );
    }
    // A refusal reaches the agent as ZeroLux said it.
    let said: Value = reqwest::Client::new()
        .post(format!(
            "{}/api/conversations/{elsewhere}/messages",
            kernel.url
        ))
        .bearer_auth(&cedar.token)
        .json(&json!({"id": uuid::Uuid::new_v4().to_string(), "text": "Hello."}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(said["error"].is_string(), "{said}");
    assert_eq!(
        answers(&runtime, 9101).await[0]["contentItems"][0]["text"],
        said["error"]
    );
    assert!(kernel.messages(&chat).await.is_empty());
    assert!(kernel.messages(&elsewhere).await.is_empty());
    link.finish().await;
}

#[tokio::test]
async fn a_call_codex_hands_again_writes_its_message_once() {
    let kernel = kernel(false).await;
    let runtime = Runtime::new_in(&kernel.folder).await;
    let cedar = kernel.hire("cedar", STARTED, None).await;
    let chat = kernel.chat(&[&cedar]).await;
    let send = |id| {
        call(
            id,
            "call-1",
            "zerolux_send",
            json!({"chat":chat,"text":"Done."}),
        )
    };

    let first = started(&kernel, &runtime, &cedar).await;
    runtime.emit(send(9201));
    assert_eq!(answers(&runtime, 9201).await[0]["success"], true);
    first.finish().await;

    // The answer did not reach Codex: the next link resumes the thread and is handed the same
    // call again.
    let rpc = CodexRpc::connect(&runtime.endpoint).await.unwrap();
    let driver =
        CodexDriver::resume_with_rpc(rpc, STARTED, &kernel.folder.to_string_lossy(), || async {
            Ok(true)
        })
        .await
        .unwrap();
    let second = link(&kernel, driver, &cedar);
    runtime.emit(send(9202));
    assert_eq!(answers(&runtime, 9202).await[0]["success"], true);
    assert_eq!(kernel.messages(&chat).await.len(), 1);
    second.finish().await;
}

#[tokio::test]
async fn a_call_made_as_the_link_is_replaced_is_answered_by_the_new_link() {
    let kernel = kernel(false).await;
    let runtime = Runtime::new_in(&kernel.folder).await;
    let cedar = kernel.hire("cedar", STARTED, None).await;
    let actor = cedar.actor.as_ref().unwrap().id.clone();
    let chat = kernel.chat(&[&cedar]).await;
    let old = started(&kernel, &runtime, &cedar).await;

    // The session is linked again: the old link's token no longer works.
    let relinked = kernel.hire("", STARTED, Some(actor.clone())).await;
    assert_ne!(relinked.token, cedar.token);
    let send = call(
        9301,
        "call-1",
        "zerolux_send",
        json!({"chat":chat,"text":"Done."}),
    );
    runtime.emit(send.clone());

    let rpc = CodexRpc::connect(&runtime.endpoint).await.unwrap();
    let driver =
        CodexDriver::resume_with_rpc(rpc, STARTED, &kernel.folder.to_string_lossy(), || async {
            Ok(true)
        })
        .await
        .unwrap();
    let new = link(&kernel, driver, &relinked);
    kernel.connected(&relinked.session.id).await;
    // Codex hands the waiting call to the link that resumed the thread.
    runtime.emit(send);
    let answered = answers(&runtime, 9301).await;
    assert_eq!(answered.len(), 1, "{answered:?}");
    assert_eq!(answered[0]["success"], true);
    let written = kernel.messages(&chat).await;
    assert_eq!(written.len(), 1);
    assert_eq!(written[0].author_id, actor);
    new.finish().await;
    // The old link may have ended by itself already, its token gone: nothing to stop then.
    let _ = old.stop.send(true);
    let _ = tokio::time::timeout(Duration::from_secs(30), old.task).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_codex_session_runs_commands_in_the_background_in_its_folder() {
    if std::process::Command::new("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    let kernel = kernel(true).await;
    let runtime = Runtime::new_in(&kernel.folder).await;
    let cedar = kernel.hire("cedar", STARTED, None).await;
    let link = started(&kernel, &runtime, &cedar).await;
    let text = |answer: &Value| -> Value {
        assert_eq!(answer["success"], true, "{answer}");
        serde_json::from_str(answer["contentItems"][0]["text"].as_str().unwrap()).unwrap()
    };

    // Long enough to be read and stopped: an ended command is told to the session through
    // the native runtime's own link, which this driver is not.
    runtime.emit(call(
        9401,
        "call-1",
        "zerolux_background_run",
        json!({"command":"pwd; sleep 60"}),
    ));
    let run = text(&answers(&runtime, 9401).await[0]);
    assert_eq!(run["status"], "running");
    let id = run["id"].as_str().unwrap().to_owned();

    let mut read = Value::Null;
    for at in 0..200 {
        let request = 9500 + at;
        runtime.emit(call(
            request,
            &format!("read-{at}"),
            "zerolux_background_read",
            json!({"id":id}),
        ));
        read = text(&answers(&runtime, request).await[0]);
        if !read["output"].as_str().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(
        read["output"].as_str().unwrap().trim(),
        kernel.folder.to_string_lossy(),
        "{read}"
    );

    runtime.emit(call(9402, "call-2", "zerolux_background_list", json!({})));
    let listed = text(&answers(&runtime, 9402).await[0]);
    assert_eq!(listed[0]["id"], id.as_str());
    assert_eq!(listed[0]["command"], "pwd; sleep 60");

    runtime.emit(call(
        9403,
        "call-3",
        "zerolux_background_stop",
        json!({"id":id}),
    ));
    assert_eq!(text(&answers(&runtime, 9403).await[0])["status"], "stopped");
    link.finish().await;
}

/// Codex asks what only its own session can answer: the session says it needs attention there,
/// and a chat message written meanwhile waits. Once Codex has the answer, the message goes.
#[tokio::test]
async fn a_message_waiting_while_codex_asks_in_its_session_goes_once_it_is_answered() {
    let kernel = kernel(false).await;
    let runtime = Runtime::new_in(&kernel.folder).await;
    let issued = kernel.hire("aspen", THREAD, None).await;
    let driver = CodexDriver::attach(&runtime.endpoint, THREAD)
        .await
        .unwrap();
    let (changed, rx) = mpsc::channel(16);
    let (stop, stop_rx) = watch::channel(false);
    let task = tokio::spawn(driver.run(
        kernel.url.clone(),
        issued.session.id.clone(),
        issued.token.clone(),
        rx,
        stop_rx,
    ));
    kernel.connected(&issued.session.id).await;
    let chat = kernel.chat(&[&issued]).await;
    let status = || async {
        kernel
            .store
            .chat_session(&kernel.owner, &issued.session.id)
            .await
            .unwrap()
            .status
    };
    runtime.emit(json!({"id":700,"method":"mcpServer/elicitation/request","params":{
        "threadId":THREAD,"serverName":"fixture","message":"Verify in Codex","mode":"fixture-only"}}));
    tokio::time::timeout(Duration::from_secs(10), async {
        while status().await != "attention" {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the session says it needs attention");
    kernel
        .store
        .send_chat_message(
            &kernel.owner,
            &chat,
            zerolux::model::SendChatMessage {
                id: uuid::Uuid::new_v4().to_string(),
                text: "Written while Codex asks".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    changed.send(()).await.unwrap();
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(runtime.count("thread/queue/add"), 0);
    runtime.emit(
        json!({"method":"serverRequest/resolved","params":{"threadId":THREAD,"requestId":700}}),
    );
    tokio::time::timeout(Duration::from_secs(10), async {
        while status().await != "connected" {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the session takes chat messages again");
    changed.send(()).await.unwrap();
    runtime
        .wait(|state| {
            state.requests.iter().any(|request| {
                request["method"] == "thread/queue/add"
                    && request.to_string().contains("Written while Codex asks")
            })
        })
        .await;
    let _ = stop.send(true);
    tokio::time::timeout(Duration::from_secs(30), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}
