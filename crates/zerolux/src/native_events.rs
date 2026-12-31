//! Agent Console events: the native record of pi, Claude Code and Codex in one model.
//!
//! A projection of the native record, never a copy: every event names the byte offset of
//! the record it comes from, and `/output` still serves the records themselves. Records
//! that say nothing about the agent's work (bookkeeping, settings, token counts) project
//! to no event.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::native_output::Record;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    /// Input the agent received: a person's, another agent's, or a ZeroLux envelope. An
    /// envelope names its chat and delivery: the turn it opens belongs to that chat.
    Input {
        text: String,
        chat: Option<String>,
        delivery: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        images: Option<usize>,
        /// The inputs of ZeroLux's it is, by the ids ZeroLux kept them by, when the
        /// session's record says so.
        #[serde(skip_serializing_if = "Option::is_none")]
        kept: Option<Vec<String>>,
    },
    /// What the agent writes.
    Text {
        text: String,
    },
    /// Reasoning the harness records in readable form.
    Thinking {
        text: String,
    },
    ToolCall {
        id: String,
        name: String,
        input: Value,
    },
    ToolResult {
        id: String,
        output: Value,
        error: bool,
    },
    TurnStarted,
    /// `completed`, `interrupted` or `error`.
    TurnEnded {
        status: String,
    },
    Error {
        message: String,
        /// What went wrong, when the harness says it in a way ZeroLux can act on:
        /// `signed_out` when its account's sign-in is gone and must be made again.
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<String>,
        /// Whose sign-in it is, for a harness with several: pi's provider.
        #[serde(skip_serializing_if = "Option::is_none")]
        provider: Option<String>,
        /// All the harness said, when `message` is only its first clause.
        #[serde(skip_serializing_if = "Option::is_none")]
        details: Option<String>,
    },
    /// The active branch now continues before the input at this record offset.
    InputEdited {
        before: u64,
    },
    /// The harness compacted its context.
    Compacted {
        summary: Option<String>,
    },
    /// A command the owner gave the harness itself rather than the agent, as typed:
    /// `/compact keep the plan`. It opens no turn.
    Command {
        text: String,
    },
    /// What the harness told the agent by itself, as a background task that ended: its
    /// summary, not anyone's input.
    Notice {
        text: String,
    },
    /// A message between a harness's own agents, each named by its path (`/root`,
    /// `/root/research`). `kind` is the harness's (`new_task`, `message`, `final_answer`);
    /// `text` is none when the harness encrypted it for the model alone.
    AgentMessage {
        from: String,
        to: String,
        kind: Option<String>,
        text: Option<String>,
    },
}

/// How a session's record ends, for the Console's inbox.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Tail {
    /// When the native record last grew, in ms.
    pub output_at: Option<i64>,
    /// `completed`, `interrupted` or `error`; none while a turn runs, or before the first.
    pub last_turn: Option<String>,
    /// What the last turn's error was, when the harness said it: `signed_out`.
    #[serde(default)]
    pub last_error: Option<String>,
    /// Whose sign-in is gone, for a harness with several: pi's provider.
    #[serde(default)]
    pub last_error_provider: Option<String>,
    /// Why the last turn failed, in its harness's own words on one line, up to 200
    /// characters; none unless it ended on an error.
    #[serde(default)]
    pub last_failure: Option<String>,
    /// The agent's latest text on one line, or else its latest step, up to 200 characters.
    pub summary: Option<String>,
}

const SUMMARY_CHARS: usize = 200;

/// The end of a session's events: how its last turn ended and its latest line.
pub fn tail(items: &[Item], output_at: Option<i64>) -> Tail {
    // Compaction and commands happen between turns; anything else after the last end is a
    // turn running.
    let last_turn = items
        .iter()
        .rev()
        .find(|item| {
            !matches!(item.event, Event::Compacted { .. } | Event::Command { .. })
                && !own(&item.event)
        })
        .and_then(|item| match &item.event {
            Event::TurnEnded { status } => Some(status.clone()),
            Event::Error { .. } => Some("error".into()),
            _ => None,
        });
    let latest =
        |pick: fn(&Event) -> Option<String>| items.iter().rev().find_map(|i| pick(&i.event));
    let summary = latest(|event| match event {
        Event::Text { text } => Some(text.clone()),
        Event::ToolCall { name, input, .. } => said_to_person(name, input).map(str::to_owned),
        _ => None,
    })
    .or_else(|| {
        latest(|event| match event {
            Event::ToolCall { name, input, .. } => Some(step(name, input)),
            _ => None,
        })
    })
    .map(|text| one_line(&text))
    .filter(|line| !line.is_empty());
    // The last turn's error: after its input, before anything newer starts.
    let (last_error, last_error_provider) = items
        .iter()
        .rev()
        .take_while(|item| !matches!(item.event, Event::Input { .. } | Event::TurnStarted))
        .find_map(|item| match &item.event {
            Event::Error {
                code: Some(code),
                provider,
                ..
            } => Some((code.clone(), provider.clone())),
            _ => None,
        })
        .filter(|_| last_turn.as_deref() == Some("error"))
        .unzip();
    // Why it failed: what its latest error said, of the same turn.
    let last_failure = items
        .iter()
        .rev()
        .take_while(|item| !matches!(item.event, Event::Input { .. } | Event::TurnStarted))
        .find_map(|item| match &item.event {
            Event::Error { message, .. } => Some(one_line(message)),
            _ => None,
        })
        .filter(|line| !line.is_empty() && last_turn.as_deref() == Some("error"));
    Tail {
        output_at,
        last_turn,
        last_error,
        last_error_provider: last_error_provider.flatten(),
        last_failure,
        summary,
    }
}

/// How the call and the result of a command its person ran themselves are named: no tool of
/// the agent's has such an id.
const OWN: &str = "own:";

/// Whether an event is of a command its person ran themselves: it is in no turn.
fn own(event: &Event) -> bool {
    matches!(event, Event::ToolCall { id, .. } | Event::ToolResult { id, .. } if id.starts_with(OWN))
}

/// A command its person ran themselves in the session's folder, in the common model: a
/// command's call and what it printed, as the agent's own are, said to be theirs.
fn own_command(id: String, command: &str, output: Value, failed: bool) -> Vec<Event> {
    vec![
        Event::ToolCall {
            id: id.clone(),
            name: "Bash".into(),
            input: json!({"command": command, "description": "Run by you"}),
        },
        Event::ToolResult {
            id,
            output,
            error: failed,
        },
    ]
}

/// All a command of its person's printed, from the file its runner kept it in when it was
/// more than Claude Code is given: the one named by the record's own id, in the folder
/// runners keep them in. No other file is read for what a record says.
fn whole_output(path: &Value, id: &str) -> Option<String> {
    let path = std::path::Path::new(path.as_str()?);
    let kept = uuid::Uuid::parse_str(id).is_ok()
        && path
            .file_name()
            .is_some_and(|name| name.to_string_lossy() == format!("{id}.txt"))
        && path
            .parent()
            .and_then(std::path::Path::file_name)
            .is_some_and(|folder| folder == "own-commands");
    kept.then(|| std::fs::read_to_string(path).ok()).flatten()
}

/// A person's own command as ZeroLux's runner writes it into Claude Code's record for it to
/// read: `<zerolux-command>{"command":…,"output":…,"exit":0}</zerolux-command>`, with
/// `whole` naming the file that has all it printed when `output` is only its end.
fn claude_own_command(text: &str, id: &str) -> Option<Vec<Event>> {
    let ran: Value = serde_json::from_str(
        text.trim()
            .strip_prefix("<zerolux-command>")?
            .strip_suffix("</zerolux-command>")?,
    )
    .ok()?;
    Some(own_command(
        // No turn holds it: its id tells it from the agent's own work.
        format!("{OWN}{id}"),
        ran["command"].as_str()?,
        // Its person reads all of it; one whose file is gone, what the record has.
        whole_output(&ran["whole"], id).map_or_else(|| ran["output"].clone(), Value::String),
        ran["exit"] != 0,
    ))
}

/// The words a harness's own tool carries to the person: Codex writing to them, Claude Code
/// notifying them. They are the agent's message, not a tool's work, as the clients draw them
/// (`saidToPerson`).
fn said_to_person<'a>(name: &str, input: &'a Value) -> Option<&'a str> {
    if !matches!(name, "send_message_to_user_async" | "PushNotification") {
        return None;
    }
    input["message"]
        .as_str()
        .filter(|words| !words.trim().is_empty())
}

/// A tool call in a few words: its name and what it works on.
fn step(name: &str, input: &Value) -> String {
    let detail = [
        "command",
        "cmd",
        "file_path",
        "path",
        "pattern",
        "query",
        "url",
        "description",
        "task_name",
        "target",
    ]
    .iter()
    .find_map(|key| input[*key].as_str())
    .or_else(|| input.as_str());
    match detail {
        Some(detail) => format!("{name}: {detail}"),
        None => name.to_owned(),
    }
}

fn one_line(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= SUMMARY_CHARS {
        return line;
    }
    let cut: String = line.chars().take(SUMMARY_CHARS - 1).collect();
    format!("{}…", cut.trim_end())
}

#[derive(Debug, Clone, Serialize)]
pub struct Item {
    /// Byte offset of the native record this event comes from.
    pub at: u64,
    /// The record's own timestamp, as the harness wrote it.
    pub time: Option<String>,
    #[serde(flatten)]
    pub event: Event,
    /// A tool's output given only in part: the whole one's size in bytes. The record at `at`
    /// gives it whole.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub truncated: Option<usize>,
}

/// How much of a tool's output a page carries: the rest is read when it is opened.
const OUTPUT_SHOWN: usize = 4 * 1024;

impl Item {
    pub(crate) fn requests_compaction(&self) -> bool {
        matches!(&self.event, Event::Command { text } if text.split_whitespace().next() == Some("/compact"))
    }

    /// The same event, with a long tool output cut to its beginning, as text.
    pub fn light(mut self) -> Self {
        if let Event::ToolResult { output, .. } = &mut self.event {
            let whole = output.to_string().len();
            if whole > 2 * OUTPUT_SHOWN {
                let text = match &*output {
                    Value::String(text) => text.clone(),
                    Value::Array(_) => text_of(output, &["text"]),
                    other => other.to_string(),
                };
                let mut end = OUTPUT_SHOWN.min(text.len());
                while !text.is_char_boundary(end) {
                    end -= 1;
                }
                *output = Value::String(text[..end].to_owned());
                self.truncated = Some(whole);
            }
        }
        self
    }
}

/// The chat and delivery an envelope names, in the current format or an earlier one.
fn envelope(text: &str) -> (Option<String>, Option<String>) {
    for line in text.lines() {
        // The retired reply helper: `… chat-send … --to <chat> --reply <delivery>`.
        if let Some(start) = line.find(" --to ") {
            let mut words = line[start + 6..].split_whitespace();
            if let (Some(chat), Some("--reply"), Some(delivery)) =
                (words.next(), words.next(), words.next())
            {
                return (Some(chat.to_owned()), Some(delivery.to_owned()));
            }
        }
        if let Some(rest) = line.strip_prefix("Chat: ")
            && let Some((chat, delivery)) = rest.split_once("; delivery: ")
        {
            return (Some(chat.to_owned()), Some(delivery.trim().to_owned()));
        }
        if let Some(start) = line.find(" with chat \"") {
            let rest = &line[start + 12..];
            if let Some((chat, rest)) = rest.split_once("\" and reply_to \"")
                && let Some((delivery, _)) = rest.split_once('"')
            {
                return (Some(chat.to_owned()), Some(delivery.to_owned()));
            }
        }
    }
    (None, None)
}

fn input(text: String) -> Event {
    pictured_input(text, None)
}
fn pictured_input(text: String, images: Option<usize>) -> Event {
    let (chat, delivery) = envelope(&text);
    Event::Input {
        text,
        chat,
        delivery,
        images,
        kept: None,
    }
}

