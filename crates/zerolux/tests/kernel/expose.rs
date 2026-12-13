//! An exposed address serves the app and the owner API without sign-in; Host/Origin checks apply.
use std::net::SocketAddr;

use axum::{extract::ConnectInfo, http::StatusCode, middleware};
use reqwest::{Client, RequestBuilder};
use serde_json::{Value, json};
use zerolux::{
    api::{self, Exposed},
    harness::Harness,
    model::{HireChatSession, SetOwnerName},
};

use crate::db;

const EXPOSED: &str = "192.0.2.7:4310";

struct Kernel {
    _database: db::TestDatabase,
    _dir: tempfile::TempDir,
    store: zerolux::store::Store,
    exposed: std::sync::Arc<Exposed>,
    client: Client,
    /// Both servers bind loopback; connection metadata simulates a separate device.
    remote: String,
    local: String,
    servers: Vec<tokio::task::JoinHandle<()>>,
}

impl Drop for Kernel {
    fn drop(&mut self) {
        for server in &self.servers {
            server.abort();
        }
    }
}

impl Kernel {
    async fn start() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let database = db::TestDatabase::new(dir.path().join("test.db")).await;
        let store = database.open().await;
        store
            .set_owner_name(SetOwnerName {
                name: "Test owner".into(),
            })
            .await
            .unwrap();
        std::fs::create_dir_all(dir.path().join("web")).unwrap();
        std::fs::write(dir.path().join("web/index.html"), "<main>app</main>").unwrap();
        let exposed = Exposed::new(EXPOSED.parse().unwrap());
        let mut urls = Vec::new();
        let mut servers = Vec::new();
        for peer in ["192.0.2.20:50000", "127.0.0.1:50000"] {
            let peer: SocketAddr = peer.parse().unwrap();
            let router = api::router_exposed(
                store.clone(),
                dir.path().join("web"),
                None,
                Some(exposed.clone()),
            )
            .layer(middleware::from_fn(
                move |mut request: axum::extract::Request, next: middleware::Next| async move {
                    request.extensions_mut().insert(ConnectInfo(peer));
                    next.run(request).await
                },
            ));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            urls.push(format!("http://{}", listener.local_addr().unwrap()));
            servers.push(tokio::spawn(async move {
                axum::serve(listener, router).await.unwrap()
            }));
        }
        Self {
            _database: database,
            _dir: dir,
            store,
            exposed,
            client: Client::builder().no_proxy().build().unwrap(),
            local: urls.pop().unwrap(),
            remote: urls.pop().unwrap(),
            servers,
        }
    }

    fn remote(&self, request: impl FnOnce(&Client, &str) -> RequestBuilder) -> RequestBuilder {
        request(&self.client, &self.remote).header("host", EXPOSED)
    }
}

#[tokio::test]
async fn another_device_gets_the_app_and_acts_as_the_owner_without_a_code() {
    let kernel = Kernel::start().await;
    let page = kernel
        .remote(|client, url| client.get(format!("{url}/team")))
        .send()
        .await
        .unwrap();
    assert_eq!(page.status(), StatusCode::OK);
    assert_eq!(page.text().await.unwrap(), "<main>app</main>");
    for path in ["/api/health", "/api/workspace", "/api/conversations"] {
        let response = kernel
            .remote(|client, url| client.get(format!("{url}{path}")))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert!(!response.headers().contains_key("set-cookie"));
    }
    let renamed = kernel
        .remote(|client, url| client.post(format!("{url}/api/onboarding/owner")))
        .header("origin", format!("http://{EXPOSED}"))
        .json(&json!({"name": "Renamed owner"}))
        .send()
        .await
        .unwrap();
    assert_eq!(renamed.status(), StatusCode::OK);
    assert_eq!(
        renamed.json::<Value>().await.unwrap()["name"],
        "Renamed owner"
    );
}

