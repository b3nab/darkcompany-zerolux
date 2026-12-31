//! Settings controls on an already attached Codex thread. No resume, prompt, or replay.
use std::{collections::HashSet, time::Duration};

use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use tokio::sync::watch;

use crate::{
    agent_settings::{ModelOption, NativeSettings, codex_values},
    codex::CodexRpc,
    model::AgentSettings,
    store::Error,
};

mod holds;
#[cfg(test)]
mod tests;

pub(crate) use holds::{Held, at_rest};

#[derive(Clone)]
pub(crate) struct CodexSettings {
    pub rpc: CodexRpc,
    pub thread_id: String,
    /// The thread's folder, where its skills are found.
    pub workspace: String,
    pub state: watch::Sender<Value>,
    pub turn: watch::Sender<Option<String>>,
    pub ready: watch::Sender<bool>,
    /// The owner's inputs steered into the running turn that Codex has not taken yet: they
    /// wait like those in its queue, but can no longer be taken back.
    pub steered: watch::Sender<Vec<crate::live::Queued>>,
    /// What changes by itself in what the thread holds; see `holds`.
    pub held: watch::Sender<Held>,
}

impl CodexSettings {
    pub fn values(&self) -> AgentSettings {
        codex_values(&self.state.borrow())
    }

    pub fn observe(&self, event: &Value) {
        self.observe_held(event);
        if event["params"]["threadId"] != self.thread_id {
            return;
        }
        if event["method"] == "thread/settings/updated" {
            let native = &event["params"]["threadSettings"];
            if !native.is_object() {
                return;
            }
            let mut current = self.state.borrow().clone();
            for (source, target) in [
                ("model", "model"),
                ("effort", "reasoningEffort"),
                ("approvalPolicy", "approvalPolicy"),
                ("sandboxPolicy", "sandbox"),
                ("collaborationMode", "collaborationMode"),
                ("approvalsReviewer", "approvalsReviewer"),
                ("serviceTier", "serviceTier"),
                ("summary", "summary"),
            ] {
                if let Some(value) = native.get(source) {
                    current[target] = value.clone();
                }
            }
            self.state.send_replace(current);
        }
        // A steered input leaves the waiting ones once Codex takes it into the turn.
        if event["method"] == "item/started" || event["method"] == "item/completed" {
            let item = &event["params"]["item"];
            if item["type"] == "userMessage"
                && let Some(id) = item["clientId"].as_str()
            {
                self.remove_steer(id);
            }
        }
        // The kernel checks the record for unobserved steers and keeps any missing ones.
        if event["method"] == "turn/completed" {
            self.steered.send_if_modified(|steered| {
                if steered.is_empty() {
                    return false;
                }
                tracing::warn!(
                    thread = %self.thread_id,
                    inputs = steered.len(),
                    "Steered input not seen in its turn"
                );
                steered.clear();
                true
            });
        }
    }

    fn remove_steer(&self, id: &str) {
        self.steered.send_if_modified(|steered| {
            let before = steered.len();
            steered.retain(|queued| queued.id != id);
            steered.len() != before
        });
    }

