//! What a Codex thread holds besides its words, read from Codex each time it is asked, and
//! the changes Codex takes to it; see `chat_runtime::holds`. Only what its app-server gives.
use std::collections::HashMap;

use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};

use super::CodexSettings;
use crate::codex::CodexRpc;

/// What changes by itself in what a thread holds, as Codex's notices say it.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Held {
    /// What Codex thinks its person writes next, after the turn that ended.
    pub next: Option<String>,
    /// The sign-ins asked for and not ended yet, by server: the page each goes on in.
    signing: HashMap<String, Login>,
    answered: Option<String>,
    prediction: Option<String>,
    /// Counts what Codex said changed, for whoever tells the kernel.
    pub told: u64,
    /// The ways changed during a turn that goes on as it began, by that turn.
    later: HashMap<String, String>,
}

#[derive(Clone, Debug, PartialEq)]
struct Login {
    url: String,
    id: Option<String>,
}

/// How many tools, and whether signed in, is enough to show a server: not its whole inventory.
const SERVERS: &str = "toolsAndAuthOnly";

/// A server as the clients show it, from Codex's status of it.
fn server(status: &Value, signing: &HashMap<String, Login>) -> Option<Value> {
    let name = status["name"].as_str()?;
    let signed_out = status["authStatus"] == "notLoggedIn";
    let said = match status["runtimeStatus"].as_str() {
        Some("connected") if signed_out => "needs-auth",
        Some("connected") => "connected",
        Some("authenticationRequired") => "needs-auth",
        Some("failed" | "cancelled") => "failed",
        Some("disabled") => "off",
        // A server started on demand has the same discovery result as one at rest.
        Some("notStarted") | None if signed_out => "needs-auth",
        Some("notStarted") | None if status["toolsError"].is_string() => "failed",
        Some("notStarted") | None => "connected",
        Some(_) => "starting",
    };
    let mut can = vec!["again"];
    // Codex signs in to the servers that take OAuth: those it says are signed in or out.
    if matches!(status["authStatus"].as_str(), Some("notLoggedIn" | "oAuth")) {
        can.push("sign-in");
    }
    let mut server = json!({"name": name, "status": said, "can": can,
        "tools": status["tools"].as_object().map_or(0, serde_json::Map::len)});
    if let Some(error) = status["toolsError"].as_str() {
        server["error"] = json!(error);
    }
    if let Some(login) = signing.get(name) {
        server["url"] = json!(login.url);
    }
    Some(server)
}

fn servers(listed: Vec<Value>, signing: &HashMap<String, Login>) -> Vec<Value> {
    listed
        .iter()
        .filter_map(|status| server(status, signing))
        .collect()
}

/// The skills of a folder, on or off, as Codex lists them.
fn skills(listed: &Value) -> Vec<Value> {
    listed["data"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|entry| entry["skills"].as_array().cloned().unwrap_or_default())
        .filter_map(|skill| {
            Some(json!({"name": skill["name"].as_str()?,
                "about": skill["interface"]["shortDescription"].as_str()
                    .or(skill["shortDescription"].as_str())
                    .or(skill["description"].as_str())
                    .unwrap_or_default(),
                "on": skill["enabled"] != false}))
        })
        .collect()
}

/// The hooks that run, each with when and what: its command, or what else handles it.
fn hooks(listed: &Value) -> Vec<Value> {
    listed["data"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|entry| entry["hooks"].as_array().cloned().unwrap_or_default())
        .filter(|hook| hook["enabled"] != false)
        .filter_map(|hook| {
            let event = hook["eventName"].as_str()?;
            let when = match hook["matcher"].as_str().filter(|m| !m.is_empty()) {
                Some(matcher) => format!("{event} {matcher}"),
                None => event.to_owned(),
            };
            let command = match hook["handlerType"].as_str()? {
                "command" => hook["command"].as_str()?.to_owned(),
                "mcpTool" => format!(
                    "{} {}",
                    hook["server"].as_str().unwrap_or_default(),
                    hook["tool"].as_str().unwrap_or_default()
                ),
                other => other.to_owned(),
            };
            Some(json!({"when": when, "command": command}))
        })
        .collect()
}

/// What Codex's daemon says of a folder with no thread of it running: its servers, skills
/// and hooks. The rest is a thread's own.
pub(crate) async fn at_rest(rpc: &CodexRpc, workspace: &str) -> Value {
    let (listed, skilled, hooked) = tokio::join!(
        rpc.all("mcpServerStatus/list", json!({"detail": SERVERS})),
        rpc.request("skills/list", json!({"cwds": [workspace]})),
        rpc.request("hooks/list", json!({"cwds": [workspace]})),
    );
    // Only overwrite what the daemon could refresh. An older daemon can
    // support a subset, and a successful empty list must still clear it.
    let mut fresh = json!({});
    if let Ok(listed) = listed {
        fresh["servers"] = json!(servers(listed, &HashMap::new()));
    }
    if let Ok(skilled) = skilled {
        fresh["skills"] = json!(skills(&skilled));
    }
    if let Ok(hooked) = hooked {
        fresh["hooks"] = json!(hooks(&hooked));
    }
    fresh
}

