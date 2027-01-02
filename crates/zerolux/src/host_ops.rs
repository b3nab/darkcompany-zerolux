//! What only the computer a session runs on can read or do: its native record and its folder.
//! The kernel does it itself for its own host's sessions, and asks a joined computer for its
//! own over the computer's channel. Both run this code.

use std::path::Path;

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::entity::sessions;

/// What a computer needs to know of a session to find its native record.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecordRef {
    pub id: String,
    pub harness: String,
    pub native_session_id: String,
    pub native_locator_json: String,
    pub workspace: String,
}

impl RecordRef {
    pub fn of(row: &sessions::Model) -> Self {
        Self {
            id: row.id.clone(),
            harness: row.harness.clone(),
            native_session_id: row.native_session_id.clone(),
            native_locator_json: row.native_locator_json.clone(),
            workspace: row.workspace.clone(),
        }
    }

    /// The session as this computer's own code reads it.
    pub fn model(&self) -> sessions::Model {
        sessions::Model {
            workspace_id: String::new(),
            id: self.id.clone(),
            actor_id: None,
            harness: self.harness.clone(),
            native_session_id: self.native_session_id.clone(),
            title: String::new(),
            workspace: self.workspace.clone(),
            native_locator_json: self.native_locator_json.clone(),
            token_hash: String::new(),
            status: String::new(),
            attention_reason: None,
            created_at: 0,
            stopped_at: None,
            activity: None,
            activity_conversation_id: None,
            host_id: None,
            pinned_at: None,
            archived_at: None,
            budget_cents: None,
            parent_session_id: None,
            owner_id: String::new(),
            shared: None,
            created: false,
        }
    }
}

fn param<T: serde::de::DeserializeOwned + Default>(params: &Value, key: &str) -> Result<T> {
    match params.get(key) {
        None | Some(Value::Null) => Ok(T::default()),
        Some(value) => serde_json::from_value(value.clone()).context("Invalid parameters"),
    }
}