    /// The owner's own input, typed into the thread from ZeroLux. Steered, it joins the
    /// running turn; queued, it waits in Codex's queue and starts the next one; with
    /// interrupt, the running turn stops first. `$name` names one of the thread's skills.
    /// An unconfirmed send is never repeated. Sent under the ID ZeroLux keeps it by, when it
    /// does: Codex names the input by it in the thread's record. Returns true for an
    /// accepted steer, which needs a durable copy until Codex records it.
    pub async fn input(
        &self,
        text: &str,
        mode: crate::model::InputMode,
        images: &[String],
        id: Option<&str>,
    ) -> Result<bool> {
        // Codex's own review, as its person asks for it in its terminal.
        if images.is_empty()
            && let Some(about) = text.trim().strip_prefix("/review")
            && (about.is_empty() || about.starts_with(char::is_whitespace))
        {
            if mode == crate::model::InputMode::Interrupt {
                self.interrupt().await?;
            }
            self.review(about).await?;
            return Ok(false);
        }
        let id = id.map_or_else(|| uuid::Uuid::new_v4().to_string(), str::to_owned);
        let mut input = Vec::new();
        if !text.trim().is_empty() {
            input.push(json!({"type": "text", "text": text}));
        }
        input.extend(
            images
                .iter()
                .map(|path| json!({"type": "localImage", "path": path})),
        );
        if text.contains('$') {
            for skill in self.skills().await? {
                let named = format!("${}", skill["name"].as_str().unwrap_or_default());
                if text
                    .split(|c: char| c.is_whitespace())
                    .any(|word| word == named)
                {
                    input.push(json!({"type":"skill","name":skill["name"],"path":skill["path"]}));
                }
            }
        }
        let input = Value::Array(input);
        if mode == crate::model::InputMode::Interrupt {
            self.interrupt().await?;
        }
        let running = self.turn.borrow().clone();
        if let Some(turn) = running.filter(|_| mode == crate::model::InputMode::Steer) {
            // Either the input or the end of the turn may arrive before the RPC reply.
            self.steered.send_modify(|steered| {
                steered.push(crate::live::Queued {
                    id: id.clone(),
                    text: summary(&input),
                    changeable: false,
                })
            });
            match self
                .rpc
                .request(
                    "turn/steer",
                    json!({"threadId": self.thread_id, "expectedTurnId": turn,
                        "clientUserMessageId": &id, "input": input}),
                )
                .await
            {
                Ok(_) => return Ok(true),
                // Only a refusal proves nothing was delivered: the turn ended or cannot be
                // steered, so the input waits for the next turn.
                Err(error)
                    if error
                        .downcast_ref::<crate::codex::Rejected>()
                        .is_some_and(|refusal| refusal.0 == crate::codex::INVALID_REQUEST) =>
                {
                    self.remove_steer(&id)
                }
                Err(error) => {
                    self.remove_steer(&id);
                    return Err(
                        error.context("Codex did not confirm the input; it was not sent again")
                    );
                }
            }
        }
        let added = self
            .rpc
            .request(
                "thread/queue/add",
                json!({"threadId": self.thread_id, "clientUserMessageId": id, "input": input}),
            )
            .await
            .context("Codex did not confirm the input; it was not sent again")?;
        // Codex holds its queue after an interrupted turn until it is started again. ZeroLux
        // keeps the queue itself: with no turn running, what it hands Codex starts one now.
        if mode == crate::model::InputMode::Interrupt || self.turn.borrow().is_none() {
            let item = added["queuedSubmission"]["id"].as_str();
            if let Err(error) = self.start_queue(item).await
                && let Some(item) = item
                && self.waits_unstarted(item).await
                // Taken back out of Codex's queue, it is ZeroLux's to keep and hand over
                // again; one Codex took meanwhile is in its turn.
                && self.unqueue(item).await.is_ok()
            {
                return Err(error.context("Codex did not start a turn for the input"));
            }
        }
        Ok(false)
    }

    /// Starts Codex's queue from `item`. A refusal means Codex started it by itself, or a turn
    /// already runs, which takes it when it ends; or that Codex cannot start a turn now.
    pub(crate) async fn start_queue(&self, item: Option<&str>) -> Result<()> {
        let mut params = json!({"threadId": self.thread_id});
        if let Some(item) = item {
            params["queuedSubmissionId"] = json!(item);
        }
        self.rpc
            .request("thread/queue/start", params)
            .await
            .inspect_err(|error| {
                tracing::debug!(
                    thread = %self.thread_id,
                    error = format!("{error:#}"),
                    "Codex's queue was not started"
                );
            })
            .map(drop)
    }