impl CodexSettings {
    /// What Codex said changed by itself in what the thread holds.
    pub(super) fn observe_held(&self, event: &Value) {
        let params = &event["params"];
        let ours = params["threadId"] == self.thread_id;
        match event["method"].as_str().unwrap_or_default() {
            "item/completed" if ours && params["item"]["type"] == "agentMessage" => {
                self.held.send_if_modified(|held| {
                    held.answered = params["turnId"].as_str().map(str::to_owned);
                    false
                });
            }
            "turn/completed" if ours && params["turn"]["status"] == "completed" => {
                let Some(turn) = params["turn"]["id"].as_str() else {
                    return;
                };
                // A personal command also has a turn. Accept only after an assistant reply,
                // which can arrive separately when the final notification omits items.
                if self.held.borrow().answered.as_deref() != Some(turn)
                    && !params["turn"]["items"].as_array().is_some_and(|items| {
                        items.iter().any(|item| item["type"] == "agentMessage")
                    })
                {
                    return;
                }
                self.held.send_if_modified(|held| {
                    held.prediction = Some(turn.to_owned());
                    held.next.take().is_some()
                });
            }
            "thread/prediction/updated" if ours => {
                self.held.send_if_modified(|held| {
                    if held.prediction.is_none()
                        || params["sourceTurnId"].as_str() != held.prediction.as_deref()
                    {
                        return false;
                    }
                    held.next = params["result"]["text"]
                        .as_str()
                        .filter(|text| !text.trim().is_empty())
                        .map(str::to_owned);
                    held.told += 1;
                    true
                });
            }
            // A new turn: what it thought came next was for the one before.
            "turn/started" if ours => {
                self.held.send_if_modified(|held| {
                    held.answered = None;
                    held.prediction = None;
                    held.next.take().is_some()
                });
            }
            "mcpServer/oauthLogin/completed" if ours || params["threadId"].is_null() => {
                self.held.send_modify(|held| {
                    let name = params["name"].as_str().unwrap_or_default();
                    // Older servers omit loginId.
                    if held.signing.get(name).is_some_and(|login| {
                        params["loginId"]
                            .as_str()
                            .zip(login.id.as_deref())
                            .is_none_or(|(ended, current)| ended == current)
                    }) {
                        held.signing.remove(name);
                    }
                    held.told += 1;
                })
            }
            // Its servers are the daemon's, and its skills its folder's: any may be this one's.
            "mcpServer/startupStatus/updated" | "skills/changed" => {
                self.held.send_modify(|held| held.told += 1);
            }
            _ => {}
        }
    }

    /// The ways the thread works that Codex lets one change: its service tier, who answers its
    /// requests, how much of its reasoning it writes.
    fn ways(&self, models: &[Value], config: &Value) -> Vec<Value> {
        let state = self.state.borrow().clone();
        let mut ways = Vec::new();
        let tiers: Vec<&Value> = models
            .iter()
            .find(|model| model["model"] == state["model"])
            .and_then(|model| model["serviceTiers"].as_array())
            .into_iter()
            .flatten()
            .filter(|tier| tier["id"].is_string())
            .collect();
        let tier = state["serviceTier"].as_str();
        match tiers.as_slice() {
            [] => {}
            // One tier besides the usual one: on or off, as it names itself.
            [only] => ways.push(json!({"key": "fast", "label": only["name"],
                "about": only["description"], "near": true,
                "value": tier == only["id"].as_str()})),
            several => {
                let mut options = json!({"standard": "Standard"});
                for tier in several {
                    options[tier["id"].as_str().unwrap_or_default()] = tier["name"].clone();
                }
                ways.push(json!({"key": "fast", "label": "Speed",
                    "about": "Its service tier", "options": options,
                    "value": tier.unwrap_or("standard")}));
            }
        }
        if let Some(reviewer) = state["approvalsReviewer"].as_str() {
            let mut options = json!({"user": "You", "auto_review": "Automatic review"});
            if options.get(reviewer).is_none() {
                options[reviewer] = json!(reviewer);
            }
            ways.push(
                json!({"key": "reviewer", "label": "Who answers its requests",
                "about": "You, or a reviewer that lets safe ones through",
                "value": reviewer, "options": options}),
            );
        }
        let mut options = json!({"auto": "Auto", "concise": "Concise",
            "detailed": "Detailed", "none": "None"});
        // Until Codex says which it writes, it is its own default, and none of these.
        let summary = state["summary"]
            .as_str()
            .or(config["model_reasoning_summary"].as_str())
            .unwrap_or_else(|| {
                options["default"] = json!("Default");
                "default"
            });
        ways.push(json!({"key": "summary", "label": "Reasoning shown",
            "about": "How much of its thinking it writes",
            "value": summary, "options": options}));
        if let Some(turn) = self.turn.borrow().as_ref() {
            let held = self.held.borrow();
            for way in &mut ways {
                if held.later.get(way["key"].as_str().unwrap_or_default()) == Some(turn) {
                    way["about"] = json!("From the next turn");
                }
            }
        }
        ways
    }