/// The text of a content value: a string, or the text blocks of an array.
fn text_of(content: &Value, kinds: &[&str]) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter(|block| {
                block["type"]
                    .as_str()
                    .is_some_and(|kind| kinds.contains(&kind))
            })
            .filter_map(|block| block["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn some_text(text: &str, make: impl FnOnce(String) -> Event) -> Option<Event> {
    (!text.trim().is_empty()).then(|| make(text.to_owned()))
}

/// pi appends its resize hints to the prompt, separated by a blank line. Only suppress
/// this generated suffix, with matching native image blocks. Never edit the JSONL or
/// interpret an ordinary message mentioning an image as metadata.
fn pi_input(content: &Value) -> Event {
    let images = picture_blocks("pi", content).count();
    let text = text_of(content, &["text"]);
    if images > 0 {
        let (prompt, hints) = text.rsplit_once("\n\n").unwrap_or(("", &text));
        let count = hints.lines().count();
        if count > 0 && count <= images && hints.lines().all(resize_hint) {
            return pictured_input(prompt.to_owned(), Some(images));
        }
    }
    pictured_input(text, Some(images))
}

enum Picture<'a> {
    Inline(&'a str, &'a str),
    Local(&'a str),
}

/// Borrow the data while counting so history pages never copy or read image bytes.
fn picture_blocks<'a>(harness: &str, content: &'a Value) -> impl Iterator<Item = Picture<'a>> {
    content
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(move |part| {
            let (kind, data) = match (harness, part["type"].as_str()?) {
                ("pi", "image") => (part["mimeType"].as_str()?, part["data"].as_str()?),
                ("claude-code", "image") if part["source"]["type"] == "base64" => {
                    let source = &part["source"];
                    (source["media_type"].as_str()?, source["data"].as_str()?)
                }
                ("codex", "input_image") => part["image_url"]
                    .as_str()?
                    .strip_prefix("data:")?
                    .split_once(";base64,")?,
                ("codex", "localImage") => return Some(Picture::Local(part["path"].as_str()?)),
                _ => return None,
            };
            matches!(
                kind,
                "image/png" | "image/jpeg" | "image/webp" | "image/gif"
            )
            .then_some(Picture::Inline(kind, data))
        })
}

/// The image bytes only travel on a request for this one native record, not on history pages.
pub(crate) async fn input_pictures(
    harness: &str,
    record: &Value,
    folder: &std::path::Path,
    anywhere: bool,
) -> Vec<crate::model::InputImage> {
    use crate::model::InputImage;
    use base64::Engine;
    let message = &record["message"];
    let payload = &record["payload"];
    let content = match (harness, record["type"].as_str()) {
        ("pi", Some("message")) if message["role"] == "user" => &message["content"],
        ("claude-code", Some("user")) if message["role"] == "user" => &message["content"],
        ("codex", Some("response_item"))
            if payload["type"] == "message" && payload["role"] == "user" =>
        {
            &payload["content"]
        }
        _ => return Vec::new(),
    };
    let mut images = Vec::new();
    for picture in picture_blocks(harness, content) {
        images.push(match picture {
            Picture::Inline(kind, data) => InputImage {
                media_type: kind.to_owned(),
                data: data.to_owned(),
            },
            Picture::Local(path) => {
                // A stale or inaccessible picture must not hide the rest of the input.
                let Ok(media) = crate::session_media::read(folder, path, anywhere).await else {
                    continue;
                };
                InputImage {
                    media_type: media.media_type.to_owned(),
                    data: base64::engine::general_purpose::STANDARD.encode(media.bytes),
                }
            }
        });
    }
    images
}

