//! One test, its own process: it has a home folder of its own, where new extensions and their
//! publisher's key go. A person makes an extension that already runs, or has one made in a
//! folder of its own, and shares it from this computer.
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

#[allow(clippy::disallowed_methods)]
fn installed(program: &str) -> bool {
    std::process::Command::new(program)
        .arg("--version")
        .output()
        .is_ok()
}

#[tokio::test(flavor = "multi_thread")]
async fn an_extension_is_made_run_and_shared_from_this_computer() {
    if !installed("livekit-server") || !installed("bun") {
        eprintln!("livekit-server or bun not installed: skipped");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let home = dunce::canonicalize(dir.path()).unwrap().join("home");
    std::fs::create_dir_all(&home).unwrap();
    // SAFETY: this test binary holds one test; nothing else reads the variables concurrently.
    unsafe {
        std::env::set_var("HOME", &home);
        std::env::set_var("USERPROFILE", &home);
    }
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
    let app = api::router_with_runtime(store, dir.path().join("web"), runtime.clone());
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let client = Client::builder().no_proxy().build().unwrap();
    let call = |method: Method, path: &str, body: Option<Value>| {
        let mut request = client.request(method, format!("{url}/api{path}"));
        if let Some(body) = body {
            request = request.json(&body);
        }
        async move {
            let response = request.send().await.unwrap();
            let status = response.status();
            let body: Value = response.json().await.unwrap_or(Value::Null);
            (status, body)
        }
    };

    // Written in each language with all it can begin with, it runs at once.
    let languages: Vec<&str> = [("bun", "typescript"), ("uv", "python")]
        .into_iter()
        .filter(|(program, _)| installed(program))
        .map(|(_, language)| language)
        .collect();
    for language in &languages {
        let id = format!("ada.{language}");
        let (status, made) = call(
            Method::POST,
            "/extensions/new",
            Some(json!({"id": id, "name": "Customers", "language": language,
                "brings": ["page", "home", "session", "message", "tools"]})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{made}");
        let extension = &made["extension"];
        assert_eq!(extension["enabled"], true, "{made}");
        assert_eq!(extension["dev"], true);
        // A fresh creation with the same id must leave even a different target untouched.
        let other = home.join("duplicate");
        std::fs::create_dir_all(&other).unwrap();
        let (status, duplicate) = call(
            Method::POST,
            "/extensions/new",
            Some(json!({"id": id, "name": "Second", "folder": other})),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert!(duplicate["error"].as_str().unwrap().contains(&id));
        assert_eq!(other.read_dir().unwrap().count(), 0);
        // In a folder of its own among its person's.
        assert_eq!(
            extension["source"].as_str().unwrap(),
            home.join("extensions").join(language).to_string_lossy()
        );
        let mut spaces: Vec<_> = extension["contributes"]["ui"]
            .as_array()
            .unwrap()
            .iter()
            .map(|piece| piece["space"].as_str().unwrap().to_owned())
            .collect();
        spaces.sort();
        assert_eq!(spaces, ["home", "message", "page", "session"]);
        let (status, shown) =
            call(Method::POST, &format!("/ext/{id}/widget"), Some(json!({}))).await;
        assert_eq!(status, StatusCode::OK, "{shown}");
        assert_eq!(shown["result"]["type"], "stack");
        let (_, said) = call(
            Method::POST,
            &format!("/ext/{id}/hello"),
            Some(json!({"name": "Ada"})),
        )
        .await;
        assert_eq!(said["result"]["text"], "Hello, Ada", "{said}");
    }

    // For an agent, a folder to make one in, another each time; nothing is installed yet.
    let mut folders = vec![];
    let draft = || call(Method::POST, "/extensions/draft", Some(json!({})));
    let (a, b) = tokio::join!(draft(), draft());
    for (status, draft) in [a, b] {
        assert_eq!(status, StatusCode::OK, "{draft}");
        let folder = std::path::PathBuf::from(draft["folder"].as_str().unwrap());
        assert!(folder.join("zerolux-extension.toml").is_file());
        assert!(folder.join("AGENTS.md").is_file());
        folders.push(folder);
    }
    assert_ne!(folders[0], folders[1]);
    let (_, listed) = call(Method::GET, "/extensions", None).await;
    assert_eq!(
        listed["extensions"].as_array().unwrap().len(),
        languages.len()
    );

    // Shared from this computer, its marketplaces offer it, signed.
    let (status, shares) = call(Method::GET, "/extensions/shares", None).await;
    assert_eq!(status, StatusCode::OK, "{shares}");
    let place = shares["places"][0]["index"].as_str().unwrap().to_owned();
    assert_eq!(shares["places"][0]["computer"], true);
    let id = "ada.typescript";
    let (status, shared) = call(
        Method::POST,
        &format!("/extensions/{id}/share"),
        Some(json!({"index": place})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{shared}");
    let (_, offers) = call(Method::GET, "/extensions/marketplace", None).await;
    let offer = offers["offers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|offer| offer["id"] == id)
        .unwrap_or_else(|| panic!("not offered: {offers}"));
    assert_eq!(offer["index"], place.as_str());
    assert_eq!(offer["version"], shared["version"]);
    // Only where this computer may write.
    let (status, _) = call(
        Method::POST,
        &format!("/extensions/{id}/share"),
        Some(json!({"index": "https://extensions.example.test/index.json"})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    runtime.shutdown().await.unwrap();
    server.abort();
    livekit.shutdown().await.unwrap();
}