    /// What the thread holds now, as Codex says it. What it does not say is left out.
    pub async fn holds(&self) -> Result<Value> {
        let thread = json!({"threadId": self.thread_id});
        let (listed, skilled, hooked, models, config) = tokio::join!(
            self.rpc.all(
                "mcpServerStatus/list",
                json!({"threadId": self.thread_id, "detail": SERVERS}),
            ),
            self.rpc
                .request("skills/list", json!({"cwds": [self.workspace]})),
            self.rpc.request("hooks/list", thread),
            self.rpc
                .all("model/list", json!({"limit": 100, "includeHidden": false})),
            self.rpc
                .request("config/read", json!({"cwd": self.workspace})),
        );
        let state = self.state.borrow().clone();
        let held = self.held.borrow().clone();
        Ok(json!({
            "version": state["thread"]["cliVersion"].as_str().unwrap_or_default(),
            // Codex says how full it is, not with what.
            "context": [],
            "servers": servers(listed.unwrap_or_default(), &held.signing),
            "skills": skills(&skilled.unwrap_or_default()),
            "agents": [],
            "memory": state["instructionSources"].as_array().into_iter().flatten()
                .filter_map(Value::as_str)
                .map(|path| json!({"path": path}))
                .collect::<Vec<_>>(),
            "hooks": hooks(&hooked.unwrap_or_default()),
            "ways": self.ways(
                &models.unwrap_or_default(),
                &config.unwrap_or_default()["config"],
            ),
            "next": held.next,
            // Codex runs its person's own commands in the thread's folder.
            "shell": true,
        }))
    }

    async fn native_way(&self, way: &str, value: &Value) -> Result<(&'static str, Value)> {
        Ok(match (way, value) {
            ("fast", Value::Bool(on)) => {
                let models = self
                    .rpc
                    .all("model/list", json!({"limit": 100, "includeHidden": false}))
                    .await?;
                let model = self.state.borrow()["model"].clone();
                let tier = models
                    .iter()
                    .find(|listed| listed["model"] == model)
                    .and_then(|listed| listed["serviceTiers"][0]["id"].as_str())
                    .context("Codex offers no other speed for this model")?
                    .to_owned();
                ("serviceTier", if *on { json!(tier) } else { Value::Null })
            }
            ("fast", Value::String(tier)) if tier == "standard" => ("serviceTier", Value::Null),
            ("fast", Value::String(_)) => ("serviceTier", value.clone()),
            ("reviewer", Value::String(_)) => ("approvalsReviewer", value.clone()),
            ("summary", Value::String(said))
                if matches!(said.as_str(), "auto" | "concise" | "detailed" | "none") =>
            {
                ("summary", value.clone())
            }
            _ => bail!("Codex does not offer this"),
        })
    }

    /// An empty successful reply confirms the change. Codex sends no notification
    /// when a resumed thread already had this value. Later notices still take effect.
    async fn set_way(&self, field: &str, value: &Value) -> Result<()> {
        self.rpc
            .request(
                "thread/settings/update",
                json!({"threadId":self.thread_id, (field):value}),
            )
            .await?;
        self.state.send_if_modified(|settings| {
            if settings[field] == *value {
                return false;
            }
            settings[field] = value.clone();
            true
        });
        Ok(())
    }

    /// A resume says the tier and reviewer, but may omit the reasoning summary.
    /// Restore each independently so a missing tier cannot block the other choices.
    pub(crate) async fn restore_ways(&self, ways: &Value) {
        for (way, value) in ways.as_object().into_iter().flatten() {
            let result = async {
                let (field, native) = self.native_way(way, value).await?;
                if self.state.borrow()[field] != native {
                    self.set_way(field, &native).await?;
                }
                Ok::<_, anyhow::Error>(())
            }
            .await;
            if let Err(error) = result {
                tracing::warn!(thread = %self.thread_id, way, error = format!("{error:#}"), "Codex did not restore a choice");
            }
        }
    }

    /// One change to what the thread holds, by Codex's own means; then what it holds.
    pub async fn change_held(&self, change: &Value) -> Result<Value> {
        let thread = &self.thread_id;
        if let Some(way) = change["way"].as_str() {
            let (field, native) = self.native_way(way, &change["value"]).await?;
            let turn = self.turn.borrow().clone();
            self.set_way(field, &native).await?;
            if let Some(turn) = turn {
                let now = self
                    .update_turn(json!({"threadId":thread,"turnId":turn,(field):native}))
                    .await?;
                self.held.send_modify(|held| {
                    held.later.retain(|other, at| other != way && *at == turn);
                    if !now {
                        held.later.insert(way.to_owned(), turn);
                    }
                });
            }
        } else if let Some(name) = change["server"].as_str() {
            match change["to"].as_str() {
                Some("sign-in") => {
                    let asked = self
                        .rpc
                        .request(
                            "mcpServer/oauth/login",
                            json!({"name": name, "threadId": thread}),
                        )
                        .await?;
                    let url = asked["authorizationUrl"]
                        .as_str()
                        .context("Codex gave no page to sign in on")?
                        .to_owned();
                    self.held.send_modify(|held| {
                        held.signing.insert(
                            name.to_owned(),
                            Login {
                                url,
                                id: asked["loginId"].as_str().map(str::to_owned),
                            },
                        );
                    });
                }
                // Codex reads its servers' configuration again, and starts those that failed.
                Some("again") => {
                    self.rpc
                        .request("config/mcpServer/reload", Value::Null)
                        .await?;
                }
                _ => bail!("Codex does not offer this"),
            }
        } else if let Some(skill) = change["skill"].as_str() {
            let result = self
                .rpc
                .request(
                    "skills/config/write",
                    json!({"name": skill, "enabled": change["on"] == true}),
                )
                .await?;
            ensure!(
                result["effectiveEnabled"] == change["on"],
                "Codex did not change the skill"
            );
        } else {
            bail!("Codex does not offer this");
        }
        self.holds().await
    }

