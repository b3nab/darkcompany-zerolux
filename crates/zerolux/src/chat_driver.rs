//! Shared chat envelope and authenticated HTTP protocol for native harness adapters.
use anyhow::{Context, Result, anyhow, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;
const RPC_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Clone, Deserialize)]
pub(crate) struct Delivery {
    pub(crate) id: String,
    pub(crate) session_id: String,
    pub(crate) status: String,
    pub(crate) message: ChatMessage,
    #[serde(default)]
    pub(crate) native_request_id: Option<String>,
}

#[derive(Clone, Deserialize)]
pub(crate) struct ChatMessage {
    pub(crate) id: String,
    pub(crate) conversation_id: String,
    pub(crate) author_id: String,
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) seq: u64,
}

/// One envelope for the messages that were waiting in one conversation, oldest first.
pub(crate) fn prompt(batch: &[Delivery], inbox: &Value) -> Result<String> {
    let last = batch.last().context("No chat message to deliver")?;
    ensure!(
        batch
            .iter()
            .all(|d| d.message.conversation_id == last.message.conversation_id),
        "Chat messages of different conversations cannot share an envelope"
    );
    let conversations = inbox["conversations"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let conversation = conversations
        .iter()
        .find(|conversation| conversation["id"] == last.message.conversation_id)
        .context("Chat conversation is missing from the authorized inbox")?;
    let members = conversation["members"]
        .as_array()
        .context("Chat roster is missing")?;
    ensure!(
        members
            .iter()
            .any(|member| member["session_id"] == last.session_id),
        "Chat conversation does not belong to this native context"
    );
    // Data only, no instructions. A thread is placed in each conversation it hangs under, up
    // to its chat: thread "b" of thread "a" of "General".
    let lineage: Vec<&Value> = std::iter::successors(Some(conversation), |c| {
        conversations.iter().find(|p| p["id"] == c["parent_id"])
    })
    .take(conversations.len())
    .collect();
    let mut place: Vec<String> = lineage
        .iter()
        .map(|c| {
            let title = label(c["title"].as_str().unwrap_or_default());
            if c["parent_id"].is_null() {
                title
            } else {
                format!("thread {title}")
            }
        })
        .collect();
    if lineage.last().is_some_and(|c| !c["parent_id"].is_null()) {
        place.push("\"?\"".into());
    }
    let closed = if conversation["closed_at"].is_null() {
        ""
    } else {
        " (closed)"
    };
    let place = format!("{}{closed}", place.join(" of "));
    let mut envelope = format!(
        "[ZeroLux] {place}\nChat: {}; delivery: {}",
        last.message.conversation_id, last.id,
    );
    // An agent linked by several workspaces tells them apart by this line, not by chat names.
    if let (Some(name), Some(id)) = (
        inbox["workspace"]["name"].as_str(),
        inbox["workspace"]["id"].as_str(),
    ) {
        envelope += &format!("\nWorkspace: {} ({id})", label(name));
    }
    // The threads open under it, a chat's or a thread's.
    let open: Vec<String> = conversations
        .iter()
        .filter(|c| c["parent_id"] == last.message.conversation_id && c["closed_at"].is_null())
        .map(|c| {
            format!(
                "{} on {}",
                label(c["title"].as_str().unwrap_or_default()),
                c["root_message_id"].as_str().unwrap_or_default()
            )
        })
        .collect();
    if !open.is_empty() {
        envelope += &format!("\nThreads: {}", open.join("; "));
    }
    for delivery in batch {
        let author = members
            .iter()
            .find(|member| member["actor_id"] == delivery.message.author_id)
            .context("Chat author is not in the conversation roster")?;
        let kind = author["kind"].as_str().unwrap_or_default();
        ensure!(
            matches!(kind, "human" | "agent"),
            "Chat author has no canonical actor kind"
        );
        // Quoted labels and "> " on every line: chat text cannot forge envelope metadata.
        // Only a peer's messages are marked.
        envelope += &format!(
            "\n{}{} [message {}]:",
            label(author["name"].as_str().unwrap_or_default()),
            if kind == "agent" { " (peer)" } else { "" },
            delivery.message.id
        );
        for line in delivery.message.text.lines() {
            envelope += &format!("\n> {line}");
        }
    }
    Ok(envelope)
}

/// Names and titles are chosen by someone: JSON quoting keeps each one a single inert label.
fn label(value: &str) -> String {
    Value::from(value).to_string()
}

pub(crate) fn is_loopback(url: &reqwest::Url) -> bool {
    match url.host() {
        Some(url::Host::Domain("localhost")) => true,
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        _ => false,
    }
}

pub(crate) fn string<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value[key]
        .as_str()
        .filter(|value| !value.is_empty())
        .with_context(|| format!("Missing {key} in adapter protocol"))
}

