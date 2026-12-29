#![cfg(unix)]
//! One test, its own process: it points CODEX_HOME at an empty folder, so that no Codex of
//! the computer is asked. The installed Claude Code tells its account's plan by itself, and a
//! running session of it in its place.
use serde_json::json;

#[allow(dead_code, unused_imports)]
#[path = "support/claude_owned.rs"]
mod claude_owned;
use claude_owned::*;

#[tokio::test(flavor = "multi_thread")]
async fn the_plan_is_read_from_claude_code_with_or_without_a_session_running() {
    let fixture = Fixture::new();
    // SAFETY: this test binary holds one test; nothing else reads the variable concurrently.
    unsafe { std::env::set_var("CODEX_HOME", fixture.dir.path().join("codex")) };
    let kernel = Kernel::start(&fixture, 0).await;
    let home = fixture.dir.path().join("home");
    let reads = || {
        std::fs::read_to_string(home.join("usage-reads"))
            .unwrap_or_default()
            .lines()
            .count()
    };
    let plan = |plans: &serde_json::Value| {
        plans["subscriptions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|plan| plan["provider"] == "claude")
            .cloned()
            .unwrap_or_else(|| panic!("no Claude plan in {plans}"))
    };
    // No session runs: the installed Claude Code is asked itself. Its usage keeps the plan's
    // id; the name it gives people comes with its account.
    let name = format!("N{}", uuid::Uuid::new_v4().simple());
    std::fs::write(home.join("plan-week"), "26").unwrap();
    std::fs::write(home.join("plan-name"), format!("Claude {name}")).unwrap();
    let alone = plan(&kernel.api("/subscriptions?refresh=true", None).await);
    assert_eq!(alone["id"], "claude:fixture@example.com");
    assert_eq!(alone["plan"], "max");
    assert_eq!(alone["plan_name"], name.as_str());
    assert_eq!(alone["limits"][0]["kind"], "weekly_all");
    assert_eq!(alone["limits"][0]["percent"], 26.0);
    assert_eq!(alone["error"], serde_json::Value::Null);
    assert_eq!(reads(), 1);
    // What used it is gone through only as one looks closer, and not again a moment later.
    let closer = "/subscriptions/claude:fixture@example.com/details";
    let details = kernel.api(closer, None).await;
    assert_eq!(
        details["drivers"]["week"]["habits"][0]["id"],
        "long_context"
    );
    let used: Vec<_> = details["drivers"]["week"]["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| (item["kind"].as_str().unwrap(), item["percent"].as_f64()))
        .collect();
    assert_eq!(
        used,
        [
            ("skill", Some(20.0)),
            ("agent", Some(12.0)),
            ("mcp_server", Some(3.0))
        ]
    );
    assert_eq!(kernel.api(closer, None).await, details);
    assert_eq!(reads(), 2);
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code", "name":"Plan fixture",
                "workspace":fixture.dir.path().join("workspace")})),
        )
        .await;
    let session = started["session"]["id"].as_str().unwrap();
    let plans = kernel.api("/subscriptions?refresh=true", None).await;
    let claude = plans["subscriptions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|plan| plan["provider"] == "claude")
        .unwrap_or_else(|| panic!("no Claude plan in {plans}"));
    assert_eq!(claude["id"], "claude:fixture@example.com");
    assert_eq!(claude["plan"], "max");
    assert_eq!(claude["limits"][0]["kind"], "session");
    assert_eq!(claude["limits"][0]["percent"], 31.0);
    assert_eq!(claude["limits"][1]["kind"], "weekly_all");
    // The session told it: Claude Code was not started again for it.
    assert_eq!(reads(), 2);
    // Stopped, the plan is not left as the session last read it: what was used since shows.
    kernel
        .api(&format!("/sessions/{session}/stop"), Some(json!({})))
        .await;
    std::fs::write(home.join("plan-week"), "50").unwrap();
    let after = plan(&kernel.api("/subscriptions?refresh=true", None).await);
    assert_eq!(after["limits"][0]["percent"], 50.0);
    assert!(after["updated_at"].as_i64() > alone["updated_at"].as_i64());
    assert_eq!(reads(), 3);
    kernel.shutdown().await;
}
