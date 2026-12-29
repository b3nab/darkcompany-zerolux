//! The tools ZeroLux gives the sessions it runs, served by the kernel for a harness that has
//! its client run them (Codex's dynamic tools): pi's names, inputs and answers. Chats, threads
//! and delegated sessions are an agent's; commands in the background are every session's.
//! Each call goes to the kernel with the session's own token.

use std::time::Duration;

use anyhow::Error;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::chat_driver::{Kernel, Refused, Revoked, Unreached};

struct Tool {
    name: &'static str,
    description: &'static str,
    /// Only a session that works for an agent has it.
    agent: bool,
    input: Value,
}

/// An object input: its fields, each `(name, schema, required)`.
fn object(fields: &[(&str, Value, bool)]) -> Value {
    let properties: serde_json::Map<String, Value> = fields
        .iter()
        .map(|(name, schema, _)| ((*name).to_owned(), schema.clone()))
        .collect();
    let required: Vec<&str> = fields
        .iter()
        .filter(|(_, _, required)| *required)
        .map(|(name, _, _)| *name)
        .collect();
    let mut input = json!({"type": "object", "properties": properties});
    if !required.is_empty() {
        input["required"] = json!(required);
    }
    input
}

fn string(description: &str) -> Value {
    json!({"type": "string", "description": description})
}

fn catalog() -> Vec<Tool> {
    let id = |what: &str| [("id", string(what), true)];
    vec![
        Tool {
            name: "zerolux_send",
            description: "Post to a ZeroLux chat or thread.",
            agent: true,
            input: object(&[
                ("chat", string("Chat ID"), true),
                ("text", string("Message"), true),
                ("reply_to", string("Delivery ID answered"), false),
            ]),
        },
        Tool {
            name: "zerolux_thread",
            description: "Open or join the agents' thread on a message of a chat or thread.",
            agent: true,
            input: object(&[
                ("chat", string("Parent chat or thread ID"), true),
                ("on", string("Message or delivery ID"), true),
                ("title", string("Subject"), true),
                (
                    "with",
                    json!({"type": "array", "items": {"type": "string"}, "description": "Agent names"}),
                    false,
                ),
            ]),
        },
        Tool {
            name: "zerolux_close_thread",
            description: "Close a ZeroLux thread you participate in.",
            agent: true,
            input: object(&[("chat", string("Thread chat ID"), true)]),
        },
        Tool {
            name: "zerolux_session_start",
            description: "Start a session to delegate work to.",
            agent: true,
            input: object(&[
                (
                    "harness",
                    json!({"type": "string", "enum": ["claude-code", "codex", "pi"], "description": "Harness"}),
                    true,
                ),
                ("prompt", string("The work, as its first input"), true),
                (
                    "workspace",
                    string("Absolute folder; yours by default"),
                    false,
                ),
                ("model", string("Model"), false),
                ("effort", string("Effort"), false),
            ]),
        },
        Tool {
            name: "zerolux_session_read",
            description: "Read a delegated session: its state and last answer.",
            agent: true,
            input: object(&id("Session ID")),
        },
        Tool {
            name: "zerolux_session_send",
            description: "Write to a delegated session.",
            agent: true,
            input: object(&[
                ("id", string("Session ID"), true),
                ("text", string("Message"), true),
                (
                    "mode",
                    json!({"type": "string", "enum": ["steer", "queue", "interrupt"],
                        "description": "While it works: into its turn, after it, or instead"}),
                    false,
                ),
            ]),
        },
        Tool {
            name: "zerolux_session_stop",
            description: "Stop a delegated session.",
            agent: true,
            input: object(&id("Session ID")),
        },
        Tool {
            name: "zerolux_background_run",
            description: "Run a command in the background, in your folder. Returns at once; when it ends, its exit code and the end of its output arrive as a message.",
            agent: false,
            input: object(&[("command", string("Shell command"), true)]),
        },
        Tool {
            name: "zerolux_background_read",
            description: "A background command's status and output: from `after`, or its end.",
            agent: false,
            input: object(&[
                ("id", string("Background command ID"), true),
                (
                    "after",
                    json!({"type": "number", "description": "Byte offset"}),
                    false,
                ),
            ]),
        },
        Tool {
            name: "zerolux_background_stop",
            description: "Stop a background command.",
            agent: false,
            input: object(&id("Background command ID")),
        },
        Tool {
            name: "zerolux_background_list",
            description: "Your background commands, newest first.",
            agent: false,
            input: object(&[]),
        },
    ]
}

/// Offers the extension a session works on to the workspace's owner: only a session in the
/// folder of one is given it.
fn propose() -> Tool {
    Tool {
        name: "zerolux_extension_propose",
        description: "Offer the ZeroLux extension in your folder to the workspace's owner, who reads what it asks for and enables it.",
        agent: false,
        input: object(&[]),
    }
}

