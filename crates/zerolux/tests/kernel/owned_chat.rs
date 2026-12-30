#![cfg(unix)]

use nix::{
    sys::signal::{Signal, kill, killpg},
    unistd::Pid,
};
use reqwest::StatusCode;
use serde_json::{Value, json};
use std::{path::PathBuf, time::Duration};
use zerolux::{
    harness::Harness,
    model::{ChatSessionStatus, HireChatSession, SendChatMessage},
};

#[allow(dead_code, unused_imports)]
use crate::claude_owned;
use claude_owned::*;

#[tokio::test(flavor = "multi_thread")]
async fn a_new_kernel_updates_a_surviving_runner_to_another_immutable_release() {
    let mut fixture = Fixture::new();
    let first = fixture.release_entry("release-a");
    let next = fixture.release_entry("release-b");
    let original = std::fs::read(&first).unwrap();
    fixture.program.entry = first.clone();
    let kernel = Kernel::start(&fixture, 0).await;
    let started = kernel.api("/sessions", Some(json!({"harness":"claude-code",
        "workspace":fixture.dir.path().join("workspace"), "model":"native-default", "permission_mode":"plan"}))).await;
    let id = started["session"]["id"].as_str().unwrap();
    let native = started["session"]["native_session_id"].as_str().unwrap();
    let previous = fixture.control(native, json!({"method":"describe"})).await;
    let port = reqwest::Url::parse(&kernel.url).unwrap().port().unwrap();
    kernel.shutdown().await;
    fixture.program.entry = next;
    let kernel = Kernel::start(&fixture, port).await;
    kernel
        .runtime
        .as_ref()
        .unwrap()
        .refresh_settings()
        .await
        .unwrap();
    let response = kernel
        .client
        .patch(format!("{}/api/sessions/{id}/settings", kernel.url))
        .json(&json!({"model":"native-alternate"}))
        .send()
        .await
        .unwrap();
    let status = response.status();
    let changed: Value = response.json().await.unwrap();
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["values"]["model"], "native-alternate");
    assert_eq!(changed["values"]["permission_mode"], "plan");
    let current = fixture.control(native, json!({"method":"describe"})).await;
    assert_ne!(
        current["integration_revision"],
        previous["integration_revision"]
    );
    assert_eq!(std::fs::read(&first).unwrap(), original);
    assert_eq!(count(&fixture.trace(), "start"), 2);
    assert_eq!(count(&fixture.trace(), "input"), 0);
    let restored = kernel.api(&format!("/sessions/{id}"), None).await;
    assert_eq!(restored["session"]["native_session_id"], native);
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_stopped_session_shows_what_it_ran_with_and_goes_on_when_that_changes() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let started = kernel.api("/sessions", Some(json!({"harness":"claude-code",
        "workspace":fixture.dir.path().join("workspace"), "model":"native-default", "permission_mode":"plan"}))).await;
    let id = started["session"]["id"].as_str().unwrap();
    let native = started["session"]["native_session_id"].as_str().unwrap();
    let settings = format!("/sessions/{id}/settings");
    kernel
        .wait(&format!("/sessions/{id}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    let running = kernel.api(&settings, None).await;
    assert_eq!(running["values"]["permission_mode"], "plan");
    let stopped = kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    assert_eq!(stopped["session"]["status"], "stopped");
    // Stopped, it says what it ran with, and what its harness offers now.
    let paused = kernel.api(&settings, None).await;
    assert_eq!(paused["values"], running["values"]);
    assert_eq!(paused["editable"], running["editable"]);
    assert!(
        paused["models"]
            .as_array()
            .unwrap()
            .iter()
            .any(|model| model["value"] == "native-alternate"),
        "{paused}"
    );
    assert_eq!(count(&fixture.trace(), "start"), 1);
    assert_eq!(
        kernel.api(&format!("/sessions/{id}"), None).await["session"]["status"],
        "stopped"
    );
    // Its person chooses another model: the same session goes on, with it.
    let response = kernel
        .client
        .patch(format!("{}/api{settings}", kernel.url))
        .json(&json!({"model":"native-alternate"}))
        .send()
        .await
        .unwrap();
    let status = response.status();
    let changed: Value = response.json().await.unwrap();
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["values"]["model"], "native-alternate");
    assert_eq!(changed["values"]["permission_mode"], "plan");
    let session = kernel.api(&format!("/sessions/{id}"), None).await;
    assert_eq!(session["session"]["id"], id);
    assert_eq!(session["session"]["native_session_id"], native);
    assert_eq!(session["session"]["status"], "connected");
    assert_eq!(count(&fixture.trace(), "start"), 2);
    assert_eq!(count(&fixture.trace(), "input"), 0);
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn legacy_helpers_change_supported_settings_without_restarting() {
    let mut fixture = Fixture::new();
    let first = fixture.release_entry("legacy-release");
    let next = fixture.release_entry("current-release");
    let original = std::fs::read(&first).unwrap();
    let marker = fixture.dir.path().join("workspace/legacy-update");
    std::fs::write(&marker, "").unwrap();
    fixture.program.entry = first.clone();
    let kernel = Kernel::start(&fixture, 0).await;
    let started = kernel.api("/sessions", Some(json!({"harness":"claude-code",
        "workspace":fixture.dir.path().join("workspace"), "model":"native-default", "permission_mode":"plan"}))).await;
    let id = started["session"]["id"].as_str().unwrap();
    let native = started["session"]["native_session_id"].as_str().unwrap();
    let previous = fixture.control(native, json!({"method":"describe"})).await;
    let port = reqwest::Url::parse(&kernel.url).unwrap().port().unwrap();
    kernel.shutdown().await;
    fixture.program.entry = next;
    let kernel = Kernel::start(&fixture, port).await;
    let response = tokio::time::timeout(
        Duration::from_secs(10),
        kernel
            .client
            .patch(format!("{}/api/sessions/{id}/settings", kernel.url))
            .json(&json!({"model":"native-alternate"}))
            .send(),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let changed: Value = response.json().await.unwrap();
    assert_eq!(changed["values"]["model"], "native-alternate");
    let current = fixture.control(native, json!({"method":"describe"})).await;
    assert_eq!(current["instance_id"], previous["instance_id"]);
    assert_eq!(current["native_pid"], previous["native_pid"]);
    assert_eq!(
        current["integration_revision"],
        previous["integration_revision"]
    );
    assert_eq!(current["bound"], true);
    assert_eq!(current["settings"]["model"], "native-alternate");
    let session = kernel.api(&format!("/sessions/{id}"), None).await;
    assert_eq!(session["session"]["status"], "connected");
    let owner = kernel.store.chat_identity(None).await.unwrap();
    let locator = kernel.store.chat_session_locator(&owner, id).await.unwrap();
    assert!(locator["integration_update"].is_null());
    let trace = fixture.trace();
    assert_eq!(count(&trace, "start"), 1);
    for event in ["update_control", "input", "close", "interrupt"] {
        assert_eq!(count(&trace, event), 0, "{event}");
    }
    assert_eq!(std::fs::read(&first).unwrap(), original);
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn stale_settings_adapters_use_native_commands_once_without_replacing_the_session() {
    // The previous release already advertises the new lifecycle protocol, but still
    // validates settings against its startup catalog. Both adapter generations work.
    for legacy in ["legacy-update", "legacy-settings"] {
        let mut fixture = Fixture::new();
        fixture.program.sdk_executable = Some(fixture.program.claude_cli.clone());
        let folder = fixture.dir.path().join("workspace");
        for marker in [legacy, "catalog-alias"] {
            std::fs::write(folder.join(marker), "").unwrap();
        }
        let kernel = Kernel::start(&fixture, 0).await;
        let started = kernel
            .api(
                "/sessions",
                Some(json!({"harness":"claude-code",
            "workspace":folder,"model":"native-alternate","permission_mode":"plan"})),
            )
            .await;
        let id = started["session"]["id"].as_str().unwrap();
        let native = started["session"]["native_session_id"].as_str().unwrap();
        let previous = fixture.control(native, json!({"method":"describe"})).await;
        let url = format!("{}/api/sessions/{id}/settings", kernel.url);
        for invalid in [
            json!({"model":"native-default", "permission_mode":"invalid"}),
            json!({"model":"unknown extra-argument"}),
            json!({"model":"native-default","effort":"invalid"}),
        ] {
            let response = kernel
                .client
                .patch(&url)
                .json(&invalid)
                .send()
                .await
                .unwrap();
            assert!(!response.status().is_success());
        }
        std::fs::write(folder.join("no-setting-commands"), "").unwrap();
        assert!(
            !kernel
                .client
                .patch(&url)
                .json(&json!({"model":"native-default"}))
                .send()
                .await
                .unwrap()
                .status()
                .is_success()
        );
        std::fs::remove_file(folder.join("no-setting-commands")).unwrap();
        assert_eq!(count(&fixture.trace(), "input"), 0);
        assert_eq!(count(&fixture.trace(), "settings"), 0);
        for marker in ["hold-command", "lose-next-input-reply"] {
            std::fs::write(folder.join(marker), "").unwrap();
        }
        let client = kernel.client.clone();
        let changing = tokio::spawn(async move {
            client
                .patch(url)
                .json(&json!({"model":"native-default", "effort":"low", "permission_mode":"auto"}))
                .send()
                .await
                .unwrap()
        });
        fixture.wait_trace(|rows| count(rows, "command") == 1).await;
        assert!(!changing.is_finished());
        if legacy == "legacy-settings" {
            std::fs::write(
                &fixture.program.claude_cli,
                "#!/bin/sh\nprintf '%s\\n' '[]'\n# installed during settings change\n",
            )
            .unwrap();
            kernel
                .runtime
                .as_ref()
                .unwrap()
                .refresh_settings()
                .await
                .unwrap();
            assert_eq!(count(&fixture.trace(), "update_control"), 0);
        }
        assert_eq!(count(&fixture.trace(), "start"), 1);
        std::fs::remove_file(folder.join("hold-command")).unwrap();
        let response = changing.await.unwrap();
        let status = response.status();
        let settings: Value = response.json().await.unwrap();
        assert_eq!(status, StatusCode::OK, "{settings}");
        assert_eq!(settings["values"]["model"], "native-current");
        assert_eq!(settings["values"]["effort"], "low");
        assert_eq!(settings["values"]["permission_mode"], "auto");
        let current = fixture.control(native, json!({"method":"describe"})).await;
        assert_eq!(current["instance_id"], previous["instance_id"]);
        assert_eq!(current["native_pid"], previous["native_pid"]);
        assert_eq!(current["bound"], true);
        let trace = fixture.trace();
        let commands: Vec<_> = trace
            .iter()
            .filter(|row| row["event"] == "command")
            .collect();
        assert_eq!(commands.len(), 2);
        assert_eq!(commands[0]["command"], "model");
        assert_eq!(commands[0]["value"], "native-current");
        assert_eq!(commands[1]["command"], "effort");
        assert_eq!(count(&trace, "lost_input_ack"), 1);
        assert_eq!(count(&trace, "start"), 1);
        assert_eq!(count(&trace, "input"), 2);
        for event in ["permission", "update_control", "close", "interrupt"] {
            assert_eq!(count(&trace, event), 0);
        }
        // A later effort change on the same new model must also bypass the stale catalog.
        let response = kernel
            .client
            .patch(format!("{}/api/sessions/{id}/settings", kernel.url))
            .json(&json!({"effort":"high"}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(count(&fixture.trace(), "command"), 3);
        kernel
            .api(&format!("/sessions/{id}/stop"), Some(json!({})))
            .await;
        kernel.shutdown().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn current_settings_adapters_apply_new_native_ids_directly() {
    let fixture = Fixture::new();
    let folder = fixture.dir.path().join("workspace");
    std::fs::write(folder.join("catalog-alias"), "").unwrap();
    let kernel = Kernel::start(&fixture, 0).await;
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code",
        "workspace":folder,"model":"native-alternate"})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap();
    let response = kernel
        .client
        .patch(format!("{}/api/sessions/{id}/settings", kernel.url))
        .json(&json!({"model":"native-default", "effort":"low"}))
        .send()
        .await
        .unwrap();
    let status = response.status();
    let changed: Value = response.json().await.unwrap();
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["values"]["model"], "native-current");
    assert_eq!(changed["values"]["effort"], "low");
    assert_eq!(count(&fixture.trace(), "start"), 1);
    assert_eq!(count(&fixture.trace(), "input"), 0);
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_installed_harness_update_does_not_block_native_setting_changes() {
    let mut fixture = Fixture::new();
    fixture.program.sdk_executable = Some(fixture.program.claude_cli.clone());
    let kernel = Kernel::start(&fixture, 0).await;
    // Listing models does not require, create, or resume any session.
    let catalog = kernel
        .api("/sessions/catalog?harness=claude-code", None)
        .await;
    assert_eq!(catalog["models"].as_array().unwrap().len(), 2);
    assert_eq!(count(&fixture.trace(), "start"), 0);
    let started = kernel
        .api(
            "/sessions",
            Some(json!({
                "harness":"claude-code", "workspace":fixture.dir.path().join("workspace"),
                "model":"native-default", "permission_mode":"plan",
            })),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap();
    let native = started["session"]["native_session_id"].clone();
    // The helper code is unchanged; only the installed native executable changed.
    std::fs::write(
        &fixture.program.claude_cli,
        "#!/bin/sh\nprintf '%s\\n' '[]'\n# installed update\n",
    )
    .unwrap();
    let response = kernel
        .client
        .patch(format!("{}/api/sessions/{id}/settings", kernel.url))
        .json(&json!({"model":"native-alternate"}))
        .send()
        .await
        .unwrap();
    let status = response.status();
    let changed: Value = response.json().await.unwrap();
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["values"]["model"], "native-alternate");
    assert_eq!(changed["values"]["permission_mode"], "plan");
    let current = kernel.api(&format!("/sessions/{id}"), None).await;
    assert_eq!(current["session"]["native_session_id"], native);
    assert_eq!(current["session"]["id"], id);
    let trace = fixture.trace();
    assert_eq!(count(&trace, "start"), 1);
    assert_eq!(count(&trace, "input"), 0);
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn native_settings_are_confirmed_at_start_and_changed_without_new_input() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code",
                "name":"Configured fixture", "workspace":fixture.dir.path().join("workspace"),
                "model":"native-alternate", "effort":"medium", "permission_mode":"plan"
            })),
        )
        .await;
    let actor = started["actor"]["id"].as_str().unwrap();
    let session = started["session"]["id"].as_str().unwrap();
    let live = format!("/sessions/{session}/live");
    kernel
        .wait(&live, |data| data["usage"]["context_window"] == 1_000_000)
        .await;
    // A native compaction policy can change without a model turn. Reading settings
    // refreshes the effective window rather than retaining the previous usage report.
    let context_window = fixture.dir.path().join("workspace/context-window");
    std::fs::write(&context_window, "500000").unwrap();
    // The session's settings are its harness's, confirmed at start.
    let path = format!("/sessions/{session}/settings");
    let view = kernel.api(&path, None).await;
    let usage = kernel
        .wait(&live, |data| data["usage"]["context_window"] == 500_000)
        .await;
    assert_eq!(usage["usage"]["context_tokens"], 42_000);
    std::fs::remove_file(context_window).unwrap();
    assert_eq!(view["values"]["model"], "native-alternate");
    assert_eq!(view["values"]["effort"], "medium");
    assert_eq!(view["values"]["permission_mode"], "plan");
    assert_eq!(view["models"][0]["value"], "native-default");
    assert_eq!(view["models"][1]["efforts"], json!(["medium", "high"]));
    assert!(!view.to_string().contains("must-not-be-published"));
    let patch = |body: Value| {
        kernel
            .client
            .patch(format!("{}/api{path}", kernel.url))
            .json(&body)
            .send()
    };
    let changed: Value = patch(
        json!({"model":"native-default", "effort":"low", "permission_mode":"bypassPermissions"}),
    )
    .await
    .unwrap()
    .json()
    .await
    .unwrap();
    assert_eq!(changed["values"]["model"], "native-default");
    assert_eq!(changed["values"]["effort"], "low");
    assert_eq!(changed["values"]["permission_mode"], "bypassPermissions");
    kernel
        .wait(&live, |data| data["usage"]["context_window"] == 200_000)
        .await;
    let traces = fixture.trace();
    assert_eq!(count(&traces, "start"), 1);
    assert_eq!(count(&traces, "input"), 0);
    let mutations = count(&traces, "settings");
    let rejected = patch(json!({"effort":"invented"})).await.unwrap();
    assert!(!rejected.status().is_success());
    assert_eq!(count(&fixture.trace(), "settings"), mutations);
    // The agent's settings are its new sessions' defaults; its running sessions keep theirs.
    let defaults = format!("/actors/{actor}/settings");
    let agent = kernel
        .api(
            &defaults,
            Some(json!({"model":"native-default", "effort":"low", "permission_mode":"dontAsk"})),
        )
        .await;
    assert_eq!(agent["actor"]["model"], "native-default");
    assert_eq!(count(&fixture.trace(), "settings"), mutations);
    let next = kernel.api("/sessions", Some(json!({"harness":"claude-code","name":"", "actor_id":actor, "workspace":fixture.dir.path().join("workspace")}))).await;
    let start = |trace: Vec<Value>| {
        trace
            .into_iter()
            .rev()
            .find(|e| e["event"] == "start")
            .unwrap()
    };
    let launched = start(fixture.trace());
    assert_eq!(launched["model"], "native-default");
    assert_eq!(launched["effort"], "low");
    assert_eq!(launched["mode"], "dontAsk");
    assert_eq!(count(&fixture.trace(), "input"), 0);
    let different = kernel.api("/sessions", Some(json!({"harness":"claude-code",
        "name":"", "actor_id":actor, "workspace":fixture.dir.path().join("workspace"), "model":"native-alternate"
    }))).await;
    let launched = start(fixture.trace());
    assert_eq!(launched["model"], "native-alternate");
    assert!(
        launched["effort"].is_null(),
        "A new model without an effort override must not inherit the previous model's effort"
    );
    for id in [
        session,
        next["session"]["id"].as_str().unwrap(),
        different["session"]["id"].as_str().unwrap(),
    ] {
        kernel
            .api(&format!("/sessions/{id}/stop"), Some(json!({})))
            .await;
    }
    let resumed = kernel
        .api(&format!("/sessions/{session}/resume"), Some(json!({})))
        .await;
    let traces = fixture.trace();
    let restored = traces
        .iter()
        .rev()
        .find(|row| row["event"] == "start")
        .unwrap();
    assert_eq!(
        restored["mode"], "bypassPermissions",
        "Resume keeps the live permission change, not the original plan mode"
    );
    assert_eq!(restored["resume"], true);
    assert_eq!(count(&traces, "input"), 0);
    kernel
        .api(
            &format!(
                "/sessions/{}/stop",
                resumed["session"]["id"].as_str().unwrap()
            ),
            Some(json!({})),
        )
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn managed_claude_bootstrap_lifecycle() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let workspace = fixture.dir.path().join("workspace");
    for input in [
        json!({"name":"Fixture","workspace":"relative"}),
        json!({"harness":"claude-code","name":"Fixture","workspace":workspace,"permission_mode":"unknown-mode"}),
    ] {
        let response = kernel
            .client
            .post(format!("{}/api/sessions", kernel.url))
            .json(&input)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }
    assert!(fixture.trace().is_empty());
    let created = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code",
                "name":"Fixture Claude", "workspace":workspace, "permission_mode":"plan"
            })),
        )
        .await;
    let session = created["session"]["id"].as_str().unwrap().to_owned();
    let actor = created["actor"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"].clone();
    assert_eq!(created["session"]["origin"], "owned");
    assert!(!created.to_string().contains("native_locator"));
    assert!(!created.to_string().contains("token"));
    let trace = fixture.wait_trace(|rows| count(rows, "start") == 1).await;
    let pid = trace[0]["pid"].as_i64().unwrap() as i32;
    assert_eq!(trace[0]["mode"], "plan");
    assert_eq!(trace[0]["resume"], false);
    assert!(trace[0]["model"].is_null());
    assert!(trace[0]["effort"].is_null());
    assert_eq!(trace[0]["hooks"], json!(["Stop"]));
    assert_eq!(
        trace[0]["system_prompt"],
        json!({"type":"preset","preset":"claude_code"})
    );
    let chat = kernel.api("/conversations", Some(json!({"kind":"dm", "title":"Fixture", "members":[{"actor_id":actor,"session_id":session}]}))).await;
    let chat = chat["conversation"]["id"].as_str().unwrap();
    let messages = format!("/conversations/{chat}/messages");
    kernel
        .api(
            &messages,
            Some(
                json!({"id":uuid::Uuid::new_v4().to_string(),"text":"Run the fixture operation."}),
            ),
        )
        .await;
    let approvals = kernel
        .wait("/chat/approvals", |value| {
            value["approvals"].as_array().is_some_and(|v| v.len() == 1)
        })
        .await;
    let approval = approvals["approvals"][0]["id"].as_str().unwrap().to_owned();
    assert_eq!(approvals["approvals"][0]["status"], "pending");
    let port = reqwest::Url::parse(&kernel.url).unwrap().port().unwrap();
    std::fs::write(workspace.join("legacy-description"), "fixture").unwrap();
    kernel.shutdown().await;
    assert_eq!(
        count(&fixture.trace(), "close"),
        0,
        "Kernel shutdown is not Stop"
    );
    assert!(kill(Pid::from_raw(pid), None).is_ok());

    let failure = uuid::Uuid::new_v4().to_string();
    // A long, multibyte control error must still produce a persisted, recoverable state.
    std::fs::write(
        workspace.join("bind-failure"),
        format!("{failure}{}", "界".repeat(900)),
    )
    .unwrap();
    let kernel = Kernel::start(&fixture, port).await;
    let failed = kernel.api("/sessions", None).await;
    assert_eq!(failed["sessions"][0]["id"], session);
    assert_eq!(failed["sessions"][0]["status"], "attention");
    assert!(
        failed["sessions"][0]["attention_reason"]
            .as_str()
            .unwrap()
            .contains(&failure)
    );
    assert_eq!(count(&fixture.trace(), "start"), 1);
    assert_eq!(count(&fixture.trace(), "input"), 1);
    let unbound = fixture
        .control(native.as_str().unwrap(), json!({"method":"describe"}))
        .await;
    assert_eq!(unbound["bound"], false);
    let instance = unbound["instance_id"].clone();
    std::fs::remove_file(workspace.join("bind-failure")).unwrap();
    // Drive the same retry used by the scheduler; neither Resume nor new input is requested.
    kernel.runtime.as_ref().unwrap().reconnect().await.unwrap();
    let sessions = kernel
        .wait("/sessions", |v| {
            v["sessions"]
                .as_array()
                .is_some_and(|rows| rows.len() == 1 && rows[0]["status"] == "connected")
        })
        .await;
    assert_eq!(sessions["sessions"][0]["id"], session);
    assert_eq!(sessions["sessions"][0]["actor_id"], actor);
    assert_eq!(sessions["sessions"][0]["native_session_id"], native);
    assert_eq!(count(&fixture.trace(), "start"), 1);
    assert!(kill(Pid::from_raw(pid), None).is_ok());
    // A genuine notice on a bound link must survive reconnect. A living but unbound
    // runner must instead be rebound even while its previous monitor still runs.
    let owner = kernel.store.chat_identity(None).await.unwrap();
    let notice = uuid::Uuid::new_v4().to_string();
    kernel
        .store
        .set_chat_session_status(
            &owner,
            &session,
            ChatSessionStatus {
                status: "attention".into(),
                reason: Some(notice.clone()),
            },
        )
        .await
        .unwrap();
    kernel.runtime.as_ref().unwrap().reconnect().await.unwrap();
    assert_eq!(
        kernel
            .store
            .chat_session(&owner, &session)
            .await
            .unwrap()
            .attention_reason
            .as_deref(),
        Some(notice.as_str())
    );
    fixture
        .control(
            native.as_str().unwrap(),
            json!({"method":"prepare", "link_id":session}),
        )
        .await;
    let unbound = fixture
        .control(native.as_str().unwrap(), json!({"method":"describe"}))
        .await;
    assert_eq!(unbound["bound"], false);
    kernel.runtime.as_ref().unwrap().reconnect().await.unwrap();
    let rebound = fixture
        .control(native.as_str().unwrap(), json!({"method":"describe"}))
        .await;
    assert_eq!(rebound["bound"], true);
    assert_eq!(rebound["instance_id"], unbound["instance_id"]);
    assert_eq!(rebound["instance_id"], instance);
    assert!(kill(Pid::from_raw(pid), None).is_ok());
    assert_eq!(count(&fixture.trace(), "start"), 1);
    assert_eq!(count(&fixture.trace(), "input"), 1);
    let approvals = kernel.api("/chat/approvals", None).await;
    assert_eq!(approvals["approvals"][0]["id"], approval);
    assert_eq!(approvals["approvals"][0]["status"], "pending");
    kernel
        .api(
            &format!("/chat/approvals/{approval}/decision"),
            Some(json!({"decision":"allow"})),
        )
        .await;
    let history = kernel
        .wait(&messages, |value| {
            value["messages"]
                .as_array()
                .is_some_and(|rows| rows.len() == 2)
        })
        .await;
    assert_eq!(history["messages"][1]["text"], "Fixture operation done.");
    assert!(history["messages"][1]["reply_to_delivery_id"].is_string());
    let trace = fixture.wait_trace(|rows| count(rows, "reply") == 1).await;
    assert_eq!(count(&trace, "permission"), 1);
    assert_eq!(count(&trace, "input"), 1);
    kernel
        .wait("/chat/approvals", |v| {
            v["approvals"]
                .as_array()
                .unwrap()
                .iter()
                .all(|a| a["id"] != approval || a["status"] == "delivered")
        })
        .await;

    // A peer's message reaches the session at once, its envelope naming it a peer.
    let owner = kernel.store.chat_identity(None).await.unwrap();
    let peer = kernel
        .store
        .hire_chat_session(
            &owner,
            HireChatSession {
                name: "Fixture peer".into(),
                actor_id: None,
                harness: Harness::Pi,
                native_session_id: "fixture-peer".into(),
                title: "Peer".into(),
                workspace: workspace.to_string_lossy().into_owned(),
                native_locator: json!({}),
                resume: false,
            },
        )
        .await
        .unwrap();
    kernel
        .store
        .set_chat_session_status(
            &owner,
            &peer.session.id,
            ChatSessionStatus {
                status: "connected".into(),
                reason: None,
            },
        )
        .await
        .unwrap();
    let peer_identity = kernel.store.chat_identity(Some(&peer.token)).await.unwrap();
    let team = kernel.api("/conversations", Some(json!({"kind":"group", "title":"Fixture peers", "members":[
        {"actor_id":actor,"session_id":session}, {"actor_id":peer.actor.as_ref().unwrap().id,"session_id":peer.session.id}
    ]}))).await;
    let team = team["conversation"]["id"].as_str().unwrap();
    kernel
        .store
        .send_chat_message(
            &peer_identity,
            team,
            SendChatMessage {
                id: uuid::Uuid::new_v4().to_string(),
                text: "Fixture peer input, never owner input.".into(),
                reply_to_delivery_id: None,
            },
        )
        .await
        .unwrap();
    kernel.runtime.as_ref().unwrap().changed();
    let trace = fixture.wait_trace(|rows| count(rows, "peer") == 1).await;
    assert_eq!(
        trace
            .iter()
            .filter(|row| row["event"] == "input" && row["kind"] == "owner")
            .count(),
        1
    );
    let response = kernel
        .client
        .post(format!("{}/api/sessions", kernel.url))
        .bearer_auth(&peer.token)
        .json(&json!({"harness":"claude-code","workspace":"relative"}))
        .send()
        .await
        .unwrap();
    // A session may start one to delegate work to it, checked like the owner's.
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    kernel
        .store
        .stop_chat_session(&owner, &peer.session.id)
        .await
        .unwrap();

    let stopped = kernel
        .api(&format!("/sessions/{session}/stop"), Some(json!({})))
        .await;
    assert_eq!(stopped["session"]["status"], "stopped");
    assert!(
        stopped["session"]["attention_reason"].is_null(),
        "Owned Stop confirms native exit: {stopped}"
    );
    assert_eq!(count(&fixture.trace(), "close"), 1);
    std::fs::remove_file(workspace.join("legacy-description")).unwrap();
    tokio::time::timeout(Duration::from_secs(60), async {
        while kill(Pid::from_raw(pid), None) != Err(nix::errno::Errno::ESRCH) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let resumed = kernel
        .api(&format!("/sessions/{session}/resume"), Some(json!({})))
        .await;
    assert_eq!(resumed["session"]["native_session_id"], native);
    assert_eq!(resumed["actor"]["id"], actor);
    assert_eq!(
        resumed["session"]["id"], session,
        "Resume continues the same session"
    );
    let trace = fixture.wait_trace(|rows| count(rows, "start") == 2).await;
    let last = trace.iter().rev().find(|v| v["event"] == "start").unwrap();
    assert_eq!(last["mode"], "plan");
    assert_eq!(last["resume"], true);
    assert_eq!(
        count(&trace, "input"),
        2,
        "Resume does not replay consumed input"
    );
    let next = resumed["session"]["id"].as_str().unwrap();
    // Crash the fixture host AND its child, then resume their saved native identity.
    let host_pid = last["pid"].as_i64().unwrap() as i32;
    let child_pid = last["native_pid"].as_i64().unwrap() as i32;
    killpg(Pid::from_raw(host_pid), Signal::SIGKILL).unwrap();
    tokio::time::timeout(Duration::from_secs(60), async {
        while [host_pid, child_pid]
            .iter()
            .any(|pid| kill(Pid::from_raw(*pid), None) != Err(nix::errno::Errno::ESRCH))
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    kernel.shutdown().await;
    let kernel = Kernel::start(&fixture, port).await;
    let sessions = kernel
        .wait("/sessions", |v| {
            v["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|s| s["native_session_id"] == native && s["status"] == "connected")
        })
        .await;
    let restored = sessions["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["native_session_id"] == native && s["status"] == "connected")
        .unwrap();
    assert_eq!(restored["actor_id"], actor);
    assert_eq!(
        restored["id"], next,
        "a restored crash continues the same session"
    );
    let restored = restored["id"].as_str().unwrap();
    let trace = fixture.wait_trace(|rows| count(rows, "start") == 3).await;
    let start = trace.iter().rev().find(|v| v["event"] == "start").unwrap();
    assert_eq!(start["resume"], true);
    assert_eq!(start["mode"], "plan");
    assert_eq!(start["model"], "native-default");
    assert_eq!(start["effort"], "high");
    assert_eq!(count(&trace, "input"), 2);
    // Losing the transport ends its monitor, not the native query. Explicit Stop must
    // still reach this authenticated runner after that monitor has finished.
    fixture
        .control(
            native.as_str().unwrap(),
            json!({"method":"prepare", "link_id":restored}),
        )
        .await;
    kernel
        .wait("/sessions", |v| {
            v["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|s| s["id"] == restored && s["status"] == "attention")
        })
        .await;
    assert!(kill(Pid::from_raw(start["pid"].as_i64().unwrap() as i32), None).is_ok());
    let stopped = kernel
        .api(&format!("/sessions/{restored}/stop"), Some(json!({})))
        .await;
    assert!(stopped["session"]["attention_reason"].is_null());
    kernel.shutdown().await;
    let kernel = Kernel::start(&fixture, port).await;
    assert_eq!(
        count(&fixture.trace(), "start"),
        3,
        "Stop remains stopped after restart"
    );
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_native_crash_is_restored_without_replay_or_duplicate_processes() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let created = kernel.api("/sessions", Some(json!({"harness":"claude-code",
        "name":"Fixture Claude", "workspace":fixture.dir.path().join("workspace"), "permission_mode":"acceptEdits"
    }))).await;
    let session = created["session"]["id"].as_str().unwrap();
    let actor = created["actor"]["id"].as_str().unwrap();
    let native = &created["session"]["native_session_id"];
    let chat = kernel.api("/conversations", Some(json!({"kind":"dm","title":"Fixture","members":[{"actor_id":actor,"session_id":session}]}))).await;
    let chat = chat["conversation"]["id"].as_str().unwrap();
    let messages = format!("/conversations/{chat}/messages");
    kernel
        .api(
            &messages,
            Some(json!({"id":uuid::Uuid::new_v4().to_string(),"text":"First fixture request."})),
        )
        .await;
    let approvals = kernel
        .wait("/chat/approvals", |v| {
            v["approvals"]
                .as_array()
                .is_some_and(|rows| rows.len() == 1)
        })
        .await;
    let approval = approvals["approvals"][0]["id"].as_str().unwrap();
    let waiting_id = uuid::Uuid::new_v4().to_string();
    kernel
        .api(
            &messages,
            Some(json!({"id":waiting_id,"text":"Already handed to the runner, not yet consumed."})),
        )
        .await;
    kernel
        .wait(&messages, |v| {
            v["messages"]
                .as_array()
                .unwrap()
                .iter()
                .any(|m| m["id"] == waiting_id && m["deliveries"][0]["status"] == "notified")
        })
        .await;
    let trace = fixture.trace();
    assert_eq!(count(&trace, "input"), 1);
    let pid = trace
        .iter()
        .rev()
        .find(|row| row["event"] == "start")
        .unwrap()["native_pid"]
        .as_i64()
        .unwrap() as i32;
    // Kill ONLY this fixture's native child.
    kill(Pid::from_raw(pid), Signal::SIGKILL).unwrap();
    kernel
        .wait("/sessions", |v| {
            v["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|s| s["id"] == session && s["status"] == "attention")
        })
        .await;
    // Starting the kernel alone restores the same saved native session.
    kernel.shutdown().await;
    let kernel = Kernel::start(&fixture, 0).await;
    let sessions = kernel
        .wait("/sessions", |v| {
            v["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|s| &s["native_session_id"] == native && s["status"] == "connected")
        })
        .await;
    let resumed = sessions["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| &s["native_session_id"] == native && s["status"] == "connected")
        .unwrap();
    assert_eq!(resumed["actor_id"], actor);
    let trace = fixture.wait_trace(|rows| count(rows, "start") == 2).await;
    let start = trace
        .iter()
        .rev()
        .find(|row| row["event"] == "start")
        .unwrap();
    assert_eq!(start["mode"], "acceptEdits");
    assert_eq!(start["resume"], true);
    let next = resumed["id"].as_str().unwrap();
    kernel.runtime.as_ref().unwrap().reconnect().await.unwrap();
    assert_eq!(count(&fixture.trace(), "start"), 2);
    let history = kernel.api(&messages, None).await;
    let waiting = history["messages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == waiting_id)
        .unwrap();
    // The successor may answer prior input, but must never dispatch it again.
    assert_eq!(waiting["deliveries"][0]["session_id"], next);
    assert_ne!(waiting["deliveries"][0]["status"], "stored");
    let approvals = kernel.api("/chat/approvals", None).await;
    assert!(
        approvals["approvals"]
            .as_array()
            .unwrap()
            .iter()
            .all(|a| a["id"] != approval || a["status"] == "resolved")
    );
    assert_eq!(count(&fixture.trace(), "input"), 1);
    let stopped = kernel
        .api(&format!("/sessions/{next}/stop"), Some(json!({})))
        .await;
    assert!(stopped["session"]["attention_reason"].is_null());
    kernel.shutdown().await;
    let kernel = Kernel::start(&fixture, 0).await;
    kernel.runtime.as_ref().unwrap().reconnect().await.unwrap();
    assert_eq!(
        count(&fixture.trace(), "start"),
        2,
        "Owner Stop forbids automatic restoration"
    );
    let sessions = kernel.api("/sessions", None).await;
    assert!(
        sessions["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| &s["native_session_id"] == native)
            .all(|s| s["status"] == "stopped")
    );
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn setting_or_clearing_a_goal_during_work_returns_its_queue_receipt() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let created = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code", "name":"Fixture Claude",
                "workspace":fixture.dir.path().join("workspace"), "permission_mode":"acceptEdits"
            })),
        )
        .await;
    let path = format!("/sessions/{}", created["session"]["id"].as_str().unwrap());
    // The fixture's first turn stays open for approval. Neither request can
    // depend on a reply to that approval, or on a new transcript entry.
    kernel
        .api(
            &format!("{path}/input"),
            Some(json!({"text":"First, at work."})),
        )
        .await;
    kernel
        .wait(&path, |v| v["session"]["activity"] == "working")
        .await;
    let goal = format!("{path}/goal");
    let url = format!("{}/api{goal}", kernel.url);
    let mut receipts = vec![];
    for (request, command) in [
        (
            kernel.client.put(&url).json(&json!({"objective":"finish"})),
            "/goal finish",
        ),
        (kernel.client.delete(&url), "/goal clear"),
    ] {
        let reply: Value = request
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(reply["queued"]["text"], command);
        assert!(reply["queued"]["id"].is_string());
        assert_eq!(reply["goal"], Value::Null);
        receipts.push(reply["queued"].clone());
    }
    let queue = kernel.api(&format!("{path}/queue"), None).await;
    assert_eq!(queue["queue"], json!(receipts));
    assert_eq!(kernel.api(&goal, None).await, json!({"goal":null}));
    assert_eq!(
        kernel.api(&format!("{path}/live"), None).await["goal"],
        Value::Null
    );
    assert_eq!(
        kernel.api(&path, None).await["session"]["activity"],
        "working"
    );
    kernel.api(&format!("{path}/stop"), Some(json!({}))).await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn what_a_person_writes_into_a_claude_turn_is_kept_until_claude_takes_it() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    // The queues run as the server runs them.
    let queues = |kernel: &Kernel| {
        let runtime = std::sync::Arc::downgrade(kernel.runtime.as_ref().unwrap());
        tokio::spawn(async move {
            while let Some(runtime) = runtime.upgrade() {
                let _ = runtime.run_queues().await;
                drop(runtime);
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
        })
    };
    let running = queues(&kernel);
    let created = kernel.api("/sessions", Some(json!({"harness":"claude-code",
        "name":"Fixture Claude", "workspace":fixture.dir.path().join("workspace"), "permission_mode":"acceptEdits"
    }))).await;
    let session = created["session"]["id"].as_str().unwrap().to_owned();
    let input = format!("/sessions/{session}/input");
    let owned = |rows: &[Value]| {
        rows.iter()
            .filter(|row| row["event"] == "input" && row["kind"] == "owner")
            .count()
    };
    // The first turn waits for a decision: what is written meanwhile waits in Claude.
    kernel
        .api(&input, Some(json!({"text":"First, at work."})))
        .await;
    kernel
        .wait("/chat/approvals", |v| {
            v["approvals"]
                .as_array()
                .is_some_and(|rows| rows.len() == 1)
        })
        .await;
    let written = kernel
        .api(
            &input,
            Some(json!({"text":"Second, written into the turn."})),
        )
        .await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(owned(&fixture.trace()), 1);
    // Claude ends before it took the second.
    let pid = fixture
        .trace()
        .iter()
        .rev()
        .find(|row| row["event"] == "start")
        .unwrap()["native_pid"]
        .as_i64()
        .unwrap() as i32;
    kill(Pid::from_raw(pid), Signal::SIGKILL).unwrap();
    kernel
        .wait("/sessions", |v| {
            v["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|s| s["id"] == session && s["status"] == "attention")
        })
        .await;
    running.abort();
    kernel.shutdown().await;
    let kernel = Kernel::start(&fixture, 0).await;
    let _running = queues(&kernel);
    kernel
        .wait(&format!("/sessions/{session}"), |v| {
            v["session"]["status"] == "connected"
        })
        .await;
    // The session it goes on as has the second, under the id ZeroLux kept it by; the first
    // is not handed over again.
    let trace = fixture
        .wait_trace(|rows| {
            let started = rows
                .iter()
                .rposition(|row| row["event"] == "start")
                .unwrap_or_default();
            count(rows, "start") == 2 && owned(&rows[started..]) == 1
        })
        .await;
    let kept = written["kept"].as_str().expect("kept by ZeroLux");
    assert!(
        trace
            .iter()
            .any(|row| row["event"] == "input" && row["uuid"] == kept),
        "{trace:?}"
    );
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(owned(&fixture.trace()), 2, "handed over twice");
    let waiting = kernel
        .api(&format!("/sessions/{session}/queue"), None)
        .await;
    assert_eq!(waiting["queue"], json!([]), "{waiting}");
    kernel
        .api(&format!("/sessions/{session}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_still_session_has_no_process_and_goes_on_for_whatever_needs_it() {
    let fixture = Fixture::new();
    let workspace = fixture.dir.path().join("workspace");
    let kernel = Kernel::start(&fixture, 0).await;
    let created = kernel
        .api(
            "/sessions",
            Some(
                json!({"harness":"claude-code", "name":"Resting fixture", "workspace":workspace,
                "model":"native-alternate", "permission_mode":"acceptEdits"}),
            ),
        )
        .await;
    let session = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"].clone();
    let at = format!("/sessions/{session}");
    let runs = |rows: &[Value]| -> Vec<i32> {
        rows.iter()
            .filter(|row| row["event"] == "start")
            .filter_map(|row| row["native_pid"].as_i64())
            .map(|pid| pid as i32)
            .filter(|pid| kill(Pid::from_raw(*pid), None).is_ok())
            .collect()
    };
    let settings = kernel.api(&format!("{at}/settings"), None).await;
    let holds = kernel.api(&format!("{at}/harness"), None).await;

    // Something it set itself may wake it: that lives in its process, which stays.
    std::fs::write(workspace.join("wakes"), "").unwrap();
    let rest = async |kernel: &Kernel| {
        let runtime = kernel.runtime.as_ref().unwrap();
        runtime.rest_now(&session).await.unwrap()
    };
    assert!(!rest(&kernel).await);
    assert_eq!(runs(&fixture.trace()).len(), 1);
    std::fs::remove_file(workspace.join("wakes")).unwrap();
    // Asked again by a runner that does not remember: this one knows it ever set any.
    kernel.api(&format!("{at}/stop"), Some(json!({}))).await;
    kernel.api(&format!("{at}/resume"), Some(json!({}))).await;
    kernel
        .wait(&at, |v| v["session"]["status"] == "connected")
        .await;
    assert!(rest(&kernel).await);
    assert_eq!(runs(&fixture.trace()), Vec::<i32>::new());

    // Nobody sees it, before and after the kernel starts again, and reading starts nothing.
    let starts = count(&fixture.trace(), "start");
    let same = async |kernel: &Kernel| {
        let shown = kernel.api(&at, None).await["session"].clone();
        assert_eq!(shown["status"], "connected", "{shown}");
        assert_eq!(shown["native_session_id"], native);
        assert!(shown.get("resting").is_none());
        let now = kernel.api(&format!("{at}/settings"), None).await;
        assert_eq!(now["values"], settings["values"]);
        let now = kernel.api(&format!("{at}/harness"), None).await;
        assert_eq!(now["ways"], holds["ways"]);
        assert_eq!(now["servers"], holds["servers"]);
        assert_eq!(count(&fixture.trace(), "start"), starts);
    };
    same(&kernel).await;
    kernel.shutdown().await;
    let kernel = Kernel::start(&fixture, 0).await;
    same(&kernel).await;

    // Several words at once start it once, each handed over once.
    let input = format!("{at}/input");
    let write = |text: &'static str| kernel.api(&input, Some(json!({ "text": text })));
    tokio::join!(write("Aspen."), write("Birch."), write("Cedar."));
    let owned = |rows: &[Value]| {
        rows.iter()
            .filter(|row| row["event"] == "input" && row["kind"] == "owner")
            .count()
    };
    fixture.wait_trace(|rows| owned(rows) >= 1).await;
    assert_eq!(count(&fixture.trace(), "start"), starts + 1);
    assert_eq!(runs(&fixture.trace()).len(), 1);
    // At work, or with a request of its own waiting, it does not rest.
    kernel
        .wait("/chat/approvals", |v| {
            v["approvals"]
                .as_array()
                .is_some_and(|rows| !rows.is_empty())
        })
        .await;
    assert!(!rest(&kernel).await);
    same_native(&kernel, &at, &native).await;
    kernel.api(&format!("{at}/stop"), Some(json!({}))).await;
    kernel.shutdown().await;
}

async fn same_native(kernel: &Kernel, at: &str, native: &Value) {
    let shown = kernel.api(at, None).await["session"].clone();
    assert_eq!(shown["native_session_id"], *native);
    assert_eq!(shown["status"], "connected");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_session_starts_again_whatever_its_dead_host_left_running() {
    let fixture = Fixture::new();
    let workspace = fixture.dir.path().join("workspace");
    std::fs::write(workspace.join("keep-native"), "fixture").unwrap();
    let kernel = Kernel::start(&fixture, 0).await;
    let created = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code",
                "name":"Orphan fixture", "workspace":workspace, "permission_mode":"default"
            })),
        )
        .await;
    let session = created["session"]["id"].as_str().unwrap();
    let native_pid: i32 = tokio::time::timeout(Duration::from_secs(60), async {
        loop {
            if let Ok(text) = std::fs::read_to_string(workspace.join("native-ready"))
                && let Ok(pid) = text.parse()
            {
                break pid;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let host_pid = fixture
        .trace()
        .iter()
        .find(|row| row["event"] == "start")
        .unwrap()["pid"]
        .as_i64()
        .unwrap() as i32;
    // Kill ONLY this fake helper, not its group. The fixture child ignores EOF and lives on.
    kill(Pid::from_raw(host_pid), Signal::SIGKILL).unwrap();
    tokio::time::timeout(Duration::from_secs(60), async {
        while kill(Pid::from_raw(host_pid), None) != Err(nix::errno::Errno::ESRCH) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert!(kill(Pid::from_raw(native_pid), None).is_ok());
    kernel.shutdown().await;
    // The kernel starting again brings the session back, whatever was left behind.
    let kernel = Kernel::start(&fixture, 0).await;
    kernel
        .wait("/sessions", |v| {
            v["sessions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|s| s["id"] == session && s["status"] == "connected")
        })
        .await;
    assert_eq!(count(&fixture.trace(), "start"), 2);
    // And it stops when asked.
    let stopped = kernel
        .api(&format!("/sessions/{session}/stop"), Some(json!({})))
        .await;
    assert_eq!(stopped["session"]["status"], "stopped");
    assert!(stopped["session"]["attention_reason"].is_null());
    kernel.shutdown().await;
    // The child the first host left is this test's own to end.
    let _ = kill(Pid::from_raw(native_pid), Signal::SIGKILL);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_explicit_sdk_executable_must_be_an_absolute_existing_file_before_any_spawn() {
    // The desktop names the installed Claude Code explicitly. A missing or relative path is
    // refused before Bun or the runner start, so nothing is launched and nothing is leased.
    for executable in [
        PathBuf::from("/tmp/zerolux-fixture-no-such-claude"),
        PathBuf::from("claude"),
    ] {
        let mut fixture = Fixture::new();
        fixture.program.sdk_executable = Some(executable);
        let kernel = Kernel::start(&fixture, 0).await;
        let workspace = fixture.dir.path().join("workspace");
        let response = kernel
            .client
            .post(format!("{}/api/sessions", kernel.url))
            .json(
                &json!({"harness":"claude-code","name":"Fixture Claude", "workspace":workspace, "permission_mode":"plan"}),
            )
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        // No runner trace: the refusal happened before the spawn. The session the owner asked
        // for is recorded as needing attention, never as connected.
        assert!(fixture.trace().is_empty());
        let sessions = kernel.api("/sessions", None).await;
        let sessions = sessions["sessions"].as_array().unwrap();
        assert!(
            sessions.iter().all(|s| s["status"] == "attention"
                && s["origin"] == "owned"
                && s["activity"].is_null()),
            "{sessions:?}"
        );
        kernel.shutdown().await;
    }
}

/// A Claude Code session on a person's computer joined to the workspace: the kernel issues it,
/// that computer launches its runner and binds it to the kernel, and settings and Stop reach
/// it over the computer's channel.
#[tokio::test(flavor = "multi_thread")]
async fn a_claude_session_runs_on_a_joined_computer() {
    let mut fixture = Fixture::new();
    fixture.program.sdk_executable = Some(fixture.program.claude_cli.clone());
    let kernel = Kernel::start(&fixture, 0).await;
    let runtime = kernel.runtime.clone().unwrap();
    let root = fixture.dir.path();
    let linked = kernel.api("/hosts/link", Some(json!({}))).await;
    let host = linked["host"]["id"].as_str().unwrap().to_owned();
    let joined = root.join("joined");
    zerolux::host_link::join(
        &kernel.url,
        linked["code"].as_str().unwrap(),
        "Laptop",
        &joined,
    )
    .await
    .unwrap();
    let config = zerolux::host_link::HostConfig::load(&joined).unwrap();
    let (tell, told) = tokio::sync::mpsc::unbounded_channel();
    let computer = zerolux::host_runtime::HostRuntime::with_runners(
        config.url.clone(),
        joined.join("links"),
        None,
        fixture.program.clone(),
        tell,
    );
    let (stop, stopped) = tokio::sync::watch::channel(false);
    let connected = tokio::spawn(zerolux::host_link::run_with(
        config, stopped, computer, told,
    ));
    for _ in 0..100 {
        if runtime.hosts.online(&host).await {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let catalog = kernel
        .api(
            &format!("/sessions/catalog?harness=claude-code&host={host}"),
            None,
        )
        .await;
    assert_eq!(catalog["models"].as_array().unwrap().len(), 2);
    assert_eq!(count(&fixture.trace(), "start"), 0);
    let started = kernel
        .api(
            "/sessions",
            Some(
                json!({"harness":"claude-code", "workspace":root.join("workspace"),
                "host": host, "permission_mode":"plan"}),
            ),
        )
        .await;
    let session = started["session"]["id"].as_str().unwrap().to_owned();
    assert_eq!(started["session"]["host_id"], host);
    assert_eq!(started["session"]["created"], true);
    let rows = fixture.wait_trace(|rows| count(rows, "start") == 1).await;
    assert_eq!(count(&rows, "input"), 0, "nothing is sent on its behalf");
    kernel
        .wait(&format!("/sessions/{session}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    // Its settings are read and changed there, through the computer.
    let view = kernel
        .api(&format!("/sessions/{session}/settings"), None)
        .await;
    assert_eq!(view["values"]["permission_mode"], "plan");
    // What its Claude Code holds is read and changed there too, through the computer.
    let harness = format!("/sessions/{session}/harness");
    let holds = kernel.api(&harness, None).await;
    assert_eq!(holds["servers"][0]["name"], "linear", "{holds}");
    assert_eq!(way(&holds, "fast"), false);
    let fast = kernel
        .api(&harness, Some(json!({"way":"fast", "value":true})))
        .await;
    assert_eq!(way(&fast, "fast"), true);
    // A command its person runs there, with no turn at work, is said to run and stopped there.
    kernel
        .api(
            &format!("/sessions/{session}/input"),
            Some(json!({"text":"!exec sleep 30"})),
        )
        .await;
    let own = kernel
        .wait(&harness, |holds| holds["beside"][0]["own"] == true)
        .await["beside"][0]
        .clone();
    kernel.api(&harness, Some(json!({"stop": own["id"]}))).await;
    kernel
        .wait(&harness, |holds| holds["beside"] == json!([]))
        .await;
    // A program an extension runs beside it is run by that computer, in its folder.
    let ran = runtime
        .run_in_session(
            serde_json::from_value(json!({"session_id": session, "program": "git",
                "args": ["init", "-q", "made-there"], "access": "write"}))
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ran["code"], 0, "{ran}");
    assert!(root.join("workspace/made-there/.git").is_dir());
    let live = format!("/sessions/{session}/live");
    kernel
        .wait(&live, |data| data["usage"]["context_window"] == 200_000)
        .await;
    std::fs::write(
        &fixture.program.claude_cli,
        "#!/bin/sh\nprintf '%s\\n' '[]'\n# installed remote update\n",
    )
    .unwrap();
    std::fs::write(root.join("workspace/lose-next-bind-reply"), "").unwrap();
    runtime.refresh_settings().await.unwrap();
    let response = kernel
        .client
        .patch(format!("{}/api/sessions/{session}/settings", kernel.url))
        .json(&json!({"model":"native-alternate"}))
        .send()
        .await
        .unwrap();
    let status = response.status();
    let changed: Value = response.json().await.unwrap();
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["values"]["model"], "native-alternate");
    let usage = kernel
        .wait(&live, |data| data["usage"]["context_window"] == 1_000_000)
        .await;
    assert_eq!(usage["usage"]["context_tokens"], 42_000);
    let restored = kernel.api(&format!("/sessions/{session}"), None).await;
    assert_eq!(
        restored["session"]["native_session_id"],
        started["session"]["native_session_id"]
    );
    assert_eq!(restored["session"]["host_id"], host);
    assert_eq!(restored["session"]["status"], "connected");
    assert_eq!(count(&fixture.trace(), "lost_bind_ack"), 1);
    assert_eq!(count(&fixture.trace(), "start"), 2);
    assert_eq!(count(&fixture.trace(), "input"), 0);
    // A fork is made there by Claude Code and opened there.
    let forked = kernel
        .api(&format!("/sessions/{session}/fork"), Some(json!({})))
        .await;
    assert_eq!(forked["session"]["host_id"], host);
    assert_eq!(forked["session"]["created"], true);
    fixture
        .wait_trace(|rows| count(rows, "fork") == 1 && count(rows, "start") == 3)
        .await;
    let stopped = kernel
        .api(&format!("/sessions/{session}/stop"), Some(json!({})))
        .await;
    assert_eq!(stopped["session"]["status"], "stopped");
    // Stopped, it starts again there on its saved session, with the model it last had, and
    // takes what its person writes.
    let resumed = kernel
        .api(&format!("/sessions/{session}/resume"), Some(json!({})))
        .await;
    assert_eq!(resumed["session"]["id"], session);
    assert_eq!(
        resumed["session"]["native_session_id"],
        started["session"]["native_session_id"]
    );
    assert_eq!(resumed["session"]["host_id"], host);
    kernel
        .wait(&format!("/sessions/{session}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    fixture.wait_trace(|rows| count(rows, "start") == 4).await;
    let view = kernel
        .api(&format!("/sessions/{session}/settings"), None)
        .await;
    assert_eq!(view["values"]["model"], "native-alternate");
    assert_eq!(view["values"]["permission_mode"], "plan");
    kernel
        .api(
            &format!("/sessions/{session}/input"),
            Some(json!({"text":"After the pause"})),
        )
        .await;
    fixture.wait_trace(|rows| count(rows, "input") == 1).await;
    kernel
        .api(&format!("/sessions/{session}/stop"), Some(json!({})))
        .await;
    stop.send_replace(true);
    connected.await.unwrap().unwrap();
    // The runners this test's computer launched end with it.
    if let Ok(entries) = std::fs::read_dir(joined.join("links/claude")) {
        for entry in entries.flatten() {
            if let Ok(bytes) = std::fs::read(entry.path())
                && let Ok(record) = serde_json::from_slice::<Value>(&bytes)
                && let Some(pid) = record["pid"].as_i64()
            {
                let _ = killpg(Pid::from_raw(pid as i32), Signal::SIGKILL);
            }
        }
    }
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn editing_the_first_input_goes_on_in_a_new_native_session_of_the_same_session() {
    use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, sea_query::Expr};
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code",
        "workspace":fixture.dir.path().join("workspace")})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap();
    let native = started["session"]["native_session_id"].as_str().unwrap();
    fixture.wait_trace(|rows| count(rows, "start") == 1).await;
    // Claude Code's record of the session, with its first input, in the session's folders.
    let home = fixture.dir.path().join("claude-home");
    let record = home.join(format!("claude/projects/fixture/{native}.jsonl"));
    std::fs::create_dir_all(record.parent().unwrap()).unwrap();
    let first = uuid::Uuid::new_v4().to_string();
    let saved = [
        json!({"type":"user","uuid":first,"parentUuid":null,"sessionId":native,
            "message":{"role":"user","content":"Write the plan"}}),
        json!({"type":"assistant","uuid":uuid::Uuid::new_v4().to_string(),"parentUuid":first,
            "sessionId":native,"message":{"role":"assistant","content":[{"type":"text","text":"Done"}]}}),
    ]
    .iter()
    .map(|line| format!("{line}\n"))
    .collect::<String>();
    std::fs::write(&record, &saved).unwrap();
    let tx = kernel.store.write().await.unwrap();
    zerolux::entity::sessions::Entity::update_many()
        .col_expr(
            zerolux::entity::sessions::Column::NativeLocatorJson,
            Expr::cust(format!(
                "json_set(native_locator_json, '$.home', '{}')",
                home.display()
            )),
        )
        .filter(zerolux::entity::sessions::Column::Id.eq(id))
        .exec(&tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let events = kernel
        .wait(&format!("/sessions/{id}/events?after=0"), |page| {
            page["events"]
                .as_array()
                .is_some_and(|rows| rows.iter().any(|e| e["type"] == "input"))
        })
        .await;
    let at = events["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["type"] == "input")
        .unwrap()["at"]
        .clone();
    let corrected = uuid::Uuid::new_v4().to_string();
    kernel
        .api(
            &format!("/sessions/{id}/edit-input"),
            Some(json!({"at":at,"text":corrected})),
        )
        .await;
    // The same session, now in a new native session that Claude Code started from nothing.
    let session = kernel.api(&format!("/sessions/{id}"), None).await;
    let next = session["session"]["native_session_id"].as_str().unwrap();
    assert_ne!(next, native);
    uuid::Uuid::parse_str(next).unwrap();
    let trace = fixture
        .wait_trace(|rows| rows.last().is_some_and(|row| row["event"] == "input"))
        .await;
    let start = trace.iter().rfind(|row| row["event"] == "start").unwrap();
    assert_eq!(start["session"], next);
    assert_eq!(start["resume"], false);
    assert_eq!(count(&trace, "start"), 2);
    // The native session before stays as Claude Code saved it.
    assert_eq!(std::fs::read_to_string(&record).unwrap(), saved);
    // The kernel follows the runner in the new session: its controls, and its link, hold.
    assert_eq!(
        fixture.control(next, json!({"method":"describe"})).await["native_session_id"],
        next
    );
    kernel.api(&format!("/sessions/{id}/settings"), None).await;
    tokio::time::sleep(Duration::from_secs(6)).await;
    let session = kernel.api(&format!("/sessions/{id}"), None).await;
    assert_eq!(session["session"]["status"], "connected", "{session}");
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

/// Claude Code moves a session between folders (`/cd`, entering a worktree): it writes a
/// `relocated` record and moves the transcript with it (code.claude.com/docs/en/worktrees,
/// "Transcript location"). ZeroLux follows it: while the session runs its folder becomes the new
/// one, and its runner still takes its input; stopped and resumed, it goes on there.
#[tokio::test(flavor = "multi_thread")]
async fn a_claude_session_claude_code_moves_is_followed_into_its_new_folder() {
    use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, sea_query::Expr};
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let root = fixture.dir.path();
    let first = root.join("workspace");
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code", "workspace":first})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap().to_owned();
    let native = started["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    fixture.wait_trace(|rows| count(rows, "start") == 1).await;
    let session = format!("/sessions/{id}");
    kernel
        .wait(&session, |data| data["session"]["status"] == "connected")
        .await;
    // Claude Code's record of it, in the session's harness folders, which are the fixture's
    // Claude's own: it moved the session into a worktree.
    let moved = first.join(".claude").join("worktrees").join("fox");
    std::fs::create_dir_all(&moved).unwrap();
    // As Claude Code writes folders: resolved (on macOS `/tmp` is `/private/tmp`).
    let (first, moved) = (first.canonicalize().unwrap(), moved.canonicalize().unwrap());
    let projects = root.join("home/.claude/projects/terminal-fixture");
    std::fs::create_dir_all(&projects).unwrap();
    let home = root.join("claude-home");
    std::fs::create_dir_all(&home).unwrap();
    std::os::unix::fs::symlink(root.join("home/.claude"), home.join("claude")).unwrap();
    let record = [
        json!({"type":"user","cwd":first,"sessionId":native,
            "message":{"role":"user","content":"Start"}}),
        json!({"type":"relocated","relocatedCwd":moved,"sessionId":native}),
    ]
    .iter()
    .map(|line| format!("{line}\n"))
    .collect::<String>();
    std::fs::write(projects.join(format!("{native}.jsonl")), record).unwrap();
    let tx = kernel.store.write().await.unwrap();
    zerolux::entity::sessions::Entity::update_many()
        .col_expr(
            zerolux::entity::sessions::Column::NativeLocatorJson,
            Expr::cust(format!(
                "json_set(native_locator_json, '$.home', '{}')",
                home.display()
            )),
        )
        .filter(zerolux::entity::sessions::Column::Id.eq(&id))
        .exec(&tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let followed = kernel
        .wait(&session, |data| {
            data["session"]["workspace"] == json!(moved)
        })
        .await;
    assert_eq!(followed["session"]["status"], "connected", "{followed}");
    // Its runner is still the one that runs it, wherever it is now.
    kernel
        .api(
            &format!("/sessions/{id}/input"),
            Some(json!({"text":"Go on there"})),
        )
        .await;
    fixture.wait_trace(|rows| count(rows, "input") == 1).await;
    // Stopped and resumed, it goes on in its new folder, where Claude Code keeps it now.
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    let resumed = kernel
        .api(&format!("/sessions/{id}/resume"), Some(json!({})))
        .await;
    assert_eq!(resumed["session"]["workspace"], json!(moved));
    let there = || -> Vec<Value> {
        std::fs::read_to_string(moved.join("runner-trace.jsonl"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect()
    };
    tokio::time::timeout(Duration::from_secs(20), async {
        while count(&there(), "start") == 0 {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("its runner starts it in its new folder");
    kernel
        .wait(&session, |data| data["session"]["status"] == "connected")
        .await;
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

/// A way a session's harness works, by its key, as its state says it.
fn way(holds: &Value, key: &str) -> Value {
    holds["ways"]
        .as_array()
        .unwrap()
        .iter()
        .find(|way| way["key"] == key)
        .map_or(Value::Null, |way| way["value"].clone())
}

#[tokio::test(flavor = "multi_thread")]
async fn what_a_claude_session_holds_is_read_and_changed_through_claude_code_and_kept_with_it() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let root = fixture.dir.path();
    let other = root.join("other");
    std::fs::create_dir(&other).unwrap();
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code", "workspace":root.join("workspace")})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap().to_owned();
    let path = format!("/sessions/{id}/harness");
    kernel
        .wait(&format!("/sessions/{id}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    // As Claude Code says it, without ZeroLux's own tools among its servers.
    let holds = kernel.api(&path, None).await;
    assert_eq!(
        holds["servers"],
        json!([
            {"name":"linear", "status":"connected", "tools":2, "can":["switch", "again"]},
            {"name":"sentry", "status":"needs-auth", "tools":0, "can":["switch", "again"]},
        ])
    );
    assert_eq!(holds["context"].as_array().unwrap().len(), 3);
    assert_eq!(holds["agents"][0]["name"], "Explore");
    assert_eq!(holds["memory"][0]["tokens"], 2000);
    assert_eq!(holds["skills"][0]["fixed"], true);
    assert_eq!(way(&holds, "fast"), false);
    assert_eq!(way(&holds, "auto_compact"), true);
    assert_eq!(holds["folders"], json!([]));
    assert_eq!(holds["aside"], true);
    // Each change is taken by the Claude Code that runs, and answered with what holds after.
    assert_eq!(
        way(
            &kernel
                .api(&path, Some(json!({"way":"fast", "value":true})))
                .await,
            "fast"
        ),
        true
    );
    let off = kernel
        .api(&path, Some(json!({"server":"linear", "to":"off"})))
        .await;
    assert_eq!(off["servers"][0]["status"], "off");
    // A folder is Claude Code's as it starts: kept, and said to hold from its next start.
    let added = kernel.api(&path, Some(json!({"folder": other}))).await;
    assert_eq!(added["folders"], json!([]));
    assert_eq!(added["later"], json!([{"folder": other}]));
    // What is no change, and what Claude Code does not offer, is refused.
    for refused in [
        json!({"way":"fast"}),
        json!({"server":"sentry", "to":"sign-in"}),
    ] {
        let response = kernel
            .client
            .post(format!("{}/api{path}", kernel.url))
            .json(&refused)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{refused}");
    }
    // Only its own integration says that what it holds changed by itself.
    let told = kernel
        .client
        .post(format!("{}/api/chat/sessions/{id}/harness", kernel.url))
        .json(&json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(told.status(), StatusCode::FORBIDDEN);
    let holds = kernel.api(&path, None).await;
    // Stopped, it says what it last said, and nothing is started to say it.
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    let resting = kernel.api(&path, None).await;
    assert_eq!(resting["servers"], holds["servers"]);
    assert_eq!(resting["ways"], holds["ways"]);
    assert!(resting["next"].is_null());
    assert!(resting.get("beside").is_none());
    assert_eq!(count(&fixture.trace(), "start"), 1);
    // Another run of the kernel still knows it.
    kernel.shutdown().await;
    let kernel = Kernel::start(&fixture, 0).await;
    assert_eq!(kernel.api(&path, None).await["ways"], holds["ways"]);
    assert_eq!(count(&fixture.trace(), "start"), 1);
    // Changed at rest, it goes on first, as when written to: the Claude Code it starts is
    // given what its person chose before, and has the folder from now.
    let changed = kernel
        .api(&path, Some(json!({"way":"thinking", "value":false})))
        .await;
    assert_eq!(way(&changed, "thinking"), false);
    assert_eq!(way(&changed, "fast"), true);
    assert_eq!(changed["servers"][0]["status"], "off");
    assert_eq!(changed["folders"], json!([other]));
    assert!(changed.get("later").is_none());
    let rows = fixture.trace();
    let starts: Vec<&Value> = rows.iter().filter(|row| row["event"] == "start").collect();
    assert_eq!(starts.len(), 2);
    assert!(starts[0]["folders"].is_null());
    assert_eq!(starts[1]["folders"], json!([other]));
    let again: Vec<&Value> = rows
        .iter()
        .skip_while(|row| !std::ptr::eq(*row, starts[1]))
        .filter(|row| row["event"] == "harness")
        .collect();
    assert!(again.iter().any(|row| row["fast"] == true), "{again:?}");
    assert!(
        again
            .iter()
            .any(|row| row["server"] == "linear" && row["enabled"] == false),
        "{again:?}"
    );
    assert!(
        again.iter().any(|row| row["thinking"] == false),
        "{again:?}"
    );
    assert_eq!(
        count(&rows, "input"),
        0,
        "no turn was started for any of it"
    );
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_runner_from_before_says_nothing_of_what_its_claude_code_holds() {
    let fixture = Fixture::new();
    std::fs::write(fixture.dir.path().join("workspace/legacy-harness"), "").unwrap();
    let kernel = Kernel::start(&fixture, 0).await;
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code",
                "workspace":fixture.dir.path().join("workspace")})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap();
    kernel
        .wait(&format!("/sessions/{id}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    // Nothing to read, and no failure of the session: the apps show nothing of it.
    let read = kernel
        .client
        .get(format!("{}/api/sessions/{id}/harness", kernel.url))
        .send()
        .await
        .unwrap();
    assert_eq!(read.status(), StatusCode::NOT_FOUND);
    assert_eq!(
        kernel.api(&format!("/sessions/{id}"), None).await["session"]["status"],
        "connected"
    );
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_command_its_person_runs_in_a_claude_session_starts_no_turn_and_is_written_for_it() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let work = fixture.dir.path().join("workspace");
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code", "workspace":work})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap().to_owned();
    kernel
        .wait(&format!("/sessions/{id}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    // Run by this computer's shell in the session's folder, not by the model.
    let taken = kernel
        .api(
            &format!("/sessions/{id}/input"),
            Some(json!({"text":"! echo ran > made-by-its-person"})),
        )
        .await;
    assert_eq!(taken, json!({}));
    let rows = fixture.wait_trace(|rows| count(rows, "append") == 1).await;
    assert!(work.join("made-by-its-person").is_file());
    assert_eq!(
        rows.iter().find(|row| row["event"] == "append").unwrap()["own"],
        true
    );
    assert_eq!(count(&rows, "input"), 0, "no turn was started for it");
    // Nothing after the ! is no command.
    let empty = kernel
        .client
        .post(format!("{}/api/sessions/{id}/input", kernel.url))
        .json(&json!({"text":"!  "}))
        .send()
        .await
        .unwrap();
    assert_eq!(empty.status(), StatusCode::BAD_REQUEST);
    // Stopped, it goes on for a command as for any words written to it.
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel
        .api(
            &format!("/sessions/{id}/input"),
            Some(json!({"text":"!echo again > made-after-a-stop"})),
        )
        .await;
    let rows = fixture.wait_trace(|rows| count(rows, "append") == 2).await;
    assert!(work.join("made-after-a-stop").is_file());
    assert_eq!(count(&rows, "start"), 2);
    assert_eq!(count(&rows, "input"), 0);
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

/// A command of its person's own is in no turn: it shows on when a turn ends while it runs,
/// what its session holds says it runs, and it is stopped there with no turn at work.
#[tokio::test(flavor = "multi_thread")]
async fn a_command_its_person_runs_shows_on_across_a_turns_end_and_is_stopped_with_no_turn_at_work()
{
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let work = fixture.dir.path().join("workspace");
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code", "workspace":work})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap().to_owned();
    kernel
        .wait(&format!("/sessions/{id}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    let holds = format!("/sessions/{id}/harness");
    let live = format!("/sessions/{id}/live");
    let input = format!("/sessions/{id}/input");
    kernel
        .api(&input, Some(json!({"text":"!echo began; exec sleep 30"})))
        .await;
    let began = std::time::Instant::now();
    // Said to run, as its person's own, with no turn at work.
    let own = kernel
        .wait(&holds, |state| state["beside"][0]["own"] == true)
        .await["beside"][0]
        .clone();
    assert_eq!(own["name"], "echo began; exec sleep 30");
    let shows = |state: &Value| {
        state["items"].as_array().is_some_and(|items| {
            items.iter().any(|item| {
                item["id"] == own["id"]
                    && item["tool"]["input"]["command"] == own["name"]
                    && item["text"]
                        .as_str()
                        .is_some_and(|text| text.contains("began"))
            })
        })
    };
    kernel.wait(&live, shows).await;
    // A turn runs and ends meanwhile, and what it streamed is cleared: the command, which is
    // in none, shows on with whose it is and what it printed.
    kernel.api(&input, Some(json!({"text":"go on"}))).await;
    let asked = kernel
        .wait("/chat/approvals", |value| {
            value["approvals"]
                .as_array()
                .is_some_and(|all| all.len() == 1)
        })
        .await;
    kernel
        .api(
            &format!(
                "/chat/approvals/{}/decision",
                asked["approvals"][0]["id"].as_str().unwrap()
            ),
            Some(json!({"decision":"allow"})),
        )
        .await;
    kernel.wait(&holds, |state| state["next"].is_string()).await;
    kernel.wait(&live, shows).await;
    assert_eq!(count(&fixture.trace(), "append"), 0, "it still runs");
    // Stopped where its state lists it: no turn is interrupted for it.
    kernel.api(&holds, Some(json!({"stop": own["id"]}))).await;
    let rows = fixture.wait_trace(|rows| count(rows, "append") == 1).await;
    assert_eq!(
        rows.iter().find(|row| row["event"] == "append").unwrap()["own"],
        true
    );
    assert!(began.elapsed() < Duration::from_secs(20));
    kernel
        .wait(&holds, |state| state["beside"] == json!([]))
        .await;
    kernel
        .wait(&live, |state| {
            state["items"]
                .as_array()
                .is_some_and(|items| items.iter().all(|item| item["id"] != own["id"]))
        })
        .await;
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_reading_that_answers_late_never_replaces_what_a_later_change_left() {
    let fixture = Fixture::new();
    let kernel = Kernel::start(&fixture, 0).await;
    let work = fixture.dir.path().join("workspace");
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code", "workspace":work})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap().to_owned();
    let path = format!("/sessions/{id}/harness");
    kernel
        .wait(&format!("/sessions/{id}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    // A reading Claude Code is slow to answer, and a change asked for meanwhile.
    std::fs::write(work.join("hold-harness"), "").unwrap();
    let url = format!("{}/api{path}", kernel.url);
    let reading = tokio::spawn(kernel.client.get(&url).send());
    fixture.wait_trace(|rows| count(rows, "holding") == 1).await;
    let changing = tokio::spawn(
        kernel
            .client
            .post(&url)
            .json(&json!({"server":"linear", "to":"off"}))
            .send(),
    );
    tokio::time::sleep(Duration::from_millis(300)).await;
    std::fs::remove_file(work.join("hold-harness")).unwrap();
    let read: Value = reading.await.unwrap().unwrap().json().await.unwrap();
    let changed: Value = changing.await.unwrap().unwrap().json().await.unwrap();
    // Each in its turn: the reading says how it was, the change how it is after it.
    assert_eq!(read["servers"][0]["status"], "connected", "{read}");
    assert_eq!(changed["servers"][0]["status"], "off", "{changed}");
    // What is kept for when it rests is what it said last.
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    assert_eq!(kernel.api(&path, None).await["servers"][0]["status"], "off");
    kernel.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_command_a_harness_cannot_run_is_refused_whole_and_never_reaches_its_model_as_words() {
    let fixture = Fixture::new();
    let work = fixture.dir.path().join("workspace");
    std::fs::write(work.join("legacy-shell"), "").unwrap();
    let kernel = Kernel::start(&fixture, 0).await;
    let started = kernel
        .api(
            "/sessions",
            Some(json!({"harness":"claude-code", "workspace":work})),
        )
        .await;
    let id = started["session"]["id"].as_str().unwrap().to_owned();
    kernel
        .wait(&format!("/sessions/{id}"), |data| {
            data["session"]["status"] == "connected"
        })
        .await;
    let refused = kernel
        .client
        .post(format!("{}/api/sessions/{id}/input", kernel.url))
        .json(&json!({"text":"!echo ran > never-made"}))
        .send()
        .await
        .unwrap();
    // Said to its person, who keeps what they wrote: nothing ran, no turn started, and the
    // session is as it was.
    assert_eq!(refused.status(), StatusCode::BAD_REQUEST);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!work.join("never-made").exists());
    let rows = fixture.trace();
    assert_eq!(count(&rows, "input"), 0);
    assert_eq!(count(&rows, "append"), 0);
    assert!(
        kernel.api(&format!("/sessions/{id}/queue"), None).await["queue"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        kernel.api(&format!("/sessions/{id}"), None).await["session"]["status"],
        "connected"
    );
    kernel
        .api(&format!("/sessions/{id}/stop"), Some(json!({})))
        .await;
    kernel.shutdown().await;
}
