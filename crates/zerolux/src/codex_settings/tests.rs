use super::*;
use crate::model::InputMode;
use futures_util::{SinkExt, StreamExt};
use std::sync::{Arc, Mutex};
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::Message;

struct Fixture {
    control: CodexSettings,
    calls: Arc<Mutex<Vec<Value>>>,
    server: JoinHandle<()>,
    observer: JoinHandle<()>,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.server.abort();
        self.observer.abort();
    }
}
impl Fixture {
    async fn new(active: bool, ignore: bool, turn_status: &'static str) -> Self {
        Self::with(active, ignore, turn_status, false).await
    }

    /// A Codex at rest that cannot start a turn: what is added to its queue stays there.
    async fn stuck() -> Self {
        Self::with(false, false, "applied", true).await
    }

    async fn with(active: bool, ignore: bool, turn_status: &'static str, stuck: bool) -> Self {
        let (rpc, mut socket) = CodexRpc::fixture().await;
        let calls = Arc::new(Mutex::new(Vec::new()));
        let recorded = calls.clone();
        let initial = json!({"model":"one", "reasoningEffort":"low", "approvalPolicy":"on-request", "sandbox":{"type":"workspaceWrite","writableRoots":["/fixture/extra"],"networkAccess":true}});
        let mut native = initial.clone();
        let server = tokio::spawn(async move {
            while let Some(Ok(Message::Text(frame))) = socket.next().await {
                let request: Value = serde_json::from_str(&frame).unwrap();
                recorded.lock().unwrap().push(request.clone());
                let Some(id) = request.get("id") else {
                    continue;
                };
                let result = match request["method"].as_str().unwrap() {
                    "initialize" => json!({"userAgent":"fixture"}),
                    "model/list" if request["params"]["cursor"].is_null() => {
                        json!({"data":[{"model":"one","displayName":"First native choice","supportedReasoningEfforts":[{"reasoningEffort":"low"},{"reasoningEffort":"high"}]}],"nextCursor":"next"})
                    }
                    "model/list" => {
                        json!({"data":[{"model":"two","displayName":"Second native choice","supportedReasoningEfforts":[{"reasoningEffort":"high"}]}],"nextCursor":null})
                    }
                    "thread/settings/update" => {
                        if !ignore {
                            for (key, field) in [
                                ("model", "model"),
                                ("effort", "reasoningEffort"),
                                ("approvalPolicy", "approvalPolicy"),
                                ("sandboxPolicy", "sandbox"),
                                ("collaborationMode", "collaborationMode"),
                            ] {
                                if let Some(value) = request["params"].get(key) {
                                    native[field] = value.clone();
                                }
                            }
                        }
                        let notice = json!({"method":"thread/settings/updated","params":{"threadId":"thread","threadSettings":{"model":native["model"],"effort":native["reasoningEffort"],"approvalPolicy":native["approvalPolicy"],"sandboxPolicy":native["sandbox"],"collaborationMode":native["collaborationMode"]}}});
                        // Confirmation can arrive before the RPC response.
                        socket
                            .send(Message::Text(notice.to_string().into()))
                            .await
                            .unwrap();
                        json!({})
                    }
                    "turn/settings/update" => json!({"status":turn_status}),
                    "thread/revert" if request["params"]["beforeTurnId"] == "edited" => {
                        json!({"thread":{"id":"thread"}})
                    }
                    "thread/revert" => {
                        socket
                            .send(Message::Text(
                                json!({"id":id,"error":{"code":-32602,"message":"no such turn"}})
                                    .to_string()
                                    .into(),
                            ))
                            .await
                            .unwrap();
                        continue;
                    }
                    // A turn that ends before anything joins it.
                    "turn/start" if request["params"]["input"][0]["text"] == "brief" => {
                        json!({"turn":{"id":"ended"}})
                    }
                    "turn/start" => json!({"turn":{"id":"correction"}}),
                    "turn/steer" if request["params"]["expectedTurnId"] == "ended" => {
                        socket
                            .send(Message::Text(
                                json!({"id":id,"error":{"code":-32600,"message":"no active turn to steer"}})
                                    .to_string()
                                    .into(),
                            ))
                            .await
                            .unwrap();
                        continue;
                    }
                    "turn/interrupt" => json!({}),
                    "thread/compact/start" => json!({}),
                    "turn/steer" => json!({"turnId":"turn"}),
                    "thread/queue/add" => json!({"queuedSubmission":{"id":"q"}}),
                    "thread/queue/start" if stuck => {
                        socket
                            .send(Message::Text(
                                json!({"id":id,"error":{"code":-32603,"message":"no model to run"}})
                                    .to_string()
                                    .into(),
                            ))
                            .await
                            .unwrap();
                        continue;
                    }
                    "thread/queue/start" => json!({"turn":{"id":"queued","status":"inProgress"}}),
                    "thread/queue/list" if stuck && request["params"]["cursor"].is_null() => {
                        json!({"data":[{"id":"earlier"}],"nextCursor":"next"})
                    }
                    "thread/queue/list" if stuck => json!({"data":[
                        {"id":"q","clientUserMessageId":"c","input":[{"type":"text","text":"start"}]}],"nextCursor":null}),
                    // A queue Codex lists a page at a time.
                    "thread/queue/list" if request["params"]["cursor"].is_null() => json!({"data":[
                        {"id":"q1","clientUserMessageId":"c1","input":[{"type":"text","text":"then the docs"}]}],"nextCursor":"next"}),
                    "thread/queue/list" => json!({"data":[
                        {"id":"q2","clientUserMessageId":"c2","input":[{"type":"text","text":"and this"},{"type":"localImage","path":"/p.png"}]}],"nextCursor":null}),
                    "thread/queue/delete" => {
                        json!({"deleted": request["params"]["queuedSubmissionId"] != "taken"})
                    }
                    "thread/queue/update" => {
                        json!({"queuedSubmission": {"id":request["params"]["queuedSubmissionId"],"input":request["params"]["input"]}})
                    }
                    "skills/list" => json!({"data":[{"cwd":"/fixture","errors":[],"skills":[
                        {"name":"review","description":"Review the change in depth","enabled":true,"path":"/fixture/.codex/skills/review/SKILL.md","scope":"repo",
                         "interface":{"shortDescription":"Review the change"}},
                        {"name":"off","description":"Disabled","enabled":false,"path":"/fixture/off/SKILL.md","scope":"user"}]}]}),
                    other => panic!("Unexpected native method: {other}"),
                };
                if socket
                    .send(Message::Text(
                        json!({"id":id,"result":result}).to_string().into(),
                    ))
                    .await
                    .is_err()
                {
                    break;
                }
            }
        });
        let mut events = rpc.subscribe();
        let control = CodexSettings {
            rpc,
            thread_id: "thread".into(),
            workspace: "/fixture".into(),
            state: watch::channel(initial).0,
            turn: watch::channel(active.then(|| "turn".to_owned())).0,
            ready: watch::channel(true).0,
            steered: watch::channel(Vec::new()).0,
            held: watch::channel(Held::default()).0,
        };
        let observing = control.clone();
        let observer = tokio::spawn(async move {
            while let Ok(event) = events.recv().await {
                observing.observe(&event);
            }
        });
        Self {
            control,
            calls,
            server,
            observer,
        }
    }
    fn calls(&self, method: &str) -> Vec<Value> {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .filter(|call| call["method"] == method)
            .cloned()
            .collect()
    }
}