/// What the session's native record says: its records, its events, its subagents'.
pub async fn record(op: &str, record: &RecordRef, params: &Value) -> Result<Value> {
    let row = record.model();
    let path = tokio::task::spawn_blocking({
        let row = row.clone();
        // pi writes a session it began on its own with its first answer: until then its
        // record holds nothing yet.
        move || {
            crate::native_output::locate(&row).filter(|path| row.harness != "pi" || path.exists())
        }
    })
    .await?;
    Ok(match op {
        // A page carries the beginning of each long tool output; `events_at` the whole.
        "events" => {
            let mut page = crate::native_output::events_of(
                &row.id,
                &row.harness,
                path,
                param(params, "query")?,
            )
            .await?;
            page.events = page.events.into_iter().map(|item| item.light()).collect();
            json!(page)
        }
        // What was asked of it and its plan, from the beginning: a page holds only the latest.
        "turns" => {
            let said = match path {
                Some(path) => crate::native_output::turns(&row.harness, &path).await?,
                None => Default::default(),
            };
            json!({"turns": said.turns, "plan": said.plan})
        }
        "claude_goal" if row.harness == "claude-code" => {
            let status = match path {
                Some(path) => crate::native_output::claude_goal(&path).await?,
                None => Default::default(),
            };
            json!(status)
        }
        "events_at" => {
            let at: u64 = param(params, "at")?;
            let path = path.context("The session's native record is not there yet")?;
            let (records, ..) = crate::native_output::read(&path, at).await?;
            let record: Vec<_> = records
                .into_iter()
                .take(1)
                .filter(|record| record.at == at)
                .collect();
            anyhow::ensure!(!record.is_empty(), crate::store::Error::NotFound);
            let mut response =
                json!({"events": crate::native_events::project(&row.harness, &record)});
            let images = crate::native_events::input_pictures(
                &row.harness,
                &record[0].record,
                Path::new(&row.workspace),
                param(params, "anywhere")?,
            )
            .await;
            if !images.is_empty() {
                response["images"] = json!(images);
            }
            response
        }
        // Which of the inputs ZeroLux handed the session its record says it read, since a
        // time: by the ids ZeroLux keeps them by.
        "read" => {
            let ids: Vec<String> = param(params, "ids")?;
            let since: i64 = param(params, "since")?;
            let read = match path {
                Some(path) => {
                    crate::native_output::inputs_read(&row.harness, &path, &ids, since).await?
                }
                None => Vec::new(),
            };
            json!({"read": read})
        }
        // The files its tools wrote, from the record alone.
        "produced" => {
            let (files, complete) = match path {
                Some(path) => {
                    crate::produced::read(&row.id, &row.harness, &row.workspace, &path).await?
                }
                None => (Vec::new(), true),
            };
            let files: Vec<Value> = files
                .into_iter()
                .map(|file| {
                    let mut file = json!(file);
                    file["session_id"] = json!(row.id);
                    file["folder"] = json!(row.workspace);
                    file
                })
                .collect();
            json!({"files": files, "complete": complete})
        }
        "output" => {
            let after: u64 = param(params, "after")?;
            let (records, next, end) = match path {
                Some(path) => crate::native_output::read(&path, after)
                    .await
                    .map_err(|error| crate::native_output::unreadable(error, after))?,
                None if after == 0 => (Vec::new(), 0, 0),
                None => bail!(crate::store::Error::NotFound),
            };
            json!(crate::native_output::Page {
                session_id: row.id.clone(),
                harness: row.harness.clone(),
                records,
                next,
                end,
            })
        }
        "input_turn" => {
            let at: u64 = param(params, "at")?;
            let path = path.context("The session's native record is unavailable")?;
            codex_input_turn(&path, at).await?
        }
        "at" => {
            let at: u64 = param(params, "at")?;
            let path = path.context("The session's native record is not there yet")?;
            let (records, ..) = crate::native_output::read(&path, at).await?;
            records
                .into_iter()
                .next()
                .filter(|record| record.at == at)
                .context("No record of this session starts there")?
                .record
        }
        "search" => {
            crate::history::search_record(row.clone(), &param::<String>(params, "query")?).await?
        }
        "subagents" => json!({"subagents": crate::chat_runtime::subagents_of(&row).await?}),
        "subagent_events" => json!(
            crate::chat_runtime::subagent_events_of(
                &row,
                &param::<String>(params, "agent")?,
                param(params, "query")?
            )
            .await?
        ),
        other => bail!("This computer's ZeroLux does not know `record.{other}`; update it"),
    })
}

/// The Codex turn an input is in, and the inputs given to that turn before it, oldest first:
/// `{turn, inputs}`. Codex rewinds a whole turn, so those inputs are given to it again.
/// Codex's message records do not always repeat the turn ID. Walk backwards from the
/// selected record to its opening task_started, never to an unrelated earlier turn.
/// A turn_context can also name it, and can repeat within that same turn.
async fn codex_input_turn(path: &Path, at: u64) -> Result<Value> {
    let mut inputs = Vec::new();
    let mut turn: Option<String> = None;
    let mut before = at;
    'scan: while before > 0 {
        let (rows, first, _, _) =
            crate::native_output::read_back(path, before, crate::native_output::PAGE_BYTES).await?;
        for row in rows.into_iter().rev() {
            if crate::native_events::project("codex", std::slice::from_ref(&row))
                .iter()
                .any(|item| matches!(item.event, crate::native_events::Event::Input { .. }))
            {
                let input = crate::native_events::codex_resend(&row.record["payload"]["content"]);
                if !input.is_empty() {
                    inputs.push(input);
                }
            }
            let p = &row.record["payload"];
            match (row.record["type"].as_str(), p["type"].as_str()) {
                (Some("turn_context"), _) => {
                    if let Some(id) = p["turn_id"].as_str() {
                        if turn.as_deref().is_some_and(|seen| seen != id) {
                            break 'scan;
                        }
                        turn = Some(id.to_owned());
                    }
                }
                (Some("event_msg"), Some("task_started")) => {
                    turn = turn.or_else(|| p["turn_id"].as_str().map(str::to_owned));
                    break 'scan;
                }
                (Some("event_msg"), Some("task_complete" | "turn_aborted")) => break 'scan,
                _ => (),
            }
        }
        before = first;
    }
    let turn = turn.context("The input's Codex turn was not found")?;
    inputs.reverse();
    Ok(json!({"turn": turn, "inputs": inputs}))
}

