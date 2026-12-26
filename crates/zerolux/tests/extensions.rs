//! Extensions with process parts, written with the TypeScript SDK: installed from a folder,
//! enabled with their dependencies, their actions run for people and agents, their extension
//! points called through the contract their owner opened, their events heard and their
//! triggers run, their settings and secrets kept.
// Tests start their fixtures directly; the kernel starts processes through `platform`.
#![allow(clippy::disallowed_methods)]
use std::sync::Arc;

use reqwest::{Client, Method, StatusCode};
use serde_json::{Value, json};
use zerolux::{
    api,
    chat_runtime::ChatRuntime,
    livekit::{LiveKit, LiveKitConfig},
    model::SetOwnerName,
};

#[path = "support/db.rs"]
mod db;

fn fixture(name: &str) -> String {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/extensions")
        .join(name)
        .to_string_lossy()
        .into_owned()
}

struct Kernel {
    url: String,
    client: Client,
}

impl Kernel {
    async fn call(&self, method: Method, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut request = self
            .client
            .request(method, format!("{}/api{path}", self.url));
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn extensions_bring_actions_points_events_triggers_and_settings() {
    for program in ["livekit-server", "bun"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let database = db::TestDatabase::new(dir.path().join("kernel.db")).await;
    let store = database.open().await;
    store
        .set_owner_name(SetOwnerName {
            name: "Owner".into(),
        })
        .await
        .unwrap();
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
    let app = api::router_with_runtime(store.clone(), dir.path().join("web"), runtime.clone());
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let kernel = Kernel {
        url,
        client: Client::builder().no_proxy().build().unwrap(),
    };

    // An extension that depends on another is not enabled before it.
    let (status, body) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": fixture("memory")})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(
        body["error"].as_str().unwrap().contains("zerolux.notes"),
        "{body}"
    );
    let (status, body) = kernel.call(Method::GET, "/extensions", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["extensions"][0]["enabled"], false);
    assert!(body["extensions"][0]["error"].is_string());

    // Installed from its folder and enabled: what it brings, as its process says.
    let (status, notes) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": fixture("notes")})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{notes}");
    let notes = &notes["extension"];
    assert_eq!(notes["enabled"], true);
    assert_eq!(notes["running"], true);
    assert_eq!(notes["parts"], json!(["process"]));
    assert_eq!(notes["contributes"]["points"][0]["name"], "stores");
    assert_eq!(notes["settings"][0]["key"], "store");
    assert_eq!(notes["settings"][0]["value"], "memory");
    let (status, memory) = kernel
        .call(Method::POST, "/extensions/memory/enable", None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{memory}");
    let (status, memory) = kernel
        .call(Method::POST, "/extensions/zerolux.memory/enable", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{memory}");
    assert_eq!(memory["extension"]["error"], Value::Null);

    // Actions, for people and agents alike.
    let (_, actions) = kernel.call(Method::GET, "/actions", None).await;
    let names: Vec<_> = actions["actions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|action| {
            format!(
                "{}/{}",
                action["extension"].as_str().unwrap(),
                action["name"].as_str().unwrap()
            )
        })
        .collect();
    assert!(
        names.contains(&"zerolux.notes/save".to_owned()),
        "{names:?}"
    );
    // The input is checked against its schema before the extension sees it.
    let (status, refused) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.notes/save",
            Some(json!({"key": "a", "text": ""})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    // Saved through the store Memory implements, on the point Notes opened.
    let (status, saved) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.notes/save",
            Some(json!({"key": "a", "text": "Hello"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["result"]["store"], "memory");
    assert!(saved["result"]["by"].is_string(), "the person who ran it");
    let (_, read) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.notes/read",
            Some(json!({"key": "a"})),
        )
        .await;
    assert_eq!(read["result"]["text"], "Hello");
    // Its event was heard, and the trigger on it ran.
    let mut tally = Value::Null;
    for _ in 0..100 {
        tally = kernel
            .call(Method::POST, "/ext/zerolux.memory/tally", Some(json!({})))
            .await
            .1;
        if tally["result"]["heard"] == 1 && tally["result"]["counted"] == 1 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(tally["result"], json!({"heard": 1, "counted": 1}));

    // Settings and secrets: a secret is never shown, its parts read it.
    let (_, secret) = kernel
        .call(Method::POST, "/ext/zerolux.notes/secret", Some(json!({})))
        .await;
    assert_eq!(secret["result"]["token"], false);
    let (status, changed) = kernel
        .call(
            Method::PATCH,
            "/extensions/zerolux.notes/settings",
            Some(json!({"token": "fixture-secret"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert!(!changed.to_string().contains("fixture-secret"));
    assert_eq!(changed["extension"]["settings"][1]["set"], true);
    let (_, secret) = kernel
        .call(Method::POST, "/ext/zerolux.notes/secret", Some(json!({})))
        .await;
    assert_eq!(secret["result"]["token"], true);
    let (status, _) = kernel
        .call(
            Method::PATCH,
            "/extensions/zerolux.notes/settings",
            Some(json!({"unknown": 1})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // A choice takes one of its options.
    let tone = &changed["extension"]["settings"][2];
    assert_eq!(tone["options"][1]["value"], "warm");
    for (value, expected) in [("loud", StatusCode::BAD_REQUEST), ("warm", StatusCode::OK)] {
        let (status, _) = kernel
            .call(
                Method::PATCH,
                "/extensions/zerolux.notes/settings",
                Some(json!({"tone": value})),
            )
            .await;
        assert_eq!(status, expected, "{value}");
    }

    // Its own folder, inside the kernel's data; an action may say it takes longer.
    let (_, actions) = kernel.call(Method::GET, "/actions", None).await;
    let slow = actions["actions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|action| action["name"] == "folder")
        .unwrap();
    assert_eq!(slow["seconds"], 120);
    let (status, wrote) = kernel
        .call(Method::POST, "/ext/zerolux.notes/folder", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK, "{wrote}");
    let written = std::path::PathBuf::from(wrote["result"]["path"].as_str().unwrap());
    assert!(written.starts_with(dir.path().join("extensions/zerolux.notes")));
    assert_eq!(std::fs::read_to_string(&written).unwrap(), "hello");
    // The new value reached its running part.
    assert_eq!(wrote["result"]["tone"], "warm");

    // Notes cannot be disabled while Memory depends on it; disabled, Memory's actions go.
    let (status, _) = kernel
        .call(Method::POST, "/extensions/zerolux.notes/disable", None)
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = kernel
        .call(Method::POST, "/extensions/zerolux.memory/disable", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = kernel
        .call(Method::POST, "/ext/zerolux.memory/tally", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // A note can no longer be saved: nobody implements its store.
    let (status, body) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.notes/save",
            Some(json!({"key": "b", "text": "Hi"})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    // Removed once disabled.
    let (status, _) = kernel
        .call(Method::DELETE, "/extensions/zerolux.memory", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, listed) = kernel.call(Method::GET, "/extensions", None).await;
    assert_eq!(listed["extensions"].as_array().unwrap().len(), 1);
    // Removed, Notes takes its folder with it.
    let (status, _) = kernel
        .call(Method::POST, "/extensions/zerolux.notes/disable", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = kernel
        .call(Method::DELETE, "/extensions/zerolux.notes", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(!dir.path().join("extensions/zerolux.notes").exists());

    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

/// A kernel for one test, its runtime and its server.
async fn kernel_for(
    dir: &std::path::Path,
) -> (
    Kernel,
    Arc<ChatRuntime>,
    Arc<LiveKit>,
    tokio::task::JoinHandle<()>,
    db::TestDatabase,
) {
    let database = db::TestDatabase::new(dir.join("kernel.db")).await;
    let store = database.open().await;
    store
        .set_owner_name(SetOwnerName {
            name: "Owner".into(),
        })
        .await
        .unwrap();
    let livekit = Arc::new(
        LiveKit::start(LiveKitConfig {
            url: None,
            api_key: None,
            api_secret: None,
            data_dir: dir.join("livekit"),
        })
        .await
        .unwrap_or_else(|error| {
            let log = std::fs::read_to_string(dir.join("livekit/livekit.log"))
                .unwrap_or_else(|error| format!("Could not read LiveKit log: {error}"));
            panic!("Start fixture LiveKit: {error:#}\n{log}");
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let runtime = ChatRuntime::start(
        store.clone(),
        livekit.clone(),
        url.clone(),
        dir.join("links"),
    )
    .await
    .unwrap();
    let app = api::router_with_runtime(store, dir.join("web"), runtime.clone());
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (
        Kernel {
            url,
            client: Client::builder().no_proxy().build().unwrap(),
        },
        runtime,
        livekit,
        server,
        database,
    )
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_extension_runs_and_starts_again_as_its_folder_changes() {
    use zerolux::extensions::scaffold::{Language, create};
    let mut languages = Vec::new();
    for (program, language, main) in [
        ("bun", Language::Typescript, "main.ts"),
        ("uv", Language::Python, "main.py"),
    ] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_ok()
        {
            languages.push((language, main));
        }
    }
    if languages.is_empty()
        || std::process::Command::new("livekit-server")
            .arg("--version")
            .output()
            .is_err()
    {
        eprintln!("livekit-server, bun or uv not installed: skipped");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let (kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    for (language, main) in languages {
        let id = format!("acme.hello-{}", format!("{language:?}").to_lowercase());
        let folder = create(&id, "Hello", language, &dir.path().join(&id)).unwrap();
        let (status, body) = kernel
            .call(
                Method::POST,
                "/extensions/folder",
                Some(json!({"folder": folder})),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["extension"]["dev"], true);
        let (status, said) = kernel
            .call(
                Method::POST,
                &format!("/ext/{id}/hello"),
                Some(json!({"name": "Ada"})),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{said}");
        assert_eq!(said["result"]["text"], "Hello, Ada");
        // Seen as it is; then changed, it starts again once the folder holds still.
        runtime.extensions.reload_changed().await;
        let code = std::fs::read_to_string(folder.join(main)).unwrap();
        std::fs::write(folder.join(main), code.replace("Hello, ", "Ciao, ")).unwrap();
        runtime.extensions.reload_changed().await;
        runtime.extensions.reload_changed().await;
        let (_, said) = kernel
            .call(
                Method::POST,
                &format!("/ext/{id}/hello"),
                Some(json!({"name": "Ada"})),
            )
            .await;
        assert_eq!(said["result"]["text"], "Ciao, Ada", "{said}");
        // Broken, its error is kept; fixed, it runs again.
        std::fs::write(folder.join(main), "this is not code").unwrap();
        runtime.extensions.reload_changed().await;
        runtime.extensions.reload_changed().await;
        let (_, listed) = kernel.call(Method::GET, "/extensions", None).await;
        let found = listed["extensions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|extension| extension["id"] == id.as_str())
            .unwrap()
            .clone();
        assert_eq!(found["enabled"], false, "{found}");
        assert!(found["error"].is_string(), "{found}");
        std::fs::write(folder.join(main), code).unwrap();
        runtime.extensions.reload_changed().await;
        runtime.extensions.reload_changed().await;
        let (_, said) = kernel
            .call(
                Method::POST,
                &format!("/ext/{id}/hello"),
                Some(json!({"name": "Ada"})),
            )
            .await;
        assert_eq!(said["result"]["text"], "Hello, Ada", "{said}");
    }
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_extension_whose_process_ended_runs_again_by_itself() {
    use zerolux::extensions::scaffold::{Language, create};
    for program in ["bun", "livekit-server"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    let id = "acme.hello";
    let folder = create(id, "Hello", Language::Typescript, &dir.path().join(id)).unwrap();
    // It writes down which process it is.
    let main = std::fs::read_to_string(folder.join("main.ts")).unwrap();
    std::fs::write(
        folder.join("main.ts"),
        format!("await Bun.write(\"pid\", String(process.pid));\n{main}"),
    )
    .unwrap();
    let (status, body) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": folder})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let hello = || {
        kernel.call(
            Method::POST,
            "/ext/acme.hello/hello",
            Some(json!({"name": "Ada"})),
        )
    };
    let (status, said) = hello().await;
    assert_eq!(status, StatusCode::OK, "{said}");
    let pid = || -> u32 {
        std::fs::read_to_string(folder.join("pid"))
            .unwrap()
            .trim()
            .parse()
            .unwrap()
    };
    let ended = pid();
    // Ended from outside at once, as closing its window ended it.
    #[cfg(unix)]
    nix::sys::signal::kill(
        nix::unistd::Pid::from_raw(i32::try_from(ended).unwrap()),
        nix::sys::signal::Signal::SIGKILL,
    )
    .unwrap();
    #[cfg(windows)]
    assert!(
        zerolux::platform::std_command("taskkill")
            .args(["/F", "/PID", &ended.to_string()])
            .status()
            .unwrap()
            .success()
    );
    tokio::time::timeout(std::time::Duration::from_secs(60), async {
        loop {
            runtime.extensions.restart_ended().await;
            if let (StatusCode::OK, said) = hello().await
                && said["result"]["text"] == "Hello, Ada"
            {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    })
    .await
    .expect("the extension runs again by itself");
    assert_ne!(pid(), ended);
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_extension_shows_pieces_in_the_clients_spaces() {
    for program in ["livekit-server", "bun"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    let (status, body) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": fixture("board")})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let ui = body["extension"]["contributes"]["ui"].as_array().unwrap();
    let spaces: Vec<&str> = ui
        .iter()
        .map(|piece| piece["space"].as_str().unwrap())
        .collect();
    assert_eq!(
        spaces,
        ["page", "page", "session", "chat", "settings", "message"]
    );
    // Its own interface, run inside the apps, is one of its parts.
    assert_eq!(body["extension"]["parts"], json!(["process", "interface"]));
    let (status, script) = kernel
        .call(
            Method::POST,
            "/extensions/zerolux.board/ui",
            Some(json!({"entry": "ui/native/cards.js"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{script}");
    let code = kernel
        .client
        .get(format!("{}{}", kernel.url, script["url"].as_str().unwrap()))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    assert!(
        code.starts_with("globalThis.__zeroluxModule(\"ui/native/cards.js\""),
        "{code}"
    );
    // A described view is the tree its action returns, in the space's context.
    let (_, tree) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.board/board",
            Some(json!({"session_id": "s1"})),
        )
        .await;
    assert_eq!(tree["result"]["type"], "stack", "{tree}");
    assert_eq!(tree["result"]["children"][1]["text"], "s1");
    // A message's piece runs its action on the message.
    let (status, pinned) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.board/pin",
            Some(json!({"conversation_id": "c1", "message_id": "m1"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{pinned}");
    // A view it keeps is updated only if it declared it so.
    let (status, ticked) = kernel
        .call(Method::POST, "/ext/zerolux.board/tick", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK, "{ticked}");
    // Its own page opens under a key, within its `ui/` folder only.
    let (status, opened) = kernel
        .call(
            Method::POST,
            "/extensions/zerolux.board/ui",
            Some(json!({"entry": "ui/index.html"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{opened}");
    let page = opened["url"].as_str().unwrap();
    let response = kernel
        .client
        .get(format!("{}{page}", kernel.url))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    // Sandboxed, with the kernel's origin named: WebKit matches `'self'` against the frame's own.
    let policy = response.headers()["content-security-policy"]
        .to_str()
        .unwrap()
        .to_owned();
    assert!(
        policy.starts_with("sandbox allow-scripts allow-forms"),
        "{policy}"
    );
    assert!(
        policy.contains(&format!("default-src {}", kernel.url)),
        "{policy}"
    );
    assert!(response.text().await.unwrap().contains("tools/call"));
    let style = page.replace("index.html", "style.css");
    let response = kernel
        .client
        .get(format!("{}{style}", kernel.url))
        .send()
        .await
        .unwrap();
    assert_eq!(
        response.headers()["content-type"],
        "text/css; charset=utf-8"
    );
    for wrong in [
        page.replace("index.html", "../main.ts"),
        page.replace("index.html", "%2e%2e/main.ts"),
        page.replace("index.html", "missing.html"),
        "/api/extension-ui/nokey/index.html".to_owned(),
    ] {
        let status = kernel
            .client
            .get(format!("{}{wrong}", kernel.url))
            .send()
            .await
            .unwrap()
            .status();
        assert_ne!(status, StatusCode::OK, "{wrong}");
    }
    let (status, _) = kernel
        .call(
            Method::POST,
            "/extensions/zerolux.board/ui",
            Some(json!({"entry": "ui/other.html"})),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn the_owner_works_on_an_extension_from_this_computer() {
    for program in ["livekit-server", "bun"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (_kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    let data = dir.path().join("data");
    let (channel, mut client) = local_channel(&data, &runtime).await;
    let folder = zerolux::extensions::scaffold::create(
        "acme.local",
        "Local",
        zerolux::extensions::scaffold::Language::Typescript,
        &dir.path().join("local"),
    )
    .unwrap();
    let installed = client
        .ask("extensions.dev", json!({"folder": folder}))
        .await
        .unwrap();
    assert_eq!(installed["id"], "acme.local");
    assert_eq!(installed["dev"], true);
    assert_eq!(installed["enabled"], true, "{installed}");
    let listed = client.ask("extensions.list", json!({})).await.unwrap();
    assert_eq!(listed[0]["id"], "acme.local");
    let log = client
        .ask("extensions.log", json!({"id": "acme.local", "after": 0}))
        .await
        .unwrap();
    assert!(log["end"].is_u64(), "{log}");
    assert!(
        client
            .ask("extensions.log", json!({"id": "../secret"}))
            .await
            .is_err()
    );
    assert!(client.ask("nothing", json!({})).await.is_err());
    // Only this system user may open it.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let endpoint = zerolux::local_control::endpoint_of(&data).unwrap();
        let mode = std::fs::metadata(endpoint).unwrap().permissions().mode();
        assert_eq!(mode & 0o077, 0);
    }
    channel.abort();
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

/// The kernel's local channel over the data folder `data`, and a connection to it.
async fn local_channel(
    data: &std::path::Path,
    runtime: &Arc<ChatRuntime>,
) -> (
    tokio::task::JoinHandle<anyhow::Result<()>>,
    zerolux::local_control::Client,
) {
    std::fs::create_dir_all(data).unwrap();
    let channel = tokio::spawn({
        let (data, runtime) = (data.to_path_buf(), runtime.clone());
        async move { zerolux::local_control::serve(&data, runtime).await }
    });
    for _ in 0..100 {
        if let Ok(connected) = zerolux::local_control::Client::connect(data).await {
            return (channel, connected);
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    panic!("the local channel");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_owner_chooses_an_agents_main_session_from_this_computer() {
    if std::process::Command::new("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let (_kernel, runtime, livekit, server, database) = kernel_for(dir.path()).await;
    let store = database.open().await;
    let owner = store.chat_identity(None).await.unwrap();
    let hire = async |name: &str, actor_id: Option<String>| {
        store
            .hire_chat_session(
                &owner,
                zerolux::model::HireChatSession {
                    name: name.into(),
                    actor_id,
                    harness: zerolux::harness::Harness::Pi,
                    native_session_id: uuid::Uuid::new_v4().to_string(),
                    title: "Fixture session".into(),
                    workspace: dir.path().to_string_lossy().into_owned(),
                    native_locator: json!({"fixture": true}),
                    resume: false,
                },
            )
            .await
            .unwrap()
    };
    let first = hire("Aspen", None).await;
    let agent = first.actor.unwrap().id;
    let second = hire("", Some(agent.clone())).await;
    let other = hire("Birch", None).await;
    let (channel, mut client) = local_channel(&dir.path().join("data"), &runtime).await;
    // The agent is told by its name, whatever its case, or its ID.
    for (named, session) in [("aspen", &second.session.id), (&agent, &first.session.id)] {
        let chosen = client
            .ask("agents.main", json!({"agent": named, "session": session}))
            .await
            .unwrap();
        assert_eq!(chosen["id"], agent.as_str());
        assert_eq!(chosen["main_session_id"], session.as_str());
    }
    // Only an agent that is there, and one of its own sessions.
    for (named, session) in [("elm", &first.session.id), ("aspen", &other.session.id)] {
        assert!(
            client
                .ask("agents.main", json!({"agent": named, "session": session}))
                .await
                .is_err()
        );
    }
    channel.abort();
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

/// Held by each test that depends on which indexes this process names, so that they run one
/// after the other.
static INDEXES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[tokio::test(flavor = "multi_thread")]
async fn the_owner_updates_from_this_computer_what_its_marketplace_offers_anew() {
    use zerolux::extensions::{manifest, package, scaffold};
    if std::process::Command::new("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    // No test names other indexes meanwhile: this kernel reads its computer's own marketplace.
    let _indexes = INDEXES.lock().await;
    let dir = tempfile::tempdir().unwrap();
    // A publisher packs two versions of an extension into this computer's marketplace.
    let folder = scaffold::create(
        "acme.notes",
        "Notes",
        scaffold::Language::Typescript,
        &dir.path().join("notes"),
    )
    .unwrap();
    let key = package::Key::new("acme").unwrap();
    let market = dir.path().join("marketplace");
    let mut versions = Vec::new();
    for version in ["0.1.0", "0.2.0"] {
        let written = std::fs::read_to_string(folder.join(manifest::FILE)).unwrap();
        std::fs::write(
            folder.join(manifest::FILE),
            written.replace("version = \"0.1.0\"", &format!("version = {version:?}")),
        )
        .unwrap();
        let packed = package::pack(&folder, &key, &market.join("packages")).unwrap();
        let name = packed.file_name().unwrap().to_str().unwrap().to_owned();
        versions.push(
            json!({"version": version, "kernel": ">=0.0.1", "parts": ["process"],
            "packages": {"any": {"url": format!("packages/{name}"),
                "sha256": package::sha256(&std::fs::read(&packed).unwrap())}}}),
        );
    }
    std::fs::write(
        market.join("index.json"),
        json!({"name": "Here", "publishers": {"acme": {"key": key.public}},
            "extensions": [{"id": "acme.notes", "name": "Notes", "publisher": "acme",
                "versions": versions}]})
        .to_string(),
    )
    .unwrap();
    let (kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    let (status, offered) = kernel
        .call(Method::GET, "/extensions/marketplace", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{offered}");
    assert_eq!(offered["offers"][0]["version"], "0.2.0", "{offered}");
    // Its older version is installed and runs.
    let (status, installed) = kernel
        .call(
            Method::POST,
            "/extensions/marketplace/install",
            Some(
                json!({"index": offered["marketplaces"][0]["index"], "id": "acme.notes",
                "version": "0.1.0"}),
            ),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{installed}");
    assert_eq!(installed["extension"]["version"], "0.1.0");
    let (channel, mut client) = local_channel(&dir.path().join("data"), &runtime).await;
    // Only those named are updated.
    let nothing = json!({"updated": [], "failed": []});
    let other = client
        .ask("extensions.update", json!({"ids": ["acme.other"]}))
        .await
        .unwrap();
    assert_eq!(other, nothing);
    let listed = client.ask("extensions.list", json!({})).await.unwrap();
    assert_eq!(listed[0]["version"], "0.1.0", "{listed}");
    // Every one the marketplace offers anew: the newer version takes its place, enabled.
    let updated = client.ask("extensions.update", json!({})).await.unwrap();
    assert_eq!(
        updated,
        json!({"updated": [{"id": "acme.notes", "version": "0.2.0"}], "failed": []})
    );
    let listed = client.ask("extensions.list", json!({})).await.unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 1, "{listed}");
    assert_eq!(listed[0]["version"], "0.2.0", "{listed}");
    assert_eq!(listed[0]["enabled"], true, "{listed}");
    assert_eq!(listed[0]["dev"], false, "{listed}");
    // Nothing is offered anew after that.
    let again = client.ask("extensions.update", json!({})).await.unwrap();
    assert_eq!(again, nothing);
    // What names no list of ids is refused, and updates nothing.
    assert!(
        client
            .ask("extensions.update", json!({"ids": "acme.notes"}))
            .await
            .is_err()
    );
    channel.abort();
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

/// The `tally` kernel module of the Rust SDK's examples, built for this computer.
fn tally_module() -> std::path::PathBuf {
    built_module(&["-p", "zerolux-extension", "--example", "tally"], "tally")
}

/// A kernel module built for this computer by Cargo, as `args` say.
fn built_module(args: &[&str], target: &str) -> std::path::PathBuf {
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
    let output = std::process::Command::new(cargo)
        .arg("build")
        .args(args)
        .arg("--message-format=json")
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|message| message["target"]["name"] == target)
        .flat_map(|message| message["filenames"].as_array().cloned().unwrap_or_default())
        .filter_map(|file| file.as_str().map(std::path::PathBuf::from))
        .find(|file| {
            file.extension()
                .is_some_and(|kind| std::env::consts::DLL_EXTENSION == kind)
        })
        .expect("the kernel module")
}

#[tokio::test(flavor = "multi_thread")]
async fn a_kernel_module_is_loaded_while_the_kernel_runs() {
    if std::process::Command::new("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    #[cfg(target_os = "macos")]
    let completion = std::env::var_os("ZEROLUX_TEST_HARDENED_MODULE").map(std::path::PathBuf::from);
    #[cfg(target_os = "macos")]
    if completion.is_none() {
        // Exercise the real loader under the desktop's signing policy, without changing the
        // executable Cargo built. The child runs this same behavior test exactly once.
        let signed = tempfile::tempdir().unwrap();
        let executable = signed.path().join("extensions");
        std::fs::copy(std::env::current_exe().unwrap(), &executable).unwrap();
        let entitlements = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/desktop/src-tauri/Entitlements.plist");
        let output = std::process::Command::new("codesign")
            .args([
                "--force",
                "--sign",
                "-",
                "--options",
                "runtime",
                "--entitlements",
            ])
            .arg(entitlements)
            .arg(&executable)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let completed = signed.path().join("completed");
        let output = std::process::Command::new(executable)
            .args([
                "--exact",
                "a_kernel_module_is_loaded_while_the_kernel_runs",
                "--nocapture",
            ])
            .env("ZEROLUX_TEST_HARDENED_MODULE", &completed)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        // A successful process with no matching test must not count as a passing regression.
        assert!(completed.is_file());
        return;
    }
    let built = tally_module();
    let dir = tempfile::tempdir().unwrap();
    let (kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    // A package's layout: the module for this computer under `kernel/<platform>/`.
    let folder = dir.path().join("tally");
    let modules = folder
        .join("kernel")
        .join(zerolux::extensions::library::platform());
    std::fs::create_dir_all(&modules).unwrap();
    let library = modules.join(zerolux::extensions::library::file_name("tally"));
    std::fs::copy(&built, &library).unwrap();
    #[cfg(target_os = "macos")]
    {
        // Third-party code has no shared Apple Team ID, even when its package is trusted.
        let output = std::process::Command::new("codesign")
            .args(["--force", "--sign", "-"])
            .arg(&library)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    std::fs::write(
        folder.join("zerolux-extension.toml"),
        "[extension]\nid = \"zerolux.tally\"\nname = \"Tally\"\nversion = \"0.1.0\"\npublisher = \"zerolux\"\n\n[kernel]\nlibrary = \"tally\"\n",
    )
    .unwrap();
    let (status, installed) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": folder})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{installed}");
    assert_eq!(installed["extension"]["parts"], json!(["kernel"]));
    assert_eq!(installed["extension"]["running"], true);
    assert_eq!(
        installed["extension"]["contributes"]["ui"][0]["name"],
        "tally"
    );
    // Its actions run in the kernel, and ask the kernel back: values and events.
    for by in [2, 3] {
        let (status, added) = kernel
            .call(
                Method::POST,
                "/ext/zerolux.tally/add",
                Some(json!({"by": by})),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{added}");
    }
    let (_, total) = kernel
        .call(Method::POST, "/ext/zerolux.tally/total", Some(json!({})))
        .await;
    assert_eq!(total["result"]["text"], "5", "{total}");
    assert!(
        total["result"]["folder"]
            .as_str()
            .unwrap()
            .ends_with("zerolux.tally")
    );
    // Disabled, it is no longer called; enabled again, it runs from where it was.
    let (status, _) = kernel
        .call(Method::POST, "/extensions/zerolux.tally/disable", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = kernel
        .call(Method::POST, "/ext/zerolux.tally/total", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = kernel
        .call(Method::POST, "/extensions/zerolux.tally/enable", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, total) = kernel
        .call(Method::POST, "/ext/zerolux.tally/total", Some(json!({})))
        .await;
    assert_eq!(total["result"]["text"], "5", "{total}");
    // Bootstrap failures stay visible until the next successful start, including those of
    // a dependent that could not start while its dependency was unavailable.
    let dependent = dir.path().join("dependent");
    let dependent_modules = dependent
        .join("kernel")
        .join(zerolux::extensions::library::platform());
    std::fs::create_dir_all(&dependent_modules).unwrap();
    std::fs::copy(
        &library,
        dependent_modules.join(zerolux::extensions::library::file_name("tally")),
    )
    .unwrap();
    std::fs::write(
        dependent.join("zerolux-extension.toml"),
        "[extension]\nid = \"zerolux.dependent\"\nname = \"Dependent\"\nversion = \"0.1.0\"\npublisher = \"zerolux\"\n\n[kernel]\nlibrary = \"tally\"\n\n[dependencies]\n\"zerolux.tally\" = \"^0.1\"\n",
    )
    .unwrap();
    let (status, installed) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": dependent})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{installed}");
    runtime.extensions.shutdown().await;
    // The loader maps its own copy; this original file is not mapped, including on Windows.
    let unavailable = library.with_extension("unavailable");
    std::fs::rename(&library, &unavailable).unwrap();
    for restored in [false, true] {
        if restored {
            std::fs::rename(&unavailable, &library).unwrap();
        }
        runtime.extensions.start_enabled().await;
        let (status, listed) = kernel.call(Method::GET, "/extensions", None).await;
        assert_eq!(status, StatusCode::OK, "{listed}");
        for id in ["zerolux.tally", "zerolux.dependent"] {
            let found = listed["extensions"]
                .as_array()
                .unwrap()
                .iter()
                .find(|extension| extension["id"] == id)
                .unwrap();
            assert_eq!(found["enabled"], true, "{found}");
            assert_eq!(found["running"], restored, "{found}");
            assert!(found["proposed_by"].is_null(), "{found}");
            if restored {
                assert!(found["error"].is_null(), "{found}");
            } else {
                assert!(found["error"].is_string(), "{found}");
            }
        }
    }
    let (status, total) = kernel
        .call(Method::POST, "/ext/zerolux.tally/total", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK, "{total}");
    assert_eq!(total["result"]["text"], "5", "{total}");
    // A library that is not a module is refused, and says why.
    std::fs::write(
        modules.join(zerolux::extensions::library::file_name("tally")),
        b"not a library",
    )
    .unwrap();
    let (status, refused) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": folder})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
    #[cfg(target_os = "macos")]
    std::fs::write(completion.unwrap(), b"").unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn extensions_are_installed_from_an_index_only_as_their_publisher_signed_them() {
    use zerolux::extensions::{library, package};
    if std::process::Command::new("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    let built = tally_module();
    let dir = tempfile::tempdir().unwrap();
    // A publisher packs its kernel module for this computer and signs it.
    let folder = dir.path().join("tally");
    let modules = folder.join("kernel").join(library::platform());
    std::fs::create_dir_all(&modules).unwrap();
    std::fs::copy(&built, modules.join(library::file_name("tally"))).unwrap();
    std::fs::write(
        folder.join("zerolux-extension.toml"),
        "[extension]\nid = \"zerolux.tally\"\nname = \"Tally\"\nversion = \"1.0.0\"\npublisher = \"zerolux\"\nicon = \"icon.png\"\ncategories = [\"data-analytics\"]\n\n[kernel]\nlibrary = \"tally\"\n",
    )
    .unwrap();
    // What it shows: an icon, 512 pixels square, and a README.
    let mut icon = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    icon.extend(512u32.to_be_bytes());
    icon.extend(512u32.to_be_bytes());
    icon.extend([8, 6, 0, 0, 0]);
    std::fs::write(folder.join("icon.png"), &icon).unwrap();
    std::fs::write(folder.join("README.md"), "# Tally\n\nCounts.").unwrap();
    let key = package::Key::new("zerolux").unwrap();
    let site = dir.path().join("site");
    let packed = package::pack(&folder, &key, &site.join("packages")).unwrap();
    let card_file = package::card_beside(&folder, &site.join("cards")).unwrap();
    let mut card: Value = serde_json::from_slice(&std::fs::read(&card_file).unwrap()).unwrap();
    for asset in ["icon", "readme"] {
        let name = card[asset]["name"].as_str().unwrap().to_owned();
        card[asset]["url"] = json!(format!("cards/zerolux.tally-1.0.0.card/{name}"));
    }
    let digest = package::sha256(&std::fs::read(&packed).unwrap());
    // Another key signs a copy that claims to be the same.
    let forged = package::pack(
        &folder,
        &package::Key::new("zerolux").unwrap(),
        &site.join("forged"),
    )
    .unwrap();
    let forged_digest = package::sha256(&std::fs::read(&forged).unwrap());
    let listing = |version: &str, path: &str, sha256: &str| {
        json!({"version": version, "kernel": ">=0.0.1", "parts": ["kernel"],
            "packages": {library::platform(): {"url": path, "sha256": sha256}}})
    };
    std::fs::write(
        site.join("index.json"),
        json!({"name": "Test", "publishers": {"zerolux": {"key": key.public}},
            "extensions": [
                {"id": "zerolux.tally", "name": "Tally", "publisher": "zerolux",
                    "versions": [listing("1.0.0", "packages/zerolux.tally-1.0.0.zlx", &digest),
                        listing("1.0.1", "forged/zerolux.tally-1.0.0.zlx", &forged_digest),
                        {"version": "1.0.2", "kernel": ">=0.0.1", "parts": ["kernel"], "card": card,
                            "packages": {library::platform(): {"url": "packages/zerolux.tally-1.0.0.zlx", "sha256": "0".repeat(64)}}},
                        {"version": "9.0.0", "kernel": ">=99", "packages": {"any": {"url": "x", "sha256": "x"}}}]},
            ]})
        .to_string(),
    )
    .unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let index = format!("http://{}/index.json", listener.local_addr().unwrap());
    let site_server = tokio::spawn(async move {
        axum::serve(
            listener,
            axum::Router::new().fallback_service(tower_http::services::ServeDir::new(site)),
        )
        .await
        .unwrap();
    });
    let _indexes = INDEXES.lock().await;
    // SAFETY: set before the kernel reads it, by one test at a time.
    unsafe { std::env::set_var("ZEROLUX_EXTENSION_INDEXES", &index) };
    let (kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    let (status, offered) = kernel
        .call(Method::GET, "/extensions/marketplace", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{offered}");
    assert_eq!(
        offered["marketplaces"],
        json!([{"index": index, "name": "Test"}])
    );
    // The newest version that runs here: 9.0.0 needs another kernel.
    assert_eq!(offered["offers"][0]["id"], "zerolux.tally");
    assert_eq!(offered["offers"][0]["version"], "1.0.2");
    assert_eq!(offered["offers"][0]["parts"], json!(["kernel"]));
    // Its card, each file given by the kernel, as its digest says.
    let shown = &offered["offers"][0]["card"];
    assert_eq!(shown["categories"], json!(["data-analytics"]), "{offered}");
    let fetch = |address: String| {
        let client = kernel.client.clone();
        let url = format!("{}{address}", kernel.url);
        async move { client.get(url).send().await.unwrap() }
    };
    let got = fetch(shown["icon"]["url"].as_str().unwrap().to_owned()).await;
    assert_eq!(got.status(), StatusCode::OK);
    assert_eq!(got.headers()["content-type"], "image/png");
    assert!(
        got.headers()["cache-control"]
            .to_str()
            .unwrap()
            .contains("immutable")
    );
    assert_eq!(got.bytes().await.unwrap().to_vec(), icon);
    // In ranges too, as players ask for a video.
    let part = kernel
        .client
        .get(format!(
            "{}{}",
            kernel.url,
            shown["icon"]["url"].as_str().unwrap()
        ))
        .header("range", "bytes=0-7")
        .send()
        .await
        .unwrap();
    assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(part.bytes().await.unwrap().to_vec(), icon[..8]);
    // Changed at the index, it is not given.
    std::fs::write(
        dir.path()
            .join("site/cards/zerolux.tally-1.0.0.card/README.md"),
        "# Changed",
    )
    .unwrap();
    let refused = fetch(shown["readme"]["url"].as_str().unwrap().to_owned()).await;
    assert_ne!(refused.status(), StatusCode::OK);
    let unknown = fetch(format!("/api/extensions/assets/{}", "a".repeat(64))).await;
    assert_eq!(unknown.status(), StatusCode::NOT_FOUND);
    // Not as the index lists it, or not signed by its publisher: refused.
    for version in ["1.0.2", "1.0.1"] {
        let (status, refused) = kernel
            .call(
                Method::POST,
                "/extensions/marketplace/install",
                Some(json!({"index": index, "id": "zerolux.tally", "version": version})),
            )
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{version}: {refused}");
    }
    let (status, _) = kernel
        .call(
            Method::POST,
            "/extensions/marketplace/install",
            Some(json!({"index": "http://elsewhere/index.json", "id": "zerolux.tally"})),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // As signed: installed, enabled, and run in the kernel.
    let (status, installed) = kernel
        .call(
            Method::POST,
            "/extensions/marketplace/install",
            Some(json!({"index": index, "id": "zerolux.tally", "version": "1.0.0"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{installed}");
    assert_eq!(installed["extension"]["dev"], false);
    assert_eq!(installed["extension"]["running"], true);
    // Installed, its card is read from its package.
    let readme = installed["extension"]["card"]["readme"]["url"]
        .as_str()
        .unwrap()
        .to_owned();
    let got = fetch(readme).await;
    assert_eq!(got.status(), StatusCode::OK);
    assert_eq!(got.text().await.unwrap(), "# Tally\n\nCounts.");
    let (status, added) = kernel
        .call(Method::POST, "/ext/zerolux.tally/add", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK, "{added}");
    let (_, offered) = kernel
        .call(Method::GET, "/extensions/marketplace", None)
        .await;
    assert_eq!(offered["offers"][0]["installed"], "1.0.0");
    // The index offers 1.0.2's package, not the one installed.
    assert_eq!(offered["offers"][0]["current"], false, "{offered}");
    // Updating everything tries 1.0.2, which its index does not list as it is: it says why,
    // and 1.0.0 goes on running.
    let (status, update) = kernel
        .call(
            Method::POST,
            "/extensions/marketplace/update",
            Some(json!({})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{update}");
    assert_eq!(update["updated"], json!([]), "{update}");
    assert_eq!(update["failed"][0]["id"], "zerolux.tally", "{update}");
    assert!(update["failed"][0]["error"].is_string());
    let (_, offered) = kernel
        .call(Method::GET, "/extensions/marketplace", None)
        .await;
    assert_eq!(offered["offers"][0]["installed"], "1.0.0");
    let (status, _) = kernel
        .call(Method::POST, "/ext/zerolux.tally/add", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK);
    // Only those named are updated.
    let (_, update) = kernel
        .call(
            Method::POST,
            "/extensions/marketplace/update",
            Some(json!({"ids": ["zerolux.other"]})),
        )
        .await;
    assert_eq!(update, json!({"updated": [], "failed": []}));
    unsafe { std::env::remove_var("ZEROLUX_EXTENSION_INDEXES") };
    runtime.shutdown().await.unwrap();
    server.abort();
    site_server.abort();
    livekit.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn storage_shows_each_location_live_and_changes_files_where_they_are() {
    use zerolux::extensions::library;
    if std::process::Command::new("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    let built = built_module(&["-p", "zerolux-storage", "--lib"], "zerolux_storage");
    let dir = tempfile::tempdir().unwrap();
    let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../marketplace/storage");
    let folder = dir.path().join("storage-extension");
    let modules = folder.join("kernel").join(library::platform());
    std::fs::create_dir_all(&modules).unwrap();
    std::fs::copy(
        source.join("zerolux-extension.toml"),
        folder.join("zerolux-extension.toml"),
    )
    .unwrap();
    std::fs::copy(&built, modules.join(library::file_name("zerolux_storage"))).unwrap();
    let (kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    let (status, installed) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": folder})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{installed}");
    let storage = |action: &'static str, input: Value| {
        let kernel = &kernel;
        async move {
            kernel
                .call(
                    Method::POST,
                    &format!("/ext/zerolux.storage/{action}"),
                    Some(input),
                )
                .await
        }
    };
    let names = |listed: &Value| -> Vec<String> {
        listed["result"]["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["name"].as_str().unwrap().to_owned())
            .collect()
    };

    // ZeroLux's own location is there from the start, for whoever has no other.
    let (_, locations) = storage("locations", json!({})).await;
    let own = &locations["result"]["locations"][0];
    assert_eq!(own["name"], "ZeroLux", "{locations}");
    assert_eq!(own["default"], true);
    // It is the workspace's storage area, with what its people and agents keep there.
    assert_eq!(
        own["config"]["path"],
        json!(dir.path().join("storage")),
        "{locations}"
    );
    let own = own["id"].as_str().unwrap().to_owned();
    let (_, providers) = storage("providers", json!({})).await;
    assert_eq!(providers["result"]["providers"][0]["provider"], "folder");

    // An agent's text, written at a path and read back.
    let (status, written) = storage(
        "write",
        json!({"path": "plans/q4/notes.md", "text": "# Q4"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{written}");
    let (_, read) = storage(
        "read",
        json!({"location": own, "path": "plans/q4/notes.md"}),
    )
    .await;
    assert_eq!(read["result"]["text"], "# Q4", "{read}");

    // A person's upload, shared in a chat, and downloaded as it was.
    let bytes: Vec<u8> = (0..300_000u32).map(|n| (n % 251) as u8).collect();
    let input = serde_json::to_string(&json!({"conversation_id": "c1"})).unwrap();
    let uploaded: Value = kernel
        .client
        .post(format!(
            "{}/api/ext/zerolux.storage/upload/file",
            kernel.url
        ))
        .query(&[("input", input.as_str()), ("name", "photo.png")])
        .header("content-type", "image/png")
        .body(bytes.clone())
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let photo = uploaded["result"]["id"]
        .as_str()
        .expect("shared")
        .to_owned();
    assert_eq!(uploaded["result"]["size"], 300_000, "{uploaded}");
    assert_eq!(uploaded["result"]["conversation_id"], "c1");
    assert_eq!(uploaded["result"]["path"], "Chats/photo.png");
    let download = |input: Value| {
        let kernel = &kernel;
        async move {
            let input = serde_json::to_string(&input).unwrap();
            kernel
                .client
                .get(format!("{}/api/ext/zerolux.storage/download", kernel.url))
                .query(&[("input", input.as_str())])
                .send()
                .await
                .unwrap()
        }
    };
    let response = download(json!({"id": photo})).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["content-type"], "image/png");
    assert_eq!(response.bytes().await.unwrap().to_vec(), bytes);
    let incoming = dir.path().join("extensions/zerolux.storage/.incoming");
    assert_eq!(std::fs::read_dir(&incoming).unwrap().count(), 0);
    let (_, in_chat) = storage("files", json!({"conversation_id": "c1"})).await;
    assert_eq!(
        in_chat["result"]["files"][0]["name"], "photo.png",
        "{in_chat}"
    );
    // The same name again is not overwritten.
    let again: Value = kernel
        .client
        .post(format!(
            "{}/api/ext/zerolux.storage/upload/file",
            kernel.url
        ))
        .query(&[("input", input.as_str()), ("name", "photo.png")])
        .body(vec![1u8, 2, 3])
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(again["result"]["path"], "Chats/photo (2).png", "{again}");

    // A folder of this computer, as another location: what it holds shows as it is, and
    // what changes there shows at once, with nothing copied.
    let outside = dir.path().join("work");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("existing.txt"), "there before").unwrap();
    let (status, added) = storage(
        "add_location",
        json!({"name": "Work", "provider": "folder", "config": {"path": outside}}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{added}");
    let work = added["result"]["location"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (_, listed) = storage("list", json!({"location": "Work"})).await;
    assert_eq!(names(&listed), ["existing.txt"]);
    std::fs::write(outside.join("later.txt"), "written elsewhere").unwrap();
    let (_, listed) = storage("list", json!({"location": work})).await;
    assert_eq!(names(&listed), ["existing.txt", "later.txt"]);
    // Never outside it.
    let (status, _) = storage("list", json!({"location": work, "path": "../.."})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Across locations: a folder copied with what it holds, a shared file moved and still
    // shared, then renamed.
    let (status, copied) = storage(
        "copy",
        json!({"location": own, "path": "plans", "to_location": work, "to": ""}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{copied}");
    assert_eq!(
        std::fs::read_to_string(outside.join("plans/q4/notes.md")).unwrap(),
        "# Q4"
    );
    let (status, moved) = storage(
        "move",
        json!({"location": own, "path": "Chats/photo.png", "to_location": work, "to": "pictures"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert!(outside.join("pictures/photo.png").is_file());
    let response = download(json!({"id": photo})).await;
    assert_eq!(response.bytes().await.unwrap().to_vec(), bytes);
    storage(
        "rename",
        json!({"location": work, "path": "pictures", "name": "photos"}),
    )
    .await;
    let response = download(json!({"id": photo})).await;
    assert_eq!(response.status(), StatusCode::OK, "the share follows");
    let (_, found) = storage("search", json!({"query": "NOTES"})).await;
    assert_eq!(
        found["result"]["entries"].as_array().unwrap().len(),
        2,
        "{found}"
    );
    let (status, _) = storage(
        "move",
        json!({"location": work, "path": "plans", "to": "plans/q4"}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Deleted where it is; a location removed from ZeroLux keeps its files.
    storage("delete", json!({"location": work, "path": "plans"})).await;
    assert!(!outside.join("plans").exists());
    let (status, _) = storage("remove_location", json!({"id": work})).await;
    assert_eq!(status, StatusCode::OK);
    assert!(outside.join("existing.txt").is_file());
    let (status, _) = storage("remove_location", json!({"id": own})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // What was shared in a chat from the location that went stays in the chat, named as it
    // was; opening it says its location is gone.
    let (_, in_chat) = storage("files", json!({"conversation_id": "c1"})).await;
    let shared = in_chat["result"]["files"].as_array().unwrap();
    assert_eq!(shared.len(), 2, "{in_chat}");
    assert!(
        shared
            .iter()
            .any(|file| file["id"] == photo && file["name"] == "photo.png"),
        "{in_chat}"
    );
    assert_ne!(
        download(json!({"id": photo})).await.status(),
        StatusCode::OK
    );

    // Another extension's provider: a location of it asks the person to sign in, and is
    // ready once the service sent them back.
    if std::process::Command::new("bun")
        .arg("--version")
        .output()
        .is_ok()
    {
        let (status, body) = kernel
            .call(
                Method::POST,
                "/extensions/folder",
                Some(json!({"folder": fixture("disk")})),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, providers) = storage("providers", json!({})).await;
        assert_eq!(
            providers["result"]["providers"][1]["title"], "Disk",
            "{providers}"
        );
        let (service, _) = token_service().await;
        let (status, added) = storage(
            "add_location",
            json!({"name": "Disk", "provider": "disk", "config": {"service": service}}),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{added}");
        let disk = added["result"]["location"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let address =
            reqwest::Url::parse(added["result"]["sign_in"]["url"].as_str().unwrap()).unwrap();
        let state = address
            .query_pairs()
            .find(|(key, _)| key == "state")
            .unwrap()
            .1
            .into_owned();
        let (_, locations) = storage("locations", json!({})).await;
        let signed_in = |locations: &Value| {
            locations["result"]["locations"]
                .as_array()
                .unwrap()
                .iter()
                .find(|location| location["id"] == disk.as_str())
                .unwrap_or_else(|| panic!("Added location {disk} disappeared: {locations}"))
                ["signed_in"]
                .clone()
        };
        assert_eq!(signed_in(&locations), false);
        kernel
            .client
            .get(format!(
                "{}/api/extensions/oauth/callback?state={state}&code=code-1",
                kernel.url
            ))
            .send()
            .await
            .unwrap();
        let mut ready = Value::Null;
        for _ in 0..100 {
            let (_, locations) = storage("locations", json!({})).await;
            ready = signed_in(&locations);
            if ready == true {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        assert_eq!(ready, true);
        // Files go there and come back through its provider.
        let (status, written) = storage(
            "write",
            json!({"location": "Disk", "path": "hello.txt", "text": "hi"}),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{written}");
        let (_, read) = storage("read", json!({"location": disk, "path": "hello.txt"})).await;
        assert_eq!(read["result"]["text"], "hi", "{read}");
        // A provider without renames: a copy under the new name, then the old goes.
        storage(
            "rename",
            json!({"location": disk, "path": "hello.txt", "name": "hey.txt"}),
        )
        .await;
        let (_, listed) = storage("list", json!({"location": disk})).await;
        assert_eq!(names(&listed), ["hey.txt"]);
        // Only a location's own provider says it signed in.
        let (status, _) = storage("signed_in", json!({"location": disk, "ok": false})).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

/// One of ZeroLux's kernel modules in `marketplace/`, built and laid out as its package would be.
fn official_module(
    dir: &std::path::Path,
    name: &str,
    package: &str,
    library: &str,
) -> std::path::PathBuf {
    use zerolux::extensions::library as libraries;
    let built = built_module(&["-p", package, "--lib"], library);
    let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../marketplace")
        .join(name);
    let folder = dir.join(name);
    let modules = folder.join("kernel").join(libraries::platform());
    std::fs::create_dir_all(&modules).unwrap();
    std::fs::copy(
        source.join("zerolux-extension.toml"),
        folder.join("zerolux-extension.toml"),
    )
    .unwrap();
    std::fs::copy(&built, modules.join(libraries::file_name(library))).unwrap();
    folder
}

#[tokio::test(flavor = "multi_thread")]
async fn projects_keep_tasks_here_or_in_a_tracker() {
    for program in ["livekit-server", "bun"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let folder = official_module(
        dir.path(),
        "projects",
        "zerolux-projects",
        "zerolux_projects",
    );
    let (kernel, runtime, livekit, server, _database) = kernel_for(dir.path()).await;
    let run = |action: &'static str, input: Value| {
        let kernel = &kernel;
        async move {
            kernel
                .call(
                    Method::POST,
                    &format!("/ext/zerolux.projects/{action}"),
                    Some(input),
                )
                .await
        }
    };
    let (status, installed) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": folder})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{installed}");
    // A project kept here: its tasks numbered by its key, assigned, moved and commented.
    let (status, project) = run("create_project", json!({"name": "ZeroLux", "key": "zl"})).await;
    assert_eq!(status, StatusCode::OK, "{project}");
    let project = project["result"]["id"].as_str().unwrap().to_owned();
    let (status, _) = run("create_project", json!({"name": "Again", "key": "ZL"})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (_, task) = run(
        "create_task",
        json!({"project_id": project, "title": "Release 0.0.1", "priority": "high", "assignee": "agent-1"}),
    )
    .await;
    assert_eq!(task["result"]["key"], "ZL-1", "{task}");
    assert_eq!(task["result"]["status"], "backlog");
    let task = task["result"]["id"].as_str().unwrap().to_owned();
    let (status, moved) = run("update_task", json!({"id": task, "status": "in_progress"})).await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(moved["result"]["priority"], "high");
    let (status, _) = run("update_task", json!({"id": task, "status": "lost"})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    run("comment", json!({"id": task, "text": "On it"})).await;
    let (_, read) = run("task", json!({"id": task})).await;
    assert_eq!(read["result"]["comments"][0]["text"], "On it", "{read}");
    let (_, mine) = run(
        "tasks",
        json!({"assignee": "agent-1", "status": "in_progress"}),
    )
    .await;
    assert_eq!(mine["result"]["tasks"].as_array().unwrap().len(), 1);
    // Given to an agent, the agent is told in its running session; with none, it says why.
    let (_, workspace) = kernel.call(Method::GET, "/workspace", None).await;
    let owner = workspace["actors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|actor| actor["kind"] == "human")
        .unwrap()["id"]
        .clone();
    let agent: Value = kernel
        .client
        .post(format!("{}/api/actors", kernel.url))
        .json(&json!({"name": "Ada", "owner_id": owner, "harness": "pi"}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let (status, given) = run("update_task", json!({"id": task, "assignee": agent["id"]})).await;
    assert_eq!(status, StatusCode::OK, "{given} {agent}");
    assert!(given["result"]["told"]["error"].is_string(), "{given}");
    // A tracker's workspace as a source: its projects and tasks read live from it, and
    // changed there; only the agent ZeroLux gives a task is kept here.
    let (status, tracker) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": fixture("tracker")})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{tracker}");
    let (status, refused) = run(
        "add_source",
        json!({"name": "Fake", "tracker": "fake", "config": {"workspace": "acme", "token": "wrong"}}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    let (status, added) = run(
        "add_source",
        json!({"name": "Fake", "tracker": "fake", "config": {"workspace": "acme", "token": "right"}}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{added}");
    assert_eq!(added["result"]["source"]["account"], "ana@example.com");
    let source = added["result"]["source"]["id"].as_str().unwrap().to_owned();
    let (_, sources) = run("sources", json!({})).await;
    assert_eq!(
        sources["result"]["sources"].as_array().unwrap().len(),
        2,
        "{sources}"
    );
    let (_, projects) = run("projects", json!({"source": "Fake"})).await;
    let tracked = projects["result"]["projects"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(tracked, format!("{source}:ENG"));
    let (_, listed) = run("tasks", json!({"project_id": tracked})).await;
    assert_eq!(
        listed["result"]["tasks"][0]["title"], "Set up CI",
        "{listed}"
    );
    assert_eq!(listed["result"]["tasks"][0]["people"], json!(["Ana"]));
    // People are given a tracker's tasks there; an agent here.
    let (status, _) = run(
        "create_task",
        json!({"project_id": tracked, "title": "Ship", "assignee": owner}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, shipped) = run(
        "create_task",
        json!({"project_id": tracked, "title": "Ship", "assignee": agent["id"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{shipped}");
    assert_eq!(shipped["result"]["key"], "ENG-2");
    assert_eq!(shipped["result"]["assignee"], agent["id"]);
    assert!(shipped["result"]["told"]["error"].is_string(), "{shipped}");
    let shipped = shipped["result"]["id"].as_str().unwrap().to_owned();
    run("update_task", json!({"id": shipped, "status": "done"})).await;
    run("comment", json!({"id": shipped, "text": "Shipped"})).await;
    let (_, seen) = kernel
        .call(Method::POST, "/ext/zerolux.tracker/seen", Some(json!({})))
        .await;
    let remote = &seen["result"]["tasks"][1];
    assert_eq!(remote["status"], "done", "{seen}");
    assert_eq!(remote["comments"], json!(["Shipped"]));
    assert!(
        remote.get("assignee").is_none(),
        "the agent stays in ZeroLux"
    );
    let (_, read) = run("task", json!({"id": shipped})).await;
    assert_eq!(read["result"]["comments"][0]["author"], "Ana", "{read}");
    // The agent's work in every source: here and in the tracker.
    let (_, theirs) = run("tasks", json!({"assignee": agent["id"]})).await;
    let keys: Vec<&str> = theirs["result"]["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|task| task["key"].as_str().unwrap())
        .collect();
    assert_eq!(keys.len(), 2, "{theirs}");
    assert!(keys.contains(&"ZL-1") && keys.contains(&"ENG-2"));
    // Deleted in the tracker by someone there: gone from the agent's work.
    kernel
        .call(
            Method::POST,
            "/ext/zerolux.tracker/drop",
            Some(json!({"id": "t2"})),
        )
        .await;
    let (_, theirs) = run("tasks", json!({"assignee": agent["id"]})).await;
    assert_eq!(
        theirs["result"]["tasks"].as_array().unwrap().len(),
        1,
        "{theirs}"
    );
    // Removed from ZeroLux, nothing goes in the tracker.
    let (status, _) = run("remove_source", json!({"id": source})).await;
    assert_eq!(status, StatusCode::OK);
    let (_, seen) = kernel
        .call(Method::POST, "/ext/zerolux.tracker/seen", Some(json!({})))
        .await;
    assert_eq!(seen["result"]["tasks"].as_array().unwrap().len(), 1);
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_proposes_an_extension_and_the_owner_enables_it() {
    use zerolux::extensions::scaffold::{Language, create};
    for program in ["livekit-server", "bun"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (kernel, runtime, livekit, server, database) = kernel_for(dir.path()).await;
    let store = database.open().await;
    let owner = store.chat_identity(None).await.unwrap();
    let issued = store
        .hire_chat_session(
            &owner,
            zerolux::model::HireChatSession {
                name: "Builder".into(),
                actor_id: None,
                harness: zerolux::harness::Harness::Pi,
                native_session_id: uuid::Uuid::new_v4().to_string(),
                title: "Builder".into(),
                workspace: dir.path().to_string_lossy().into_owned(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap();
    let as_agent = |method: Method, path: &str, body: Option<Value>| {
        let request = kernel
            .client
            .request(method, format!("{}/api{path}", kernel.url))
            .bearer_auth(&issued.token);
        async move {
            let request = match body {
                Some(body) => request.json(&body),
                None => request,
            };
            let response = request.send().await.unwrap();
            let status = response.status();
            (
                status,
                response.json::<Value>().await.unwrap_or(Value::Null),
            )
        }
    };
    // The agent writes an extension and proposes it: kept, not run.
    let folder = create(
        "acme.helper",
        "Helper",
        Language::Typescript,
        &dir.path().join("helper"),
    )
    .unwrap();
    let (status, proposed) = as_agent(
        Method::POST,
        "/extensions/folder",
        Some(json!({"folder": folder})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{proposed}");
    assert_eq!(proposed["extension"]["enabled"], false);
    assert_eq!(proposed["extension"]["running"], false);
    assert!(
        proposed["extension"]["proposed_by"].is_string(),
        "{proposed}"
    );
    // It cannot enable it itself, nor run what it has not.
    let (status, _) = as_agent(Method::POST, "/extensions/acme.helper/enable", None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = kernel
        .call(Method::POST, "/ext/acme.helper/hello", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // The owner enables it: it runs, and is the owner's.
    let (status, enabled) = kernel
        .call(Method::POST, "/extensions/acme.helper/enable", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{enabled}");
    assert_eq!(enabled["extension"]["running"], true);
    assert!(enabled["extension"]["proposed_by"].is_null());
    let (_, said) = kernel
        .call(
            Method::POST,
            "/ext/acme.helper/hello",
            Some(json!({"name": "Ada"})),
        )
        .await;
    assert_eq!(said["result"]["text"], "Hello, Ada");
    // Now the owner's, the agent cannot replace it.
    let (status, _) = as_agent(
        Method::POST,
        "/extensions/folder",
        Some(json!({"folder": folder})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

/// A service to sign in to, as OAuth's token endpoint: a code for tokens that expire at once,
/// then a refresh token for lasting ones. What it was sent, form by form.
async fn token_service() -> (String, Arc<std::sync::Mutex<Vec<Value>>>) {
    use axum::{Form, Json, Router, routing::post};
    let sent: Arc<std::sync::Mutex<Vec<Value>>> = Arc::default();
    let app = Router::new().route(
        "/token",
        post({
            let sent = sent.clone();
            move |Form(form): Form<std::collections::HashMap<String, String>>| {
                let sent = sent.clone();
                async move {
                    sent.lock().unwrap().push(json!(form));
                    Json(match form["grant_type"].as_str() {
                        "authorization_code" if form["code"] == "code-1" => json!({
                            "access_token": "access-1", "refresh_token": "refresh-1",
                            "expires_in": 1, "token_type": "Bearer"}),
                        "refresh_token" if form["refresh_token"] == "refresh-1" => {
                            json!({"access_token": "access-2", "expires_in": 3600})
                        }
                        _ => json!({"error": "invalid_grant"}),
                    })
                }
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, sent)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_comes_back_to_the_kernel_and_reaches_the_workspace_that_started_it() {
    for program in ["livekit-server", "bun"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let server = zerolux::server::Server::start(zerolux::server::ServerOptions {
        address: "127.0.0.1:0".parse().unwrap(),
        expose: None,
        network: Default::default(),
        data_dir: dir.path().join("kernel"),
        database: zerolux::db::Location::Sqlite(dir.path().join("kernel/zerolux.db")),
        web_dir: dir.path().join("web"),
        livekit: Some(LiveKitConfig {
            url: None,
            api_key: None,
            api_secret: None,
            data_dir: dir.path().join("livekit"),
        }),
        public: None,
        runner: None,
        auth: None,
    })
    .await
    .unwrap();
    let handle = server.handle();
    handle
        .create_workspace("owner-account", "Owner", "First", None)
        .await
        .unwrap();
    let second = handle
        .create_workspace("owner-account", "Owner", "Second", None)
        .await
        .unwrap();
    let client = Client::builder().no_proxy().build().unwrap();
    let kernel = Kernel {
        url: server.handle().workspace_url(&second.id),
        client: client.clone(),
    };
    let (status, body) = kernel
        .call(
            Method::POST,
            "/onboarding/owner",
            Some(json!({"name": "Owner"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": fixture("account")})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (service, sent) = token_service().await;
    let (status, started) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.account/connect",
            Some(json!({"service": service})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{started}");
    let address = reqwest::Url::parse(started["result"]["url"].as_str().unwrap()).unwrap();
    let query: std::collections::HashMap<_, _> = address.query_pairs().into_owned().collect();
    // One address for every workspace: the kernel's own.
    let callback = format!("{}/api/extensions/oauth/callback", server.url());
    assert_eq!(query["redirect_uri"], callback);
    let page = client
        .get(format!("{callback}?state={}&code=code-1", query["state"]))
        .send()
        .await
        .unwrap();
    assert_eq!(page.status(), StatusCode::OK);
    let exchanged = sent.lock().unwrap().clone();
    assert_eq!(exchanged.len(), 1);
    assert_eq!(exchanged[0]["grant_type"], "authorization_code");
    server.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_extension_keeps_secrets_and_signs_in_to_another_service() {
    // Inspect the persisted value directly on either backend, including SQLite's WAL.
    async fn stored_secret(database: &db::TestDatabase, key: &str) -> String {
        use sea_orm::{ConnectionTrait, Statement};
        let store = database.open().await;
        let db = store.db();
        let raw: String = db
            .query_one_raw(Statement::from_sql_and_values(
                db.get_database_backend(),
                "SELECT value_json FROM extension_values WHERE extension_id = $1 AND kind = 'secret' AND key = $2",
                ["zerolux.account".into(), key.into()],
            ))
            .await
            .unwrap()
            .unwrap()
            .try_get_by_index(0)
            .unwrap();
        let sealed: String = serde_json::from_str(&raw).expect("a secret is stored sealed");
        assert!(sealed.starts_with("sealed:v1:"));
        sealed
    }

    for program in ["livekit-server", "bun"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (kernel, runtime, livekit, server, database) = kernel_for(dir.path()).await;
    let (status, body) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": fixture("account")})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let run = |action: &'static str, input: Value| {
        let kernel = &kernel;
        async move {
            kernel
                .call(
                    Method::POST,
                    &format!("/ext/zerolux.account/{action}"),
                    Some(input),
                )
                .await
        }
    };

    // As many secrets as it needs, kept encrypted.
    let (_, kept) = run("remember", json!({"name": "work", "key": "key-of-work"})).await;
    assert_eq!(kept["result"]["names"], json!(["key:work"]), "{kept}");
    run("remember", json!({"name": "home", "key": "key-of-home"})).await;
    let (_, recalled) = run("recall", json!({"name": "home"})).await;
    assert_eq!(recalled["result"], json!({"kept": true, "length": 11}));
    let (_, left) = run("forget", json!({"name": "home"})).await;
    assert_eq!(left["result"]["names"], json!(["key:work"]));
    let stored = stored_secret(&database, "vault/key:work").await;
    assert!(
        !stored.contains("key-of-work"),
        "secrets are not kept in the clear"
    );

    // A sign-in: the person opens the service's page, which sends them back to the kernel.
    let (service, sent) = token_service().await;
    let (status, started) = run("connect", json!({"service": service})).await;
    assert_eq!(status, StatusCode::OK, "{started}");
    let address = reqwest::Url::parse(started["result"]["url"].as_str().unwrap()).unwrap();
    assert!(
        address
            .as_str()
            .starts_with(&format!("{service}/authorize"))
    );
    let query: std::collections::HashMap<_, _> = address.query_pairs().into_owned().collect();
    assert_eq!(
        query["redirect_uri"],
        format!("{}/api/extensions/oauth/callback", kernel.url)
    );
    assert_eq!(query["scope"], "read write");
    assert_eq!(query["access_type"], "offline");
    let back = |state: &str, code: &str| {
        let client = kernel.client.clone();
        let url = format!(
            "{}/api/extensions/oauth/callback?state={state}&code={code}",
            kernel.url
        );
        async move { client.get(url).send().await.unwrap() }
    };
    let page = back(&query["state"], "code-1").await;
    assert_eq!(page.status(), StatusCode::OK);
    let exchanged = sent.lock().unwrap()[0].clone();
    assert_eq!(exchanged["redirect_uri"], query["redirect_uri"].as_str());
    assert_eq!(exchanged["client_secret"], "client-secret");
    assert!(exchanged["code_verifier"].as_str().unwrap().len() >= 43);
    // Once only.
    let again = back(&query["state"], "code-1").await;
    assert_eq!(again.status(), StatusCode::OK);
    assert_eq!(
        sent.lock().unwrap().len(),
        1,
        "the code is exchanged only once"
    );
    // The extension heard of it.
    let mut heard = Value::Null;
    for _ in 0..100 {
        heard = run("heard", json!({})).await.1["result"]["heard"].clone();
        if !heard.is_null() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(heard, json!({"secret": "account:main", "ok": true}));
    // The token expired at once: it is renewed, and the renewal kept.
    let (_, token) = run("token", json!({})).await;
    assert_eq!(token["result"]["access_token"], "access-2", "{token}");
    let (_, token) = run("token", json!({})).await;
    assert_eq!(token["result"]["access_token"], "access-2");
    assert_eq!(sent.lock().unwrap().len(), 2, "renewed once");
    let stored = stored_secret(&database, "vault/account:main").await;
    assert!(!stored.contains("refresh-1") && !stored.contains("access-2"));
    drop(database);
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_extension_that_says_so_runs_programs_in_the_folders_of_sessions() {
    for program in ["livekit-server", "bun", "git"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (kernel, runtime, livekit, server, database) = kernel_for(dir.path()).await;
    let store = database.open().await;
    let owner = store.chat_identity(None).await.unwrap();
    let hire = |name: &str| {
        let folder = dir.path().join(name);
        std::fs::create_dir_all(&folder).unwrap();
        zerolux::model::HireChatSession {
            name: name.into(),
            actor_id: None,
            harness: zerolux::harness::Harness::Pi,
            native_session_id: uuid::Uuid::new_v4().to_string(),
            title: name.into(),
            workspace: folder.to_string_lossy().into_owned(),
            native_locator: json!({}),
            resume: false,
        }
    };
    let first = store
        .hire_chat_session(&owner, hire("first"))
        .await
        .unwrap();
    let second = store
        .hire_chat_session(&owner, hire("second"))
        .await
        .unwrap();
    for name in ["runner", "quiet"] {
        let (status, installed) = kernel
            .call(
                Method::POST,
                "/extensions/folder",
                Some(json!({"folder": fixture(name)})),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{installed}");
        // What it asks of the kernel is said before it is enabled.
        assert_eq!(
            installed["extension"]["uses"],
            if name == "runner" {
                json!(["sessions.run"])
            } else {
                json!([])
            }
        );
        let (status, enabled) = kernel
            .call(
                Method::POST,
                &format!("/extensions/zerolux.{name}/enable"),
                None,
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{enabled}");
    }
    let run = |extension: &'static str, action: &'static str, input: Value| {
        let kernel = &kernel;
        async move {
            kernel
                .call(
                    Method::POST,
                    &format!("/ext/zerolux.{extension}/{action}"),
                    Some(input),
                )
                .await
        }
    };
    // In the session's folder, for its person.
    let (status, made) = run(
        "runner",
        "run",
        json!({"session_id": first.session.id, "program": "git", "args": ["init", "-q"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{made}");
    assert_eq!(made["result"]["code"], 0, "{made}");
    assert!(dir.path().join("first/.git").is_dir());
    assert!(!dir.path().join("second/.git").exists());
    // What it is given to read, and its environment.
    let (_, hashed) = run(
        "runner",
        "run",
        json!({"session_id": first.session.id, "program": "git",
            "args": ["hash-object", "--stdin"], "input": "hello", "access": "read"}),
    )
    .await;
    assert_eq!(
        hashed["result"]["stdout"].as_str().map(str::trim),
        Some("b6fc4c620b67d95f953a5c1c1230aaab5db5a1b0"),
        "{hashed}"
    );
    let (_, named) = run(
        "runner",
        "run",
        json!({"session_id": first.session.id, "program": "git",
            "args": ["config", "--get", "user.name"],
            "env": {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "user.name",
                "GIT_CONFIG_VALUE_0": "Ada"}}),
    )
    .await;
    assert_eq!(
        named["result"]["stdout"].as_str().map(str::trim),
        Some("Ada"),
        "{named}"
    );
    // A program that fails is an answer: how it ended and what it said.
    let (status, failed) = run(
        "runner",
        "run",
        json!({"session_id": first.session.id, "program": "git", "args": ["no-such-command"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{failed}");
    assert_ne!(failed["result"]["code"], 0);
    assert!(
        failed["result"]["stderr"]
            .as_str()
            .is_some_and(|said| !said.is_empty())
    );
    // One that is not there is refused.
    let (status, _) = run(
        "runner",
        "run",
        json!({"session_id": first.session.id, "program": "zerolux-no-such-program"}),
    )
    .await;
    assert_ne!(status, StatusCode::OK);
    // An agent's session runs programs beside itself, not beside another.
    let as_agent = |session: String| {
        let request = kernel
            .client
            .post(format!("{}/api/ext/zerolux.runner/run", kernel.url))
            .bearer_auth(&first.token)
            .json(&json!({"session_id": session, "program": "git", "args": ["init", "-q"]}));
        async move { request.send().await.unwrap().status() }
    };
    assert_eq!(as_agent(first.session.id.clone()).await, StatusCode::OK);
    assert_ne!(as_agent(second.session.id.clone()).await, StatusCode::OK);
    assert!(!dir.path().join("second/.git").exists());
    // Of its own, as on a trigger, it runs where it says.
    let (status, own) = run(
        "runner",
        "own",
        json!({"session_id": second.session.id, "program": "git", "args": ["init", "-q"]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{own}");
    assert!(dir.path().join("second/.git").is_dir());
    // An extension that did not say it runs programs runs none.
    std::fs::create_dir_all(dir.path().join("third")).unwrap();
    let third = store
        .hire_chat_session(&owner, hire("third"))
        .await
        .unwrap();
    let (status, _) = run(
        "quiet",
        "run",
        json!({"session_id": third.session.id, "program": "git", "args": ["init", "-q"]}),
    )
    .await;
    assert_ne!(status, StatusCode::OK);
    assert!(!dir.path().join("third/.git").exists());
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn git_shows_and_changes_what_changed_beside_a_session() {
    for program in ["livekit-server", "bun", "git"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let folder = official_module(dir.path(), "git", "zerolux-git", "zerolux_git");
    let (kernel, runtime, livekit, server, database) = kernel_for(dir.path()).await;
    // A repository with a commit, a remote beside it, and three changes.
    let repo = dir.path().join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    let git = |at: &std::path::Path, args: &[&str]| {
        let output = std::process::Command::new("git")
            .args(args)
            .current_dir(at)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    };
    git(&repo, &["init", "-q", "-b", "main"]);
    for (key, value) in [
        ("user.email", "fixture@example.test"),
        ("user.name", "Fixture"),
        // Files as written, whatever line endings this computer's git converts to.
        ("core.autocrlf", "false"),
        ("commit.gpgsign", "false"),
    ] {
        git(&repo, &["config", key, value]);
    }
    std::fs::write(repo.join("a.txt"), "one\n").unwrap();
    git(&repo, &["add", "a.txt"]);
    git(&repo, &["commit", "-q", "-m", "first"]);
    git(dir.path(), &["init", "-q", "--bare", "remote.git"]);
    git(
        &repo,
        &[
            "remote",
            "add",
            "origin",
            &dir.path().join("remote.git").to_string_lossy(),
        ],
    );
    std::fs::write(repo.join("a.txt"), "one\ntwo\n").unwrap();
    std::fs::write(repo.join("b.txt"), "new\n").unwrap();
    std::fs::create_dir(repo.join("new")).unwrap();
    std::fs::write(repo.join("new/c.txt"), "deep\n").unwrap();
    let store = database.open().await;
    let owner = store.chat_identity(None).await.unwrap();
    let session = store
        .hire_chat_session(
            &owner,
            zerolux::model::HireChatSession {
                name: "Builder".into(),
                actor_id: None,
                harness: zerolux::harness::Harness::Pi,
                native_session_id: uuid::Uuid::new_v4().to_string(),
                title: "Builder".into(),
                workspace: repo.to_string_lossy().into_owned(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap()
        .session
        .id;
    let (status, installed) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": folder})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{installed}");
    assert_eq!(installed["extension"]["uses"], json!(["sessions.run"]));
    let run = |action: &'static str, mut input: Value| {
        let kernel = &kernel;
        input["session_id"] = json!(session);
        async move {
            kernel
                .call(
                    Method::POST,
                    &format!("/ext/zerolux.git/{action}"),
                    Some(input),
                )
                .await
        }
    };
    let letters = |status: &Value, path: &str| {
        status["result"]["changes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|change| change["path"] == path)
            .map(|change| {
                format!(
                    "{}{}",
                    change["staged"].as_str().unwrap(),
                    change["unstaged"].as_str().unwrap()
                )
            })
    };
    // What changed, each untracked file on its own, and how many: the number of its piece.
    let (status, seen) = run("status", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{seen}");
    assert_eq!(seen["result"]["branch"], "main");
    assert!(seen["result"]["upstream"].is_null());
    assert_eq!(seen["result"]["changes"].as_array().unwrap().len(), 3);
    assert_eq!(letters(&seen, "a.txt").as_deref(), Some(".M"));
    assert_eq!(letters(&seen, "new/c.txt").as_deref(), Some(".?"));
    let (_, counted) = run("count", json!({})).await;
    assert_eq!(counted["result"]["count"], 3);
    let pieces = installed["extension"]["contributes"]["ui"]
        .as_array()
        .unwrap();
    assert_eq!(pieces[0]["space"], "session");
    assert_eq!(pieces[0]["badge"], "count");
    // Each change's diff; an untracked file is added whole.
    let diff = |path: Option<&'static str>, staged: bool| {
        let asked = run(
            "diff",
            match path {
                Some(path) => json!({"path": path, "staged": staged}),
                None => json!({"staged": staged}),
            },
        );
        async move {
            let (status, diff) = asked.await;
            assert_eq!(status, StatusCode::OK, "{diff}");
            diff["result"]["diff"].as_str().unwrap().to_owned()
        }
    };
    assert!(diff(Some("a.txt"), false).await.contains("+two"));
    assert!(diff(Some("new/c.txt"), false).await.contains("+deep"));
    assert!(diff(None, true).await.is_empty());
    let (status, _) = run("diff", json!({"path": "../outside"})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // Staged, taken back, thrown away, committed.
    let (_, staged) = run("stage", json!({"paths": ["a.txt"]})).await;
    assert_eq!(letters(&staged, "a.txt").as_deref(), Some("M."));
    assert!(diff(None, true).await.contains("+two"));
    let (_, unstaged) = run("unstage", json!({"paths": ["a.txt"]})).await;
    assert_eq!(letters(&unstaged, "a.txt").as_deref(), Some(".M"));
    let (_, discarded) = run("discard", json!({"paths": ["b.txt", "new/c.txt"]})).await;
    assert_eq!(discarded["result"]["changes"].as_array().unwrap().len(), 1);
    assert!(!repo.join("b.txt").exists());
    let (status, _) = run("stage", json!({"paths": ["../escape"]})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = run("commit", json!({"message": "  "})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    run("stage", json!({"paths": ["a.txt"]})).await;
    let (status, committed) = run("commit", json!({"message": "second"})).await;
    assert_eq!(status, StatusCode::OK, "{committed}");
    assert_eq!(committed["result"]["commit"].as_str().unwrap().len(), 40);
    let (_, clean) = run("status", json!({})).await;
    assert!(clean["result"]["changes"].as_array().unwrap().is_empty());
    let (_, counted) = run("count", json!({})).await;
    assert_eq!(counted["result"]["count"], 0);
    // A change to a tracked file thrown away: the file as it was committed.
    std::fs::write(repo.join("a.txt"), "changed\n").unwrap();
    run("discard", json!({"paths": ["a.txt"]})).await;
    assert_eq!(
        std::fs::read_to_string(repo.join("a.txt")).unwrap(),
        "one\ntwo\n"
    );
    // Pushed: the branch gets its upstream on origin, and nothing is ahead.
    let (status, pushed) = run("push", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{pushed}");
    assert_eq!(pushed["result"]["upstream"], "origin/main");
    assert_eq!(pushed["result"]["ahead"], 0);
    // A folder git does not know: no changes to count, and a status that says so.
    let plain = dir.path().join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    let other = store
        .hire_chat_session(
            &owner,
            zerolux::model::HireChatSession {
                name: "Writer".into(),
                actor_id: None,
                harness: zerolux::harness::Harness::Pi,
                native_session_id: uuid::Uuid::new_v4().to_string(),
                title: "Writer".into(),
                workspace: plain.to_string_lossy().into_owned(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap()
        .session
        .id;
    let (status, counted) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.git/count",
            Some(json!({"session_id": other})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{counted}");
    assert_eq!(counted["result"]["count"], 0);
    let (status, unknown) = kernel
        .call(
            Method::POST,
            "/ext/zerolux.git/status",
            Some(json!({"session_id": other})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{unknown}");
    assert_eq!(unknown["result"]["repo"], false);
    assert!(unknown["result"]["changes"].as_array().unwrap().is_empty());
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

/// A package as signed, one of its files then changed: the same files, the same signature.
fn changed_after_signing(package: &[u8], path: &str, content: &[u8]) -> Vec<u8> {
    use std::io::Read;
    let mut changed = tar::Builder::new(flate2::write::GzEncoder::new(
        Vec::new(),
        flate2::Compression::default(),
    ));
    let mut original = tar::Archive::new(flate2::read::GzDecoder::new(package));
    for entry in original.entries().unwrap() {
        let mut entry = entry.unwrap();
        let name = entry.path().unwrap().into_owned();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if name == std::path::Path::new(path) {
            bytes = content.to_vec();
        }
        let mut header = tar::Header::new_gnu();
        header.set_size(bytes.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        changed.append_data(&mut header, &name, &bytes[..]).unwrap();
    }
    changed.into_inner().unwrap().finish().unwrap()
}

/// Content is files only, made for the extension that opens it: installed from an index only as
/// its publisher signed it and while that extension is enabled, read by it, and served to
/// people's clients under a key, with nothing to reach but its own files.
#[tokio::test(flavor = "multi_thread")]
async fn content_is_installed_for_the_extension_that_opens_it_and_served_without_network() {
    use zerolux::extensions::package;
    for program in ["livekit-server", "bun"] {
        if std::process::Command::new(program)
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("{program} not installed: skipped");
            return;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    // A publisher's content for Shelf: its manifest, its files in `content/`, its preview.
    let folder = dir.path().join("dune");
    std::fs::create_dir_all(folder.join("content")).unwrap();
    std::fs::write(
        folder.join("zerolux-extension.toml"),
        "[extension]\nid = \"acme.dune\"\nname = \"Dune\"\nversion = \"1.0.0\"\npublisher = \"acme\"\nlicense = \"MIT\"\nicon = \"preview.png\"\n\n[dependencies]\n\"zerolux.shelf\" = \">=0.1\"\n\n[content]\nfor = \"zerolux.shelf\"\n",
    )
    .unwrap();
    std::fs::write(folder.join("content/item.json"), r#"{"kind":"meerkat"}"#).unwrap();
    std::fs::write(folder.join("content/item.js"), "registerItem({});").unwrap();
    // A folder of the name pages use, which no key to its content opens.
    std::fs::create_dir_all(folder.join("ui")).unwrap();
    std::fs::write(folder.join("ui/page.html"), "<p>page</p>").unwrap();
    let mut preview = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    preview.extend(256u32.to_be_bytes());
    preview.extend(256u32.to_be_bytes());
    preview.extend([8, 6, 0, 0, 0]);
    std::fs::write(folder.join("preview.png"), &preview).unwrap();
    let key = package::Key::new("acme").unwrap();
    let site = dir.path().join("site");
    let packed = package::pack(&folder, &key, &site.join("packages")).unwrap();
    let digest = package::sha256(&std::fs::read(&packed).unwrap());
    let card_file = package::card_beside(&folder, &site.join("cards")).unwrap();
    let mut card: Value = serde_json::from_slice(&std::fs::read(&card_file).unwrap()).unwrap();
    card["icon"]["url"] = json!("cards/acme.dune-1.0.0.card/preview.png");
    // The same package, one of its files changed after it was signed.
    let tampered = changed_after_signing(
        &std::fs::read(&packed).unwrap(),
        "content/item.js",
        b"fetch('https://example.test/')",
    );
    std::fs::write(site.join("packages/tampered.zlx"), &tampered).unwrap();
    let tampered_digest = package::sha256(&tampered);
    // Content for another extension, and an extension that runs a process.
    let others = [
        (
            "card",
            "[dependencies]\n\"zerolux.board\" = \">=0.1\"\n\n[content]\nfor = \"zerolux.board\"\n",
        ),
        (
            "tool",
            "[process]\ncommand = [\"bun\", \"run\", \"main.ts\"]\n",
        ),
    ];
    let mut listings = Vec::new();
    for (name, part) in others {
        let other = dir.path().join(name);
        std::fs::create_dir_all(other.join("content")).unwrap();
        std::fs::write(
            other.join("zerolux-extension.toml"),
            format!("[extension]\nid = \"acme.{name}\"\nname = \"{name}\"\nversion = \"1.0.0\"\npublisher = \"acme\"\n\n{part}"),
        )
        .unwrap();
        std::fs::write(other.join("content/item.json"), "{}").unwrap();
        std::fs::write(other.join("main.ts"), "").unwrap();
        let packed = package::pack(&other, &key, &site.join("packages")).unwrap();
        let sha256 = package::sha256(&std::fs::read(&packed).unwrap());
        let (parts, content) = if name == "card" {
            (json!(["content"]), json!({"for": "zerolux.board"}))
        } else {
            (json!(["process"]), Value::Null)
        };
        listings.push(json!({"id": format!("acme.{name}"), "name": name, "publisher": "acme",
            "versions": [{"version": "1.0.0", "parts": parts, "content": content,
                "packages": {"any": {"url": format!("packages/acme.{name}-1.0.0.zlx"), "sha256": sha256}}}]}));
    }
    // The index lists it as content for `opener`, from `path`.
    let index_file = site.join("index.json");
    let index = reqwest::Url::from_file_path(&index_file)
        .unwrap()
        .to_string();
    let list = |path: &str, sha256: &str, opener: &str| {
        let mut extensions = vec![
            json!({"id": "acme.dune", "name": "Dune", "publisher": "acme",
            "versions": [{"version": "1.0.0", "parts": ["content"],
                "content": {"for": opener}, "card": card,
                "packages": {"any": {"url": path, "sha256": sha256}}}]}),
        ];
        extensions.extend(listings.iter().cloned());
        std::fs::write(
            &index_file,
            json!({"name": "Test", "publishers": {"acme": {"key": key.public}},
                "extensions": extensions})
            .to_string(),
        )
        .unwrap();
    };
    list("packages/acme.dune-1.0.0.zlx", &digest, "zerolux.shelf");
    let (kernel, runtime, livekit, server, database) = kernel_for(dir.path()).await;
    database
        .instance()
        .await
        .add_marketplace(&index, "Test")
        .await
        .unwrap();
    let installed = |id: &'static str| {
        let kernel = &kernel;
        async move {
            let (_, listed) = kernel.call(Method::GET, "/extensions", None).await;
            listed["extensions"]
                .as_array()
                .unwrap()
                .iter()
                .find(|extension| extension["id"] == id)
                .cloned()
        }
    };
    let install = |opener: bool| {
        let (kernel, index) = (&kernel, index.clone());
        async move {
            if opener {
                kernel
                    .call(
                        Method::POST,
                        "/ext/zerolux.shelf/install",
                        Some(json!({"index": index, "id": "acme.dune"})),
                    )
                    .await
            } else {
                kernel
                    .call(
                        Method::POST,
                        "/extensions/marketplace/install",
                        Some(json!({"index": index, "id": "acme.dune"})),
                    )
                    .await
            }
        }
    };

    // Without the extension that opens it, it is refused, and nothing of it stays.
    let (status, refused) = install(false).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    assert!(installed("acme.dune").await.is_none());
    let (status, body) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": fixture("shelf")})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // A file that is not as its publisher signed it: refused, by the owner or by the opener.
    list("packages/tampered.zlx", &tampered_digest, "zerolux.shelf");
    for opener in [false, true] {
        let (status, refused) = install(opener).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
        assert!(installed("acme.dune").await.is_none());
    }

    // An index that says it is content for another extension: not the package it lists, and
    // not content the opener may install.
    list("packages/acme.dune-1.0.0.zlx", &digest, "zerolux.other");
    for opener in [false, true] {
        let (status, refused) = install(opener).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
        assert!(installed("acme.dune").await.is_none());
    }
    let (_, offers) = kernel
        .call(Method::POST, "/ext/zerolux.shelf/offers", Some(json!({})))
        .await;
    assert_eq!(offers["result"]["offers"], json!([]), "{offers}");

    // As signed, for it: the opener sees it offered, with its preview, and installs it.
    list("packages/acme.dune-1.0.0.zlx", &digest, "zerolux.shelf");
    let (status, offers) = kernel
        .call(Method::POST, "/ext/zerolux.shelf/offers", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK, "{offers}");
    let offer = &offers["result"]["offers"][0];
    assert_eq!(offer["id"], "acme.dune", "{offers}");
    assert_eq!(offer["publisher"], "acme");
    assert!(offer["installed"].is_null());
    let shown = kernel
        .client
        .get(format!(
            "{}{}",
            kernel.url,
            offer["card"]["icon"]["url"].as_str().unwrap()
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(shown.status(), StatusCode::OK);
    assert_eq!(shown.bytes().await.unwrap().to_vec(), preview);
    let (status, done) = install(true).await;
    assert_eq!(status, StatusCode::OK, "{done}");
    assert_eq!(
        done["result"],
        json!({"id": "acme.dune", "version": "1.0.0"})
    );
    let dune = installed("acme.dune").await.unwrap();
    assert_eq!(dune["enabled"], true, "{dune}");
    assert_eq!(dune["parts"], json!(["content"]));

    // It installs content for itself only: not another's, nor an extension that runs.
    for other in ["acme.card", "acme.tool"] {
        let (status, refused) = kernel
            .call(
                Method::POST,
                "/ext/zerolux.shelf/install",
                Some(json!({"index": index, "id": other})),
            )
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{other}: {refused}");
        assert!(installed(other).await.is_none(), "{other}");
    }
    let (status, body) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": fixture("board")})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = kernel
        .call(
            Method::POST,
            "/extensions/marketplace/install",
            Some(json!({"index": index, "id": "acme.card"})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // The opener reads its own content's files where the kernel keeps them, and its card.
    let (status, shelf) = kernel
        .call(Method::POST, "/ext/zerolux.shelf/list", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::OK, "{shelf}");
    assert_eq!(
        shelf["result"]["content"].as_array().unwrap().len(),
        1,
        "{shelf}"
    );
    let item = &shelf["result"]["content"][0];
    assert_eq!(item["id"], "acme.dune", "{shelf}");
    assert_eq!(item["license"], "MIT");
    assert_eq!(item["says"], json!({"kind": "meerkat"}));
    assert!(item["card"]["icon"]["url"].is_string(), "{shelf}");

    // People's clients read its files under a key, with nothing to reach but those files.
    let store = database.open().await;
    let owner = store.chat_identity(None).await.unwrap();
    let issued = store
        .hire_chat_session(
            &owner,
            zerolux::model::HireChatSession {
                name: "Builder".into(),
                actor_id: None,
                harness: zerolux::harness::Harness::Pi,
                native_session_id: uuid::Uuid::new_v4().to_string(),
                title: "Builder".into(),
                workspace: dir.path().to_string_lossy().into_owned(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap();
    let as_agent = kernel
        .client
        .post(format!("{}/api/extensions/acme.dune/content", kernel.url))
        .bearer_auth(&issued.token)
        .send()
        .await
        .unwrap();
    assert_eq!(as_agent.status(), StatusCode::FORBIDDEN);
    let (status, _) = kernel
        .call(Method::POST, "/extensions/zerolux.shelf/content", None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "the opener is no content");
    let (status, opened) = kernel
        .call(Method::POST, "/extensions/acme.dune/content", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{opened}");
    let address = opened["url"].as_str().unwrap().to_owned();
    let get = |path: String| {
        let client = kernel.client.clone();
        let url = format!("{}{path}", kernel.url);
        async move { client.get(url).send().await.unwrap() }
    };
    let script = get(format!("{address}item.js")).await;
    assert_eq!(script.status(), StatusCode::OK);
    assert_eq!(
        script.headers()["content-type"],
        "text/javascript; charset=utf-8"
    );
    assert_eq!(
        script.headers()["content-security-policy"],
        format!(
            "sandbox allow-scripts; default-src 'none'; script-src {url}{address}; img-src {url}{address} data: blob:; style-src 'unsafe-inline'; webrtc 'block'",
            url = kernel.url
        )
        .as_str()
    );
    assert_eq!(script.headers()["x-content-type-options"], "nosniff");
    assert_eq!(script.text().await.unwrap(), "registerItem({});");
    let data = get(format!("{address}item.json")).await;
    assert_eq!(data.headers()["content-type"], "application/json");
    for wrong in [
        format!("{address}../zerolux-extension.toml"),
        format!("{address}%2e%2e/zerolux-extension.toml"),
        format!("{address}../preview.png"),
        format!("{address}missing.js"),
        "/api/extension-content/nokey/item.js".to_owned(),
    ] {
        assert_ne!(get(wrong.clone()).await.status(), StatusCode::OK, "{wrong}");
    }
    // A key to an extension's page is no key to content, nor the other way round.
    let (_, page) = kernel
        .call(
            Method::POST,
            "/extensions/zerolux.shelf/ui",
            Some(json!({"entry": "ui/index.html"})),
        )
        .await;
    let page = page["url"].as_str().unwrap().to_owned();
    assert_eq!(get(page.clone()).await.status(), StatusCode::OK);
    let page_key = page.split('/').nth(3).unwrap();
    let content_key = address.split('/').nth(3).unwrap();
    for crossed in [
        format!("/api/extension-content/{page_key}/index.html"),
        format!("/api/extension-ui/{content_key}/page.html"),
    ] {
        assert_eq!(
            get(crossed.clone()).await.status(),
            StatusCode::NOT_FOUND,
            "{crossed}"
        );
    }

    // Disabled, it is served no more, under the key already given or a new one, and the
    // opener no longer has it; enabled again, it is.
    let (status, _) = kernel
        .call(Method::POST, "/extensions/acme.dune/disable", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        get(format!("{address}item.js")).await.status(),
        StatusCode::NOT_FOUND
    );
    let (status, _) = kernel
        .call(Method::POST, "/extensions/acme.dune/content", None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, shelf) = kernel
        .call(Method::POST, "/ext/zerolux.shelf/list", Some(json!({})))
        .await;
    assert_eq!(shelf["result"]["content"], json!([]), "{shelf}");
    let (status, _) = kernel
        .call(Method::POST, "/extensions/acme.dune/enable", None)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        get(format!("{address}item.js")).await.status(),
        StatusCode::OK
    );
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_task_made_of_a_message_keeps_it_for_those_who_read_it() {
    use zerolux::{extensions::Caller, harness::Harness, model::*};
    if std::process::Command::new("livekit-server")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("livekit-server not installed: skipped");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let folder = official_module(
        dir.path(),
        "projects",
        "zerolux-projects",
        "zerolux_projects",
    );
    let (kernel, runtime, livekit, server, database) = kernel_for(dir.path()).await;
    let (status, installed) = kernel
        .call(
            Method::POST,
            "/extensions/folder",
            Some(json!({"folder": folder})),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{installed}");
    let store = database.open().await;
    let owner = store.chat_identity(None).await.unwrap();
    let me = Caller::of(&owner);
    let run = |caller: &Caller, action: &'static str, input: Value| {
        runtime
            .extensions
            .run(caller.clone(), "zerolux.projects", action, input)
    };
    let project = run(
        &me,
        "create_project",
        json!({"name": "ZeroLux", "key": "ZL"}),
    )
    .await
    .unwrap()["id"]
        .clone();
    // An agent's session, with its record, and a chat of the owner's with the agent.
    let record = dir.path().join("pi-session.jsonl");
    let lines = [
        json!({"type":"message","timestamp":"2026-12-13T09:00:00.000Z",
            "message":{"role":"user","content":"Plan the release"}}),
        json!({"type":"message","timestamp":"2026-12-13T09:01:00.000Z",
            "message":{"role":"assistant","content":[{"type":"text","text":"The release is planned for Friday"}]}}),
    ];
    let first = format!("{}\n", lines[0]);
    std::fs::write(&record, format!("{first}{}\n", lines[1])).unwrap();
    let hired = store
        .hire_chat_session(
            &owner,
            HireChatSession {
                name: "aspen".into(),
                actor_id: None,
                harness: Harness::Pi,
                native_session_id: uuid::Uuid::new_v4().to_string(),
                title: "Release".into(),
                workspace: dir.path().to_string_lossy().into_owned(),
                native_locator: json!({"session_file": record}),
                resume: false,
            },
        )
        .await
        .unwrap();
    let aspen = hired.actor.clone().unwrap().id;
    let chat = store
        .create_conversation(
            &owner,
            CreateConversation {
                kind: "dm".into(),
                title: "Plans".into(),
                members: vec![ConversationMemberInput {
                    actor_id: aspen.clone(),
                    session_id: Some(hired.session.id.clone()),
                }],
            },
        )
        .await
        .unwrap();
    let said = "Ship the beta on Friday\nwith the release notes";
    let message = store
        .send_chat_message(
            &owner,
            &chat.id,
            SendChatMessage {
                id: uuid::Uuid::new_v4().to_string(),
                text: said.into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap()
        .message;
    let origin = json!({"conversation_id": chat.id, "message_id": message.id});
    // What the task would come from, as its maker reads it.
    let read = run(&me, "message", origin.clone()).await.unwrap();
    assert_eq!(read["message"]["text"], said, "{read}");
    assert_eq!(
        read["message"]["author_id"],
        owner.actor_id.clone().unwrap()
    );
    // Made of it, the task keeps where it came from.
    let task = run(
        &me,
        "create_task",
        json!({"project_id": project, "title": "Ship the beta", "origin": origin}),
    )
    .await
    .unwrap()["id"]
        .clone();
    let shown = run(&me, "task", json!({"id": task})).await.unwrap();
    assert_eq!(shown["origin"]["conversation_id"], chat.id, "{shown}");
    assert_eq!(shown["origin"]["text"], said);
    // Someone not in the chat sees the task, and nothing of the chat through it.
    let (_, token) = store.create_invite(&owner).await.unwrap();
    let ada = store.join(&token, "subject-a", "Ada").await.unwrap();
    let ada = Caller::of(&ChatIdentity::person(&ada.id));
    let theirs = run(&ada, "task", json!({"id": task})).await.unwrap();
    assert_eq!(theirs["title"], "Ship the beta");
    assert!(theirs.get("origin").is_none(), "{theirs}");
    assert!(run(&ada, "message", origin.clone()).await.is_err());
    // Nor makes a task of a message of a chat they do not read.
    assert!(
        run(
            &ada,
            "create_task",
            json!({"project_id": project, "title": "Theirs", "origin": origin}),
        )
        .await
        .is_err()
    );
    // An extension on its own, as on a trigger, reads no message at all.
    let nobody = Caller {
        by: Some("trigger:schedule:* * * * *".into()),
        ..Caller::default()
    };
    assert!(run(&nobody, "message", origin).await.is_err());
    // A session's message, by its place in the session's record: its agent's words.
    let place = json!({"session_id": hired.session.id, "at": first.len()});
    let read = run(&me, "message", place.clone()).await.unwrap();
    assert_eq!(
        read["message"]["text"], "The release is planned for Friday",
        "{read}"
    );
    assert_eq!(read["message"]["author_id"], aspen);
    let task = run(
        &me,
        "create_task",
        json!({"project_id": project, "title": "Release", "origin": place}),
    )
    .await
    .unwrap()["id"]
        .clone();
    let shown = run(&me, "task", json!({"id": task})).await.unwrap();
    assert_eq!(shown["origin"]["title"], "Release", "{shown}");
    // The session is the owner's own: not Ada's to read, nor through the task.
    let theirs = run(&ada, "task", json!({"id": task})).await.unwrap();
    assert!(theirs.get("origin").is_none(), "{theirs}");
    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}
