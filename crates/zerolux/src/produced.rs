//! What a session's tools wrote: the files its harness's own record says they created, changed
//! or removed, each once, as it stands at the end. Read from the record alone: nothing is
//! asked of the folder, of git or of the harness, and a command that writes files by itself
//! is not seen.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};

use serde::Serialize;
use serde_json::Value;

use crate::native_output::Record;

/// What a tool did to a file, as far as the record tells.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Change {
    /// A file that was not there.
    Added,
    Modified,
    Deleted,
    /// Written whole: the record does not say whether it was there before.
    Written,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct File {
    /// Whole, as the computer finds it.
    pub path: String,
    pub change: Change,
    /// When it was last touched, in milliseconds; none when the record gives no time.
    pub at: Option<i64>,
}

/// A session's record as far as it has been read: the calls still waiting for their result,
/// and the files so far, in the order they were first touched.
#[derive(Debug, Clone, Default)]
pub struct Scan {
    calls: HashMap<String, Vec<(String, Change)>>,
    files: Vec<File>,
    /// Each file's path as paths are told apart, beside it: one file named in several forms
    /// (`c:\` and `C:\` on Windows) is one file.
    keys: Vec<PathBuf>,
    /// False once the harness says it dropped part of what a tool did.
    partial: bool,
}

/// A path a tool was given, whole: under the session's folder unless it names a place of its
/// own, and written as this system writes paths, whatever separators the tool used.
fn whole(folder: &str, path: &str) -> String {
    Path::new(folder)
        .join(path)
        .components()
        .filter(|part| !matches!(part, std::path::Component::CurDir))
        .collect::<PathBuf>()
        .to_string_lossy()
        .into_owned()
}

/// The files a call of pi's own tools writes.
fn pi_call(name: &str, arguments: &Value) -> Vec<(String, Change)> {
    let change = match name {
        "write" => Change::Written,
        "edit" => Change::Modified,
        _ => return Vec::new(),
    };
    arguments["path"]
        .as_str()
        .map(|path| (path.to_owned(), change))
        .into_iter()
        .collect()
}

/// The files a call of Claude Code's own tools writes.
fn claude_call(name: &str, input: &Value) -> Vec<(String, Change)> {
    let (key, change) = match name {
        "Write" => ("file_path", Change::Written),
        "Edit" | "MultiEdit" => ("file_path", Change::Modified),
        "NotebookEdit" => ("notebook_path", Change::Modified),
        _ => return Vec::new(),
    };
    input[key]
        .as_str()
        .map(|path| (path.to_owned(), change))
        .into_iter()
        .collect()
}

/// The files a Codex patch touches, from its own headers.
fn patch(text: &str) -> Vec<(String, Change)> {
    let mut files: Vec<(String, Change)> = Vec::new();
    for line in text.lines() {
        if let Some(path) = line.strip_prefix("*** Add File: ") {
            files.push((path.trim().to_owned(), Change::Added));
        } else if let Some(path) = line.strip_prefix("*** Update File: ") {
            files.push((path.trim().to_owned(), Change::Modified));
        } else if let Some(path) = line.strip_prefix("*** Delete File: ") {
            files.push((path.trim().to_owned(), Change::Deleted));
        } else if let Some(path) = line.strip_prefix("*** Move to: ") {
            // The file just updated goes to another name: gone here, written there.
            if let Some(last) = files.last_mut() {
                last.1 = Change::Deleted;
            }
            files.push((path.trim().to_owned(), Change::Written));
        }
    }
    files
}

/// The patch a Codex call applies, however Codex made the call.
fn codex_call(payload: &Value) -> Vec<(String, Change)> {
    let raw = payload.get("arguments").or_else(|| payload.get("input"));
    let parsed = raw
        .and_then(Value::as_str)
        .and_then(|text| serde_json::from_str::<Value>(text).ok());
    if payload["name"] == "apply_patch" {
        let text = parsed
            .as_ref()
            .and_then(|input| input["input"].as_str().or(input["patch"].as_str()))
            .or_else(|| raw.and_then(Value::as_str));
        return text.map(patch).unwrap_or_default();
    }
    // Older Codex applies a patch through its shell: `apply_patch <patch>`.
    let command = parsed
        .as_ref()
        .map(|input| &input["command"])
        .unwrap_or(&payload["action"]["command"]);
    match command.as_array().map(Vec::as_slice) {
        Some([program, text, ..]) if program == "apply_patch" => {
            text.as_str().map(patch).unwrap_or_default()
        }
        _ => Vec::new(),
    }
}