/// What the session's folder holds, and what is run in it: its files, its media, the checks
/// of its commit, a program an extension runs there.
pub async fn folder(op: &str, folder: &Path, params: &Value) -> Result<Value> {
    Ok(match op {
        "file" => {
            let path: String = param(params, "path")?;
            json!({"path": path, "text": crate::workspace_git::file(folder, &path).await?})
        }
        "media" => {
            crate::session_media::read_json(
                folder,
                &param::<String>(params, "path")?,
                param(params, "anywhere")?,
            )
            .await?
        }
        "files" => json!({"files": crate::workspace_files::find(
            folder,
            &param::<String>(params, "query")?,
            param::<Option<usize>>(params, "limit")?.unwrap_or(50)
        )
        .await?}),
        "ci" => match crate::triggers::ci(folder).await? {
            Some(ended) => {
                json!({"seen": ended.seen, "failed": ended.failed, "report": ended.report})
            }
            None => Value::Null,
        },
        "run" => {
            run(
                folder,
                &param::<String>(params, "program")?,
                &param::<Vec<String>>(params, "args")?,
                param::<Option<String>>(params, "input")?,
                &param::<std::collections::BTreeMap<String, String>>(params, "env")?,
                param::<Option<u64>>(params, "seconds")?.unwrap_or(60),
            )
            .await?
        }
        other => bail!("This computer's ZeroLux does not know `folder.{other}`; update it"),
    })
}

/// A program run in `folder` to its end, or closed after `seconds`: `{code, stdout, stderr}`,
/// whole. No shell reads it; what it prints is given as text.
async fn run(
    folder: &Path,
    program: &str,
    args: &[String],
    input: Option<String>,
    env: &std::collections::BTreeMap<String, String>,
    seconds: u64,
) -> Result<Value> {
    use tokio::io::AsyncWriteExt;
    ensure!(
        folder.is_dir(),
        "The session's folder is not on this computer"
    );
    let mut child = crate::platform::command(crate::platform::executable(program))
        .args(args)
        .envs(env)
        .current_dir(folder)
        .stdin(if input.is_some() {
            std::process::Stdio::piped()
        } else {
            std::process::Stdio::null()
        })
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .with_context(|| format!("Cannot run `{program}`"))?;
    // Written beside what is read: a program that prints before it has read all would
    // otherwise wait for a reader that waits for it.
    let written = child.stdin.take().zip(input).map(|(mut stdin, input)| {
        tokio::spawn(async move {
            let _ = stdin.write_all(input.as_bytes()).await;
        })
    });
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(seconds),
        child.wait_with_output(),
    )
    .await
    .with_context(|| format!("`{program}` did not end in {seconds} s"))??;
    if let Some(written) = written {
        written.abort();
    }
    Ok(json!({
        "code": output.status.code(),
        "stdout": String::from_utf8_lossy(&output.stdout),
        "stderr": String::from_utf8_lossy(&output.stderr),
    }))
}