    /// Whether an input Codex would not start still waits in its queue with no turn to take
    /// it: there it would wait in silence, on a thread at rest. Looked at for a moment, as
    /// a turn that is starting says so a little after.
    async fn waits_unstarted(&self, item: &str) -> bool {
        for _ in 0..10 {
            if self.turn.borrow().is_some() {
                return false;
            }
            let waits = self
                .submissions()
                .await
                .is_ok_and(|listed| listed.iter().any(|queued| queued["id"] == item));
            if !waits {
                return false;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        true
    }

    /// After a turn that was stopped, Codex holds its queue until it is started again: what
    /// waits there starts the next turn, instead of waiting on a thread at rest.
    pub async fn start_held(&self) {
        let waits = self
            .rpc
            .request(
                "thread/queue/list",
                json!({"threadId": self.thread_id, "limit": 1}),
            )
            .await
            .is_ok_and(|listed| {
                listed["data"]
                    .as_array()
                    .is_some_and(|waiting| !waiting.is_empty())
            });
        if waits {
            let _ = self.start_queue(None).await;
        }
    }

    /// The thread's skills, enabled, for its folder.
    async fn skills(&self) -> Result<Vec<Value>> {
        let listed = self
            .rpc
            .request("skills/list", json!({"cwds": [self.workspace]}))
            .await
            .context("Codex did not list its skills")?;
        Ok(listed["data"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|entry| entry["skills"].as_array().cloned().unwrap_or_default())
            .filter(|skill| skill["enabled"] != false && skill["name"].is_string())
            .collect())
    }

    /// Codex's skills, as what the owner types to use them: it lists no other command.
    pub async fn commands(&self) -> Result<Vec<crate::model::SessionCommand>> {
        Ok(self
            .skills()
            .await?
            .into_iter()
            .map(|skill| {
                let name = skill["name"].as_str().unwrap_or_default().to_owned();
                crate::model::SessionCommand {
                    invoke: format!("${name}"),
                    description: skill["interface"]["shortDescription"]
                        .as_str()
                        .or(skill["shortDescription"].as_str())
                        .or(skill["description"].as_str())
                        .unwrap_or_default()
                        .to_owned(),
                    argument_hint: None,
                    name,
                    does: None,
                    runs: false,
                }
            })
            .collect())
    }

    /// Stops the commands its agent left running.
    pub async fn stop_background(&self) -> Result<()> {
        self.rpc
            .request(
                "thread/backgroundTerminals/clean",
                json!({"threadId": self.thread_id}),
            )
            .await
            .context("Codex did not stop its background commands")
            .map(drop)
    }

    async fn submissions(&self) -> Result<Vec<Value>> {
        self.rpc
            .all(
                "thread/queue/list",
                json!({"threadId": self.thread_id, "limit": 100}),
            )
            .await
            .context("Codex did not list its queue")
    }

    /// What waits for this thread, oldest first: what was steered into the running turn and
    /// Codex has not taken yet, then Codex's queue. The native id edits an entry, but only
    /// its client id identifies the same submission to a kernel recovering a lost receipt.
    pub async fn queue(&self) -> Result<(Vec<crate::live::Queued>, Vec<String>)> {
        let listed = self.submissions().await?;
        let reading = listed
            .iter()
            .filter_map(|item| item["clientUserMessageId"].as_str().map(str::to_owned))
            .collect();
        let mut waiting = self.steered.borrow().clone();
        waiting.extend(listed.iter().filter_map(|queued| {
            queued["input"].as_array()?;
            Some(crate::live::Queued {
                id: queued["id"].as_str()?.to_owned(),
                text: summary(&queued["input"]),
                changeable: true,
            })
        }));
        Ok((waiting, reading))
    }

    /// What goes on beside its turns: the commands its agent left running, which end when Codex
    /// puts the thread away, and the subagents at work.
    async fn beside(&self) -> Result<Vec<Value>> {
        let mut beside = self
            .rpc
            .all(
                "thread/backgroundTerminals/list",
                json!({"threadId": self.thread_id}),
            )
            .await?;
        let spawned = crate::codex::spawned(&self.rpc, &self.thread_id).await?;
        beside.extend(
            spawned
                .into_iter()
                .filter(|thread| thread["status"]["type"] == "active"),
        );
        Ok(beside)
    }

    /// A control asked as the pi and Claude integrations are, `{method, ...}`: how a joined
    /// computer is asked for its Codex sessions.
    pub async fn request(&self, request: &Value) -> Result<Value> {
        let text = |key: &str| request[key].as_str().unwrap_or_default().to_owned();
        Ok(match request["method"].as_str().unwrap_or_default() {
            "input" => {
                let mode = serde_json::from_value(request["mode"].clone()).unwrap_or_default();
                let images: Vec<String> = request["images"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|image| image["path"].as_str().map(str::to_owned))
                    .collect();
                let held = self
                    .input(&text("text"), mode, &images, request["ids"][0].as_str())
                    .await?;
                if held {
                    json!({"held": true})
                } else {
                    json!({})
                }
            }
            "edit_input" => {
                let turn = request["turn"]
                    .as_str()
                    .context("Choose a Codex turn to edit")?;
                let input = request["text"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .context("Write something to send")?;
                // Codex rewinds the whole turn: the inputs it was given before this one go to it
                // again, in their order, then the corrected one.
                let mut inputs = match &request["inputs"] {
                    Value::Null => Vec::new(),
                    Value::Array(inputs)
                        if inputs.iter().all(|input| {
                            input.as_array().is_some_and(|parts| !parts.is_empty())
                        }) =>
                    {
                        inputs.clone()
                    }
                    _ => bail!("Invalid inputs of the turn"),
                };
                inputs.push(json!([{"type":"text","text":input}]));
                // Revert itself interrupts an active turn. Only an acknowledged revert may start
                // replacement work; a missing reply is never grounds to issue either call again.
                let reverted = self
                    .rpc
                    .request(
                        "thread/revert",
                        json!({"threadId":self.thread_id, "beforeTurnId":turn}),
                    )
                    .await?;
                ensure!(
                    reverted["thread"]["id"] == self.thread_id,
                    "Codex did not confirm the edited thread"
                );
                crate::native_output::codex_record(&self.thread_id, &reverted["thread"]["path"]);
                self.replay(inputs)
                    .await
                    .context("The thread was rewound; Codex did not confirm the corrected input")?;
                reverted
            }
            "interrupt" => json!({"interrupted": self.interrupt().await?}),
            "compact" => {
                self.compact().await?;
                json!({})
            }
            "commands" => json!({"commands": self.commands().await?}),
            "harness" => json!({"harness": self.holds().await?}),
            "harness_change" => json!({"harness": self.change_held(&request["change"]).await?}),
            "shell" => {
                self.shell(&text("command")).await?;
                json!({})
            }
            "requeue" => {
                self.requeue(&text("item"), &text("text")).await?;
                json!({})
            }
            "unqueue" => {
                self.unqueue(&text("item")).await?;
                json!({})
            }
            "beside" => json!({"beside": self.beside().await?}),
            "stop_background" => {
                self.stop_background().await?;
                json!({})
            }
            "goal" => json!({"goal": self.goal().await?}),
            "set_goal" => json!({"goal": self.set_goal(
                request["objective"].as_str(),
                request["status"].as_str(),
                request["token_budget"].as_i64(),
            )
            .await?}),
            "clear_goal" => {
                self.clear_goal().await?;
                json!({})
            }
            // As the pi and Claude integrations answer it: read, or with `values` changed.
            "settings" => {
                let settings = match request.get("values").filter(|values| !values.is_null()) {
                    Some(values) => {
                        let patch: AgentSettings = serde_json::from_value(values.clone())?;
                        self.apply(&patch, request["check"] == true).await?
                    }
                    None => self.read().await?,
                };
                json!({"settings": settings})
            }
            other => bail!("This computer's Codex control does not know `{other}`; update it"),
        })
    }

    /// Inputs given again to a rewound thread, in order: the first starts a turn, the others
    /// join it as they had joined the turn rewound. One that finds the turn ended starts the
    /// next. An unconfirmed send is never repeated.
    async fn replay(&self, inputs: Vec<Value>) -> Result<()> {
        let mut turn: Option<String> = None;
        for input in inputs {
            if let Some(running) = &turn {
                match self
                    .rpc
                    .request(
                        "turn/steer",
                        json!({"threadId": self.thread_id, "expectedTurnId": running,
                            "input": input}),
                    )
                    .await
                {
                    Ok(_) => continue,
                    // Only a refusal proves nothing was delivered: the turn has ended.
                    Err(error)
                        if error
                            .downcast_ref::<crate::codex::Rejected>()
                            .is_some_and(|refusal| refusal.0 == crate::codex::INVALID_REQUEST) => {}
                    Err(error) => return Err(error),
                }
            }
            let started = self
                .rpc
                .request(
                    "turn/start",
                    json!({"threadId": self.thread_id, "input": input}),
                )
                .await?;
            turn = started["turn"]["id"].as_str().map(str::to_owned);
        }
        Ok(())
    }

    /// Takes a waiting input out of Codex's queue.
    pub async fn unqueue(&self, item: &str) -> Result<()> {
        let result = self
            .rpc
            .request(
                "thread/queue/delete",
                json!({"threadId": self.thread_id, "queuedSubmissionId": item}),
            )
            .await
            .context("Codex did not take the input out of its queue")?;
        ensure!(
            result["deleted"] == true,
            "Codex did not take the input out of its queue"
        );
        Ok(())
    }

    /// Editing the words must leave the other parts of the submission intact.
    pub async fn requeue(&self, item: &str, text: &str) -> Result<()> {
        let listed = self.submissions().await?;
        let previous = listed
            .iter()
            .find(|queued| queued["id"] == item)
            .and_then(|queued| queued["input"].as_array())
            .context("Codex no longer lists the input")?;
        let mut input = vec![json!({"type": "text", "text": text})];
        input.extend(
            previous
                .iter()
                .filter(|part| part["type"] != "text")
                .cloned(),
        );
        let result = self
            .rpc
            .request(
                "thread/queue/update",
                json!({"threadId": self.thread_id, "queuedSubmissionId": item,
                    "input": input}),
            )
            .await
            .context("Codex did not change the waiting input")?;
        ensure!(
            result["queuedSubmission"]["id"] == item,
            "Codex did not confirm the changed input"
        );
        Ok(())
    }

    /// The goal the thread works toward, as Codex keeps it.
    pub async fn goal(&self) -> Result<Option<crate::live::Goal>> {
        let reply = self
            .rpc
            .request("thread/goal/get", json!({"threadId": self.thread_id}))
            .await
            .context("Codex did not say the thread's goal")?;
        Ok(crate::live::Goal::from_codex(&reply["goal"]))
    }

    /// Sets the thread's goal, or changes what is given of it: Codex then works toward it
    /// across turns, within the token budget when there is one.
    pub async fn set_goal(
        &self,
        objective: Option<&str>,
        status: Option<&str>,
        token_budget: Option<i64>,
    ) -> Result<crate::live::Goal> {
        let mut params = json!({"threadId": self.thread_id,"origin":"user"});
        if let Some(objective) = objective {
            params["objective"] = json!(objective);
        }
        if let Some(status) = status {
            params["status"] = json!(match status {
                "usage_limited" => "usageLimited",
                "budget_limited" => "budgetLimited",
                status => status,
            });
        }
        if let Some(budget) = token_budget {
            params["tokenBudget"] = json!(budget);
        }
        let reply = self
            .rpc
            .request("thread/goal/set", params)
            .await
            .context("Codex did not set the goal")?;
        crate::live::Goal::from_codex(&reply["goal"]).context("Codex did not return the goal")
    }

    /// The thread no longer has a goal.
    pub async fn clear_goal(&self) -> Result<()> {
        self.rpc
            .request(
                "thread/goal/clear",
                json!({"threadId": self.thread_id,"origin":"user"}),
            )
            .await
            .context("Codex did not clear the goal")?;
        Ok(())
    }

    /// Stops the running turn, whoever started it. No turn running: nothing to stop.
    pub async fn interrupt(&self) -> Result<bool> {
        let Some(turn) = self.turn.borrow().clone() else {
            return Ok(false);
        };
        self.rpc
            .request(
                "turn/interrupt",
                json!({"threadId": self.thread_id, "turnId": turn}),
            )
            .await
            .context("Codex did not confirm the interruption")?;
        Ok(true)
    }

    /// Starts summarizing the thread's older history; Codex records the compaction itself.
    /// Not while a turn runs: compacting would cut it short.
    pub async fn compact(&self) -> Result<()> {
        ensure!(
            self.turn.borrow().is_none(),
            "Codex is working: wait for the turn to end or interrupt it"
        );
        self.rpc
            .request("thread/compact/start", json!({"threadId": self.thread_id}))
            .await
            .context("Codex did not confirm the compaction")?;
        Ok(())
    }

    pub async fn read(&self) -> Result<NativeSettings> {
        let models = models(&self.rpc).await?;
        let mut editable = Vec::new();
        if *self.ready.borrow() {
            editable.extend(["model".into(), "effort".into(), "collaboration_mode".into()]);
            if self.turn.borrow().is_none() {
                editable.extend(["approval_policy".into(), "sandbox".into()]);
            }
        }
        Ok(NativeSettings {
            values: self.values(),
            models,
            editable,
        })
    }

    /// Changes the running turn too, once the thread's next ones are changed; false when it goes
    /// on as it began, as Codex takes only some changes during a turn.
    async fn update_turn(&self, params: Value) -> Result<bool> {
        let result = match self.rpc.request("turn/settings/update", params).await {
            Err(error) if error.downcast_ref::<crate::codex::Rejected>().is_some() => {
                tracing::info!(
                    thread = %self.thread_id,
                    error = format!("{error:#}"),
                    "Codex changes this from the next turn"
                );
                return Ok(false);
            }
            result => result?,
        };
        // targetUnavailable means that exact turn ended. Never start or replay one here.
        ensure!(
            matches!(
                result["status"].as_str(),
                Some("applied" | "targetUnavailable")
            ),
            "Codex did not confirm the running turn's settings"
        );
        Ok(true)
    }

    pub async fn apply(&self, patch: &AgentSettings, check: bool) -> Result<NativeSettings> {
        let before = self.read().await?;
        before.validate(patch)?;
        let policy = patch
            .approval_policy
            .as_deref()
            .map(|value| match value {
                "untrusted" | "on-request" | "never" => Ok(value),
                _ => Err(Error::Invalid("Unknown Codex approval policy".into())),
            })
            .transpose()?;
        let sandbox = patch
            .sandbox
            .as_deref()
            .map(|value| match value {
                "read-only" => Ok(json!({"type":"readOnly"})),
                "workspace-write" => Ok(json!({"type":"workspaceWrite"})),
                "danger-full-access" => Ok(json!({"type":"dangerFullAccess"})),
                _ => Err(Error::Invalid("Unknown Codex sandbox".into())),
            })
            .transpose()?;
        if check || patch.fields().iter().all(|(_, value)| value.is_none()) {
            return Ok(before);
        }
        let turn = self.turn.borrow().clone();
        if turn.is_some() && (policy.is_some() || sandbox.is_some()) {
            return Err(
                Error::Invalid("Change approval policy and sandbox between turns".into()).into(),
            );
        }
        let mut params = json!({"threadId":self.thread_id});
        if let Some(value) = &patch.model
            && patch.model != before.values.model
        {
            params["model"] = json!(value);
        }
        if let Some(value) = &patch.effort
            && patch.effort != before.values.effort
        {
            params["effort"] = json!(value);
        }
        if let Some(value) = policy
            && patch.approval_policy != before.values.approval_policy
        {
            params["approvalPolicy"] = json!(value);
        }
        if let Some(value) = sandbox
            && patch.sandbox != before.values.sandbox
        {
            params["sandboxPolicy"] = value;
        }
        // Planning first, or acting: Codex's mode for the next turns, with the model and
        // effort they run with.
        if let Some(mode) = &patch.collaboration_mode
            && patch.collaboration_mode != before.values.collaboration_mode
        {
            params["collaborationMode"] = json!({"mode": mode, "settings": {
                "model": patch.model.as_ref().or(before.values.model.as_ref()),
                "reasoning_effort": patch.effort.as_ref().or(before.values.effort.as_ref()),
                "developer_instructions": null,
            }});
        }
        let permissions_changed =
            params.get("approvalPolicy").is_some() || params.get("sandboxPolicy").is_some();
        let mut observed = self.state.subscribe();
        self.rpc.request("thread/settings/update", params).await?;
        if let Some(turn) = turn
            && (patch.model.is_some() || patch.effort.is_some())
        {
            let mut params = json!({"threadId":self.thread_id,"turnId":turn});
            if let Some(value) = &patch.model {
                params["model"] = json!(value);
            }
            if let Some(value) = &patch.effort {
                params["effort"] = json!(value);
            }
            self.update_turn(params).await?;
        }
        let confirmed = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let snapshot = NativeSettings {
                    values: self.values(),
                    models: before.models.clone(),
                    editable: before.editable.clone(),
                };
                if snapshot.confirm(patch).is_ok() {
                    return Ok::<_, anyhow::Error>(snapshot);
                }
                observed.changed().await?;
            }
        })
        .await
        .context("Codex did not confirm its settings; refresh before changing them again")??;
        ensure!(
            !permissions_changed || self.turn.borrow().is_none(),
            "Codex changed the settings; the running turn keeps its permissions"
        );
        Ok(confirmed)
    }
}