impl Scan {
    fn touch(&mut self, folder: &str, path: &str, change: Change, at: Option<i64>) {
        let path = whole(folder, path);
        let key = crate::platform::path_key(Path::new(&path));
        let Some(index) = self.keys.iter().position(|known| *known == key) else {
            self.files.push(File { path, change, at });
            self.keys.push(key);
            return;
        };
        let before = self.files[index].change;
        let now = match (before, change) {
            // Made and removed in the same session: nothing of it is left.
            (Change::Added, Change::Deleted) => None,
            (Change::Added, _) => Some(Change::Added),
            (_, Change::Deleted) => Some(Change::Deleted),
            (Change::Written, _) => Some(Change::Written),
            // It was there before the session, whatever happened to it since.
            (Change::Modified | Change::Deleted, _) => Some(Change::Modified),
        };
        match now {
            Some(change) => {
                self.files[index].change = change;
                self.files[index].at = at.or(self.files[index].at);
            }
            None => {
                self.files.remove(index);
                self.keys.remove(index);
            }
        }
    }

    fn done(&mut self, folder: &str, call: &str, failed: bool, at: Option<i64>) {
        let Some(files) = self.calls.remove(call) else {
            return;
        };
        if failed {
            return;
        }
        for (path, change) in files {
            self.touch(folder, &path, change, at);
        }
    }