/// What a joined computer answers when the kernel asks.
pub async fn answer(op: &str, params: Value) -> Result<Value> {
    match op {
        "ping" => Ok(json!({"version": crate::build::version(), "build": crate::build::info()})),
        "record" => {
            let record: RecordRef =
                serde_json::from_value(params["record"].clone()).context("Invalid session")?;
            self::record(
                params["op"].as_str().unwrap_or_default(),
                &record,
                &params["params"],
            )
            .await
        }
        "folder" => {
            let at = params["folder"].as_str().context("Invalid folder")?;
            folder(
                params["op"].as_str().unwrap_or_default(),
                Path::new(at),
                &params["params"],
            )
            .await
        }
        other => bail!("This computer's ZeroLux does not know `{other}`; update it"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn claude_goals_survive_reopening_and_follow_the_last_complete_status() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("session.jsonl");
        let record = RecordRef {
            id: "s".into(),
            harness: "claude-code".into(),
            native_session_id: uuid::Uuid::new_v4().to_string(),
            native_locator_json: json!({"transcript":file}).to_string(),
            workspace: dir.path().to_string_lossy().into_owned(),
        };
        let active = json!({"type":"attachment","attachment":{"type":"goal_status",
            "met":false,"sentinel":true,"condition":"reach the top"}});
        let other = json!({"type":"user","message":{"content":"a".repeat(8192)}});
        let met = json!({"type":"attachment","attachment":{"type":"goal_status",
            "met":true,"condition":"reach the top","reason":"done","iterations":1,
            "tokens":24,"durationMs":14}});
        let log = format!("{active}\n{}{met}", format!("{other}\n").repeat(70));
        std::fs::write(&file, &log).unwrap();
        let read = record_op(&record, "claude_goal", json!({})).await;
        assert_eq!(read["goal"]["objective"], "reach the top");
        assert_eq!(read["goal"]["status"], "active");
        assert_eq!(read["goal"]["tokens_used"], Value::Null);
        assert_eq!(read["goal"]["time_used_seconds"], Value::Null);
        let judged = json!({"type":"attachment","attachment":{"type":"goal_status",
            "met":false,"condition":"still climbing","reason":"more work"}});
        std::fs::write(&file, format!("{active}\n{judged}\n")).unwrap();
        let read = record_op(&record, "claude_goal", json!({})).await;
        assert_eq!(read["goal"]["objective"], "still climbing");
        assert_eq!(read["goal"]["status"], "active");
        std::fs::write(&file, format!("{log}\n")).unwrap();
        let read = record_op(&record, "claude_goal", json!({})).await;
        assert_eq!(read["goal"]["status"], "complete");
        assert_eq!(read["goal"]["tokens_used"], 24);
        assert_eq!(read["goal"]["time_used_seconds"], 0.014);
        // Setting the same objective again must not be confirmed by this old judgment.
        let completed = read["at"].as_u64().unwrap();
        std::fs::write(&file, format!("{log}\n{active}\n")).unwrap();
        let read = record_op(&record, "claude_goal", json!({})).await;
        assert!(read["at"].as_u64().unwrap() > completed);
        assert_eq!(read["goal"]["status"], "active");
        let clear = json!({"type":"attachment","attachment":{"type":"goal_status",
            "met":true,"sentinel":true,"condition":"reach the top"}});
        std::fs::write(&file, format!("{log}\n{clear}\n")).unwrap();
        let read = record_op(&record, "claude_goal", json!({})).await;
        assert_eq!(read["goal"], Value::Null);
    }

    #[tokio::test]
    async fn input_pictures_travel_only_with_the_requested_record_and_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("session.jsonl");
        let claude = json!({"type":"user","message":{"role":"user","content":[
            {"type":"image","source":{"type":"base64","media_type":"image/png","data":"AQ=="}},
            {"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":"Ag=="}}
        ]}});
        let codex = json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
            {"type":"input_text","text":"read this"},
            {"type":"input_text","text":"<image>"},
            {"type":"input_text","text":"<image name=[Image #1]>"},
            {"type":"input_image","image_url":"data:image/png;base64,AQ=="},
            {"type":"input_text","text":"</image>"},
            {"type":"input_image","image_url":"data:image/jpeg;base64,Ag=="},
            {"type":"input_image","image_url":"https://example.invalid/no.png"}
        ]}});
        for (harness, row, text) in [
            ("claude-code", claude, ""),
            ("codex", codex, "read this\n<image>"),
        ] {
            std::fs::write(&file, format!("{row}\n")).unwrap();
            let record = RecordRef {
                id: "s".into(),
                harness: harness.into(),
                native_session_id: uuid::Uuid::new_v4().to_string(),
                native_locator_json: json!({"transcript":file}).to_string(),
                workspace: dir.path().to_string_lossy().into_owned(),
            };
            if harness == "codex" {
                crate::native_output::codex_record(&record.native_session_id, &json!(file));
            }
            let page = record_op(&record, "events", json!({"query": {}})).await;
            let input = &page["events"][0];
            assert_eq!(input["images"], 2, "{harness}: {page}");
            assert_eq!(input["text"], text);
            assert!(!page.to_string().contains("AQ=="));
            let whole = record_op(&record, "events_at", json!({"at": input["at"]})).await;
            assert_eq!(
                whole["images"],
                json!([
                    {"media_type":"image/png","data":"AQ=="},
                    {"media_type":"image/jpeg","data":"Ag=="}
                ])
            );
        }
    }

    #[tokio::test]
    async fn input_pictures_on_disk_respect_the_session_folder_and_reader() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("work");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("here.png"), [1]).unwrap();
        std::fs::write(dir.path().join("other.gif"), [2]).unwrap();
        let file = dir.path().join("rollout.jsonl");
        let row = json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
            {"type":"localImage","path":"here.png"},
            {"type":"localImage","path":"../other.gif"},
            {"type":"input_image","image_url":"data:image/jpeg;base64,Aw=="}
        ]}});
        std::fs::write(&file, format!("{row}\n")).unwrap();
        let record = RecordRef {
            id: "s".into(),
            harness: "codex".into(),
            native_session_id: uuid::Uuid::new_v4().to_string(),
            native_locator_json: "{}".into(),
            workspace: folder.to_string_lossy().into_owned(),
        };
        crate::native_output::codex_record(&record.native_session_id, &json!(file));
        let read = record_op(&record, "events_at", json!({"at":0})).await;
        let write = record_op(&record, "events_at", json!({"at":0,"anywhere":true})).await;
        assert_eq!(write["events"][0]["images"], 3);
        assert_eq!(
            read["images"],
            json!([
                {"media_type":"image/png","data":"AQ=="},
                {"media_type":"image/jpeg","data":"Aw=="}
            ])
        );
        assert_eq!(
            write["images"],
            json!([
                {"media_type":"image/png","data":"AQ=="},
                {"media_type":"image/gif","data":"Ag=="},
                {"media_type":"image/jpeg","data":"Aw=="}
            ])
        );
    }

    #[tokio::test]
    async fn a_page_carries_a_long_tool_output_cut_and_its_record_gives_it_whole() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("session.jsonl");
        let long = "x".repeat(64 * 1024);
        let lines = [
            json!({"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","id":"t1","name":"read","arguments":{}}]}}),
            json!({"type":"message","message":{"role":"toolResult","toolCallId":"t1","content":[{"type":"text","text":long}]}}),
            json!({"type":"message","message":{"role":"toolResult","toolCallId":"t2","content":[{"type":"text","text":"short"}]}}),
        ];
        let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
        std::fs::write(&file, text).unwrap();
        let record = RecordRef {
            id: "s".into(),
            harness: "pi".into(),
            native_session_id: "n".into(),
            native_locator_json: json!({"session_file": file}).to_string(),
            workspace: dir.path().to_string_lossy().into_owned(),
        };
        let page = record_op(&record, "events", json!({"query": {}})).await;
        let results: Vec<&Value> = page["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "tool_result")
            .collect();
        assert_eq!(results.len(), 2);
        let (cut, short) = (results[0], results[1]);
        assert!(cut["output"].as_str().unwrap().len() < long.len());
        assert!(cut["truncated"].as_u64().unwrap() > long.len() as u64);
        assert!(short.get("truncated").is_none());
        let whole = record_op(&record, "events_at", json!({"at": cut["at"]})).await;
        assert_eq!(whole["events"][0]["output"][0]["text"], long.as_str());
    }

    #[tokio::test]
    async fn a_codex_fork_point_is_the_selected_inputs_turn_even_at_the_first_input() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("rollout.jsonl");
        let user = json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"go"}]}});
        let started = json!({"type":"event_msg","payload":{"type":"task_started","turn_id":"one"}});
        let done = json!({"type":"event_msg","payload":{"type":"task_complete","turn_id":"one"}});
        let context = json!({"type":"turn_context","payload":{"turn_id":"two"}});
        let first = format!("{started}\n");
        let second = format!("{first}{user}\n{done}\n{context}\n");
        std::fs::write(&file, format!("{second}{user}\n")).unwrap();
        for (at, turn) in [(first.len(), "one"), (second.len(), "two")] {
            let point = codex_input_turn(&file, at as u64).await.unwrap();
            assert_eq!(point, json!({"turn":turn,"inputs":[]}));
        }
        let closed = format!("{first}{user}\n{done}\n");
        assert!(codex_input_turn(&file, closed.len() as u64).await.is_err());
    }

    #[tokio::test]
    async fn a_codex_input_names_its_turn_and_the_inputs_given_to_it_before() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("rollout.jsonl");
        let user = |content: Value| json!({"type":"response_item","payload":{"type":"message","role":"user","content":content}});
        let event = |kind: &str, turn: &str| json!({"type":"event_msg","payload":{"type":kind,"turn_id":turn}});
        let picture = "data:image/png;base64,AAAA";
        let lines = [
            event("task_started", "earlier"),
            user(json!([{"type":"input_text","text":"from an earlier turn"}])),
            event("task_complete", "earlier"),
            event("task_started", "turn"),
            user(
                json!([{"type":"input_text","text":"<environment_context>\n</environment_context>"}]),
            ),
            user(json!([{"type":"input_text","text":"first"}])),
            json!({"type":"turn_context","payload":{"turn_id":"turn"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"working"}]}}),
            user(json!([
                {"type":"input_text","text":"<image>"},
                {"type":"input_text","text":"<image name=[Image #1] path=\"/p.png\">"},
                {"type":"input_image","image_url":picture},
                {"type":"input_text","text":"</image>"},
                {"type":"input_text","text":"second"},
            ])),
            user(json!([{"type":"input_text","text":"edited"}])),
        ];
        let mut text = String::new();
        let mut at = 0;
        for line in &lines {
            at = text.len() as u64;
            text.push_str(&format!("{line}\n"));
        }
        std::fs::write(&file, text).unwrap();
        assert_eq!(
            codex_input_turn(&file, at).await.unwrap(),
            json!({"turn":"turn","inputs":[
                [{"type":"text","text":"first"}],
                [{"type":"text","text":"<image>"},{"type":"image","url":picture},{"type":"text","text":"second"}],
            ]})
        );
    }

    /// Each harness's record where and as it writes it on Windows, under a person's harness
    /// folders: the Console reads its steps on every system.
    #[tokio::test]
    async fn the_console_reads_each_harness_record_where_it_writes_it_on_windows() {
        let dir = tempfile::tempdir().unwrap();
        let person = dir.path().join("person");
        let work = r"C:\Users\owner\work";
        let id = uuid::Uuid::new_v4().to_string();
        let asked = "Fix the build";
        let said = "Built.";
        // Claude Code: `<config>\projects\<the folder, each character but a letter or a digit
        // as '-'>\<session>.jsonl`; here a session of Claude Desktop's Code tab, in the worktree
        // Desktop made for it, with the drive letter in the case Claude Code may record.
        let worktree = r"c:\Users\owner\work\.claude\worktrees\brave-fox";
        let claude = person
            .join("claude/projects/c--Users-owner-work--claude-worktrees-brave-fox")
            .join(format!("{id}.jsonl"));
        let claude_lines = [
            json!({"type":"user","cwd":worktree,"entrypoint":"claude-desktop","sessionId":id,"uuid":"u1",
                "timestamp":"2026-12-11T09:30:00.000Z","message":{"role":"user","content":asked}}),
            json!({"type":"assistant","cwd":worktree,"entrypoint":"claude-desktop","sessionId":id,"uuid":"a1",
                "parentUuid":"u1","timestamp":"2026-12-11T09:30:05.000Z",
                "message":{"role":"assistant","content":[{"type":"text","text":said}],"stop_reason":"end_turn"}}),
        ];
        // Codex: `<home>\sessions\YYYY\MM\DD\rollout-<time, ':' as '-'>-<thread>.jsonl`.
        let codex = person
            .join("codex/sessions/2026/12/11")
            .join(format!("rollout-2026-12-11T09-30-00-{id}.jsonl"));
        let codex_lines = [
            json!({"timestamp":"2026-12-11T09:30:00.000Z","type":"session_meta","payload":{"id":id,"cwd":work}}),
            json!({"timestamp":"2026-12-11T09:30:00.000Z","type":"response_item","payload":{"type":"message","role":"user",
                "content":[{"type":"input_text","text":asked}]}}),
            json!({"timestamp":"2026-12-11T09:30:05.000Z","type":"response_item","payload":{"type":"message","role":"assistant",
                "content":[{"type":"output_text","text":said}]}}),
        ];
        // pi: `<agent>\sessions\--<the folder, '\' and ':' as '-'>--\<time>_<session>.jsonl`,
        // named to the kernel by pi itself.
        let pi = person
            .join("pi/sessions/--C--Users-owner-work--")
            .join(format!("2026-12-11T09-30-00-000Z_{id}.jsonl"));
        let pi_lines = [
            json!({"type":"session","version":3,"id":id,"timestamp":"2026-12-11T09:30:00.000Z","cwd":work}),
            json!({"type":"message","id":"m1","parentId":null,"timestamp":"2026-12-11T09:30:00.000Z",
                "message":{"role":"user","content":[{"type":"text","text":asked}]}}),
            json!({"type":"message","id":"m2","parentId":"m1","timestamp":"2026-12-11T09:30:05.000Z",
                "message":{"role":"assistant","content":[{"type":"text","text":said}],"stopReason":"stop"}}),
        ];
        let home = json!({"home": person});
        for (harness, file, lines, locator) in [
            ("claude-code", &claude, &claude_lines[..], home.clone()),
            ("codex", &codex, &codex_lines[..], home.clone()),
            ("pi", &pi, &pi_lines[..], json!({"session_file": pi})),
        ] {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
            std::fs::write(file, text).unwrap();
            let record = RecordRef {
                id: format!("{harness}-session"),
                harness: harness.into(),
                native_session_id: id.clone(),
                native_locator_json: locator.to_string(),
                workspace: work.into(),
            };
            let page = record_op(&record, "events", json!({"query": {}})).await;
            let steps: Vec<(&str, &str)> = page["events"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|event| Some((event["type"].as_str()?, event["text"].as_str()?)))
                .collect();
            assert_eq!(steps, [("input", asked), ("text", said)], "{harness}");
            assert_eq!(
                page["end"],
                std::fs::metadata(file).unwrap().len(),
                "{harness}"
            );
        }
    }

    async fn record_op(record: &RecordRef, op: &str, params: Value) -> Value {
        super::record(op, record, &params).await.unwrap()
    }
}