/// The tools a session in `workspace` is given, as Codex declares them: all of them for an
/// agent's session, the commands in the background for any other.
pub fn declared(agent: bool, workspace: &std::path::Path) -> Vec<Value> {
    let makes_one = workspace.join(crate::extensions::manifest::FILE).is_file();
    catalog()
        .into_iter()
        .chain(makes_one.then(propose))
        .filter(|tool| agent || !tool.agent)
        .map(|tool| {
            json!({"type": "function", "name": tool.name, "description": tool.description,
                "inputSchema": tool.input})
        })
        .collect()
}

/// One of ZeroLux's tools, known to this kernel or not: ZeroLux answers it.
pub(crate) fn ours(name: &str) -> bool {
    name.starts_with("zerolux_")
}

/// What a tool answers: its text, and whether it did what was asked.
#[derive(Debug)]
pub(crate) struct Answer {
    pub(crate) text: String,
    pub(crate) success: bool,
}

/// A tool's call: which, with what, by whom and where. `key` names this call for good: asked
/// again under the same key, it has the same effect once.
pub(crate) struct Call<'a> {
    pub(crate) tool: &'a str,
    pub(crate) arguments: &'a Value,
    pub(crate) key: &'a str,
    /// The session's folder.
    pub(crate) workspace: &'a str,
}

/// A tool's call, done with the session's token. None when the token was replaced or revoked:
/// the call waits for the session's next link, to which Codex hands it again.
/// `gone`: whoever asked no longer waits, so nothing is tried again for it.
pub(crate) async fn call(
    kernel: &Kernel,
    call: &Call<'_>,
    gone: impl Fn() -> bool,
) -> Option<Answer> {
    let outcome = match call.tool {
        "zerolux_send" => send(kernel, call, gone).await,
        "zerolux_thread" => thread(kernel, call.arguments).await,
        "zerolux_close_thread" => close_thread(kernel, call.arguments).await,
        "zerolux_session_start" => session_start(kernel, call).await,
        "zerolux_session_read" => session_read(kernel, call.arguments).await,
        "zerolux_session_send" => session_send(kernel, call.arguments).await,
        "zerolux_session_stop" => session_stop(kernel, call.arguments).await,
        "zerolux_background_run" => background_run(kernel, call.arguments).await,
        "zerolux_background_read" => background_read(kernel, call.arguments).await,
        "zerolux_background_stop" => background_stop(kernel, call.arguments).await,
        "zerolux_background_list" => background_list(kernel).await,
        "zerolux_extension_propose" => extension_propose(kernel, call.workspace).await,
        other => Err(Failure::Said(format!("ZeroLux has no tool {other}."))),
    };
    match outcome {
        Ok(text) => Some(Answer {
            text,
            success: true,
        }),
        Err(Failure::Waits) => None,
        Err(Failure::Said(text)) => Some(Answer {
            text,
            success: false,
        }),
    }
}

enum Failure {
    /// Said to the model as the tool's failed answer.
    Said(String),
    /// Not answered by this link.
    Waits,
}

impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        if error.downcast_ref::<Revoked>().is_some() {
            return Self::Waits;
        }
        if let Some(refused) = error.downcast_ref::<Refused>() {
            return Self::Said(
                refused
                    .reason
                    .clone()
                    .unwrap_or_else(|| format!("ZeroLux refused it ({}).", refused.status)),
            );
        }
        if error.downcast_ref::<Unreached>().is_some() {
            return Self::Said("ZeroLux did not answer; whether it was done is not known.".into());
        }
        Self::Said(format!("{error:#}"))
    }
}

type Outcome = Result<String, Failure>;

fn text<'a>(arguments: &'a Value, name: &str) -> Result<&'a str, Failure> {
    arguments[name]
        .as_str()
        .ok_or_else(|| Failure::Said(format!("Give {name}.")))
}

fn optional<'a>(arguments: &'a Value, name: &str) -> Option<&'a str> {
    arguments[name].as_str()
}

/// A value as one segment of a path: nothing in it reaches another route.
fn part(value: &str) -> Result<String, Failure> {
    if matches!(value, "" | "." | "..") {
        return Err(Failure::Said(format!(
            "No ZeroLux item is called {value:?}."
        )));
    }
    Ok(value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect())
}

/// The message a call writes: the same for every time the same call is made.
fn message_id(key: &str) -> String {
    let digest = Sha256::digest(key.as_bytes());
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    uuid::Builder::from_custom_bytes(bytes)
        .into_uuid()
        .to_string()
}

/// How long a message waits before it is tried again, while ZeroLux does not answer.
const AGAIN: Duration = Duration::from_secs(2);