#[tokio::test]
async fn editing_a_codex_input_reverts_its_own_thread_before_starting_one_corrected_turn() {
    let f = Fixture::new(true, false, "applied").await;
    let correction = uuid::Uuid::new_v4().to_string();
    let request = |turn: &str| json!({"method":"edit_input", "turn":turn, "text":correction});
    assert!(f.control.request(&request("missing")).await.is_err());
    assert!(f.calls("turn/start").is_empty());
    f.control.request(&request("edited")).await.unwrap();
    let calls: Vec<_> = f
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|r| {
            matches!(
                r["method"].as_str(),
                Some("thread/revert" | "turn/start" | "thread/fork")
            )
        })
        .map(|r| (r["method"].clone(), r["params"].clone()))
        .collect();
    assert_eq!(
        calls,
        vec![
            (
                json!("thread/revert"),
                json!({"threadId":"thread","beforeTurnId":"missing"})
            ),
            (
                json!("thread/revert"),
                json!({"threadId":"thread","beforeTurnId":"edited"})
            ),
            (
                json!("turn/start"),
                json!({"threadId":"thread","input":[{"type":"text","text":correction}]})
            )
        ]
    );
}

#[tokio::test]
async fn editing_an_input_steered_into_a_turn_gives_codex_the_turn_again_in_order() {
    let f = Fixture::new(true, false, "applied").await;
    let correction = uuid::Uuid::new_v4().to_string();
    let picture = json!({"type":"image","url":"data:image/png;base64,AAAA"});
    let first = json!([{"type":"text","text":"first"}]);
    let second = json!([{"type":"text","text":"second"}, picture]);
    f.control
        .request(
            &json!({"method":"edit_input", "turn":"edited", "text":correction,
            "inputs":[first, second]}),
        )
        .await
        .unwrap();
    let sent: Vec<_> = f
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|r| {
            matches!(
                r["method"].as_str(),
                Some("thread/revert" | "turn/start" | "turn/steer")
            )
        })
        .map(|r| (r["method"].clone(), r["params"].clone()))
        .collect();
    assert_eq!(
        sent,
        vec![
            (
                json!("thread/revert"),
                json!({"threadId":"thread","beforeTurnId":"edited"})
            ),
            (
                json!("turn/start"),
                json!({"threadId":"thread","input":first})
            ),
            (
                json!("turn/steer"),
                json!({"threadId":"thread","expectedTurnId":"correction","input":second})
            ),
            (
                json!("turn/steer"),
                json!({"threadId":"thread","expectedTurnId":"correction",
                    "input":[{"type":"text","text":correction}]})
            ),
        ]
    );
}

