//! Background commands: a session runs a command in the background, reads its output while it
//! runs, and the command ends on its own or is stopped. Its session's harness is not linked
//! here, so telling it how the command ended is recorded as not delivered.
use std::{sync::Arc, time::Duration};

use reqwest::{Client, Method, StatusCode};
use serde_json::{Value, json};
use zerolux::{
    api,
    chat_runtime::ChatRuntime,
    harness::Harness,
    livekit::{LiveKit, LiveKitConfig},
    model::{ChatSessionStatus, HireChatSession, SetOwnerName},
};

use crate::db;

async fn call(
    client: &Client,
    url: &str,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = client.request(method, format!("{url}/api{path}"));
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request.send().await.unwrap();
    let status = response.status();
    (status, response.json().await.unwrap_or(Value::Null))
}

#[tokio::test(flavor = "multi_thread")]
async fn a_session_runs_commands_in_the_background_and_reads_how_they_end() {
    if std::process::Command::new("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let folder = dunce::canonicalize(dir.path()).unwrap();
    let database = db::TestDatabase::new(dir.path().join("kernel.db")).await;
    let store = database.open().await;
    store
        .set_owner_name(SetOwnerName {
            name: "Owner".into(),
        })
        .await
        .unwrap();
    let owner = store.chat_identity(None).await.unwrap();
    let issued = store
        .hire_chat_session(
            &owner,
            HireChatSession {
                name: "Worker".into(),
                actor_id: None,
                harness: Harness::Pi,
                native_session_id: uuid::Uuid::new_v4().to_string(),
                title: "Worker".into(),
                workspace: folder.to_string_lossy().into_owned(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap();
    let session = issued.session.id.clone();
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
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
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
    let app = api::router_with_runtime(store.clone(), dir.path().join("web"), runtime.clone());
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let client = Client::builder().no_proxy().build().unwrap();

    // A command that prints, waits, and fails, in the session's folder.
    let command = if cfg!(windows) {
        "echo one & ping -n 2 127.0.0.1 > nul & echo two & exit 3"
    } else {
        "pwd; echo one; sleep 1; echo two; exit 3"
    };
    let (status, started) = call(
        &client,
        &url,
        Method::POST,
        &format!("/sessions/{session}/background-commands"),
        Some(json!({ "command": command })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{started}");
    let first = started["background_command"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(started["background_command"]["status"], "running");

    let mut ended = Value::Null;
    for _ in 0..100 {
        let (_, read) = call(
            &client,
            &url,
            Method::GET,
            &format!("/background-commands/{first}"),
            None,
        )
        .await;
        if read["background_command"]["status"] != "running" {
            ended = read;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(ended["background_command"]["status"], "exited", "{ended}");
    assert_eq!(ended["background_command"]["exit_code"], 3);
    let text = ended["output"]["text"].as_str().unwrap();
    assert!(text.contains("one") && text.contains("two"), "{text}");
    if cfg!(unix) {
        assert!(text.contains(&*folder.to_string_lossy()), "{text}");
    }
    // Read from an offset.
    let next = ended["output"]["next"].as_u64().unwrap();
    let (_, after) = call(
        &client,
        &url,
        Method::GET,
        &format!("/background-commands/{first}?after={next}"),
        None,
    )
    .await;
    assert_eq!(after["output"]["text"], "");
    // Its session is still connecting: it is handed nothing yet, and nothing of this waits
    // in its person's queue.
    tokio::time::sleep(Duration::from_secs(3)).await;
    let (_, read) = call(
        &client,
        &url,
        Method::GET,
        &format!("/background-commands/{first}"),
        None,
    )
    .await;
    let untold = &read["background_command"];
    assert!(
        untold["told_at"].is_null() && untold["error"].is_null(),
        "{untold}"
    );
    let (_, waiting) = call(
        &client,
        &url,
        Method::GET,
        &format!("/sessions/{session}/queue"),
        None,
    )
    .await;
    assert_eq!(waiting["queue"], json!([]), "{waiting}");
    // Connected, it is told. Its harness is not linked here: telling it is recorded as not
    // delivered.
    store
        .set_chat_session_status(
            &owner,
            &session,
            ChatSessionStatus {
                status: "connected".into(),
                reason: None,
            },
        )
        .await
        .unwrap();
    for _ in 0..50 {
        let (_, read) = call(
            &client,
            &url,
            Method::GET,
            &format!("/background-commands/{first}"),
            None,
        )
        .await;
        if read["background_command"]["error"].is_string() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let (_, listed) = call(
        &client,
        &url,
        Method::GET,
        &format!("/sessions/{session}/background-commands"),
        None,
    )
    .await;
    assert_eq!(listed["background_commands"][0]["id"], first);
    assert!(listed["background_commands"][0]["error"].is_string());

    // While the session works, how a command ended is told into its turn: it never waits in
    // the person's queue, among their own inputs.
    let working = client
        .post(format!("{url}/api/chat/sessions/{session}/activity"))
        .bearer_auth(&issued.token)
        .json(&json!({ "activity": "working" }))
        .send()
        .await
        .unwrap();
    assert_eq!(working.status(), StatusCode::OK);
    let (_, started) = call(
        &client,
        &url,
        Method::POST,
        &format!("/sessions/{session}/background-commands"),
        Some(json!({ "command": "echo meanwhile" })),
    )
    .await;
    let meanwhile = started["background_command"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    for _ in 0..100 {
        let (_, read) = call(
            &client,
            &url,
            Method::GET,
            &format!("/background-commands/{meanwhile}"),
            None,
        )
        .await;
        let command = &read["background_command"];
        if command["told_at"].is_number() || command["error"].is_string() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let (_, waiting) = call(
        &client,
        &url,
        Method::GET,
        &format!("/sessions/{session}/queue"),
        None,
    )
    .await;
    assert_eq!(waiting["queue"], json!([]), "{waiting}");

    // A long command is stopped, with what it started.
    let long = if cfg!(windows) {
        "ping -n 60 127.0.0.1"
    } else {
        "sleep 60"
    };
    let (_, started) = call(
        &client,
        &url,
        Method::POST,
        &format!("/sessions/{session}/background-commands"),
        Some(json!({ "command": long })),
    )
    .await;
    let long = started["background_command"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (status, stopped) = call(
        &client,
        &url,
        Method::POST,
        &format!("/background-commands/{long}/stop"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{stopped}");
    assert_eq!(stopped["background_command"]["status"], "stopped");
    let (status, _) = call(
        &client,
        &url,
        Method::POST,
        &format!("/background-commands/{long}/stop"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = call(
        &client,
        &url,
        Method::POST,
        &format!("/sessions/{session}/background-commands"),
        Some(json!({ "command": "  " })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // The session itself runs its background commands, with its own token.
    let own = client
        .post(format!("{url}/api/sessions/{session}/background-commands"))
        .bearer_auth(&issued.token)
        .json(&json!({ "command": "echo mine" }))
        .send()
        .await
        .unwrap();
    assert_eq!(own.status(), StatusCode::OK);

    // A command that ends while its session is away, as one whose link is being restored, is
    // not handed to it and not left in its person's queue: the session hears it when it is
    // connected again.
    store
        .fail_chat_link(&owner, &session, "The link was lost")
        .await
        .unwrap();
    let (_, started) = call(
        &client,
        &url,
        Method::POST,
        &format!("/sessions/{session}/background-commands"),
        Some(json!({ "command": "echo away" })),
    )
    .await;
    let away = started["background_command"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let read = async || {
        call(
            &client,
            &url,
            Method::GET,
            &format!("/background-commands/{away}"),
            None,
        )
        .await
        .1["background_command"]
            .clone()
    };
    for _ in 0..100 {
        if read().await["status"] != "running" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    tokio::time::sleep(Duration::from_secs(3)).await;
    let untold = read().await;
    assert_eq!(untold["status"], "exited");
    assert!(
        untold["told_at"].is_null() && untold["error"].is_null(),
        "{untold}"
    );
    let (_, waiting) = call(
        &client,
        &url,
        Method::GET,
        &format!("/sessions/{session}/queue"),
        None,
    )
    .await;
    assert_eq!(waiting["queue"], json!([]), "{waiting}");
    store
        .set_chat_session_status(
            &owner,
            &session,
            ChatSessionStatus {
                status: "connected".into(),
                reason: None,
            },
        )
        .await
        .unwrap();
    let mut heard = Value::Null;
    for _ in 0..100 {
        heard = read().await;
        if heard["told_at"].is_number() || heard["error"].is_string() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    // Handed over now; here no harness is linked to take it, which is said.
    assert!(
        heard["told_at"].is_number() || heard["error"].is_string(),
        "{heard}"
    );

    watcher.abort();
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}