/// Written once whatever happens: with no answer it is tried again, under the same ID, until
/// ZeroLux answers. The answer names the message, for a thread on it.
async fn send(kernel: &Kernel, call: &Call<'_>, gone: impl Fn() -> bool) -> Outcome {
    let arguments = call.arguments;
    let chat = text(arguments, "chat")?;
    let id = message_id(call.key);
    let body = json!({"id": id, "text": text(arguments, "text")?,
        "reply_to_delivery_id": optional(arguments, "reply_to")});
    let path = format!("/conversations/{}/messages", part(chat)?);
    loop {
        match kernel.post(&path, body.clone()).await {
            Ok(_) => return Ok(format!("Message {id} saved in ZeroLux.")),
            Err(error) if error.downcast_ref::<Unreached>().is_some() && !gone() => {
                tokio::time::sleep(AGAIN).await;
            }
            Err(error) => return Err(error.into()),
        }
    }
}

async fn thread(kernel: &Kernel, arguments: &Value) -> Outcome {
    let chat = text(arguments, "chat")?;
    let inbox = kernel.get("/chat/inbox").await?;
    let Some(parent) = inbox["conversations"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|c| c["id"] == chat)
    else {
        return Err(Failure::Said(
            "Threads open on a message of a chat or thread you are in.".into(),
        ));
    };
    let mut participants = Vec::new();
    for name in arguments["with"].as_array().into_iter().flatten() {
        let member = parent["members"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|m| m["name"] == *name && m["kind"] == "agent")
            .ok_or_else(|| {
                Failure::Said(format!("{name} is not an agent in this conversation."))
            })?;
        if member["actor_id"] != inbox["session"]["actor_id"] {
            participants.push(member["actor_id"].clone());
        }
    }
    let opened = kernel
        .post(
            &format!("/conversations/{}/threads", part(chat)?),
            json!({"root": text(arguments, "on")?, "title": text(arguments, "title")?,
                "participants": participants}),
        )
        .await?;
    let thread = &opened["conversation"];
    Ok(format!(
        "{} the thread {}: write in it with zerolux_send, chat {}.",
        if opened["created"] == true {
            "Opened"
        } else {
            "Joined"
        },
        thread["title"],
        thread["id"]
    ))
}

async fn close_thread(kernel: &Kernel, arguments: &Value) -> Outcome {
    let chat = text(arguments, "chat")?;
    let closed = kernel
        .post(&format!("/conversations/{}/close", part(chat)?), json!({}))
        .await?;
    let thread = &closed["conversation"];
    if thread["id"] != chat || !thread["closed_at"].is_number() {
        return Err(Failure::Said(
            "ZeroLux did not confirm the thread closure.".into(),
        ));
    }
    Ok(format!("Closed the thread {}.", thread["title"]))
}

/// A new session of a harness in a folder, with the work as its first input. It works without
/// asking for each tool: each harness's own auto mode.
async fn session_start(kernel: &Kernel, call: &Call<'_>) -> Outcome {
    let arguments = call.arguments;
    let harness = text(arguments, "harness")?;
    let mut body = json!({"harness": harness,
        "workspace": optional(arguments, "workspace").unwrap_or(call.workspace)});
    match harness {
        "claude-code" => body["permission_mode"] = json!("auto"),
        "codex" => body["approval_policy"] = json!("never"),
        _ => {}
    }
    for field in ["model", "effort"] {
        if let Some(value) = optional(arguments, field) {
            body[field] = json!(value);
        }
    }
    let prompt = text(arguments, "prompt")?;
    let started = kernel.post("/sessions", body).await?;
    let session = &started["session"];
    let id = session["id"].as_str().unwrap_or_default();
    if let Err(error) = kernel
        .post(
            &format!("/sessions/{}/input", part(id)?),
            json!({"text": prompt}),
        )
        .await
    {
        return Err(match Failure::from(error) {
            Failure::Said(why) => Failure::Said(format!(
                "Session {id} started; its first input was not taken: {why}"
            )),
            waits => waits,
        });
    }
    Ok(json!({"id": session["id"], "title": session["title"]}).to_string())
}