#[tokio::test]
async fn an_input_given_again_after_its_turn_ended_starts_the_next_one() {
    let f = Fixture::new(true, false, "applied").await;
    let brief = json!([{"type":"text","text":"brief"}]);
    f.control
        .request(
            &json!({"method":"edit_input", "turn":"edited", "text":"corrected",
            "inputs":[brief]}),
        )
        .await
        .unwrap();
    let starts: Vec<_> = f
        .calls("turn/start")
        .iter()
        .map(|r| r["params"]["input"].clone())
        .collect();
    assert_eq!(
        starts,
        vec![brief, json!([{"type":"text","text":"corrected"}])]
    );
    assert_eq!(f.calls("turn/steer").len(), 1);
    // An input that is not a list of parts is refused before anything is rewound.
    let f = Fixture::new(true, false, "applied").await;
    assert!(
        f.control
            .request(
                &json!({"method":"edit_input", "turn":"edited", "text":"corrected",
                "inputs":[[]]})
            )
            .await
            .is_err()
    );
    assert!(f.calls("thread/revert").is_empty());
}

#[tokio::test]
async fn native_catalog_and_confirmed_settings_change_without_starting_or_resuming_work() {
    let f = Fixture::new(false, false, "applied").await;
    let before = f.control.read().await.unwrap();
    assert_eq!(before.models.len(), 2);
    assert_eq!(before.models[1].label, "Second native choice");
    assert_eq!(before.models[1].efforts, ["high"]);
    let patch = AgentSettings {
        model: Some("two".into()),
        effort: Some("high".into()),
        approval_policy: Some("never".into()),
        sandbox: Some("read-only".into()),
        ..AgentSettings::default()
    };
    let after = f.control.apply(&patch, false).await.unwrap();
    after.confirm(&patch).unwrap();
    assert_eq!(f.calls("thread/settings/update").len(), 1);
    assert!(f.calls("turn/settings/update").is_empty());
    assert!(f.calls("turn/start").is_empty());
    assert!(f.calls("thread/resume").is_empty());
}

#[tokio::test]
async fn live_turn_changes_are_targeted_and_permissions_wait_until_idle() {
    for status in ["applied", "targetUnavailable"] {
        let f = Fixture::new(true, false, status).await;
        let forbidden = AgentSettings {
            approval_policy: Some("never".into()),
            ..AgentSettings::default()
        };
        assert!(f.control.apply(&forbidden, false).await.is_err());
        assert!(f.calls("thread/settings/update").is_empty());
        let patch = AgentSettings {
            model: Some("two".into()),
            effort: Some("high".into()),
            ..AgentSettings::default()
        };
        f.control.apply(&patch, true).await.unwrap();
        assert!(
            f.calls("thread/settings/update").is_empty(),
            "Preflight is read-only"
        );
        f.control
            .apply(&patch, false)
            .await
            .unwrap()
            .confirm(&patch)
            .unwrap();
        assert_eq!(
            f.calls("turn/settings/update")[0]["params"],
            json!({"threadId":"thread","turnId":"turn","model":"two","effort":"high"})
        );
        assert!(
            f.calls("turn/start").is_empty(),
            "An ended target is never replaced or replayed"
        );
    }
}