    /// A command its person runs themselves in the thread's folder, by Codex's own shell
    /// command: started, with its output and how it ends in the thread's record.
    pub async fn shell(&self, command: &str) -> Result<()> {
        self.rpc
            .request(
                "thread/shellCommand",
                json!({"threadId": self.thread_id, "command": command}),
            )
            .await
            .context("Codex did not run the command")?;
        Ok(())
    }

    /// `/review`, as its person types it: Codex's own review, in this thread, of what is not
    /// committed, or of what the words after it name.
    pub(super) async fn review(&self, about: &str) -> Result<()> {
        let target = match about.trim() {
            "" => json!({"type": "uncommittedChanges"}),
            said => json!({"type": "custom", "instructions": said}),
        };
        self.rpc
            .request(
                "review/start",
                json!({"threadId": self.thread_id, "target": target}),
            )
            .await
            .context("Codex did not start the review")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::{SinkExt, StreamExt};
    use std::sync::{Arc, Mutex};
    use tokio::sync::watch;
    use tokio_tungstenite::tungstenite::Message;

    /// A Codex that answers each method with what it is given to say, tells what it is given
    /// to tell after `thread/settings/update`, and notes what it was asked.
    async fn fixture(
        mut said: Value,
        state: Value,
    ) -> (CodexSettings, Arc<Mutex<Vec<Value>>>, CodexRpc) {
        let (rpc, mut socket) = CodexRpc::fixture().await;
        let asked = Arc::new(Mutex::new(Vec::new()));
        let noted = asked.clone();
        tokio::spawn(async move {
            while let Some(Ok(Message::Text(frame))) = socket.next().await {
                let request: Value = serde_json::from_str(&frame).unwrap();
                let Some(id) = request.get("id") else {
                    continue;
                };
                let method = request["method"].as_str().unwrap();
                if method != "initialize" {
                    noted.lock().unwrap().push(request.clone());
                }
                let answer = said.get(method).cloned().unwrap_or(json!({}));
                if method == "skills/config/write"
                    && let Some(skills) = said["skills/list"]["data"][0]["skills"].as_array_mut()
                    && let Some(skill) = skills
                        .iter_mut()
                        .find(|skill| skill["name"] == request["params"]["name"])
                {
                    skill["enabled"] = answer["effectiveEnabled"].clone();
                }
                let reply = if answer["error"].is_string() {
                    json!({"id": id, "error": {"code": -32600, "message": answer["error"]}})
                } else {
                    json!({"id": id, "result": answer})
                };
                socket
                    .send(Message::Text(reply.to_string().into()))
                    .await
                    .unwrap();
                // An explicit reply alone, as when a resumed thread already had this setting.
                if method == "thread/settings/update" && said.get(method).is_none() {
                    let mut settings = request["params"].clone();
                    settings.as_object_mut().unwrap().remove("threadId");
                    let told = json!({"method": "thread/settings/updated",
                        "params": {"threadId": "thread", "threadSettings": settings}});
                    socket
                        .send(Message::Text(told.to_string().into()))
                        .await
                        .unwrap();
                }
            }
        });
        let mut events = rpc.subscribe();
        let control = CodexSettings {
            rpc: rpc.clone(),
            thread_id: "thread".into(),
            workspace: "/fixture".into(),
            state: watch::channel(state).0,
            turn: watch::channel(None).0,
            ready: watch::channel(true).0,
            steered: watch::channel(Vec::new()).0,
            held: watch::channel(Held::default()).0,
        };
        let observing = control.clone();
        tokio::spawn(async move {
            while let Ok(event) = events.recv().await {
                observing.observe(&event);
            }
        });
        (control, asked, rpc)
    }

    fn said() -> Value {
        json!({
            "mcpServerStatus/list": {"data": [
                {"name": "linear", "runtimeStatus": "connected", "authStatus": "oAuth",
                    "tools": {"issues": {}, "create": {}}, "toolsError": null},
                {"name": "sentry", "runtimeStatus": "authenticationRequired",
                    "authStatus": "notLoggedIn", "tools": {}, "toolsError": null},
                {"name": "db", "runtimeStatus": "failed", "authStatus": "unsupported",
                    "tools": {}, "toolsError": "refused"},
                {"name": "slow", "runtimeStatus": "starting", "authStatus": "unknown",
                    "tools": {}, "toolsError": null},
            ], "nextCursor": null},
            "skills/list": {"data": [{"cwd": "/fixture", "errors": [], "skills": [
                {"name": "imagegen", "description": "Makes images", "enabled": true},
                {"name": "sheets", "description": "Long", "shortDescription": "Tables",
                    "enabled": false},
            ]}]},
            "hooks/list": {"data": [{"cwd": "/fixture", "hooks": [
                {"eventName": "stop", "matcher": null, "handlerType": "command",
                    "command": "bun run check", "enabled": true},
                {"eventName": "preToolUse", "matcher": "shell", "handlerType": "prompt",
                    "enabled": true},
                {"eventName": "stop", "matcher": null, "handlerType": "command",
                    "command": "off", "enabled": false},
            ]}]},
            "model/list": {"data": [{"model": "one", "serviceTiers": [
                {"id": "priority", "name": "Fast", "description": "Answers sooner"}]}],
                "nextCursor": null},
            "config/read": {"config": {"model_reasoning_summary": null}},
            "mcpServer/oauth/login": {"authorizationUrl": "https://example.test/sign-in",
                "loginId": "l1"},
            "skills/config/write": {"effectiveEnabled": true},
        })
    }

    fn state() -> Value {
        json!({"thread": {"id": "thread", "cliVersion": "0.177.1"}, "model": "one",
            "serviceTier": null, "approvalsReviewer": "user",
            "instructionSources": ["/home/AGENTS.md", "/fixture/AGENTS.md"]})
    }

    fn way(holds: &Value, key: &str) -> Value {
        holds["ways"]
            .as_array()
            .unwrap()
            .iter()
            .find(|way| way["key"] == key)
            .cloned()
            .unwrap_or(Value::Null)
    }

    #[tokio::test]
    async fn what_a_codex_thread_holds_is_what_codex_itself_says() {
        let (control, asked, _) = fixture(said(), state()).await;
        let holds = control.holds().await.unwrap();
        assert_eq!(holds["version"], "0.177.1");
        assert_eq!(
            holds["servers"],
            json!([
                {"name": "linear", "status": "connected", "tools": 2,
                    "can": ["again", "sign-in"]},
                {"name": "sentry", "status": "needs-auth", "tools": 0,
                    "can": ["again", "sign-in"]},
                {"name": "db", "status": "failed", "tools": 0, "error": "refused",
                    "can": ["again"]},
                {"name": "slow", "status": "starting", "tools": 0, "can": ["again"]},
            ])
        );
        assert_eq!(
            holds["skills"],
            json!([{"name": "imagegen", "about": "Makes images", "on": true},
                {"name": "sheets", "about": "Tables", "on": false}])
        );
        // Without sizes: Codex names its instruction files, not how large they are.
        assert_eq!(
            holds["memory"],
            json!([{"path": "/home/AGENTS.md"}, {"path": "/fixture/AGENTS.md"}])
        );
        // The hooks that run, each by what handles it.
        assert_eq!(
            holds["hooks"],
            json!([{"when": "stop", "command": "bun run check"},
                {"when": "preToolUse shell", "command": "prompt"}])
        );
        assert_eq!(holds["context"], json!([]));
        assert_eq!(holds["agents"], json!([]));
        assert_eq!(holds["shell"], true);
        assert!(holds["next"].is_null());
        // Its one other tier is on or off beside the model, under the name Codex gives it.
        let fast = way(&holds, "fast");
        assert_eq!(fast["value"], false);
        assert_eq!(fast["near"], true);
        assert_eq!(fast["label"], "Fast");
        assert_eq!(way(&holds, "reviewer")["value"], "user");
        // Codex has not said how much reasoning it writes: none of its choices is made up.
        assert_eq!(way(&holds, "summary")["value"], "default");
        // The thread's own servers and hooks were asked for.
        let asked = asked.lock().unwrap();
        let of = |method: &str| {
            asked
                .iter()
                .find(|request| request["method"] == method)
                .unwrap()["params"]
                .clone()
        };
        assert_eq!(of("mcpServerStatus/list")["threadId"], "thread");
        assert_eq!(of("hooks/list")["threadId"], "thread");
        assert_eq!(of("skills/list")["cwds"], json!(["/fixture"]));
    }

    #[tokio::test]
    async fn a_server_started_on_demand_reports_what_codex_discovered_at_rest() {
        let mut reply = said();
        for server in &mut reply["mcpServerStatus/list"]["data"]
            .as_array_mut()
            .unwrap()[..3]
        {
            server["runtimeStatus"] = json!("notStarted");
        }
        let (control, _, rpc) = fixture(reply, state()).await;
        for snapshot in [
            control.holds().await.unwrap(),
            at_rest(&rpc, "/fixture").await,
        ] {
            let servers = &snapshot["servers"];
            assert_eq!(servers[0]["status"], "connected");
            assert_eq!(servers[0]["tools"], 2);
            assert_eq!(servers[1]["status"], "needs-auth");
            assert_eq!(servers[2]["status"], "failed");
            assert_eq!(servers[3]["status"], "starting");
        }
    }

    #[tokio::test]
    async fn an_older_daemon_does_not_clear_saved_lists_it_cannot_refresh() {
        let mut reply = said();
        reply["hooks/list"] = json!({"error":"unknown method"});
        let (_, _, rpc) = fixture(reply, state()).await;
        let fresh = at_rest(&rpc, "/fixture").await;
        assert!(fresh["servers"].is_array());
        assert!(fresh.get("hooks").is_none());
    }

    #[tokio::test]
    async fn what_codex_does_not_say_is_left_out() {
        let refusing = json!({
            "mcpServerStatus/list": {"error": "unknown method"},
            "skills/list": {"error": "unknown method"},
            "hooks/list": {"error": "unknown method"},
            "model/list": {"error": "unknown method"},
            "config/read": {"error": "unknown method"},
        });
        let (control, _, _) = fixture(refusing, json!({"model": "one"})).await;
        let holds = control.holds().await.unwrap();
        for part in ["servers", "skills", "hooks", "memory"] {
            assert_eq!(holds[part], json!([]), "{part}");
        }
        assert!(way(&holds, "fast").is_null());
        assert!(way(&holds, "reviewer").is_null());
    }

    #[tokio::test]
    async fn a_change_is_taken_by_codex_and_what_holds_is_what_it_says_after() {
        let (control, asked, _) = fixture(said(), state()).await;
        let fast = control
            .change_held(&json!({"way": "fast", "value": true}))
            .await
            .unwrap();
        assert_eq!(way(&fast, "fast")["value"], true);
        let reviewed = control
            .change_held(&json!({"way": "reviewer", "value": "auto_review"}))
            .await
            .unwrap();
        assert_eq!(way(&reviewed, "reviewer")["value"], "auto_review");
        let summed = control
            .change_held(&json!({"way": "summary", "value": "concise"}))
            .await
            .unwrap();
        // Said by Codex now, it is one of its own choices.
        assert_eq!(way(&summed, "summary")["value"], "concise");
        assert!(way(&summed, "summary")["options"].get("default").is_none());
        let slower = control
            .change_held(&json!({"way": "fast", "value": false}))
            .await
            .unwrap();
        assert_eq!(way(&slower, "fast")["value"], false);
        // Its sign-in goes on in the page Codex gives, until Codex says it ended.
        let signing = control
            .change_held(&json!({"server": "sentry", "to": "sign-in"}))
            .await
            .unwrap();
        assert_eq!(signing["servers"][1]["url"], "https://example.test/sign-in");
        control.observe(&json!({"method": "mcpServer/oauthLogin/completed",
            "params": {"name": "sentry", "threadId": "thread", "success": true}}));
        assert!(
            control.holds().await.unwrap()["servers"][1]
                .get("url")
                .is_none()
        );
        control
            .change_held(&json!({"server": "db", "to": "again"}))
            .await
            .unwrap();
        control
            .change_held(&json!({"skill": "sheets", "on": true}))
            .await
            .unwrap();
        assert_eq!(control.holds().await.unwrap()["skills"][1]["on"], true);
        // What Codex does not offer is refused, and asks nothing of it.
        let before = asked.lock().unwrap().len();
        for refused in [
            json!({"server": "linear", "to": "off"}),
            json!({"way": "summary", "value": "loud"}),
            json!({"way": "thinking", "value": false}),
            json!({"folder": "/other"}),
            json!({"aside": true}),
        ] {
            assert!(control.change_held(&refused).await.is_err(), "{refused}");
        }
        let asked = asked.lock().unwrap();
        assert_eq!(asked.len(), before);
        let changes: Vec<Value> = asked
            .iter()
            .filter(|request| {
                matches!(
                    request["method"].as_str(),
                    Some(
                        "thread/settings/update"
                            | "mcpServer/oauth/login"
                            | "config/mcpServer/reload"
                            | "skills/config/write"
                    )
                )
            })
            .map(|request| json!([request["method"], request["params"]]))
            .collect();
        assert_eq!(
            changes,
            vec![
                json!(["thread/settings/update", {"threadId": "thread", "serviceTier": "priority"}]),
                json!(["thread/settings/update",
                    {"threadId": "thread", "approvalsReviewer": "auto_review"}]),
                json!(["thread/settings/update", {"threadId": "thread", "summary": "concise"}]),
                json!(["thread/settings/update", {"threadId": "thread", "serviceTier": null}]),
                json!(["mcpServer/oauth/login", {"name": "sentry", "threadId": "thread"}]),
                json!(["config/mcpServer/reload", null]),
                json!(["skills/config/write", {"name": "sheets", "enabled": true}]),
            ]
        );
    }

    #[tokio::test]
    async fn a_resumed_summary_is_confirmed_by_an_empty_reply_without_a_notification() {
        for (answer, expected) in [
            (json!({}), "detailed"),
            (json!({"error":"unsupported"}), "default"),
        ] {
            let mut reply = said();
            reply["thread/settings/update"] = answer;
            let (mut control, _, _) = fixture(reply, state()).await;
            control.state = watch::channel(state()).0;
            control.restore_ways(&json!({"summary":"detailed"})).await;
            assert_eq!(
                way(&control.holds().await.unwrap(), "summary")["value"],
                expected
            );
        }
    }

    #[tokio::test]
    async fn a_resume_restores_only_the_settings_missing_from_the_thread() {
        let (mut control, asked, _) = fixture(said(), state()).await;
        // The driver starts its event loop only after the settings are restored.
        control.state = watch::channel(state()).0;
        control
            .restore_ways(&json!({"fast":true, "reviewer":"user", "summary":"concise"}))
            .await;
        let restored = control.holds().await.unwrap();
        assert_eq!(way(&restored, "fast")["value"], true);
        assert_eq!(way(&restored, "summary")["value"], "concise");
        let calls: Vec<_> = asked
            .lock()
            .unwrap()
            .iter()
            .filter(|request| request["method"] == "thread/settings/update")
            .map(|request| request["params"].clone())
            .collect();
        assert!(
            calls
                .iter()
                .any(|change| change["serviceTier"] == "priority")
        );
        assert!(calls.iter().any(|change| change["summary"] == "concise"));
        assert!(
            calls
                .iter()
                .all(|change| change.get("approvalsReviewer").is_none())
        );
    }

    #[tokio::test]
    async fn a_live_change_reaches_the_running_turn_and_the_thread() {
        let mut reply = said();
        reply["turn/settings/update"] = json!({"status":"applied"});
        let (control, asked, _) = fixture(reply, state()).await;
        control.turn.send_replace(Some("active".into()));
        for (way, value, native) in [
            ("fast", json!(true), "serviceTier"),
            ("reviewer", json!("auto_review"), "approvalsReviewer"),
            ("summary", json!("concise"), "summary"),
        ] {
            control
                .change_held(&json!({"way":way,"value":value}))
                .await
                .unwrap();
            let calls = asked.lock().unwrap();
            let params = |method: &str| {
                calls
                    .iter()
                    .rev()
                    .find(|call| call["method"] == method)
                    .unwrap()["params"]
                    .clone()
            };
            let active = params("turn/settings/update");
            assert_eq!(active["turnId"], "active");
            assert_eq!(active[native], params("thread/settings/update")[native]);
        }
    }

    #[tokio::test]
    async fn a_change_the_running_turn_does_not_take_holds_from_the_next_one() {
        let mut reply = said();
        reply["turn/settings/update"] = json!({"error": "needs a feature that is off"});
        let (control, asked, _) = fixture(reply, state()).await;
        let about = way(&control.holds().await.unwrap(), "fast")["about"].clone();
        control.turn.send_replace(Some("active".into()));
        let change = |way: &str, value: Value| json!({"way": way, "value": value});
        let holds = control
            .change_held(&change("fast", json!(true)))
            .await
            .unwrap();
        assert_eq!(way(&holds, "fast")["value"], true);
        assert_ne!(way(&holds, "fast")["about"], about);
        // Another one waits beside it.
        let both = control
            .change_held(&change("summary", json!("concise")))
            .await
            .unwrap();
        assert_ne!(way(&both, "fast")["about"], about);
        assert_eq!(way(&both, "summary")["about"], way(&both, "fast")["about"]);
        assert!(asked.lock().unwrap().iter().any(|call| {
            call["method"] == "thread/settings/update"
                && call["params"]["serviceTier"] == "priority"
        }));
        // The next turn runs with it.
        control.turn.send_replace(Some("next".into()));
        let next = control.holds().await.unwrap();
        assert_eq!(way(&next, "fast")["value"], true);
        assert_eq!(way(&next, "fast")["about"], about);
    }

    #[tokio::test]
    async fn an_ineffective_skill_change_is_not_confirmed() {
        let mut reply = said();
        reply["skills/config/write"] = json!({"effectiveEnabled":false});
        let (control, _, _) = fixture(reply, state()).await;
        assert!(
            control
                .change_held(&json!({"skill":"sheets","on":true}))
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn explicit_goal_changes_identify_the_person_as_the_source() {
        let mut reply = said();
        reply["thread/goal/set"] = json!({"goal":{"objective":"run","status":"active"}});
        reply["thread/goal/clear"] = json!({"cleared":true});
        let (control, asked, _) = fixture(reply, state()).await;
        control
            .request(&json!({"method":"set_goal","objective":"run"}))
            .await
            .unwrap();
        control
            .request(&json!({"method":"clear_goal"}))
            .await
            .unwrap();
        let requests = asked.lock().unwrap();
        assert_eq!(requests.len(), 2);
        assert!(
            requests
                .iter()
                .all(|request| request["params"]["origin"] == "user")
        );
    }

    #[tokio::test]
    async fn a_login_on_another_thread_or_an_older_login_does_not_close_this_one() {
        let (control, _, _) = fixture(said(), state()).await;
        let signing = control
            .change_held(&json!({"server":"sentry","to":"sign-in"}))
            .await
            .unwrap();
        for (thread, login) in [("other", "l1"), ("thread", "previous")] {
            control.observe(&json!({"method":"mcpServer/oauthLogin/completed",
                "params":{"threadId":thread,"loginId":login,"name":"sentry","success":true}}));
            assert_eq!(
                control.holds().await.unwrap()["servers"][1]["url"],
                signing["servers"][1]["url"]
            );
        }
        control.observe(&json!({"method":"mcpServer/oauthLogin/completed",
            "params":{"threadId":"thread","loginId":"l1","name":"sentry","success":true}}));
        assert!(
            control.holds().await.unwrap()["servers"][1]
                .get("url")
                .is_none()
        );
    }

    #[tokio::test]
    async fn native_predictions_expire_at_the_next_turn_without_requesting_inference() {
        let (control, asked, _) = fixture(said(), state()).await;
        control.observe(&json!({"method":"turn/completed","params":{"threadId":"thread",
            "turn":{"id":"shell","status":"completed","items":[{"type":"commandExecution","source":"userShell"}]}}}));
        for (thread, status) in [
            ("other", "completed"),
            ("thread", "failed"),
            ("thread", "interrupted"),
            ("thread", "completed"),
        ] {
            control.observe(&json!({"method":"turn/completed","params":{"threadId":thread,
                "turn":{"id":"a","status":status,"items":[{"type":"agentMessage","text":"done"}]}}}));
        }
        control.observe(
            &json!({"method":"turn/started","params":{"threadId":"thread","turn":{"id":"b"}}}),
        );
        control.observe(&json!({"method":"thread/prediction/updated","params":{"threadId":"thread","sourceTurnId":"a","result":{"type":"completed","text":"obsolete"}}}));
        assert!(control.holds().await.unwrap()["next"].is_null());
        assert!(
            asked
                .lock()
                .unwrap()
                .iter()
                .all(|request| request["method"] != "thread/prediction/request")
        );
    }

    #[tokio::test]
    async fn what_changes_by_itself_is_told_and_its_next_words_last_until_the_next_turn() {
        let (control, _, _) = fixture(said(), state()).await;
        let mut held = control.held.subscribe();
        let tell = |method: &str, params: Value| {
            control.observe(&json!({"method": method, "params": params}));
        };
        tell(
            "item/completed",
            json!({"threadId":"thread","turnId":"t1","item":{"type":"agentMessage","text":"ok"}}),
        );
        tell(
            "turn/completed",
            json!({"threadId":"thread", "turn":{"id":"t1","status":"completed"}}),
        );
        tell(
            "thread/prediction/updated",
            json!({"threadId": "thread", "sourceTurnId": "t1",
            "result": {"type": "completed", "text": "Run the tests"}}),
        );
        assert!(held.has_changed().unwrap());
        assert_eq!(control.holds().await.unwrap()["next"], "Run the tests");
        // Another thread's is not this one's.
        tell(
            "thread/prediction/updated",
            json!({"threadId": "other", "sourceTurnId": "t1",
            "result": {"type": "completed", "text": "Not mine"}}),
        );
        assert_eq!(control.held.borrow().next.as_deref(), Some("Run the tests"));
        tell(
            "turn/started",
            json!({"threadId": "thread", "turn": {"id": "t2"}}),
        );
        assert!(control.holds().await.unwrap()["next"].is_null());
        let told = control.held.borrow().told;
        tell("skills/changed", json!({}));
        tell(
            "mcpServer/startupStatus/updated",
            json!({"threadId": null, "name": "db", "status": "failed"}),
        );
        assert_eq!(control.held.borrow().told, told + 2);
        held.borrow_and_update();
    }

    #[tokio::test]
    async fn a_command_and_a_review_go_to_codex_as_its_own_requests() {
        let (control, asked, rpc) = fixture(said(), state()).await;
        // As the kernel asks them of any harness, here or on another computer.
        control
            .request(&json!({"method": "shell", "command": "git status"}))
            .await
            .unwrap();
        control
            .input("/review", crate::model::InputMode::Steer, &[], None)
            .await
            .unwrap();
        control
            .input(
                "/review the branch main ",
                crate::model::InputMode::Queue,
                &[],
                None,
            )
            .await
            .unwrap();
        let asked_whole = control
            .request(&json!({"method": "harness"}))
            .await
            .unwrap();
        assert_eq!(asked_whole["harness"]["version"], "0.177.1");
        let changed = control
            .request(&json!({"method": "harness_change",
                "change": {"skill": "sheets", "on": true}}))
            .await
            .unwrap();
        assert!(changed["harness"]["skills"].is_array());
        let resting = at_rest(&rpc, "/fixture").await;
        // With no thread of it running, Codex still says its servers, skills and hooks.
        assert_eq!(resting["servers"].as_array().unwrap().len(), 4);
        assert_eq!(resting["skills"].as_array().unwrap().len(), 2);
        assert_eq!(resting["hooks"].as_array().unwrap().len(), 2);
        let asked = asked.lock().unwrap();
        assert_eq!(
            asked[0],
            json!({"id": asked[0]["id"], "method": "thread/shellCommand",
                "params": {"threadId": "thread", "command": "git status"}})
        );
        assert_eq!(
            asked[1]["params"]["target"],
            json!({"type": "uncommittedChanges"})
        );
        assert_eq!(
            asked[2]["params"]["target"],
            json!({"type": "custom", "instructions": "the branch main"})
        );
        let unthreaded: Vec<&Value> = asked
            .iter()
            .filter(|request| request["method"] == "mcpServerStatus/list")
            .collect();
        // The last one asked of no thread: the folder's, as its daemon has it at rest.
        assert!(
            unthreaded.last().unwrap()["params"]
                .get("threadId")
                .is_none()
        );
    }
}