#[tokio::test]
async fn the_addresses_and_the_name_served_follow_this_computer_as_they_change() {
    let kernel = Kernel::start().await;
    let reach = |host: &'static str| {
        let request = kernel
            .client
            .get(format!("{}/api/health", kernel.remote))
            .header("host", host);
        async move { request.send().await.unwrap().status() }
    };
    assert_eq!(reach(EXPOSED).await, StatusCode::OK);
    // Another network: the address it had is not this kernel's anymore, the new ones are,
    // IPv6 as well.
    kernel
        .exposed
        .serve(["192.0.2.99", "2001:db8::7"].map(|ip| ip.parse::<std::net::IpAddr>().unwrap()));
    assert_eq!(reach(EXPOSED).await, StatusCode::FORBIDDEN);
    assert_eq!(reach("192.0.2.99:4310").await, StatusCode::OK);
    assert_eq!(reach("[2001:db8::7]:4310").await, StatusCode::OK);
    assert_eq!(reach("192.0.2.99:4311").await, StatusCode::FORBIDDEN);
    // By its name, once it answers to one there; never by another's.
    assert_eq!(reach("studio.local:4310").await, StatusCode::FORBIDDEN);
    kernel.exposed.answer_to(Some("Studio.local".into()));
    assert_eq!(reach("studio.local:4310").await, StatusCode::OK);
    assert_eq!(reach("STUDIO.local:4310").await, StatusCode::OK);
    assert_eq!(reach("other.local:4310").await, StatusCode::FORBIDDEN);
    // This computer itself reaches its kernel by the same name, which its system resolves
    // to itself; never by a name that is not its own.
    let own = |host: &'static str| {
        let request = kernel
            .client
            .get(format!("{}/api/health", kernel.local))
            .header("host", host);
        async move { request.send().await.unwrap().status() }
    };
    assert_eq!(own("studio.local:4310").await, StatusCode::OK);
    assert_eq!(own("other.local:4310").await, StatusCode::FORBIDDEN);
    // Network access off: nothing of the network is this kernel's, its name included.
    kernel.exposed.serve([]);
    assert_eq!(reach("192.0.2.99:4310").await, StatusCode::FORBIDDEN);
    assert_eq!(reach("studio.local:4310").await, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn unknown_api_endpoints_return_json_404_on_both_interfaces() {
    let kernel = Kernel::start().await;
    for (base, host) in [(&kernel.local, None), (&kernel.remote, Some(EXPOSED))] {
        for (method, path) in [
            (reqwest::Method::POST, "/api/unknown"),
            (reqwest::Method::GET, "/api/unknown"),
        ] {
            let mut request = kernel.client.request(method, format!("{base}{path}"));
            if let Some(host) = host {
                request = request.header("host", host);
            }
            let response = request.json(&json!({})).send().await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
            assert!(!response.headers().contains_key("set-cookie"));
            assert!(response.json::<Value>().await.unwrap()["error"].is_string());
        }
    }
}

#[tokio::test]
async fn another_host_and_another_origin_are_refused() {
    let kernel = Kernel::start().await;
    let other_host = kernel
        .client
        .get(format!("{}/api/health", kernel.remote))
        .send()
        .await
        .unwrap();
    assert_eq!(other_host.status(), StatusCode::FORBIDDEN);
    for origin in ["http://192.0.2.66:4310", "http://example.test", "null"] {
        let response = kernel
            .remote(|client, url| client.get(format!("{url}/api/workspace")))
            .header("origin", origin)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{origin}");
    }
    // A person's signed session token is for the sign-in layer, which here, without an
    // authentication service, knows nobody.
    let person = kernel
        .remote(|client, url| client.get(format!("{url}/api/chat/inbox")))
        .bearer_auth("session.signature")
        .send()
        .await
        .unwrap();
    assert_eq!(person.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn an_agent_on_another_device_connects_with_its_token() {
    let kernel = Kernel::start().await;
    let owner = kernel.store.chat_identity(None).await.unwrap();
    let issued = kernel
        .store
        .hire_chat_session(
            &owner,
            HireChatSession {
                name: "Aspen".into(),
                actor_id: None,
                harness: Harness::Codex,
                native_session_id: uuid::Uuid::new_v4().to_string(),
                title: "Aspen session".into(),
                workspace: kernel._dir.path().to_string_lossy().into_owned(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap();
    let inbox = kernel
        .remote(|client, url| client.get(format!("{url}/api/chat/inbox")))
        .bearer_auth(&issued.token)
        .send()
        .await
        .unwrap();
    assert_eq!(inbox.status(), StatusCode::OK);
    assert_eq!(
        inbox.json::<Value>().await.unwrap()["session"]["id"],
        issued.session.id
    );
}

#[tokio::test]
async fn loopback_still_checks_host_origin_and_never_turns_an_invalid_bearer_into_owner() {
    let kernel = Kernel::start().await;
    let url = format!("{}/api/workspace", kernel.local);
    assert_eq!(
        kernel.client.get(&url).send().await.unwrap().status(),
        StatusCode::OK
    );
    for (header, value) in [("host", "example.test"), ("origin", "http://example.test")] {
        assert_eq!(
            kernel
                .client
                .get(&url)
                .header(header, value)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN
        );
    }
    let invalid_agent = kernel
        .client
        .get(&url)
        .bearer_auth("not-a-real-agent-token")
        .header("cookie", "session=ignored")
        .send()
        .await
        .unwrap();
    assert_eq!(invalid_agent.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn an_exposed_kernel_refuses_a_request_of_unknown_origin() {
    let dir = tempfile::tempdir().unwrap();
    let database = db::TestDatabase::new(dir.path().join("test.db")).await;
    let router = api::router_exposed(
        database.open().await,
        dir.path().join("web"),
        None,
        Some(Exposed::new(EXPOSED.parse().unwrap())),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let response = Client::builder()
        .no_proxy()
        .build()
        .unwrap()
        .get(format!("{url}/api/health"))
        .send()
        .await
        .unwrap();
    server.abort();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}