#[tokio::test]
async fn an_unchanged_sandbox_does_not_reset_native_roots_or_network_policy() {
    let f = Fixture::new(false, false, "applied").await;
    let patch = AgentSettings {
        sandbox: Some("workspace-write".into()),
        effort: Some("high".into()),
        ..AgentSettings::default()
    };
    f.control.apply(&patch, false).await.unwrap();
    assert!(
        f.calls("thread/settings/update")[0]["params"]
            .get("sandboxPolicy")
            .is_none()
    );
    assert_eq!(f.control.state.borrow()["sandbox"]["networkAccess"], true);
    assert_eq!(
        f.control.state.borrow()["sandbox"]["writableRoots"],
        json!(["/fixture/extra"])
    );
}

#[tokio::test]
async fn an_acknowledgement_or_unrelated_notice_is_not_confirmation_and_is_never_retried() {
    let f = Fixture::new(false, true, "applied").await;
    let patch = AgentSettings {
        model: Some("two".into()),
        ..AgentSettings::default()
    };
    assert!(f.control.apply(&patch, false).await.is_err());
    assert_eq!(f.calls("thread/settings/update").len(), 1);
    assert_eq!(f.control.values().model.as_deref(), Some("one"));
}

#[tokio::test]
async fn interrupt_stops_only_the_running_turn() {
    let idle = Fixture::new(false, false, "applied").await;
    assert!(!idle.control.interrupt().await.unwrap());
    assert!(idle.calls("turn/interrupt").is_empty());
    let busy = Fixture::new(true, false, "applied").await;
    assert!(busy.control.interrupt().await.unwrap());
    let calls = busy.calls("turn/interrupt");
    assert_eq!(calls.len(), 1);
    assert_eq!(
        calls[0]["params"],
        json!({"threadId":"thread","turnId":"turn"})
    );
    assert!(busy.calls("turn/start").is_empty());
}

#[tokio::test]
async fn compaction_waits_for_the_running_turn() {
    let busy = Fixture::new(true, false, "applied").await;
    assert!(busy.control.compact().await.is_err());
    assert!(busy.calls("thread/compact/start").is_empty());
    let idle = Fixture::new(false, false, "applied").await;
    idle.control.compact().await.unwrap();
    let calls = idle.calls("thread/compact/start");
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0]["params"], json!({"threadId":"thread"}));
}

#[tokio::test]
async fn input_joins_the_running_turn_or_waits_for_the_next() {
    // Under the ID ZeroLux keeps it by: Codex names it by that ID in the thread's record.
    let busy = Fixture::new(true, false, "applied").await;
    let response = busy
        .control
        .request(&json!({"method":"input","text":"look","ids":["kept","joined"]}))
        .await
        .unwrap();
    assert_eq!(response["held"], true);
    let steered = busy.calls("turn/steer");
    assert_eq!(steered.len(), 1);
    assert_eq!(steered[0]["params"]["expectedTurnId"], "turn");
    assert_eq!(steered[0]["params"]["clientUserMessageId"], "kept");
    assert_eq!(
        steered[0]["params"]["input"],
        json!([{"type":"text","text":"look"}])
    );
    assert!(busy.calls("thread/queue/add").is_empty());
    let idle = Fixture::new(false, false, "applied").await;
    let response = idle
        .control
        .request(&json!({"method":"input","text":"start","ids":["kept"]}))
        .await
        .unwrap();
    assert_ne!(response["held"], true);
    let queued = idle.calls("thread/queue/add");
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0]["params"]["clientUserMessageId"], "kept");
    assert!(idle.calls("turn/steer").is_empty());
}