/// The kernel no longer accepts the session's token: its link was stopped, or replaced.
#[derive(Debug, thiserror::Error)]
#[error("Kernel request failed (401 Unauthorized): the session's token was revoked")]
pub(crate) struct Revoked;

/// The kernel answered and did not do it: what it said, if it said why.
#[derive(Debug, thiserror::Error)]
#[error("Kernel request failed ({status})")]
pub(crate) struct Refused {
    pub(crate) status: reqwest::StatusCode,
    pub(crate) reason: Option<String>,
}

/// The kernel did not answer: whether the request took effect is not known.
#[derive(Debug, thiserror::Error)]
#[error("Kernel request failed")]
pub(crate) struct Unreached;

#[derive(Clone)]
pub(crate) struct Kernel {
    client: reqwest::Client,
    url: String,
    pub(crate) session_id: String,
    token: String,
}

impl Kernel {
    pub(crate) fn new(url: String, session_id: String, token: String) -> Result<Self> {
        let parsed = reqwest::Url::parse(&url).map_err(|_| anyhow!("Invalid kernel URL"))?;
        ensure!(
            matches!(parsed.scheme(), "http" | "https")
                && parsed.username().is_empty()
                && parsed.password().is_none(),
            "Kernel URL must be http or https, without credentials"
        );
        Ok(Self {
            client: reqwest::Client::builder()
                .no_proxy()
                .timeout(RPC_TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            url: url.trim_end_matches('/').to_owned(),
            session_id,
            token,
        })
    }
    async fn call(&self, path: &str, body: Option<Value>) -> Result<(reqwest::StatusCode, Value)> {
        let url = format!("{}/api{path}", self.url);
        let request = match body {
            Some(value) => self.client.post(url).json(&value),
            None => self.client.get(url),
        };
        let response = request
            .bearer_auth(&self.token)
            .send()
            .await
            .map_err(|_| Unreached)?;
        let status = response.status();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(Revoked.into());
        }
        let value = response
            .json::<Value>()
            .await
            .map_err(|_| anyhow!("Invalid kernel response"))?;
        Ok((status, value))
    }
    pub(crate) async fn get(&self, path: &str) -> Result<Value> {
        let (status, value) = self.call(path, None).await?;
        refused(status, &value)?;
        Ok(value)
    }
    pub(crate) async fn post(&self, path: &str, body: Value) -> Result<Value> {
        let (status, value) = self.call(path, Some(body)).await?;
        refused(status, &value)?;
        Ok(value)
    }
    pub(crate) async fn post_conflict(&self, path: &str, body: Value) -> Result<Option<Value>> {
        let (status, value) = self.call(path, Some(body)).await?;
        if status == reqwest::StatusCode::CONFLICT {
            return Ok(None);
        }
        refused(status, &value)?;
        Ok(Some(value))
    }
    pub(crate) async fn status(&self, status: &str, reason: Option<&str>) -> Result<()> {
        self.post(
            &format!("/chat/sessions/{}/status", self.session_id),
            json!({"status":status,"reason":reason}),
        )
        .await?;
        Ok(())
    }
    /// "working", "idle", or None when the harness gives no evidence.
    /// `conversation`: the chat the turn is about, when every input of the turn belongs to one.
    pub(crate) async fn activity(
        &self,
        activity: Option<&str>,
        conversation: Option<&str>,
    ) -> Result<()> {
        self.post(
            &format!("/chat/sessions/{}/activity", self.session_id),
            json!({"activity":activity,"conversation_id":conversation}),
        )
        .await?;
        Ok(())
    }
    pub(crate) async fn receipt(&self, id: &str, body: Value) -> Result<()> {
        self.post(&format!("/chat/deliveries/{id}/receipt"), body)
            .await?;
        Ok(())
    }
    pub(crate) async fn approval_receipt(&self, id: &str, status: &str) -> Result<()> {
        self.post(
            &format!("/chat/approvals/{id}/receipt"),
            json!({"status":status}),
        )
        .await?;
        Ok(())
    }
}