/// Where a delegated session is, and what it answered since its last input.
async fn session_read(kernel: &Kernel, arguments: &Value) -> Outcome {
    let path = format!("/sessions/{}", part(text(arguments, "id")?)?);
    let read = kernel.get(&path).await?;
    let session = &read["session"];
    let events = kernel
        .get(&format!("{path}/events?before={}", (1u64 << 53) - 1))
        .await?;
    let events = events["events"].as_array().cloned().unwrap_or_default();
    let last = events.iter().rposition(|event| event["type"] == "input");
    let answer: Vec<&str> = events[last.map_or(0, |at| at + 1)..]
        .iter()
        .filter(|event| event["type"] == "text")
        .filter_map(|event| event["text"].as_str())
        .filter(|text| !text.is_empty())
        .collect();
    let answer = match answer.join("\n\n") {
        said if said.is_empty() => session["summary"].as_str().unwrap_or_default().to_owned(),
        said => said,
    };
    Ok(
        json!({"id": session["id"], "title": session["title"], "harness": session["harness"],
        "status": session["status"], "working": session["activity"] == "working",
        "last_turn": session["last_turn"], "answer": answer})
        .to_string(),
    )
}

async fn session_send(kernel: &Kernel, arguments: &Value) -> Outcome {
    let path = format!("/sessions/{}/input", part(text(arguments, "id")?)?);
    let mode = optional(arguments, "mode").unwrap_or("steer");
    kernel
        .post(
            &path,
            json!({"text": text(arguments, "text")?, "mode": mode}),
        )
        .await?;
    Ok(json!({"sent": true}).to_string())
}

async fn session_stop(kernel: &Kernel, arguments: &Value) -> Outcome {
    let path = format!("/sessions/{}/stop", part(text(arguments, "id")?)?);
    kernel.post(&path, json!({})).await?;
    Ok(json!({"stopped": true}).to_string())
}

fn own(kernel: &Kernel) -> Result<String, Failure> {
    Ok(format!(
        "/sessions/{}/background-commands",
        part(&kernel.session_id)?
    ))
}

async fn background_run(kernel: &Kernel, arguments: &Value) -> Outcome {
    let started = kernel
        .post(
            &own(kernel)?,
            json!({"command": text(arguments, "command")?}),
        )
        .await?;
    let command = &started["background_command"];
    Ok(json!({"id": command["id"], "status": command["status"]}).to_string())
}

async fn extension_propose(kernel: &Kernel, workspace: &str) -> Outcome {
    let offered = kernel
        .post("/extensions/folder", json!({ "folder": workspace }))
        .await?;
    let extension = &offered["extension"];
    Ok(json!({"id": extension["id"], "enabled": extension["enabled"]}).to_string())
}

/// What a background command's read returns of its output at most.
const READ: u64 = 16 * 1024;

async fn background_read(kernel: &Kernel, arguments: &Value) -> Outcome {
    let path = format!("/background-commands/{}", part(text(arguments, "id")?)?);
    let after = arguments["after"]
        .as_f64()
        .map(|after| after.max(0.0) as u64);
    let mut read = kernel
        .get(&format!("{path}?after={}", after.unwrap_or(0)))
        .await?;
    let end = read["output"]["end"].as_u64().unwrap_or(0);
    if after.is_none() && end > READ {
        read = kernel.get(&format!("{path}?after={}", end - READ)).await?;
    }
    let output = read["output"]["text"].as_str().unwrap_or_default();
    let mut cut = output.len().min(READ as usize);
    while !output.is_char_boundary(cut) {
        cut -= 1;
    }
    let start = read["output"]["start"].as_u64().unwrap_or(0);
    let command = &read["background_command"];
    Ok(
        json!({"status": command["status"], "exit_code": command["exit_code"],
        "command": command["command"], "output": &output[..cut], "from": start,
        "next": start + cut as u64, "end": read["output"]["end"]})
        .to_string(),
    )
}

async fn background_stop(kernel: &Kernel, arguments: &Value) -> Outcome {
    let path = format!(
        "/background-commands/{}/stop",
        part(text(arguments, "id")?)?
    );
    let stopped = kernel.post(&path, json!({})).await?;
    let command = &stopped["background_command"];
    Ok(json!({"id": command["id"], "status": command["status"]}).to_string())
}

async fn background_list(kernel: &Kernel) -> Outcome {
    let listed = kernel.get(&own(kernel)?).await?;
    let commands: Vec<Value> = listed["background_commands"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| {
            json!({"id": c["id"], "command": c["command"], "status": c["status"],
                "exit_code": c["exit_code"]})
        })
        .collect();
    Ok(Value::Array(commands).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_call_writes_the_same_message_every_time_it_is_made() {
        let first = message_id("thread:call-1");
        assert_eq!(first, message_id("thread:call-1"));
        assert_ne!(first, message_id("thread:call-2"));
        assert!(uuid::Uuid::parse_str(&first).is_ok());
    }

    #[test]
    fn a_value_stays_one_segment_of_its_path() {
        assert_eq!(part("a/../b c").ok().unwrap(), "a%2F..%2Fb%20c");
        assert_eq!(part("29c8494c-e8da").ok().unwrap(), "29c8494c-e8da");
        assert!(part("..").is_err());
    }
}