#[tokio::test]
async fn input_codex_cannot_start_a_turn_for_is_taken_back_and_said() {
    // Codex takes the input into its queue and then cannot start a turn: left there, it
    // would wait in silence on a thread at rest. Taken back out, it is said to whoever
    // handed it over, who keeps it.
    let stuck = Fixture::stuck().await;
    assert!(
        stuck
            .control
            .input("start", InputMode::Steer, &[], None)
            .await
            .is_err()
    );
    assert_eq!(stuck.calls("thread/queue/add").len(), 1);
    let taken_back = stuck.calls("thread/queue/delete");
    assert_eq!(taken_back.len(), 1);
    assert_eq!(taken_back[0]["params"]["queuedSubmissionId"], "q");
    // One a running turn will take at its end is left where it is.
    let busy = Fixture::new(true, false, "applied").await;
    busy.control
        .input("later", InputMode::Queue, &[], None)
        .await
        .unwrap();
    assert!(busy.calls("thread/queue/delete").is_empty());
}

#[tokio::test]
async fn queued_input_waits_and_interrupting_input_replaces_the_turn() {
    let busy = Fixture::new(true, false, "applied").await;
    busy.control
        .input("later", InputMode::Queue, &[], None)
        .await
        .unwrap();
    assert!(busy.calls("turn/steer").is_empty());
    assert!(busy.calls("turn/interrupt").is_empty());
    assert_eq!(busy.calls("thread/queue/add").len(), 1);
    let busy = Fixture::new(true, false, "applied").await;
    busy.control
        .input("instead", InputMode::Interrupt, &[], None)
        .await
        .unwrap();
    assert_eq!(busy.calls("turn/interrupt").len(), 1);
    assert!(busy.calls("turn/steer").is_empty());
    assert_eq!(busy.calls("thread/queue/add").len(), 1);
}

#[tokio::test]
async fn skills_are_listed_for_the_folder_and_named_ones_go_with_the_input() {
    let idle = Fixture::new(false, false, "applied").await;
    let commands = idle.control.commands().await.unwrap();
    // Codex's own review first, as it is typed, then the folder's skills.
    assert_eq!(commands[0].invoke, "/review");
    assert_eq!(
        commands[1..],
        vec![crate::model::SessionCommand {
            name: "review".into(),
            description: "Review the change".into(),
            argument_hint: None,
            invoke: "$review".into(),
        }]
    );
    assert_eq!(
        idle.calls("skills/list")[0]["params"],
        json!({"cwds":["/fixture"]})
    );
    idle.control
        .input("$review the parser", InputMode::Steer, &[], None)
        .await
        .unwrap();
    assert_eq!(
        idle.calls("thread/queue/add")[0]["params"]["input"],
        json!([{"type":"text","text":"$review the parser"},
            {"type":"skill","name":"review","path":"/fixture/.codex/skills/review/SKILL.md"}])
    );
    // A disabled or unknown skill is only text.
    idle.control
        .input("$off $nope", InputMode::Steer, &[], None)
        .await
        .unwrap();
    assert_eq!(
        idle.calls("thread/queue/add")[1]["params"]["input"],
        json!([{"type":"text","text":"$off $nope"}])
    );
}

#[tokio::test]
async fn images_go_with_the_input_as_local_files() {
    let idle = Fixture::new(false, false, "applied").await;
    idle.control
        .input("", InputMode::Steer, &["/data/a.png".into()], None)
        .await
        .unwrap();
    idle.control
        .input(
            "what is this?",
            InputMode::Steer,
            &["/data/b.jpg".into()],
            None,
        )
        .await
        .unwrap();
    let queued = idle.calls("thread/queue/add");
    assert_eq!(
        queued[0]["params"]["input"],
        json!([{"type":"localImage","path":"/data/a.png"}])
    );
    assert_eq!(
        queued[1]["params"]["input"],
        json!([{"type":"text","text":"what is this?"},{"type":"localImage","path":"/data/b.jpg"}])
    );
    // With no turn running, each starts one at once: Codex holds its queue after a Stop.
    let started = idle.calls("thread/queue/start");
    assert_eq!(started.len(), 2);
    assert!(
        started
            .iter()
            .all(|call| call["params"]["queuedSubmissionId"] == "q")
    );
}