fn resize_hint(line: &str) -> bool {
    let Some((original, rest)) = line
        .strip_prefix("[Image: original ")
        .and_then(|s| s.split_once(", displayed at "))
    else {
        return false;
    };
    let Some((shown, scale)) = rest
        .strip_suffix(" to map to original image.]")
        .and_then(|s| s.split_once(". Multiply coordinates by "))
    else {
        return false;
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let size = |s: &str| {
        s.split_once('x')
            .is_some_and(|(w, h)| digits(w) && digits(h))
    };
    size(original)
        && size(shown)
        && scale
            .split_once('.')
            .is_some_and(|(a, b)| digits(a) && b.len() == 2 && digits(b))
}

fn pi(record: &Value) -> Vec<Event> {
    match record["type"].as_str() {
        Some("message") => {
            let message = &record["message"];
            let content = &message["content"];
            match message["role"].as_str() {
                Some("user") => vec![pi_input(content)],
                // Its person's own command, as pi's `bash` records it: in no turn.
                Some("bashExecution") => own_command(
                    format!("{OWN}{}", record["id"].as_str().unwrap_or_default()),
                    message["command"].as_str().unwrap_or_default(),
                    message["output"].clone(),
                    message["exitCode"] != 0 || message["cancelled"] == true,
                ),
                Some("assistant") => {
                    let mut events: Vec<Event> = content
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|block| match block["type"].as_str() {
                            Some("text") => {
                                some_text(block["text"].as_str()?, |text| Event::Text { text })
                            }
                            Some("thinking") => some_text(block["thinking"].as_str()?, |text| {
                                Event::Thinking { text }
                            }),
                            Some("toolCall") => Some(Event::ToolCall {
                                id: block["id"].as_str()?.to_owned(),
                                name: block["name"].as_str()?.to_owned(),
                                input: block["arguments"].clone(),
                            }),
                            _ => None,
                        })
                        .collect();
                    match message["stopReason"].as_str() {
                        Some("error") => {
                            events.push(pi_error(
                                message["errorMessage"]
                                    .as_str()
                                    .unwrap_or("The model returned an error"),
                            ));
                            events.push(Event::TurnEnded {
                                status: "error".into(),
                            });
                        }
                        Some("aborted") => events.push(Event::TurnEnded {
                            status: "interrupted".into(),
                        }),
                        Some("stop") => events.push(Event::TurnEnded {
                            status: "completed".into(),
                        }),
                        _ => {}
                    }
                    events
                }
                Some("toolResult") => vec![Event::ToolResult {
                    id: message["toolCallId"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned(),
                    output: content.clone(),
                    error: message["isError"] == true,
                }],
                _ => Vec::new(),
            }
        }
        // ZeroLux's own note that starts the turn reading what pi's queue was left holding.
        Some("custom_message") if record["customType"] == "zerolux-carried-on" => Vec::new(),
        Some("custom_message") => vec![input(text_of(&record["content"], &["text"]))],
        Some("compaction") => vec![Event::Compacted {
            summary: record["summary"].as_str().map(str::to_owned),
        }],
        // ZeroLux's extension keeps the compaction asked of pi, which pi does not record.
        Some("custom") if record["customType"] == "zerolux-input-edited" => record["data"]["at"]
            .as_u64()
            .map(|before| Event::InputEdited { before })
            .into_iter()
            .collect(),
        Some("custom") if record["customType"] == "zerolux-compaction-requested" => {
            vec![compact_command(
                record["data"]["instructions"].as_str().unwrap_or_default(),
            )]
        }
        // A command of pi's terminal that ZeroLux ran, as its person wrote it.
        Some("custom") if record["customType"] == "zerolux-command" => record["data"]["text"]
            .as_str()
            .map(|text| Event::Command { text: text.into() })
            .into_iter()
            .collect(),
        // pi reports a failed compaction only to its extensions; ZeroLux's keeps it here.
        Some("custom") if record["customType"] == "zerolux-compaction-failed" => {
            vec![Event::Error {
                message: record["data"]["error"]
                    .as_str()
                    .unwrap_or("Compaction failed")
                    .to_owned(),
                code: None,
                provider: None,
                details: None,
            }]
        }
        _ => Vec::new(),
    }
}

/// What a record says of the inputs ZeroLux handed its session, by the ids ZeroLux keeps
/// them by. pi's integration notes them in pi's record: just before the message they are,
/// or, `settled`, once pi's queue is empty of inputs no message of its own was seen for.
/// Claude Code names a user message by the id its runner gave it, the first ZeroLux keeps
/// it by, and so a queued one its running turn took.
pub fn inputs_noted<'a>(harness: &str, record: &'a Value) -> Option<(Vec<&'a str>, bool)> {
    // Claude Code names an input by the uuid it was given: one taken at rest is a message of
    // its own, one a running turn took is a command that names it as its source.
    if harness == "claude-code" {
        let id = match record["type"].as_str() {
            Some("user") => record["uuid"].as_str(),
            Some("attachment") if record["attachment"]["type"] == "queued_command" => {
                record["attachment"]["source_uuid"].as_str()
            }
            Some("queue-operation")
                if record["operation"] == "remove" && record["reason"] == "absorbed_mid_turn" =>
            {
                record["commandUuid"].as_str()
            }
            _ => None,
        }?;
        return Some((vec![id], true));
    }
    // Codex names each input it took, after it, by the ID it was sent with.
    if harness == "codex" {
        let item = &record["payload"]["item"];
        return (record["type"] == "event_msg"
            && record["payload"]["type"] == "item_completed"
            && item["type"] == "UserMessage")
            .then(|| item["client_id"].as_str())
            .flatten()
            .map(|id| (vec![id], true));
    }
    if harness != "pi" || record["type"] != "custom" || record["customType"] != "zerolux-input" {
        return None;
    }
    let ids = record["data"]["ids"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    Some((ids, record["data"]["settled"] == true))
}

/// Whether a record is a message of the session's own record, and then whether it is an
/// input rather than what the agent answered: a note of inputs read is about the input
/// that follows it.
pub fn message_is_input(harness: &str, record: &Value) -> Option<bool> {
    if harness != "pi" || record["type"] != "message" {
        return None;
    }
    match record["message"]["role"].as_str() {
        Some("user") => Some(true),
        Some("assistant") => Some(false),
        _ => None,
    }
}

/// `/compact`, with the instructions given to it.
fn compact_command(instructions: &str) -> Event {
    let instructions = instructions.trim();
    Event::Command {
        text: if instructions.is_empty() {
            "/compact".into()
        } else {
            format!("/compact {instructions}")
        },
    }
}

/// A background task's notice, as Claude Code gives it to the model:
/// `<task-notification>…<summary>Background command "…" completed</summary>…`. Its summary,
/// or its text without tags.
fn task_notice(text: &str) -> Option<Event> {
    let text = text.trim_start();
    if !text.starts_with("<task-notification>") {
        return None;
    }
    let summary = text
        .find("<summary>")
        .map(|start| &text[start + "<summary>".len()..])
        .and_then(|rest| {
            rest.find("</summary>")
                .map(|end| rest[..end].trim().to_owned())
        })
        .filter(|summary| !summary.is_empty());
    let text = summary.unwrap_or_else(|| {
        let mut plain = String::new();
        let mut inside = false;
        for c in text.chars() {
            match c {
                '<' => inside = true,
                '>' => inside = false,
                c if !inside => plain.push(c),
                _ => {}
            }
        }
        plain.split_whitespace().collect::<Vec<_>>().join(" ")
    });
    Some(Event::Notice { text })
}

/// A command typed in Claude Code, as it records it:
/// `<command-name>/compact</command-name> … <command-args>keep the plan</command-args>`.
/// One that is a skill's begins with its message, and is what its person asks the agent.
fn claude_command(text: &str) -> Option<Event> {
    let between = |open: &str, close: &str| {
        let start = text.find(open)? + open.len();
        let end = start + text[start..].find(close)?;
        Some(text[start..end].trim().to_owned())
    };
    let asked = text.trim_start().starts_with("<command-message>");
    if !asked && !text.trim_start().starts_with("<command-name>") {
        return None;
    }
    let name = between("<command-name>", "</command-name>")?;
    let args = between("<command-args>", "</command-args>").unwrap_or_default();
    let text = if args.is_empty() {
        name
    } else {
        format!("{name} {args}")
    };
    Some(if asked {
        pictured_input(text, None)
    } else {
        Event::Command { text }
    })
}

/// A pi turn's error. pi-ai words a refused OAuth refresh as `OAuth refresh failed for
/// <provider>`, then what the provider answered (`packages/ai/src/auth/resolve.ts`): that
/// provider's sign-in is gone and must be made again. The clause is the message; the rest,
/// which can be a whole stack, stays in the details.
fn pi_error(said: &str) -> Event {
    const REFRESH: &str = "OAuth refresh failed for ";
    let provider = said
        .strip_prefix(REFRESH)
        .map(|rest| rest.split_once(": ").map_or(rest, |(provider, _)| provider))
        .filter(|provider| {
            !provider.is_empty()
                && provider
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        });
    match provider {
        Some(provider) => {
            let message = format!("{REFRESH}{provider}");
            Event::Error {
                details: (message != said).then(|| said.to_owned()),
                message,
                code: Some("signed_out".into()),
                provider: Some(provider.to_owned()),
            }
        }
        None => Event::Error {
            message: said.to_owned(),
            code: None,
            provider: None,
            details: None,
        },
    }
}

/// What a Claude Code API error means for ZeroLux, from its structured code: its sign-in is
/// gone (`authentication_failed`) and must be made again.
fn claude_error(code: Option<&str>) -> Option<String> {
    matches!(code, Some("authentication_failed")).then(|| "signed_out".to_owned())
}

/// The answer a Claude Code record is of, when the model stops with it: its turn is over. A
/// session that runs under ZeroLux says so nowhere else.
fn claude_ends(record: &Value) -> Option<&str> {
    let message = &record["message"];
    (record["type"] == "assistant"
        && record["isApiErrorMessage"] != true
        && matches!(
            message["stop_reason"].as_str(),
            Some("end_turn" | "refusal")
        ))
    .then(|| message["id"].as_str().unwrap_or_default())
}

fn claude(record: &Value) -> Vec<Event> {
    match record["type"].as_str() {
        Some("user") if record["isCompactSummary"] == true => vec![Event::Compacted {
            summary: Some(text_of(&record["message"]["content"], &["text"])),
        }],
        // What Claude Code writes for itself around a command: a caveat for the model, and
        // the command's own output.
        Some("user") if record["isMeta"] == true => Vec::new(),
        Some("user") => {
            let content = &record["message"]["content"];
            let mut events = Vec::new();
            let text = text_of(content, &["text"]);
            let images = picture_blocks("claude-code", content).count();
            if images > 0 {
                events.push(pictured_input(text, Some(images)));
            } else if let Some(ran) =
                claude_own_command(&text, record["uuid"].as_str().unwrap_or_default())
            {
                return ran;
            } else if let Some(command) = claude_command(&text) {
                events.push(command);
            } else if let Some(notice) = task_notice(&text) {
                events.push(notice);
            // Claude Code writes an interruption as the user's line.
            } else if text.starts_with("[Request interrupted by user") {
                events.push(Event::TurnEnded {
                    status: "interrupted".into(),
                });
            // Copies for the model are not the person's input. A forked skill's
            // answer to the person arrives separately as a system record.
            } else if !text.trim().is_empty() && !text.starts_with("<local-command-stdout>") {
                events.push(input(text));
            }
            for block in content.as_array().into_iter().flatten() {
                if block["type"] == "tool_result" {
                    events.push(Event::ToolResult {
                        id: block["tool_use_id"].as_str().unwrap_or_default().to_owned(),
                        output: block["content"].clone(),
                        error: block["is_error"] == true,
                    });
                    // Other agents' messages reach a managed session through its inbox
                    // tool: each envelope it returns is input of its chat.
                    let text = text_of(&block["content"], &["text"]);
                    for envelope in text
                        .split("\n\n")
                        .filter(|part| part.starts_with("[ZeroLux]"))
                    {
                        let input = input(envelope.to_owned());
                        if matches!(&input, Event::Input { chat: Some(_), .. }) {
                            events.push(input);
                        }
                    }
                }
            }
            events
        }
        Some("assistant") => {
            let message = &record["message"];
            if record["isApiErrorMessage"] == true {
                return vec![Event::Error {
                    message: text_of(&message["content"], &["text"]),
                    code: claude_error(record["error"].as_str()),
                    provider: None,
                    details: None,
                }];
            }
            message["content"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|block| match block["type"].as_str() {
                    // Claude Code fills an unanswered turn with this marker on recovery.
                    Some("text")
                        if message["model"] == "<synthetic>"
                            && block["text"] == "No response requested." =>
                    {
                        None
                    }
                    Some("text") => some_text(block["text"].as_str()?, |text| Event::Text { text }),
                    Some("thinking") => {
                        some_text(block["thinking"].as_str()?, |text| Event::Thinking { text })
                    }
                    Some("tool_use") => Some(Event::ToolCall {
                        id: block["id"].as_str()?.to_owned(),
                        name: block["name"].as_str()?.to_owned(),
                        input: block["input"].clone(),
                    }),
                    _ => None,
                })
                .collect()
        }
        Some("attachment") if record["attachment"]["type"] == "queued_command" => {
            let attachment = &record["attachment"];
            match attachment["prompt"].as_str() {
                Some(prompt) => vec![task_notice(prompt).unwrap_or_else(|| {
                    if attachment["commandMode"] == "task-notification" {
                        Event::Notice {
                            text: prompt.trim().to_owned(),
                        }
                    } else {
                        input(prompt.to_owned())
                    }
                })],
                None => Vec::new(),
            }
        }
        Some("system") => match record["subtype"].as_str() {
            Some("local_command") => record["content"]
                .as_str()
                .map(str::trim)
                .and_then(|s| s.strip_prefix("<local-command-stdout>"))
                .and_then(|s| s.strip_suffix("</local-command-stdout>"))
                // /goal already has its own status, including the condition.
                .filter(|s| !s.trim_start().starts_with("Goal set: "))
                .and_then(|s| some_text(s, |text| Event::Text { text }))
                .into_iter()
                .collect(),
            Some("turn_duration") => vec![Event::TurnEnded {
                status: "completed".into(),
            }],
            Some("compact_boundary") => vec![Event::Compacted { summary: None }],
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

/// What Codex writes as user input for the model and never shows as anyone's: its
/// environment, instructions, skills, shell commands, aborted turns and subagents' notices,
/// each a whole fragment between its markers, as Codex itself recognizes them.
const CODEX_CONTEXT: &[(&str, &str)] = &[
    ("<environment_context>", "</environment_context>"),
    ("<user_instructions>", "</user_instructions>"),
    ("# agents.md instructions for ", "</instructions>"),
    ("<skill>", "</skill>"),
    ("<user_shell_command>", "</user_shell_command>"),
    ("<turn_aborted>", "</turn_aborted>"),
    ("<subagent_notification>", "</subagent_notification>"),
    // What it tells the model of the thread's goal, by its source.
    ("<codex_internal_context ", "</codex_internal_context>"),
];

/// Codex gives its reviewer's findings to the model as a user message. Only a
/// whole review envelope is a notice. A quoted example stays in the person's input.
fn codex_review(text: &str) -> Option<Event> {
    let (context, action) = text
        .trim()
        .strip_prefix("<user_action>")?
        .strip_suffix("</user_action>")?
        .trim()
        .strip_prefix("<context>User initiated a review task")?
        .split_once("</context>")?;
    // Findings can quote the closing tag themselves.
    let findings = action
        .trim()
        .strip_prefix("<action>review</action>")?
        .trim()
        .strip_prefix("<results>")?
        .strip_suffix("</results>")?
        .trim();
    let title = if context.split('.').next()?.contains("interrupted") {
        "Review interrupted"
    } else {
        "Review"
    };
    Some(Event::Notice {
        text: format!("{title}\n{findings}"),
    })
}

/// Both the record and a replay omit Codex's paired media labels. A caption
/// containing a literal <image> belongs to its author.
fn codex_user_blocks(content: &Value) -> impl Iterator<Item = &Value> {
    let labels = |first: &Value, media: &Value, last: &Value| {
        let (open, named, close) = match media["type"].as_str() {
            Some("input_image" | "localImage") => ("<image>", "<image name=", "</image>"),
            Some("input_audio" | "localAudio") => ("<audio>", "<audio name=", "</audio>"),
            _ => return false,
        };
        first["type"] == "input_text"
            && last["type"] == "input_text"
            && last["text"] == close
            && first["text"]
                .as_str()
                .is_some_and(|text| text == open || text.starts_with(named) && text.ends_with('>'))
    };
    let mut blocks = content.as_array().map(Vec::as_slice).unwrap_or_default();
    std::iter::from_fn(move || {
        if let [open, media, close, rest @ ..] = blocks
            && labels(open, media, close)
        {
            blocks = rest;
            return Some(media);
        }
        let (block, rest) = blocks.split_first()?;
        blocks = rest;
        Some(block)
    })
}

/// A Codex user message: the person's or another agent's input, or Codex's own context.
/// A message holding any context fragment is Codex's; a subagent's notice is told as such.
fn codex_user(content: &Value) -> Vec<Event> {
    let fragments: Vec<&str> = match content {
        Value::Array(_) => codex_user_blocks(content)
            .filter(|block| block["type"] == "input_text")
            .filter_map(|block| block["text"].as_str())
            .collect(),
        Value::String(text) => vec![text.as_str()],
        _ => Vec::new(),
    };
    if let [text] = fragments.as_slice()
        && content.as_array().is_none_or(|blocks| blocks.len() == 1)
        && let Some(review) = codex_review(text)
    {
        return vec![review];
    }
    let context = |text: &str| {
        let text = text.trim().to_ascii_lowercase();
        CODEX_CONTEXT
            .iter()
            .find(|(open, close)| text.starts_with(open) && text.ends_with(close))
            .map(|(open, _)| *open)
    };
    if fragments.iter().any(|text| context(text).is_some()) {
        return fragments
            .iter()
            .filter(|text| context(text) == Some("<subagent_notification>"))
            .filter_map(|text| subagent_notice(text))
            .collect();
    }
    let images = picture_blocks("codex", content).count();
    let said = fragments.join("\n");
    // An answer to questions Codex left reads as its own app shows it: each question quoted,
    // its answer below.
    let said = match crate::codex::left_replies(&said) {
        Some(replies) => replies
            .iter()
            .map(|(_, question, answer)| format!("> {question}\n\n{answer}"))
            .collect::<Vec<_>>()
            .join("\n\n"),
        None => said,
    };
    vec![pictured_input(said, (images > 0).then_some(images))]
}

/// A Codex user message as it can be given to Codex again (`UserInput` items, in order): its
/// text, and its pictures inline. The labels Codex writes around a picture are its own.
pub(crate) fn codex_resend(content: &Value) -> Vec<Value> {
    codex_user_blocks(content)
        .filter_map(|block| match block["type"].as_str() {
            Some("input_text") => block["text"]
                .as_str()
                .map(|text| json!({"type": "text", "text": text})),
            Some("input_image") => block["image_url"]
                .as_str()
                .map(|url| json!({"type": "image", "url": url})),
            _ => None,
        })
        .collect()
}

/// A message between Codex's agents: `Message Type: …\nTask name: …\nSender: …\nPayload:\n…`,
/// its payload in plain text or encrypted for the model alone.
fn agent_message(payload: &Value) -> Option<Event> {
    let blocks = payload["content"].as_array()?;
    let encrypted = blocks
        .iter()
        .any(|block| block["type"] == "encrypted_content");
    let said = text_of(&payload["content"], &["input_text"]);
    let (kind, body) = match said.strip_prefix("Message Type: ") {
        Some(rest) => {
            let (header, body) = rest.split_once("Payload:\n").unwrap_or((rest, ""));
            let kind = header.lines().next().unwrap_or_default().trim();
            (Some(kind.to_ascii_lowercase()), body)
        }
        None => (None, said.as_str()),
    };
    Some(Event::AgentMessage {
        from: payload["author"].as_str()?.to_owned(),
        to: payload["recipient"].as_str()?.to_owned(),
        kind: kind.filter(|kind| !kind.is_empty()),
        text: Some(body.trim().to_owned()).filter(|text| !encrypted && !text.is_empty()),
    })
}

/// Codex's tools between agents carry their message encrypted for the model alone, unless the
/// call says its arguments are plain text: a ciphertext tells no one anything, so it is left out.
fn sealed(payload: &Value, mut input: Value) -> Value {
    let messaging = payload["namespace"] == "collaboration"
        && matches!(
            payload["name"].as_str(),
            Some("spawn_agent" | "send_message" | "followup_task")
        );
    let plain = payload["encrypted_function_args"]
        .as_array()
        .is_some_and(Vec::is_empty);
    if messaging
        && !plain
        && let Some(fields) = input.as_object_mut()
        && fields.contains_key("message")
    {
        fields.insert("message".into(), Value::Null);
        fields.insert("encrypted".into(), Value::Bool(true));
    }
    input
}

/// `<subagent_notification>{"agent_path":"/root/a","status":{"completed":"…"}}</…>`: how a
/// subagent ended, in one line. Statuses that end nothing tell nothing.
fn subagent_notice(text: &str) -> Option<Event> {
    let body = text
        .trim()
        .strip_prefix("<subagent_notification>")?
        .strip_suffix("</subagent_notification>")?;
    let notice: Value = serde_json::from_str(body.trim()).ok()?;
    let agent = notice["agent_path"].as_str()?;
    let status = &notice["status"];
    let ended = if status.get("completed").is_some() {
        "completed".to_owned()
    } else if let Some(error) = status["errored"].as_str() {
        format!("failed: {}", error.lines().next().unwrap_or_default())
    } else {
        match status.as_str()? {
            "shutdown" => "shut down".to_owned(),
            "not_found" => "was not found".to_owned(),
            _ => return None,
        }
    };
    Some(Event::Notice {
        text: format!("Agent {agent} {ended}"),
    })
}

/// A tool's name as the Console tells servers apart: an MCP server's tool, which Codex records
/// under the server's namespace, is `mcp__<server>__<tool>`, as Claude Code names it.
fn tool_name(payload: &Value) -> String {
    let name = payload["name"].as_str().unwrap_or_default();
    match payload["namespace"].as_str() {
        Some(namespace) if namespace.starts_with("mcp__") && !name.starts_with("mcp__") => {
            format!("{}__{name}", namespace.trim_end_matches("__"))
        }
        _ => name.to_owned(),
    }
}

/// What a command line runs: the script its shell is given (`zsh -lc <script>`), or else the
/// line itself.
fn shell_script(command: &Value) -> String {
    let words: Vec<&str> = command
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    match words.as_slice() {
        [_, "-lc" | "-c", script] => (*script).to_owned(),
        _ => words.join(" "),
    }
}

fn codex(record: &Value) -> Vec<Event> {
    let payload = &record["payload"];
    match (record["type"].as_str(), payload["type"].as_str()) {
        (Some("response_item"), Some("message")) => match payload["role"].as_str() {
            Some("user") => codex_user(&payload["content"]),
            Some("assistant") => {
                some_text(&text_of(&payload["content"], &["output_text"]), |text| {
                    Event::Text { text }
                })
                .into_iter()
                .collect()
            }
            _ => Vec::new(),
        },
        (Some("response_item"), Some("reasoning")) => {
            let summary = text_of(&payload["summary"], &["summary_text"]);
            some_text(&summary, |text| Event::Thinking { text })
                .into_iter()
                .collect()
        }
        (Some("response_item"), Some("function_call" | "custom_tool_call")) => {
            let raw = payload
                .get("arguments")
                .or_else(|| payload.get("input"))
                .cloned()
                .unwrap_or(Value::Null);
            // Arguments are a JSON string; a custom tool's input is plain text.
            let input = raw
                .as_str()
                .and_then(|text| serde_json::from_str(text).ok())
                .unwrap_or(raw);
            vec![Event::ToolCall {
                id: payload["call_id"].as_str().unwrap_or_default().to_owned(),
                name: tool_name(payload),
                input: sealed(payload, input),
            }]
        }
        (Some("response_item"), Some("agent_message")) => {
            agent_message(payload).into_iter().collect()
        }
        (Some("response_item"), Some("function_call_output" | "custom_tool_call_output")) => {
            vec![Event::ToolResult {
                id: payload["call_id"].as_str().unwrap_or_default().to_owned(),
                output: payload["output"].clone(),
                error: false,
            }]
        }
        (Some("response_item"), Some("web_search_call")) => vec![Event::ToolCall {
            id: payload["id"].as_str().unwrap_or_default().to_owned(),
            name: "web_search".into(),
            input: payload["action"].clone(),
        }],
        // The model's own shell: the command it ran, as any other command. Its output comes
        // as a tool's, under the same call.
        (Some("response_item"), Some("local_shell_call")) => vec![Event::ToolCall {
            id: payload["call_id"]
                .as_str()
                .or(payload["id"].as_str())
                .unwrap_or_default()
                .to_owned(),
            name: "shell".into(),
            input: json!({
                "command": payload["action"]["command"],
                "workdir": payload["action"]["working_directory"],
            }),
        }],
        // The tools it looked for, and the ones it found by name.
        (Some("response_item"), Some("tool_search_call")) => vec![Event::ToolCall {
            id: payload["call_id"].as_str().unwrap_or_default().to_owned(),
            name: "tool_search".into(),
            input: payload["arguments"].clone(),
        }],
        (Some("response_item"), Some("tool_search_output")) => vec![Event::ToolResult {
            id: payload["call_id"].as_str().unwrap_or_default().to_owned(),
            output: Value::String(
                payload["tools"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|tool| tool["name"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
            ),
            error: false,
        }],
        // An image it made: what it was asked for, never the image's own bytes. The record
        // holds it once made, so it is done as soon as it is read.
        (Some("response_item"), Some("image_generation_call")) => {
            let id = payload["id"].as_str().unwrap_or_default().to_owned();
            vec![
                Event::ToolCall {
                    id: id.clone(),
                    name: "image_generation".into(),
                    input: json!({ "prompt": payload["revised_prompt"] }),
                },
                Event::ToolResult {
                    id,
                    output: Value::String(String::new()),
                    error: payload["status"] == "failed",
                },
            ]
        }
        // A command that ran, as Codex records it once it ends (its paginated rollouts): those a
        // script runs have no call of the model's, and this is their only record.
        (Some("event_msg"), Some("item_completed"))
            if payload["item"]["type"] == "CommandExecution" =>
        {
            let item = &payload["item"];
            let id = item["id"].as_str().unwrap_or_default().to_owned();
            let cwd = item["cwd"].as_str().unwrap_or_default();
            // Its person's own command, which Codex runs in a turn of its own.
            if item["source"] == "user_shell" {
                return own_command(
                    id,
                    &shell_script(&item["command"]),
                    item["aggregated_output"].clone(),
                    item["exit_code"] != 0,
                );
            }
            vec![
                Event::ToolCall {
                    id: id.clone(),
                    name: "exec_command".into(),
                    input: json!({
                        "cmd": shell_script(&item["command"]),
                        "workdir": cwd.strip_prefix("file://").unwrap_or(cwd),
                    }),
                },
                Event::ToolResult {
                    id,
                    output: Value::String(
                        item["aggregated_output"]
                            .as_str()
                            .unwrap_or_default()
                            .to_owned(),
                    ),
                    error: item["status"] != "completed"
                        || item["exit_code"].as_i64().is_some_and(|code| code != 0),
                },
            ]
        }
        // Codex's own review, as its person asked for it: no message of theirs records it.
        (Some("event_msg"), Some("item_completed"))
            if payload["item"]["type"] == "EnteredReviewMode" =>
        {
            let target = &payload["item"]["target"];
            let about = match target["type"].as_str() {
                Some("uncommittedChanges") => "",
                Some("custom") => target["instructions"].as_str().unwrap_or_default(),
                _ => payload["item"]["user_facing_hint"]
                    .as_str()
                    .unwrap_or_default(),
            };
            vec![pictured_input(
                format!("/review {about}").trim_end().to_owned(),
                None,
            )]
        }
        (Some("event_msg"), Some("task_started")) => vec![Event::TurnStarted],
        (Some("event_msg"), Some("task_complete")) => vec![Event::TurnEnded {
            status: "completed".into(),
        }],
        (Some("event_msg"), Some("turn_aborted")) => vec![Event::TurnEnded {
            status: "interrupted".into(),
        }],
        (Some("event_msg"), Some("error")) => vec![Event::Error {
            message: payload["message"].as_str().unwrap_or_default().to_owned(),
            code: None,
            provider: None,
            details: None,
        }],
        (Some("compacted"), _) => vec![Event::Compacted {
            summary: payload["message"]
                .as_str()
                .filter(|text| !text.is_empty())
                .map(str::to_owned),
        }],
        _ => Vec::new(),
    }
}

/// Only the turns a message of `chat` opened. `opened` is the chat of the turn already in
/// progress before the first event, when known.
pub fn of_chat(items: Vec<Item>, chat: &str, mut opened: Option<String>) -> Vec<Item> {
    items
        .into_iter()
        .filter(|item| {
            if let Event::Input { chat, .. } = &item.event {
                opened = chat.clone();
            }
            opened.as_deref() == Some(chat)
        })
        .collect()
}

/// Claude writes the boundary, its summary, then the command that asked for it.
/// Keep each visible item's own offset and timestamp even in presentation order.
pub(crate) fn claude_compactions(items: &mut Vec<Item>) {
    items.dedup_by(|later, earlier| {
        if matches!(earlier.event, Event::Compacted { summary: None })
            && matches!(later.event, Event::Compacted { summary: Some(_) })
        {
            std::mem::swap(earlier, later);
            return true;
        }
        false
    });
    let mut i = 1;
    while i < items.len() {
        if matches!(items[i - 1].event, Event::Compacted { .. }) && items[i].requests_compaction() {
            items.swap(i - 1, i);
            i += 1;
        }
        i += 1;
    }
}

/// The events of native records, in order.
pub fn project(harness: &str, records: &[Record]) -> Vec<Item> {
    let project = match harness {
        "pi" => pi,
        "claude-code" => claude,
        "codex" => codex,
        _ => return Vec::new(),
    };
    // The inputs of ZeroLux's that the next input of the record is, as it says.
    let mut noted: Vec<String> = Vec::new();
    // The tools the model called: Codex records each command it ran once more as it ends,
    // and the model's own call already holds that one.
    let mut called = std::collections::HashSet::new();
    let mut items: Vec<Item> = Vec::new();
    // The Claude Code message whose last words ended the turn.
    let mut ended: Option<&str> = None;
    for record in records {
        let time = record.record["timestamp"].as_str().map(str::to_owned);
        let mut events = project(&record.record);
        if harness == "claude-code" && !events.is_empty() {
            let over = matches!(
                items.last(),
                Some(Item {
                    event: Event::TurnEnded { .. },
                    ..
                })
            );
            let last = claude_ends(&record.record);
            if last.is_some() && last == ended && over {
                // More of the same answer: the turn ends after all of it.
                items.pop();
            } else if over
                && ended.is_some()
                && matches!(events[..], [Event::TurnEnded { ref status }] if status == "completed")
            {
                // Said once more, as a terminal's Claude Code does with how long it took.
                events.clear();
            }
            if last.is_some() && matches!(events.last(), Some(Event::Text { .. })) {
                events.push(Event::TurnEnded {
                    status: "completed".into(),
                });
            }
            if !events.is_empty() {
                ended = last;
            }
        }
        if record.record["type"] == "event_msg" {
            events.retain(|event| match event {
                Event::ToolCall { id, .. } | Event::ToolResult { id, .. } => !called.contains(id),
                _ => true,
            });
        } else {
            for event in &events {
                if let Event::ToolCall { id, .. } = event {
                    called.insert(id.clone());
                }
            }
        }
        match inputs_noted(harness, &record.record) {
            Some((ids, false)) => noted = ids.into_iter().map(str::to_owned).collect(),
            Some((ids, true)) => {
                let kept = match harness {
                    // Claude Code names the person's input of this very record.
                    "claude-code" => events.iter_mut().find_map(|event| match event {
                        Event::Input {
                            chat: None, kept, ..
                        } => Some(kept),
                        _ => None,
                    }),
                    // Codex names, after it, the input it just recorded.
                    "codex" => items
                        .iter_mut()
                        .rev()
                        .find_map(|item| match &mut item.event {
                            Event::Input { kept, .. } => Some(kept),
                            _ => None,
                        }),
                    _ => None,
                };
                if let Some(kept) = kept
                    && kept.is_none()
                {
                    *kept = Some(ids.into_iter().map(str::to_owned).collect());
                }
            }
            None => match message_is_input(harness, &record.record) {
                Some(true) => {
                    if let Some(Event::Input { kept, .. }) = events.first_mut()
                        && !noted.is_empty()
                    {
                        *kept = Some(std::mem::take(&mut noted));
                    }
                    noted.clear();
                }
                Some(false) => noted.clear(),
                None => {}
            },
        }
        items.extend(events.into_iter().map(|event| Item {
            at: record.at,
            time: time.clone(),
            event,
            truncated: None,
        }));
    }
    if harness == "claude-code" && items.len() > 1 {
        claude_compactions(&mut items);
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn events(harness: &str, records: Vec<Value>) -> Vec<Event> {
        let records: Vec<Record> = records
            .into_iter()
            .enumerate()
            .map(|(at, record)| Record {
                at: at as u64,
                record,
            })
            .collect();
        project(harness, &records)
            .into_iter()
            .map(|item| item.event)
            .collect()
    }

    #[test]
    fn a_pi_record_says_which_of_zerolux_inputs_the_input_that_follows_is() {
        let user = |text: &str| json!({"type":"message","message":{"role":"user","content":text}});
        let note = |ids: Value, settled: bool| json!({"type":"custom","customType":"zerolux-input","data":{"ids":ids,"settled":settled}});
        let read = events(
            "pi",
            vec![
                note(json!(["a", "b"]), false),
                json!({"type":"custom","customType":"other-extension","data":{}}),
                user("joined"),
                user("typed in the terminal"),
                // A note its input never followed, as when pi ended in between.
                note(json!(["lost"]), false),
                json!({"type":"message","message":{"role":"assistant","content":[],"stopReason":"stop"}}),
                user("later"),
                // What went into the turn with no message of its own names no input.
                note(json!(["c"]), true),
                user("after"),
            ],
        );
        let kept: Vec<Option<Vec<String>>> = read
            .into_iter()
            .filter_map(|event| match event {
                Event::Input { kept, .. } => Some(kept),
                _ => None,
            })
            .collect();
        assert_eq!(
            kept,
            [Some(vec!["a".to_owned(), "b".to_owned()]), None, None, None]
        );
    }

    #[test]
    fn a_codex_record_names_each_input_by_the_id_it_was_sent_with() {
        let user = |text: &str| json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":text}]}});
        let named = |client: &str| json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","id":"item","client_id":client,"content":[]}}});
        let read = events(
            "codex",
            vec![
                user("same words"),
                named("a"),
                user("same words"),
                named("b"),
                json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}}),
                // Its item not recorded yet.
                user("same words"),
            ],
        );
        let kept: Vec<Option<Vec<String>>> = read
            .into_iter()
            .filter_map(|event| match event {
                Event::Input { kept, .. } => Some(kept),
                _ => None,
            })
            .collect();
        assert_eq!(
            kept,
            [Some(vec!["a".to_owned()]), Some(vec!["b".to_owned()]), None]
        );
    }

    #[test]
    fn a_claude_record_names_each_input_by_the_uuid_it_was_given_however_it_took_it() {
        // As Claude Code 2.1.323 records them (a team test session, cut down): an input taken
        // at rest is a message of its own under its uuid; one taken into a running turn is an
        // attachment that names it as its source.
        let alpha = "Answer with the single word ALPHA.";
        let gamma = "Answer with the single word GAMMA.";
        let user = |uuid: &str, text: &str| json!({"type":"user","uuid":uuid,"origin":{"kind":"human"},"message":{"role":"user","content":text}});
        let answer = |text: &str| json!({"type":"assistant","uuid":"a","message":{"role":"assistant","content":[{"type":"text","text":text}]}});
        let queued = |uuid: &str, text: &str| json!({"type":"attachment","uuid":"b","attachment":{"type":"queued_command","prompt":text,"source_uuid":uuid,"delivery_id":"c","commandMode":"prompt","origin":{"kind":"human"},"humanTurn":true}});
        let taken = |uuid: &str, text: &str| json!({"type":"queue-operation","operation":"remove","reason":"absorbed_mid_turn","commandUuid":uuid,"deliveryId":"c","content":text});
        let read = events(
            "claude-code",
            vec![
                json!({"type":"queue-operation","operation":"enqueue","content":alpha}),
                json!({"type":"queue-operation","operation":"dequeue"}),
                user("13b82127-e470-4f13-8da2-3332f1e19a31", alpha),
                json!({"type":"queue-operation","operation":"enqueue","content":alpha}),
                answer("ALPHA"),
                json!({"type":"queue-operation","operation":"dequeue"}),
                user("103c47ce-26fe-46fa-921b-2888e54d2966", alpha),
                answer("ALPHA"),
                // Two more of the same words while a command runs: the person's words move it
                // to the background, and the turn takes both.
                json!({"type":"queue-operation","operation":"enqueue","content":gamma}),
                json!({"type":"queue-operation","operation":"enqueue","content":gamma}),
                json!({"type":"user","uuid":"141b0325-0707-4184-aca9-fba62e2fab5f","message":{"role":"user","content":[
                    {"tool_use_id":"toolu_1","type":"tool_result","is_error":false,"content":"Command was manually backgrounded by user with ID: b1."}]}}),
                queued("71644b92-0c16-43c3-a478-e3f84489a4d8", gamma),
                taken("71644b92-0c16-43c3-a478-e3f84489a4d8", gamma),
                taken("e46345cc-d27c-4aea-baa8-0f5b6c5cad11", gamma),
                queued("e46345cc-d27c-4aea-baa8-0f5b6c5cad11", gamma),
                answer("GAMMA"),
                // The command's notice is Claude Code's own: no one's input.
                json!({"type":"user","uuid":"f937011f-0c0d-4347-83b8-eebc07f692bd","origin":{"kind":"task-notification","producer":"session-task"},
                    "message":{"role":"user","content":"<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Background command \"sleep\" completed (exit code 0)</summary>\n</task-notification>"}}),
            ],
        );
        let inputs: Vec<(String, Option<Vec<String>>)> = read
            .into_iter()
            .filter_map(|event| match event {
                Event::Input { text, kept, .. } => Some((text, kept)),
                _ => None,
            })
            .collect();
        let named = |text: &str, uuid: &str| (text.to_owned(), Some(vec![uuid.to_owned()]));
        assert_eq!(
            inputs,
            [
                named(alpha, "13b82127-e470-4f13-8da2-3332f1e19a31"),
                named(alpha, "103c47ce-26fe-46fa-921b-2888e54d2966"),
                named(gamma, "71644b92-0c16-43c3-a478-e3f84489a4d8"),
                named(gamma, "e46345cc-d27c-4aea-baa8-0f5b6c5cad11"),
            ]
        );
    }

    const ENVELOPE: &str =
        "[ZeroLux] \"Kernel\"\nChat: chat-1; delivery: d-1\n\"Owner\" [message m]:\n> go";

    #[test]
    fn every_envelope_format_names_its_chat_and_delivery() {
        for text in [
            ENVELOPE,
            "call send with chat \"chat-1\" and reply_to \"d-1\"; otherwise",
            "Reply, text on stdin: zerolux chat-send --link x.json --to chat-1 --reply d-1",
        ] {
            assert_eq!(
                envelope(text),
                (Some("chat-1".into()), Some("d-1".into())),
                "{text}"
            );
        }
        assert_eq!(envelope("typed in the terminal"), (None, None));
    }

    #[tokio::test]
    async fn pictured_pi_prompt_keeps_the_owners_words_and_native_attachment_order() {
        let prompt = uuid::Uuid::new_v4().to_string();
        let note = "[Image: original 1268x2308, displayed at 1099x2000. Multiply coordinates by 1.15 to map to original image.]";
        let native = format!("{prompt}\n\n{note}\n{note}");
        let content = json!([{"type":"text","text":native},{"type":"image","data":"AQ==","mimeType":"image/png"},{"type":"image","data":"Ag==","mimeType":"image/jpeg"}]);
        assert_eq!(pi_input(&content), pictured_input(prompt, Some(2)));
        assert_eq!(
            pi_input(&json!([{"type":"text","text":note},content[1]])),
            pictured_input(String::new(), Some(1))
        );
        let record = json!({"type":"message","message":{"role":"user","content":content}});
        let folder = tempfile::tempdir().unwrap();
        let pics = input_pictures("pi", &record, folder.path(), false).await;
        assert_eq!(pics.len(), 2);
        for (i, picture) in pics.iter().enumerate() {
            assert_eq!(picture.data, content[i + 1]["data"]);
        }
        // Someone quoting pi without any images owns every word, including its bracketed line.
        assert_eq!(pi_input(&json!(native)), pictured_input(native, Some(0)));
        assert_eq!(
            input_pictures(
                "pi",
                &json!({"type":"message","message":{"role":"assistant","content":content}}),
                folder.path(),
                false
            )
            .await
            .len(),
            0
        );
    }

    #[test]
    fn pi_records_project_to_the_common_model() {
        assert_eq!(
            events(
                "pi",
                vec![
                    json!({"type":"message","timestamp":"t","message":{"role":"user","content":[{"type":"text","text":ENVELOPE}]}}),
                    json!({"type":"message","message":{"role":"assistant","content":[
                    {"type":"thinking","thinking":"plan"},{"type":"text","text":"Reading"},
                    {"type":"toolCall","id":"c1","name":"read","arguments":{"path":"a"}}],"stopReason":"toolUse"}}),
                    json!({"type":"message","message":{"role":"toolResult","toolCallId":"c1","toolName":"read","content":[{"type":"text","text":"x"}],"isError":false}}),
                    json!({"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"Done"}],"stopReason":"stop"}}),
                    json!({"type":"model_change","modelId":"m"}),
                    json!({"type":"custom","customType":"zerolux-compaction-requested","data":{"instructions":" keep the plan "}}),
                    json!({"type":"custom","customType":"zerolux-compaction-failed","data":{"error":"Compaction failed: 429"}}),
                    json!({"type":"custom","customType":"zerolux-compaction-requested","data":{}}),
                    json!({"type":"custom","customType":"other-extension","data":{"error":"not ours"}}),
                ]
            ),
            vec![
                Event::Input {
                    text: ENVELOPE.into(),
                    chat: Some("chat-1".into()),
                    delivery: Some("d-1".into()),
                    images: Some(0),
                    kept: None,
                },
                Event::Thinking {
                    text: "plan".into()
                },
                Event::Text {
                    text: "Reading".into()
                },
                Event::ToolCall {
                    id: "c1".into(),
                    name: "read".into(),
                    input: json!({"path":"a"})
                },
                Event::ToolResult {
                    id: "c1".into(),
                    output: json!([{"type":"text","text":"x"}]),
                    error: false
                },
                Event::Text {
                    text: "Done".into()
                },
                Event::TurnEnded {
                    status: "completed".into()
                },
                Event::Command {
                    text: "/compact keep the plan".into()
                },
                Event::Error {
                    message: "Compaction failed: 429".into(),
                    code: None,
                    provider: None,
                    details: None,
                },
                Event::Command {
                    text: "/compact".into()
                },
            ]
        );
    }

    #[test]
    fn a_background_tasks_notice_is_the_harness_telling_not_anyones_input() {
        let notice = "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Background command \"cargo test\" completed (exit code 0)</summary>\n</task-notification>";
        assert_eq!(
            events(
                "claude-code",
                vec![
                    // Absorbed into a running turn.
                    json!({"type":"attachment","attachment":{"type":"queued_command","prompt":notice,
                    "commandMode":"task-notification","origin":{"kind":"task-notification","producer":"session-task"}}}),
                    // Opening a turn of its own.
                    json!({"type":"user","message":{"content":notice}}),
                    // Without a summary: its text, without tags.
                    json!({"type":"attachment","attachment":{"type":"queued_command","prompt":"<task-notification><status>killed</status></task-notification>","commandMode":"task-notification"}}),
                    json!({"type":"attachment","attachment":{"type":"queued_command","prompt":"Task ended","commandMode":"task-notification"}}),
                ]
            ),
            vec![
                Event::Notice {
                    text: "Background command \"cargo test\" completed (exit code 0)".into()
                },
                Event::Notice {
                    text: "Background command \"cargo test\" completed (exit code 0)".into()
                },
                Event::Notice {
                    text: "killed".into()
                },
                Event::Notice {
                    text: "Task ended".into()
                },
            ]
        );
    }

    #[test]
    fn claude_shows_a_forked_commands_answer_without_repeating_the_goal() {
        let output = |text: &str| {
            json!({"type":"system","subtype":"local_command","level":"info",
            "content":format!("<local-command-stdout>{text}</local-command-stdout>")})
        };
        let review = "## Findings\n\n- Preserve `</local-command-stdout>` in examples.";
        assert_eq!(
            events(
                "claude-code",
                vec![
                    json!({"type":"user","message":{"content":"<command-name>/code-review</command-name>"}}),
                    output(review),
                    output("  "),
                    output("Goal set: count to five"),
                    json!({"type":"system","subtype":"other","content":"<local-command-stdout>hidden</local-command-stdout>"}),
                    output("Another answer"),
                ]
            ),
            vec![
                Event::Command {
                    text: "/code-review".into()
                },
                Event::Text {
                    text: review.into()
                },
                Event::Text {
                    text: "Another answer".into()
                },
            ]
        );
    }

    #[test]
    fn claude_recovery_hides_only_its_synthetic_no_response_placeholder() {
        let placeholder = "No response requested.";
        let answer = |model: &str, text: &str| {
            json!({"type":"assistant",
            "message":{"role":"assistant","model":model,"content":[{"type":"text","text":text}]}})
        };
        assert_eq!(
            events(
                "claude-code",
                vec![
                    answer("<synthetic>", placeholder),
                    answer("<synthetic>", "Other output"),
                    answer("claude", placeholder),
                ]
            ),
            vec![
                Event::Text {
                    text: "Other output".into()
                },
                Event::Text {
                    text: placeholder.into()
                }
            ]
        );
    }

    #[test]
    fn claude_records_project_to_the_common_model() {
        assert_eq!(
            events("claude-code", vec![
                json!({"type":"attachment","attachment":{"type":"queued_command","prompt":"[ZeroLux] 1 new message in \"Kernel\". Replying is your choice: to answer, call send with chat \"chat-2\" and reply_to \"d-2\""}}),
                json!({"type":"assistant","message":{"content":[{"type":"thinking","thinking":""},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}),
                json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"out","is_error":true}]}}),
                json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"i1","content":[{"type":"text","text":"[ZeroLux] \"Side\"\nChat: side; delivery: d-3\n\"birch\" (peer) [message m]:\n> hi"}]}]}}),
                json!({"type":"assistant","message":{"content":[{"type":"text","text":"Fine"}]}}),
                json!({"type":"system","subtype":"turn_duration"}),
                json!({"type":"permission-mode"}),
                json!({"type":"user","message":{"content":[{"type":"text","text":"[Request interrupted by user for tool use]"}]}}),
                json!({"type":"system","subtype":"compact_boundary"}),
                json!({"type":"user","isCompactSummary":true,"message":{"content":"Summary"}}),
                json!({"type":"user","isMeta":true,"message":{"content":"<local-command-caveat>Caveat</local-command-caveat>"}}),
                json!({"type":"user","message":{"content":"<command-name>/compact</command-name>\n  <command-message>compact</command-message>\n  <command-args>keep the plan</command-args>"}}),
                json!({"type":"user","message":{"content":"<local-command-stdout>Compacted</local-command-stdout>"}}),
                json!({"type":"user","message":{"content":"<command-name>/model</command-name>\n<command-args></command-args>"}}),
            ]),
            vec![
                Event::Input {
                    images: None,
                    text: "[ZeroLux] 1 new message in \"Kernel\". Replying is your choice: to answer, call send with chat \"chat-2\" and reply_to \"d-2\"".into(),
                    chat: Some("chat-2".into()),
                    delivery: Some("d-2".into()),
                    kept: None,
                },
                Event::ToolCall { id: "t1".into(), name: "Bash".into(), input: json!({"command":"ls"}) },
                Event::ToolResult { id: "t1".into(), output: json!("out"), error: true },
                Event::ToolResult {
                    id: "i1".into(),
                    output: json!([{"type":"text","text":"[ZeroLux] \"Side\"\nChat: side; delivery: d-3\n\"birch\" (peer) [message m]:\n> hi"}]),
                    error: false,
                },
                Event::Input {
                    images: None,
                    text: "[ZeroLux] \"Side\"\nChat: side; delivery: d-3\n\"birch\" (peer) [message m]:\n> hi".into(),
                    chat: Some("side".into()),
                    delivery: Some("d-3".into()),
                    kept: None,
                },
                Event::Text { text: "Fine".into() },
                Event::TurnEnded { status: "completed".into() },
                Event::TurnEnded { status: "interrupted".into() },
                Event::Command { text: "/compact keep the plan".into() },
                Event::Compacted { summary: Some("Summary".into()) },
                Event::Command { text: "/model".into() },
            ]
        );
    }

    #[test]
    fn a_claude_turn_ends_once_with_its_answer_wherever_claude_code_runs() {
        let said = |id: &str, block: Value, stop: &str| json!({"type":"assistant","message":{"id":id,"content":[block],"stop_reason":stop}});
        let text = |words: &str| json!({"type":"text","text":words});
        let thought = json!({"type":"thinking","thinking":"Hm"});
        let call = json!({"type":"tool_use","id":"t","name":"Bash","input":{}});
        let end = || Event::TurnEnded {
            status: "completed".into(),
        };
        let words = |words: &str| Event::Text { text: words.into() };
        let work = vec![
            said("m1", text("I look first."), "tool_use"),
            said("m1", call.clone(), "tool_use"),
            said("m2", thought.clone(), "end_turn"),
            said("m2", text("Done."), "end_turn"),
            // Its last words, in two parts.
            said("m2", text("And tested."), "end_turn"),
        ];
        let expected = vec![
            words("I look first."),
            Event::ToolCall {
                id: "t".into(),
                name: "Bash".into(),
                input: json!({}),
            },
            Event::Thinking { text: "Hm".into() },
            words("Done."),
            words("And tested."),
            end(),
        ];
        assert_eq!(events("claude-code", work.clone()), expected);
        // A terminal's says it again, with how long it took; the next turn ends by itself.
        let mut terminal = work;
        terminal.extend([
            json!({"type":"system","subtype":"stop_hook_summary"}),
            json!({"type":"system","subtype":"turn_duration"}),
            json!({"type":"user","message":{"content":"More"}}),
            said("m3", text("There."), "end_turn"),
        ]);
        let mut both = expected;
        both.extend([input("More".into()), words("There."), end()]);
        assert_eq!(events("claude-code", terminal), both);
        // One cut before its answer has not ended.
        let open = events("claude-code", vec![said("m1", call, "tool_use")]);
        assert!(!open.contains(&end()));
    }

    #[test]
    fn claude_compactions_keep_automatic_summaries_and_separate_commands() {
        let boundary = json!({"type":"system","subtype":"compact_boundary"});
        let summary =
            |text: &str| json!({"type":"user","isCompactSummary":true,"message":{"content":text}});
        let command = |name: &str| json!({"type":"user","message":{"content":format!("<command-name>{name}</command-name>")}});
        assert_eq!(
            events(
                "claude-code",
                vec![
                    boundary.clone(),
                    summary("auto"),
                    command("/model"),
                    boundary.clone(),
                    summary("manual"),
                    command("/compact"),
                    boundary,
                ]
            ),
            vec![
                Event::Compacted {
                    summary: Some("auto".into())
                },
                Event::Command {
                    text: "/model".into()
                },
                Event::Command {
                    text: "/compact".into()
                },
                Event::Compacted {
                    summary: Some("manual".into())
                },
                Event::Compacted { summary: None },
            ]
        );
    }

    #[test]
    fn a_claude_session_signed_out_says_so_until_its_next_turn() {
        let failed = |error: &str| {
            json!({"type":"assistant","isApiErrorMessage":true,"error":error,
                "message":{"content":[{"type":"text","text":"x"}]}})
        };
        let ask = json!({"type":"user","message":{"content":"go"}});
        let ending = |records: Vec<Value>| {
            let records: Vec<Record> = records
                .into_iter()
                .enumerate()
                .map(|(at, record)| Record {
                    at: at as u64,
                    record,
                })
                .collect();
            tail(&project("claude-code", &records), None)
        };
        let signed_out = ending(vec![ask.clone(), failed("authentication_failed")]);
        assert_eq!(signed_out.last_turn.as_deref(), Some("error"));
        assert_eq!(signed_out.last_error.as_deref(), Some("signed_out"));
        let other = ending(vec![ask.clone(), failed("rate_limit")]);
        assert_eq!(other.last_turn.as_deref(), Some("error"));
        assert_eq!(other.last_error, None);
        let again = ending(vec![ask.clone(), failed("authentication_failed"), ask]);
        assert_eq!(again.last_turn, None);
        assert_eq!(again.last_error, None);
    }

    #[test]
    fn all_a_long_command_printed_is_read_from_where_its_runner_kept_it() {
        let folder = tempfile::tempdir().unwrap();
        let kept = folder.path().join("own-commands");
        std::fs::create_dir(&kept).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let whole = kept.join(format!("{id}.txt"));
        std::fs::write(&whole, "the first line\nthe end").unwrap();
        let ran = |id: &str, whole: &std::path::Path| {
            let said = json!({"command":"make","output":"the end","exit":0,"whole":whole});
            json!({"type":"user","uuid":id,
                "message":{"content":format!("<zerolux-command>{said}</zerolux-command>")}})
        };
        let printed = |record| match events("claude-code", vec![record]).pop() {
            Some(Event::ToolResult { output, .. }) => output,
            other => panic!("unexpected {other:?}"),
        };
        assert_eq!(printed(ran(&id, &whole)), "the first line\nthe end");
        // Its file gone, what the record has of it stays.
        let other = uuid::Uuid::new_v4().to_string();
        assert_eq!(
            printed(ran(&other, &kept.join(format!("{other}.txt")))),
            "the end"
        );
        // Only the file a runner keeps for that very record is read.
        let elsewhere = folder.path().join(format!("{id}.txt"));
        std::fs::write(&elsewhere, "not a command's output").unwrap();
        assert_eq!(printed(ran(&id, &elsewhere)), "the end");
        assert_eq!(printed(ran(&other, &whole)), "the end");
    }

    #[test]
    fn a_command_its_person_ran_in_pi_is_theirs_with_what_it_printed() {
        let ran = |exit: i64, cancelled: bool| {
            json!({"type":"message","id":"e1","message":{"role":"bashExecution",
                "command":"git status","output":" M a.rs\n","exitCode":exit,
                "cancelled":cancelled,"truncated":false,"timestamp":1}})
        };
        let events_of = |record| events("pi", vec![record]);
        assert_eq!(
            events_of(ran(0, false)),
            vec![
                Event::ToolCall {
                    id: "own:e1".into(),
                    name: "Bash".into(),
                    input: json!({"command":"git status","description":"Run by you"}),
                },
                Event::ToolResult {
                    id: "own:e1".into(),
                    output: json!(" M a.rs\n"),
                    error: false,
                },
            ]
        );
        for failed in [ran(1, false), ran(0, true)] {
            assert!(matches!(
                events_of(failed).as_slice(),
                [_, Event::ToolResult { error: true, .. }]
            ));
        }
    }

    #[test]
    fn a_codex_review_is_a_notice_with_its_findings_and_never_a_persons_input() {
        let project = |text: &str| {
            events(
                "codex",
                vec![
                    json!({"type":"response_item","payload":{"type":"message","role":"user",
                    "content":[{"type":"input_text","text":text}]}}),
                ],
            )
        };
        let findings = "Check `</results>`.\n\n- Keep the second line.";
        let review = format!(
            "<user_action>\n  <context>User initiated a review task. Here's the full review output.</context>\n  <action>review</action>\n  <results>\n  {findings}\n  </results>\n  </user_action>"
        );
        let interrupted = review
            .replace("task.", "task, interrupted.")
            .replace('\n', "\r\n");
        for notice in [&review, &interrupted] {
            let events = project(notice);
            let [Event::Notice { text }] = events.as_slice() else {
                panic!("unexpected review events: {events:?}");
            };
            assert_eq!(
                text.split_once('\n').unwrap().1.replace("\r\n", "\n"),
                findings
            );
        }
        for pasted in [
            format!("Explain this\n{review}"),
            review.replace("User initiated a review task", "Example"),
        ] {
            assert_eq!(project(&pasted), vec![input(pasted)]);
        }
    }

    #[test]
    fn a_skill_or_a_review_its_person_asked_for_is_their_input_without_the_harness_wrapper() {
        let said = |harness: &str, record: Value| match events(harness, vec![record]).as_slice() {
            [Event::Input { text, .. }] => text.clone(),
            other => panic!("{other:?}"),
        };
        let skill = |rest: &str| {
            json!({"type":"user","message":{"content":format!(
                "<command-message>greet</command-message>\n<command-name>/greet</command-name>{rest}")}})
        };
        assert_eq!(said("claude-code", skill("")), "/greet");
        assert_eq!(
            said("claude-code", skill("\n<command-args>Olive</command-args>")),
            "/greet Olive"
        );
        // As Codex 0.177.1 records `review/start`.
        let review = |target: Value, hint: &str| {
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{
                "type":"EnteredReviewMode","id":"r","target":target,"user_facing_hint":hint}}})
        };
        let changes = review(json!({"type":"uncommittedChanges"}), "current changes");
        assert_eq!(said("codex", changes), "/review");
        let custom = review(
            json!({"type":"custom","instructions":"only a.txt"}),
            "only a.txt",
        );
        assert_eq!(said("codex", custom), "/review only a.txt");
    }

    #[test]
    fn a_command_its_person_ran_in_codex_is_theirs_and_the_agents_own_stay_its_own() {
        // As Codex 0.177.1 records `thread/shellCommand`, and a command of the agent's.
        let ran = |source: &str| {
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{
                "type":"CommandExecution","id":"c1","command":["/bin/zsh","-lc","echo hi; exit 3"],
                "cwd":"file:///work","source":source,"status":"failed",
                "aggregated_output":"hi\n","exit_code":3}}})
        };
        assert_eq!(
            events("codex", vec![ran("user_shell")]),
            vec![
                Event::ToolCall {
                    id: "c1".into(),
                    name: "Bash".into(),
                    input: json!({"command":"echo hi; exit 3","description":"Run by you"}),
                },
                Event::ToolResult {
                    id: "c1".into(),
                    output: json!("hi\n"),
                    error: true,
                },
            ]
        );
        assert!(matches!(
            events("codex", vec![ran("agent")]).as_slice(),
            [Event::ToolCall { name, .. }, Event::ToolResult { .. }] if name == "exec_command"
        ));
        // What Codex writes of it for the model is no one's input.
        let told = json!({"type":"response_item","payload":{"type":"message","role":"user",
            "content":[{"type":"input_text","text":"<user_shell_command>\n<command>\necho hi\n</command>\n<result>\nExit code: 3\n</result>\n</user_shell_command>"}]}});
        assert_eq!(events("codex", vec![told]), vec![]);
    }

    #[test]
    fn a_command_its_person_ran_themselves_is_a_command_with_its_output_and_is_in_no_turn() {
        let ran = |exit: Value| {
            let said = json!({"command":"git status </zerolux-command>","output":" M a.rs\n",
                "exit":exit});
            json!({"type":"user","uuid":"u1",
                "message":{"content":format!("<zerolux-command>{said}</zerolux-command>")}})
        };
        let call = Event::ToolCall {
            id: "own:u1".into(),
            name: "Bash".into(),
            input: json!({"command":"git status </zerolux-command>","description":"Run by you"}),
        };
        let result = |error| Event::ToolResult {
            id: "own:u1".into(),
            output: json!(" M a.rs\n"),
            error,
        };
        assert_eq!(
            events("claude-code", vec![ran(json!(0))]),
            vec![call.clone(), result(false)]
        );
        // One that failed, or was stopped, says so.
        for exit in [json!(1), Value::Null] {
            assert_eq!(
                events("claude-code", vec![ran(exit)]),
                vec![call.clone(), result(true)]
            );
        }
        // After a turn ended, it leaves the turn ended: nothing is running for the agent.
        let records: Vec<Record> = vec![
            json!({"type":"user","message":{"content":"go"}}),
            json!({"type":"system","subtype":"turn_duration"}),
            ran(json!(0)),
        ]
        .into_iter()
        .enumerate()
        .map(|(at, record)| Record {
            at: at as u64,
            record,
        })
        .collect();
        assert_eq!(
            tail(&project("claude-code", &records), None)
                .last_turn
                .as_deref(),
            Some("completed")
        );
        // Words that only look like it are its person's words.
        let words =
            json!({"type":"user","message":{"content":"<zerolux-command>ls</zerolux-command>"}});
        assert!(matches!(
            events("claude-code", vec![words]).as_slice(),
            [Event::Input { .. }]
        ));
    }

    #[test]
    fn a_tail_says_why_the_last_turn_failed_in_its_harness_own_words_until_the_next_turn() {
        let failed = |said: &str| {
            json!({"type":"assistant","isApiErrorMessage":true,"error":"rate_limit",
                "message":{"content":[{"type":"text","text":said}]}})
        };
        let ask = json!({"type":"user","message":{"content":"go"}});
        let words = json!({"type":"assistant",
            "message":{"content":[{"type":"text","text":"Looking into it."}]}});
        let ending = |records: Vec<Value>| {
            let records: Vec<Record> = records
                .into_iter()
                .enumerate()
                .map(|(at, record)| Record {
                    at: at as u64,
                    record,
                })
                .collect();
            tail(&project("claude-code", &records), None)
        };
        // Its latest words stay its summary; why it failed is said apart, on one line.
        let said = format!("first-{}\nsecond", uuid::Uuid::new_v4().simple());
        let ended = ending(vec![ask.clone(), words.clone(), failed(&said)]);
        assert_eq!(ended.last_turn.as_deref(), Some("error"));
        assert_eq!(ended.last_failure, Some(said.replace('\n', " ")));
        assert_eq!(ended.summary.as_deref(), Some("Looking into it."));
        // Of several errors of a turn, as a harness that tried again, the latest.
        let latest = format!("latest-{}", uuid::Uuid::new_v4().simple());
        let again = ending(vec![ask.clone(), failed(&said), failed(&latest)]);
        assert_eq!(again.last_failure, Some(latest));
        // An earlier turn's error says nothing of the turn after it, at work or ended well.
        let asked = ending(vec![ask.clone(), failed(&said), ask.clone()]);
        assert_eq!(asked.last_failure, None);
        let went_on = ending(vec![ask.clone(), failed(&said), ask, words]);
        assert_eq!(went_on.last_failure, None);
    }

    #[test]
    fn a_pi_session_whose_provider_sign_in_expired_says_whose_until_its_next_turn() {
        let provider = format!("p{}", uuid::Uuid::new_v4().simple());
        let said = format!(
            "OAuth refresh failed for {provider}: HTTP request failed. status=400; body={{\"error\": \"invalid_grant\"}}; stack=Error: x\n    at y"
        );
        let failed = |error: &str| json!({"type":"message","message":{"role":"assistant","content":[],"stopReason":"error","errorMessage":error}});
        let ask = json!({"type":"message","message":{"role":"user","content":"go"}});
        let records = |records: Vec<Value>| -> Vec<Record> {
            records
                .into_iter()
                .enumerate()
                .map(|(at, record)| Record {
                    at: at as u64,
                    record,
                })
                .collect()
        };
        let events = project("pi", &records(vec![ask.clone(), failed(&said)]));
        let Some(Event::Error {
            message,
            code,
            provider: whose,
            details,
        }) = events
            .iter()
            .map(|item| &item.event)
            .find(|event| matches!(event, Event::Error { .. }))
        else {
            panic!("the failed turn has no error");
        };
        assert_eq!(code.as_deref(), Some("signed_out"));
        assert_eq!(whose.as_deref(), Some(provider.as_str()));
        // The harness's own words stay whole, out of the line shown.
        assert_eq!(details.as_deref(), Some(said.as_str()));
        assert!(!message.contains('\n') && message.len() < said.len());
        let ending = tail(&events, None);
        assert_eq!(ending.last_error.as_deref(), Some("signed_out"));
        assert_eq!(
            ending.last_error_provider.as_deref(),
            Some(provider.as_str())
        );
        // Another failure is no sign-in to make again.
        let other = project("pi", &records(vec![ask.clone(), failed("429 overloaded")]));
        let other_tail = tail(&other, None);
        assert_eq!(other_tail.last_turn.as_deref(), Some("error"));
        assert_eq!(other_tail.last_error, None);
        assert_eq!(other_tail.last_error_provider, None);
        assert!(other.iter().any(|item| matches!(
            &item.event,
            Event::Error {
                code: None,
                provider: None,
                details: None,
                ..
            }
        )));
        // Written to again, it is working, not signed out.
        let again = tail(
            &project("pi", &records(vec![ask.clone(), failed(&said), ask])),
            None,
        );
        assert_eq!(again.last_error, None);
        assert_eq!(again.last_error_provider, None);
    }

    #[test]
    fn a_tail_says_how_the_last_turn_ended_and_the_latest_line() {
        let at = |events: Vec<Event>| -> Vec<Item> {
            events
                .into_iter()
                .enumerate()
                .map(|(at, event)| Item {
                    at: at as u64,
                    time: None,
                    event,
                    truncated: None,
                })
                .collect()
        };
        let text = |text: &str| Event::Text { text: text.into() };
        let call = |name: &str, input: Value| Event::ToolCall {
            id: "c".into(),
            name: name.into(),
            input,
        };
        let ended = |status: &str| Event::TurnEnded {
            status: status.into(),
        };
        assert_eq!(tail(&[], None), Tail::default());
        let done = tail(
            &at(vec![
                text("First"),
                text("Fixed the build.\n\nAll   tests pass."),
                ended("completed"),
                Event::Command {
                    text: "/compact".into(),
                },
                Event::Compacted { summary: None },
            ]),
            Some(7),
        );
        assert_eq!(
            done,
            Tail {
                output_at: Some(7),
                last_turn: Some("completed".into()),
                last_error: None,
                last_error_provider: None,
                last_failure: None,
                summary: Some("Fixed the build. All tests pass.".into()),
            }
        );
        // Working: no ending yet; without text, its latest step.
        let working = tail(
            &at(vec![
                ended("completed"),
                call("Bash", json!({"command": "bun test"})),
            ]),
            None,
        );
        assert_eq!(working.last_turn, None);
        assert_eq!(working.summary.as_deref(), Some("Bash: bun test"));
        assert_eq!(
            tail(
                &at(vec![Event::Error {
                    message: "x".into(),
                    code: None,
                    provider: None,
                    details: None,
                }]),
                None
            )
            .last_turn,
            Some("error".into())
        );
        let long = tail(&at(vec![text(&"word ".repeat(100))]), None)
            .summary
            .unwrap();
        assert_eq!(long.chars().count(), SUMMARY_CHARS);
        assert!(long.ends_with('…'));
        // What a harness's own tool wrote to the person is the agent's latest line, like its
        // text: neither an older text nor the tool's name stands for it.
        for name in ["send_message_to_user_async", "PushNotification"] {
            let wrote = tail(
                &at(vec![
                    text("Looking into it."),
                    call(name, json!({"message": "Tests are red\non main."})),
                    call("Bash", json!({"command": "bun test"})),
                ]),
                None,
            );
            assert_eq!(wrote.summary.as_deref(), Some("Tests are red on main."));
            // A call that carries no words is a step like any other.
            let empty = tail(&at(vec![call(name, json!({}))]), None);
            assert_eq!(empty.summary.as_deref(), Some(name));
        }
    }

    #[test]
    fn a_codex_subagents_notice_is_a_notice_and_codex_context_is_nobodys_input() {
        let notice = |status: &str| json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":format!("<subagent_notification>\n{{\"agent_path\":\"/root/a\",\"status\":{status}}}\n</subagent_notification>")}]}});
        assert_eq!(
            events(
                "codex",
                vec![
                    notice(r#"{"completed":"done"}"#),
                    notice(r#"{"errored":"boom\nmore"}"#),
                    notice(r#""shutdown""#),
                    notice(r#""running""#),
                    json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<turn_aborted>\nstopped\n</turn_aborted>"}]}}),
                    json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<codex_internal_context source=\"goal\">\nGo on\n</codex_internal_context>"}]}}),
                    json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<skill>\nname\n</skill>"},{"type":"input_text","text":"run it"}]}}),
                ]
            ),
            [
                "Agent /root/a completed",
                "Agent /root/a failed: boom",
                "Agent /root/a shut down"
            ]
            .map(|text| Event::Notice { text: text.into() })
            .to_vec()
        );
    }

    #[test]
    fn codex_messages_between_agents_never_carry_their_ciphertext() {
        let call = |name: &str, plain: bool| {
            let mut payload = json!({"type":"function_call","namespace":"collaboration","call_id":name,"name":name,
                "arguments":"{\"target\":\"/root/a\",\"message\":\"gAAAAsecret\"}"});
            if plain {
                payload["encrypted_function_args"] = json!([]);
            }
            json!({"type":"response_item","payload":payload})
        };
        let received = |content: Value| {
            json!({"type":"response_item","payload":{"type":"agent_message",
            "author":"/root/a","recipient":"/root","content":content}})
        };
        let projected = events(
            "codex",
            vec![
                call("send_message", false),
                call("followup_task", true),
                received(
                    json!([{"type":"input_text","text":"Message Type: NEW_TASK\nTask name: /root\nSender: /root/a\nPayload:\n"},
                    {"type":"encrypted_content","encrypted_content":"gAAAAsecret"}]),
                ),
                received(
                    json!([{"type":"input_text","text":"Message Type: FINAL_ANSWER\nTask name: /root\nSender: /root/a\nPayload:\nAll green"}]),
                ),
            ],
        );
        // Only the call that says its arguments are plain text keeps its message.
        let sealed_events = serde_json::to_string(&[&projected[0], &projected[2]]).unwrap();
        assert!(!sealed_events.contains("gAAAAsecret"));
        let Event::ToolCall { input: sealed, .. } = &projected[0] else {
            panic!("{projected:?}")
        };
        assert_eq!(sealed["target"], "/root/a");
        assert!(sealed["message"].is_null());
        assert_eq!(sealed["encrypted"], true);
        let Event::ToolCall { input: plain, .. } = &projected[1] else {
            panic!("{projected:?}")
        };
        assert_eq!(plain["message"], "gAAAAsecret");
        assert!(plain.get("encrypted").is_none());
        assert_eq!(
            projected[2..],
            [
                Event::AgentMessage {
                    from: "/root/a".into(),
                    to: "/root".into(),
                    kind: Some("new_task".into()),
                    text: None,
                },
                Event::AgentMessage {
                    from: "/root/a".into(),
                    to: "/root".into(),
                    kind: Some("final_answer".into()),
                    text: Some("All green".into()),
                },
            ]
        );
    }

    #[test]
    fn codex_shell_tool_search_and_images_are_tools_like_any_other() {
        let read = events(
            "codex",
            vec![
                json!({"type":"response_item","payload":{"type":"local_shell_call","call_id":"sh1","status":"completed","action":{"type":"exec","command":["ls","-la"],"working_directory":"/w"}}}),
                json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"sh1","output":"ok"}}),
                json!({"type":"response_item","payload":{"type":"tool_search_call","call_id":"ts1","execution":"client","arguments":{"query":"calendar"}}}),
                json!({"type":"response_item","payload":{"type":"tool_search_output","call_id":"ts1","execution":"client","status":"completed","tools":[{"name":"calendar_list"},{"name":"calendar_add"}]}}),
                json!({"type":"response_item","payload":{"type":"image_generation_call","id":"img1","status":"completed","revised_prompt":"a red kite","result":"iVBORw0KGgo="}}),
            ],
        );
        assert_eq!(
            read,
            vec![
                Event::ToolCall {
                    id: "sh1".into(),
                    name: "shell".into(),
                    input: json!({"command":["ls","-la"],"workdir":"/w"}),
                },
                Event::ToolResult {
                    id: "sh1".into(),
                    output: json!("ok"),
                    error: false,
                },
                Event::ToolCall {
                    id: "ts1".into(),
                    name: "tool_search".into(),
                    input: json!({"query":"calendar"}),
                },
                Event::ToolResult {
                    id: "ts1".into(),
                    output: json!("calendar_list\ncalendar_add"),
                    error: false,
                },
                // The image's bytes are not part of the record read; made, it is done.
                Event::ToolCall {
                    id: "img1".into(),
                    name: "image_generation".into(),
                    input: json!({"prompt":"a red kite"}),
                },
                Event::ToolResult {
                    id: "img1".into(),
                    output: json!(""),
                    error: false,
                },
            ]
        );
    }

    #[test]
    fn codex_calls_of_zerolux_and_mcp_tools_are_named_as_the_console_tells_them() {
        // As Codex records them: ZeroLux's tool by its own name, an MCP server's tool under
        // the server's namespace.
        let read = events(
            "codex",
            vec![
                json!({"type":"response_item","payload":{"type":"function_call","name":"zerolux_send","arguments":"{\"chat\":\"c1\",\"text\":\"hi\"}","call_id":"call_1"}}),
                json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call_1","output":"Message saved in ZeroLux."}}),
                json!({"type":"response_item","payload":{"type":"function_call","name":"send","namespace":"mcp__aspen","arguments":"{\"text\":\"hi\"}","call_id":"call_2"}}),
            ],
        );
        assert_eq!(
            read,
            vec![
                Event::ToolCall {
                    id: "call_1".into(),
                    name: "zerolux_send".into(),
                    input: json!({"chat":"c1","text":"hi"}),
                },
                Event::ToolResult {
                    id: "call_1".into(),
                    output: json!("Message saved in ZeroLux."),
                    error: false,
                },
                Event::ToolCall {
                    id: "call_2".into(),
                    name: "mcp__aspen__send".into(),
                    input: json!({"text":"hi"}),
                },
            ]
        );
    }

    #[test]
    fn an_answer_to_questions_codex_left_reads_as_question_and_answer() {
        let said = "<send_user_message_question_reply>\n[{\"answer\":\"main\",\"question\":\"Which branch?\",\"questionItemId\":\"call-1\"}]\n</send_user_message_question_reply>";
        let read = events(
            "codex",
            vec![
                json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":said}]}}),
            ],
        );
        let [Event::Input { text, .. }] = read.as_slice() else {
            panic!("an answer is the owner's input");
        };
        assert!(text.contains("Which branch?") && text.contains("main"));
        assert!(!text.contains("questionItemId") && !text.contains("send_user_message"));
    }

    /// As Codex 0.177 writes them: a script's commands are recorded only as they end, under
    /// ids no call of the model's has; a command the model called is recorded the same way
    /// between its call and its output.
    #[test]
    fn codex_records_each_command_that_ran_once() {
        let ended = |id: &str, script: &str, output: &str, exit: i64| {
            json!({"type":"event_msg","payload":{"type":"item_completed","thread_id":"t","turn_id":"u",
            "item":{"type":"CommandExecution","id":id,"process_id":"97638","command":["/bin/zsh","-lc",script],"cwd":"file:///fixture/work",
                "parsed_cmd":[{"type":"unknown","cmd":script}],"source":"unified_exec_startup","status":"completed",
                "aggregated_output":output,"exit_code":exit,"duration":{"secs":1,"nanos":401407083}},
            "started_at_ms":1797174368664_u64,"completed_at_ms":1797174370067_u64}})
        };
        let first = "for i in 1 2 3; do echo first-$i; sleep 0.5; done";
        let script = format!("const first = await tools.exec_command({{ cmd: {first:?} }});");
        let shown = events(
            "codex",
            vec![
                json!({"type":"response_item","payload":{"type":"custom_tool_call","id":"ctc_1","call_id":"call_fixture_1","name":"exec","input":script}}),
                json!({"type":"token_usage_record","payload":{}}),
                ended(
                    "exec-77fe9c38-2efc-4ed8-945e-71c953cd2934",
                    first,
                    "first-1\nfirst-2\nfirst-3\n",
                    0,
                ),
                ended("exec-a4bbaf86-d58d-4d80-8d29-65344ef34b95", "false", "", 1),
                json!({"type":"response_item","payload":{"type":"custom_tool_call_output","id":"ctco_1","call_id":"call_fixture_1",
                    "output":[{"type":"input_text","text":"Script completed\nWall time 3.2 seconds\nOutput:\n"},{"type":"input_text","text":"[0,1]"}]}}),
            ],
        );
        assert_eq!(shown.len(), 6);
        assert_eq!(
            shown[1..5],
            [
                Event::ToolCall {
                    id: "exec-77fe9c38-2efc-4ed8-945e-71c953cd2934".into(),
                    name: "exec_command".into(),
                    input: json!({"cmd": first, "workdir": "/fixture/work"}),
                },
                Event::ToolResult {
                    id: "exec-77fe9c38-2efc-4ed8-945e-71c953cd2934".into(),
                    output: json!("first-1\nfirst-2\nfirst-3\n"),
                    error: false,
                },
                Event::ToolCall {
                    id: "exec-a4bbaf86-d58d-4d80-8d29-65344ef34b95".into(),
                    name: "exec_command".into(),
                    input: json!({"cmd": "false", "workdir": "/fixture/work"}),
                },
                Event::ToolResult {
                    id: "exec-a4bbaf86-d58d-4d80-8d29-65344ef34b95".into(),
                    output: json!(""),
                    error: true,
                },
            ]
        );
        // The model's own call keeps its call and output; the command is not recorded twice.
        let called = events(
            "codex",
            vec![
                json!({"type":"response_item","payload":{"type":"function_call","call_id":"call_fixture_1","name":"exec_command",
                    "arguments":format!("{{\"cmd\":{first:?},\"yield_time_ms\":10000}}")}}),
                ended("call_fixture_1", first, "first-1\nfirst-2\nfirst-3\n", 0),
                json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"call_fixture_1",
                    "output":"Chunk ID: d6b43b\nWall time: 1.4062 seconds\nProcess exited with code 0\nOutput:\nfirst-1\nfirst-2\nfirst-3\n"}}),
            ],
        );
        assert_eq!(called.len(), 2);
        assert!(
            matches!(&called[1], Event::ToolResult { output, .. } if output.as_str().unwrap().starts_with("Chunk ID"))
        );
    }

    #[test]
    fn codex_records_project_to_the_common_model() {
        assert_eq!(
            events(
                "codex",
                vec![
                    json!({"type":"event_msg","payload":{"type":"task_started"}}),
                    json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":ENVELOPE}]}}),
                    json!({"type":"response_item","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"rules"}]}}),
                    json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>\n  <cwd>/w</cwd>\n</environment_context>"}]}}),
                    json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions for /w\n\n<INSTRUCTIONS>\nrules\n</INSTRUCTIONS>"}]}}),
                    json!({"type":"response_item","payload":{"type":"reasoning","summary":[{"type":"summary_text","text":"think"}]}}),
                    json!({"type":"response_item","payload":{"type":"function_call","call_id":"f1","name":"shell","arguments":"{\"cmd\":\"ls\"}"}}),
                    json!({"type":"response_item","payload":{"type":"function_call_output","call_id":"f1","output":"ok"}}),
                    json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done"}]}}),
                    json!({"type":"event_msg","payload":{"type":"turn_aborted"}}),
                    json!({"type":"event_msg","payload":{"type":"token_count"}}),
                ]
            ),
            vec![
                Event::TurnStarted,
                Event::Input {
                    text: ENVELOPE.into(),
                    chat: Some("chat-1".into()),
                    delivery: Some("d-1".into()),
                    images: None,
                    kept: None,
                },
                Event::Thinking {
                    text: "think".into()
                },
                Event::ToolCall {
                    id: "f1".into(),
                    name: "shell".into(),
                    input: json!({"cmd":"ls"})
                },
                Event::ToolResult {
                    id: "f1".into(),
                    output: json!("ok"),
                    error: false
                },
                Event::Text {
                    text: "Done".into()
                },
                Event::TurnEnded {
                    status: "interrupted".into()
                },
            ]
        );
    }
}