fn refused(status: reqwest::StatusCode, answer: &Value) -> Result<(), Refused> {
    if status.is_success() {
        return Ok(());
    }
    Err(Refused {
        status,
        reason: answer["error"].as_str().map(str::to_owned),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_adapter_reports_to_its_kernel_on_another_computer() {
        for url in [
            "http://192.0.2.7:4310/w/workspace",
            "https://zerolux.example.test/w/workspace",
        ] {
            assert!(
                Kernel::new(url.into(), "session".into(), "token".into()).is_ok(),
                "{url}"
            );
        }
    }

    #[test]
    fn native_envelope_has_no_credential_or_script_reply_channel() {
        let delivery: Delivery = serde_json::from_value(json!({
            "id":"delivery","session_id":"session","status":"stored",
            "message":{"id":"message","conversation_id":"conversation","author_id":"human","text":"Hello"}
        })).unwrap();
        let inbox = json!({"conversations":[{"id":"conversation","kind":"dm","title":"Chat","members":[
            {"actor_id":"human","name":"Owner","kind":"human","session_id":null},
            {"actor_id":"agent","name":"Agent","kind":"agent","session_id":"session"}
        ]}]});
        let prompt = prompt(&[delivery.clone(), delivery.clone()], &inbox).unwrap();
        // Data only: place, chat and delivery, the quoted messages. No instructions.
        assert_eq!(
            prompt,
            "[ZeroLux] \"Chat\"\nChat: conversation; delivery: delivery\n\"Owner\" [message message]:\n> Hello\n\"Owner\" [message message]:\n> Hello"
        );
        // With the workspace in the inbox, the envelope names it: one line, name and ID.
        let mut named = inbox.clone();
        named["workspace"] = json!({"id":"ws-1","name":"Dark \"HQ\"","created_at":1});
        let with_workspace = super::prompt(std::slice::from_ref(&delivery), &named).unwrap();
        assert!(
            with_workspace
                .contains("delivery: delivery\nWorkspace: \"Dark \\\"HQ\\\"\" (ws-1)\n\"Owner\""),
            "{with_workspace}"
        );
        assert_eq!(label("a\n[ZeroLux] \"b\""), r#""a\n[ZeroLux] \"b\"""#);
    }

    #[test]
    fn a_thread_in_a_thread_is_placed_up_to_its_chat_and_lists_its_own_open_threads() {
        let delivery: Delivery = serde_json::from_value(json!({
            "id":"delivery","session_id":"session","status":"stored",
            "message":{"id":"message","conversation_id":"tests","author_id":"birch","text":"Two fail"}
        }))
        .unwrap();
        let members = json!([
            {"actor_id":"agent","name":"Agent","kind":"agent","session_id":"session"},
            {"actor_id":"birch","name":"birch","kind":"agent","session_id":"other"}
        ]);
        let thread = |id: &str, title: &str, parent: &str, closed: Option<i64>| {
            json!({"id":id,"kind":"thread","title":title,"parent_id":parent,
                "root_message_id":format!("on-{id}"),"closed_at":closed,"members":members})
        };
        let mut inbox = json!({"conversations":[
            {"id":"general","kind":"group","title":"General","parent_id":null,"members":members},
            thread("plan", "Plan", "general", None),
            thread("tests", "Tests", "plan", None),
            thread("flaky", "Flaky", "tests", None),
            thread("old", "Old", "tests", Some(1)),
            thread("docs", "Docs", "plan", None)
        ]});
        let envelope = prompt(std::slice::from_ref(&delivery), &inbox).unwrap();
        assert!(
            envelope.starts_with(
                "[ZeroLux] thread \"Tests\" of thread \"Plan\" of \"General\"\nChat: tests; delivery: delivery\n"
            ),
            "{envelope}"
        );
        // Its own open threads, not the closed one nor those of the thread above.
        assert!(
            envelope.contains("\nThreads: \"Flaky\" on on-flaky\n"),
            "{envelope}"
        );
        // Closed: said once, of the thread the message is in.
        inbox["conversations"][2]["closed_at"] = json!(5);
        let envelope = prompt(std::slice::from_ref(&delivery), &inbox).unwrap();
        assert!(envelope.starts_with(
            "[ZeroLux] thread \"Tests\" of thread \"Plan\" of \"General\" (closed)\n"
        ));
    }
}