#[tokio::test]
async fn the_queue_is_read_taken_back_and_rewritten_in_codex() {
    let idle = Fixture::new(false, false, "applied").await;
    let (waiting, reading) = idle.control.queue().await.unwrap();
    assert_eq!(reading, ["c1", "c2"]);
    assert_eq!(
        waiting,
        vec![
            crate::live::Queued {
                id: "q1".into(),
                text: "then the docs".into(),
                changeable: true,
            },
            crate::live::Queued {
                id: "q2".into(),
                text: "and this [localImage]".into(),
                changeable: true,
            },
        ]
    );
    idle.control.unqueue("q1").await.unwrap();
    assert_eq!(
        idle.calls("thread/queue/delete")[0]["params"],
        json!({"threadId":"thread","queuedSubmissionId":"q1"})
    );
    idle.control.requeue("q2", "only this").await.unwrap();
    assert_eq!(
        idle.calls("thread/queue/update")[0]["params"]["input"],
        json!([{"type":"text","text":"only this"},{"type":"localImage","path":"/p.png"}])
    );
}

#[tokio::test]
async fn an_item_already_taken_is_not_reported_as_removed() {
    let idle = Fixture::new(false, false, "applied").await;
    assert!(idle.control.unqueue("taken").await.is_err());
}

#[tokio::test]
async fn plan_mode_goes_to_codex_with_the_model_and_effort_it_runs_with() {
    let idle = Fixture::new(false, false, "applied").await;
    assert!(
        idle.control
            .read()
            .await
            .unwrap()
            .editable
            .contains(&"collaboration_mode".to_owned())
    );
    idle.control
        .apply(
            &AgentSettings {
                collaboration_mode: Some("plan".into()),
                ..AgentSettings::default()
            },
            false,
        )
        .await
        .unwrap();
    assert_eq!(
        idle.control
            .read()
            .await
            .unwrap()
            .values
            .collaboration_mode
            .as_deref(),
        Some("plan")
    );
    let update = idle.calls("thread/settings/update");
    assert_eq!(
        update[0]["params"]["collaborationMode"],
        json!({"mode":"plan","settings":{"model":"one","reasoning_effort":"low","developer_instructions":null}})
    );
}

#[tokio::test]
async fn a_steer_seen_before_the_reply_is_not_added_back_to_the_queue() {
    let mut f = Fixture::new(true, false, "applied").await;
    let (rpc, mut socket) = CodexRpc::fixture().await;
    f.control.rpc = rpc;
    let request = json!({"method":"input","text":"look","ids":["early"]});
    let (answer, ()) = tokio::join!(f.control.request(&request), async {
        let frame = socket.next().await.unwrap().unwrap();
        let call: Value = serde_json::from_slice(&frame.into_data()).unwrap();
        assert_eq!(call["method"], "turn/steer");
        f.control.observe(
            &json!({"method":"item/completed","params":{"threadId":"thread","turnId":"turn",
            "item":{"type":"userMessage","clientId":"early"}}}),
        );
        let reply = json!({"id": call["id"], "result":{"turnId":"turn"}});
        socket
            .send(Message::Text(reply.to_string().into()))
            .await
            .unwrap();
    });
    assert!(f.control.steered.borrow().is_empty());
    assert_eq!(answer.unwrap()["held"], true);
}

#[tokio::test]
async fn a_steered_input_waits_until_codex_takes_it_into_the_turn() {
    let busy = Fixture::new(true, false, "applied").await;
    busy.control
        .input("look", InputMode::Steer, &[], None)
        .await
        .unwrap();
    let id = busy.calls("turn/steer")[0]["params"]["clientUserMessageId"]
        .as_str()
        .unwrap()
        .to_owned();
    let (waiting, _) = busy.control.queue().await.unwrap();
    assert_eq!(
        waiting[0],
        crate::live::Queued {
            id: id.clone(),
            text: "look".into(),
            changeable: false,
        }
    );
    assert_eq!(waiting.len(), 3);
    busy.control.observe(
        &json!({"method":"item/started","params":{"threadId":"thread",
        "item":{"type":"userMessage","id":"item","clientId":id,"content":[]}}}),
    );
    assert_eq!(busy.control.queue().await.unwrap().0.len(), 2);
    // One the turn ends without is no longer waiting.
    busy.control
        .input("more", InputMode::Steer, &[], None)
        .await
        .unwrap();
    assert_eq!(busy.control.queue().await.unwrap().0.len(), 3);
    busy.control.observe(
        &json!({"method":"turn/completed","params":{"threadId":"thread","turn":{"id":"turn"}}}),
    );
    assert_eq!(busy.control.queue().await.unwrap().0.len(), 2);
}