pub(crate) async fn models(rpc: &CodexRpc) -> Result<Vec<ModelOption>> {
    let mut result = Vec::new();
    let mut cursor: Option<String> = None;
    let mut seen = HashSet::new();
    loop {
        let page = rpc
            .request(
                "model/list",
                json!({"limit":100,"cursor":cursor,"includeHidden":false}),
            )
            .await?;
        for model in page["data"]
            .as_array()
            .context("Codex did not return its model catalog")?
        {
            if model["hidden"] == true {
                continue;
            }
            result.push(ModelOption {
                value: model["model"]
                    .as_str()
                    .context("Missing native model value")?
                    .to_owned(),
                label: model["displayName"]
                    .as_str()
                    .context("Missing native model label")?
                    .to_owned(),
                resolved_model: None,
                efforts: model["supportedReasoningEfforts"]
                    .as_array()
                    .context("Missing native effort choices")?
                    .iter()
                    .map(|option| {
                        option["reasoningEffort"]
                            .as_str()
                            .map(str::to_owned)
                            .context("Invalid native effort choice")
                    })
                    .collect::<Result<_>>()?,
            });
        }
        cursor = page["nextCursor"].as_str().map(str::to_owned);
        let Some(cursor) = &cursor else {
            return Ok(result);
        };
        ensure!(
            seen.insert(cursor.clone()),
            "Codex repeated a catalog cursor"
        );
    }
}

/// An input as it is shown while it waits: its text, and its other parts by kind.
fn summary(input: &Value) -> String {
    input
        .as_array()
        .into_iter()
        .flatten()
        .map(|part| match part["type"].as_str() {
            Some("text") => part["text"].as_str().unwrap_or_default().to_owned(),
            Some(kind) => format!("[{kind}]"),
            None => String::new(),
        })
        .collect::<Vec<_>>()
        .join(" ")
}