    /// One more record of the session's, in order.
    pub fn take(&mut self, harness: &str, folder: &str, record: &Record) {
        let record = &record.record;
        let at = record["timestamp"]
            .as_str()
            .and_then(|time| chrono::DateTime::parse_from_rfc3339(time).ok())
            .map(|time| time.timestamp_millis());
        match harness {
            "pi" if record["type"] == "message" => {
                let message = &record["message"];
                match message["role"].as_str() {
                    Some("assistant") => {
                        for block in message["content"].as_array().into_iter().flatten() {
                            if let (Some("toolCall"), Some(id), Some(name)) = (
                                block["type"].as_str(),
                                block["id"].as_str(),
                                block["name"].as_str(),
                            ) {
                                let files = pi_call(name, &block["arguments"]);
                                if !files.is_empty() {
                                    self.calls.insert(id.to_owned(), files);
                                }
                            }
                        }
                    }
                    Some("toolResult") => {
                        if let Some(id) = message["toolCallId"].as_str() {
                            self.done(folder, id, message["isError"] == true, at);
                        }
                        // What a tool had other tools do, as a codemode script: pi names
                        // each call, without its result.
                        let nested = &message["nestedCalls"];
                        if nested["complete"] == false {
                            self.partial = true;
                        }
                        for call in nested["calls"].as_array().into_iter().flatten() {
                            if call["status"] != "ok" {
                                continue;
                            }
                            for (path, change) in pi_call(
                                call["name"].as_str().unwrap_or_default(),
                                &call["arguments"],
                            ) {
                                self.touch(folder, &path, change, at);
                            }
                        }
                    }
                    _ => {}
                }
            }
            "claude-code" => match record["type"].as_str() {
                Some("assistant") => {
                    for block in record["message"]["content"]
                        .as_array()
                        .into_iter()
                        .flatten()
                    {
                        if let (Some("tool_use"), Some(id), Some(name)) = (
                            block["type"].as_str(),
                            block["id"].as_str(),
                            block["name"].as_str(),
                        ) {
                            let files = claude_call(name, &block["input"]);
                            if !files.is_empty() {
                                self.calls.insert(id.to_owned(), files);
                            }
                        }
                    }
                }
                Some("user") => {
                    for block in record["message"]["content"]
                        .as_array()
                        .into_iter()
                        .flatten()
                    {
                        if block["type"] != "tool_result" {
                            continue;
                        }
                        let Some(id) = block["tool_use_id"].as_str() else {
                            continue;
                        };
                        // Claude Code says whether its Write made the file or replaced it.
                        if let Some(files) = self.calls.get_mut(id) {
                            let made = match record["toolUseResult"]["type"].as_str() {
                                Some("create") => Some(Change::Added),
                                Some("update") => Some(Change::Modified),
                                _ => None,
                            };
                            for file in files.iter_mut().filter(|file| file.1 == Change::Written) {
                                file.1 = made.unwrap_or(Change::Written);
                            }
                        }
                        self.done(folder, id, block["is_error"] == true, at);
                    }
                }
                _ => {}
            },
            "codex" if record["type"] == "response_item" => {
                let payload = &record["payload"];
                let id = payload["call_id"].as_str().or(payload["id"].as_str());
                match (payload["type"].as_str(), id) {
                    (Some("function_call" | "custom_tool_call" | "local_shell_call"), Some(id)) => {
                        let files = codex_call(payload);
                        if !files.is_empty() {
                            self.calls.insert(id.to_owned(), files);
                        }
                    }
                    (Some("function_call_output" | "custom_tool_call_output"), Some(id)) => {
                        // Codex gives a command's exit with its output, when it has one.
                        let output = &payload["output"];
                        let said = output
                            .as_str()
                            .and_then(|text| serde_json::from_str::<Value>(text).ok());
                        let exit = said
                            .as_ref()
                            .unwrap_or(output)
                            .pointer("/metadata/exit_code")
                            .and_then(Value::as_i64);
                        self.done(folder, id, exit.is_some_and(|code| code != 0), at);
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }

    /// The files so far, the latest touched first.
    pub fn files(&self) -> Vec<File> {
        let mut files = self.files.clone();
        files.sort_by_key(|file| std::cmp::Reverse(file.at));
        files
    }

    /// Whether the record named everything its tools did.
    pub fn complete(&self) -> bool {
        !self.partial
    }
}

/// Each session's record as far as it was read, so that a long one is read once.
struct Kept {
    path: PathBuf,
    next: u64,
    scan: Scan,
}

static SCANS: LazyLock<Mutex<HashMap<String, Kept>>> = LazyLock::new(Default::default);

/// What the session at `path` produced, reading only what its record gained since last time.
pub async fn read(
    session: &str,
    harness: &str,
    folder: &str,
    path: &Path,
) -> std::io::Result<(Vec<File>, bool)> {
    let kept = SCANS.lock().unwrap().remove(session);
    let size = crate::native_output::size(path).await?;
    // Another record, or one that shrank, is read from its start.
    let (mut next, mut scan) = match kept {
        Some(kept) if kept.path == path && kept.next <= size => (kept.next, kept.scan),
        _ => (0, Scan::default()),
    };
    loop {
        let (records, read, end) = crate::native_output::read(path, next).await?;
        for record in &records {
            scan.take(harness, folder, record);
        }
        if read == next || read >= end {
            next = read;
            break;
        }
        next = read;
    }
    let answer = (scan.files(), scan.complete());
    SCANS.lock().unwrap().insert(
        session.to_owned(),
        Kept {
            path: path.to_owned(),
            next,
            scan,
        },
    );
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn scan(harness: &str, records: Vec<Value>) -> Scan {
        let mut scan = Scan::default();
        for (at, record) in records.into_iter().enumerate() {
            scan.take(
                harness,
                "/work",
                &Record {
                    at: at as u64,
                    record,
                },
            );
        }
        scan
    }

    /// The files, with their paths written one way on every system.
    fn shown(scan: &Scan) -> Vec<(String, Change)> {
        let mut files: Vec<_> = scan
            .files()
            .into_iter()
            .map(|file| (file.path.replace('\\', "/"), file.change))
            .collect();
        files.sort_by(|a, b| a.0.cmp(&b.0));
        files
    }

    #[test]
    fn pi_names_the_files_its_tools_wrote_and_those_a_tool_had_other_tools_write() {
        let call = |id: &str, name: &str, path: &str| json!({"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","id":id,"name":name,"arguments":{"path":path}}]}});
        let result = |id: &str, failed: bool, nested: Value| json!({"type":"message","timestamp":"2026-12-04T10:00:00Z","message":{"role":"toolResult","toolCallId":id,"isError":failed,"nestedCalls":nested}});
        let read = scan(
            "pi",
            vec![
                call("a", "write", "new.txt"),
                result("a", false, Value::Null),
                call("b", "edit", "/work/src/lib.rs"),
                result("b", false, Value::Null),
                // A refused edit changed nothing, and a read is no writing.
                call("c", "edit", "refused.rs"),
                result("c", true, Value::Null),
                call("d", "read", "seen.rs"),
                result("d", false, Value::Null),
                // A script that ran other tools: what they wrote is named with its result.
                call("e", "codemode", ""),
                result(
                    "e",
                    false,
                    json!({"complete": true, "calls": [
                        {"id":"e/1","name":"write","arguments":{"path":"./nested.md"},"status":"ok"},
                        {"id":"e/2","name":"edit","arguments":{"path":"failed.md"},"status":"error"},
                        {"id":"e/3","name":"bash","arguments":{"command":"ls"},"status":"ok"}]}),
                ),
            ],
        );
        assert_eq!(
            shown(&read),
            [
                ("/work/nested.md".to_owned(), Change::Written),
                ("/work/new.txt".to_owned(), Change::Written),
                ("/work/src/lib.rs".to_owned(), Change::Modified),
            ]
        );
        assert!(read.complete());
        assert!(read.files().iter().all(|file| file.at.is_some()));
        // pi says when it could not keep all a tool did.
        let lost = scan(
            "pi",
            vec![
                call("e", "codemode", ""),
                result("e", false, json!({"complete": false, "calls": []})),
            ],
        );
        assert!(!lost.complete());
    }

    #[test]
    fn claude_code_says_whether_a_written_file_is_new() {
        let call = |id: &str, name: &str, key: &str, path: &str| json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":id,"name":name,"input":{key:path}}]}});
        let result = |id: &str, failed: bool, kind: Option<&str>| {
            let mut record = json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":id,"is_error":failed}]}});
            if let Some(kind) = kind {
                record["toolUseResult"] = json!({"type": kind});
            }
            record
        };
        let read = scan(
            "claude-code",
            vec![
                call("a", "Write", "file_path", "/work/made.rs"),
                result("a", false, Some("create")),
                call("b", "Write", "file_path", "/work/replaced.rs"),
                result("b", false, Some("update")),
                call("c", "Edit", "file_path", "/work/made.rs"),
                result("c", false, None),
                call("d", "NotebookEdit", "notebook_path", "/work/book.ipynb"),
                result("d", false, None),
                call("e", "Write", "file_path", "/work/denied.rs"),
                result("e", true, None),
            ],
        );
        assert_eq!(
            shown(&read),
            [
                ("/work/book.ipynb".to_owned(), Change::Modified),
                // Made in this session, then edited: still a new file.
                ("/work/made.rs".to_owned(), Change::Added),
                ("/work/replaced.rs".to_owned(), Change::Modified),
            ]
        );
    }

    #[test]
    fn codex_patches_say_what_they_add_change_move_and_remove() {
        let text = "*** Begin Patch\n*** Add File: docs/new.md\n+hi\n*** Update File: src/a.rs\n@@\n-x\n+y\n*** Update File: src/old.rs\n*** Move to: src/moved.rs\n*** Delete File: src/gone.rs\n*** End Patch";
        let call = |id: &str, payload: Value| {
            let mut payload = payload;
            payload["call_id"] = json!(id);
            json!({"type":"response_item","payload":payload})
        };
        let output = |id: &str, output: Value| json!({"type":"response_item","payload":{"type":"function_call_output","call_id":id,"output":output}});
        let read = scan(
            "codex",
            vec![
                call(
                    "a",
                    json!({"type":"custom_tool_call","name":"apply_patch","input":text}),
                ),
                output("a", json!("Success")),
                // A patch that did not apply changed nothing.
                call(
                    "b",
                    json!({"type":"function_call","name":"apply_patch","arguments":json!({"input":"*** Begin Patch\n*** Add File: never.md\n*** End Patch"}).to_string()}),
                ),
                output(
                    "b",
                    json!(json!({"output":"failed","metadata":{"exit_code":1}}).to_string()),
                ),
                // Through the shell, as older Codex applies one.
                call(
                    "c",
                    json!({"type":"function_call","name":"shell","arguments":json!({"command":["apply_patch","*** Begin Patch\n*** Delete File: docs/new.md\n*** Add File: via-shell.md\n*** End Patch"]}).to_string()}),
                ),
                output(
                    "c",
                    json!(json!({"output":"ok","metadata":{"exit_code":0}}).to_string()),
                ),
            ],
        );
        assert_eq!(
            shown(&read),
            [
                // docs/new.md was made and removed in the same session: it is not there.
                ("/work/src/a.rs".to_owned(), Change::Modified),
                ("/work/src/gone.rs".to_owned(), Change::Deleted),
                ("/work/src/moved.rs".to_owned(), Change::Written),
                ("/work/src/old.rs".to_owned(), Change::Deleted),
                ("/work/via-shell.md".to_owned(), Change::Added),
            ]
        );
    }

    /// A tool may name one file in several forms: on Windows with `c:\` or `C:\`, either slash,
    /// the extended prefix, or from the session's folder. It is one file, listed once, as it
    /// stands at the end; on Windows the paths as written tell those forms apart: the control.
    #[test]
    fn one_file_named_in_several_forms_is_listed_once() {
        let (folder, names): (&str, &[&str]) = if cfg!(windows) {
            (
                r"C:\work",
                &[
                    r"C:\work\src\lib.rs",
                    r"c:\work\src\lib.rs",
                    "C:/work/src/lib.rs",
                    r"\\?\C:\work\src\lib.rs",
                    r"src\lib.rs",
                    "./src/lib.rs",
                ],
            )
        } else {
            (
                "/work",
                &[
                    "/work/src/lib.rs",
                    "/work/./src/lib.rs",
                    "src/lib.rs",
                    "./src/lib.rs",
                ],
            )
        };
        if cfg!(windows) {
            assert_ne!(whole(folder, names[0]), whole(folder, names[1]));
        }
        let mut records = Vec::new();
        for (index, name) in names.iter().enumerate() {
            let id = format!("call-{index}");
            records.push(json!({"type":"assistant","message":{"content":[
                {"type":"tool_use","id":id,"name":"Edit","input":{"file_path":name}}]}}));
            records.push(json!({"type":"user","message":{"content":[
                {"type":"tool_result","tool_use_id":id,"is_error":false}]}}));
        }
        let mut read = Scan::default();
        for (at, record) in records.into_iter().enumerate() {
            read.take(
                "claude-code",
                folder,
                &Record {
                    at: at as u64,
                    record,
                },
            );
        }
        let files = read.files();
        assert_eq!(files.len(), 1, "{files:?}");
        assert_eq!(files[0].change, Change::Modified);
        // Made under one form and removed under another: nothing of it is left.
        let made = if cfg!(windows) {
            r"C:\work\new.md"
        } else {
            "/work/new.md"
        };
        let gone = if cfg!(windows) {
            "c:/work/./new.md"
        } else {
            "/work/./new.md"
        };
        let mut read = Scan::default();
        read.touch(folder, made, Change::Added, None);
        read.touch(folder, gone, Change::Deleted, None);
        assert!(read.files().is_empty());
    }

    #[tokio::test]
    async fn a_record_is_read_once_and_then_only_what_it_gained() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.jsonl");
        let line = |id: &str, file: &str| {
            format!(
                "{}\n{}\n",
                json!({"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","id":id,"name":"write","arguments":{"path":file}}]}}),
                json!({"type":"message","message":{"role":"toolResult","toolCallId":id,"isError":false}})
            )
        };
        let session = uuid::Uuid::new_v4().to_string();
        std::fs::write(&path, line("a", "one.txt")).unwrap();
        let (files, complete) = read(&session, "pi", "/work", &path).await.unwrap();
        assert_eq!((files.len(), complete), (1, true));
        let read_to = SCANS.lock().unwrap()[&session].next;
        assert_eq!(read_to, std::fs::metadata(&path).unwrap().len());
        // More was written: what was read stays read.
        std::fs::write(&path, line("a", "one.txt") + &line("b", "two.txt")).unwrap();
        let (files, _) = read(&session, "pi", "/work", &path).await.unwrap();
        assert_eq!(files.len(), 2);
        assert!(SCANS.lock().unwrap()[&session].next > read_to);
        // A record that is another one is read from its start.
        std::fs::write(&path, line("c", "three.txt")).unwrap();
        let (files, _) = read(&session, "pi", "/work", &path).await.unwrap();
        assert_eq!(files.len(), 1);
        assert!(files[0].path.ends_with("three.txt"));
    }
}
