//! What was asked of a session, one after the other, and the plan it has, from its record's
//! beginning: a page of the record holds only its latest ones.
use super::{EventQuery, events_of};
use crate::{
    native_events::{Event, Item},
    store::{Error, Result},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex},
};

/// One thing asked of a session, and how long it was worked on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Turn {
    /// Where its input is in the record.
    pub at: u64,
    /// The input's first line, up to `WORDS` characters.
    pub words: String,
    /// When it was asked, as the harness wrote it.
    pub from: Option<String>,
    /// When its latest work was written.
    pub to: Option<String>,
    pub failed: bool,
}

const WORDS: usize = 200;

/// The tools a plan is written with: whole in one call, or a task at a time.
const WHOLE: [&str; 2] = ["TodoWrite", "update_plan"];
const TASKS: [&str; 2] = ["TaskCreate", "TaskUpdate"];

/// What a record says from its beginning.
#[derive(Debug, Clone, Default)]
pub struct Said {
    pub turns: Vec<Turn>,
    /// The calls its plan stands by, and what answered them: none before the last written whole.
    pub plan: Vec<Item>,
    /// The branch of pi's it was read under.
    branch: Option<u64>,
}

impl Said {
    /// Only what was said before `at`.
    fn before(&mut self, at: u64) {
        self.turns.retain(|turn| turn.at < at);
        self.plan.retain(|item| item.at < at);
    }

    fn plans(&mut self, item: &Item) {
        match &item.event {
            Event::ToolCall { name, .. }
                if WHOLE.contains(&name.as_str()) || TASKS.contains(&name.as_str()) =>
            {
                self.plan.push(item.clone());
            }
            Event::ToolResult { id, error, .. } => {
                let call = self.plan.iter().position(
                    |one| matches!(&one.event, Event::ToolCall { id: call, .. } if call == id),
                );
                let Some(call) = call else { return };
                // One its harness took is the plan: what came before it says nothing more.
                if !error
                    && matches!(&self.plan[call].event, Event::ToolCall { name, .. } if WHOLE.contains(&name.as_str()))
                {
                    self.plan.drain(..call);
                }
                self.plan.push(item.clone().light());
            }
            _ => {}
        }
    }
}

/// What was read of each record. A record only grows: its last turn is read again from its
/// input, and what comes after it.
type Read = Arc<tokio::sync::Mutex<Said>>;
static READ: LazyLock<Mutex<HashMap<PathBuf, Read>>> = LazyLock::new(Default::default);

/// Every turn of the record at `path`, of pi's the ones of the branch it stands on, and its plan.
pub(crate) async fn turns(harness: &str, path: &Path) -> Result<Said> {
    let read = READ
        .lock()
        .expect("turns read")
        .entry(path.to_owned())
        .or_default()
        .clone();
    let mut read = read.lock().await;
    let known = std::mem::take(&mut *read);
    let branch = known.branch;
    let found = match known.turns.last().map(|last| last.at) {
        Some(from) => match follow(harness, path, known, from).await {
            // Another branch, or a record written anew: nothing known of it holds.
            Ok(Some(said)) if said.branch != branch => None,
            Ok(found) => found,
            Err(Error::Invalid(_)) => None,
            Err(error) => return Err(error),
        },
        None => None,
    };
    *read = match found {
        Some(found) => found,
        None => follow(harness, path, Said::default(), 0)
            .await?
            .unwrap_or_default(),
    };
    Ok(read.clone())
}

/// What is `known`, with its last turn, at `from`, and all after it as the record has them now;
/// and the branch they were read under. None when the last is no longer there.
async fn follow(harness: &str, path: &Path, mut known: Said, from: u64) -> Result<Option<Said>> {
    let last = known.turns.pop();
    if last.is_some() {
        known.before(from);
    }
    known.branch = None;
    let mut after = from;
    let mut begun = last.is_none();
    loop {
        let query = EventQuery {
            after: Some(after),
            ..Default::default()
        };
        let page = events_of("", harness, Some(path.to_owned()), query).await?;
        known.branch = page.branched.or(known.branch);
        for item in page.events {
            known.plans(&item);
            match &item.event {
                // A corrected input takes the place of the one it corrects, and of all after it.
                Event::InputEdited { before } => {
                    known.before(*before);
                    continue;
                }
                Event::Input { text, chat, .. } if !told(text, chat.as_deref()) => {
                    let turn = Turn {
                        at: item.at,
                        words: words(text, chat.is_some()),
                        from: item.time,
                        to: None,
                        failed: false,
                    };
                    if let Some(last) = last.as_ref().filter(|_| !begun) {
                        if last.at != turn.at || last.words != turn.words {
                            return Ok(None);
                        }
                        begun = true;
                    }
                    known.turns.push(turn);
                    continue;
                }
                // As a Console draws them: a result is in its call's line, and a start in none.
                Event::ToolResult { .. } | Event::TurnStarted => continue,
                _ => {}
            }
            let Some(turn) = known.turns.last_mut().filter(|_| begun) else {
                continue;
            };
            turn.to = item.time.or(turn.to.take());
            if let Event::TurnEnded { status } = &item.event {
                turn.failed = status == "error";
            }
        }
        if page.next <= after || page.next >= page.end {
            return Ok(begun.then_some(known));
        }
        after = page.next;
    }
}

/// What ZeroLux itself tells a session, as how a background command ended: no one's input.
fn told(text: &str, chat: Option<&str>) -> bool {
    chat.is_none()
        && text.starts_with("[ZeroLux] ")
        && !text
            .lines()
            .any(|line| line.starts_with("Chat: ") && line.contains("; delivery: "))
}

/// The first line of what was asked; of a chat's message, of its own words.
fn words(text: &str, chat: bool) -> String {
    let quoted = || text.lines().find_map(|line| line.strip_prefix("> "));
    chat.then(quoted)
        .flatten()
        .or_else(|| text.trim().lines().next())
        .unwrap_or_default()
        .trim()
        .chars()
        .take(WORDS)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    struct File(tempfile::TempDir);

    impl File {
        fn new() -> Self {
            Self(tempfile::tempdir().unwrap())
        }
        fn path(&self) -> PathBuf {
            self.0.path().join("record.jsonl")
        }
        /// Writes the rows after those there, and says where each begins.
        fn add(&self, rows: &[Value]) -> Vec<u64> {
            let mut text = std::fs::read_to_string(self.path()).unwrap_or_default();
            let mut at = Vec::new();
            for row in rows {
                at.push(text.len() as u64);
                text.push_str(&format!("{row}\n"));
            }
            std::fs::write(self.path(), text).unwrap();
            at
        }
        async fn turns(&self, harness: &str) -> Vec<Turn> {
            turns(harness, &self.path()).await.unwrap().turns
        }
    }

    fn time(minute: u32) -> String {
        format!("2026-12-31T10:{minute:02}:00.000Z")
    }
    fn turn(at: u64, words: &str, from: u32, to: Option<u32>, failed: bool) -> Turn {
        Turn {
            at,
            words: words.into(),
            from: Some(time(from)),
            to: to.map(time),
            failed,
        }
    }
    fn pi(id: &str, parent: &str, minute: u32, message: Value) -> Value {
        json!({"type":"message","id":id,"parentId":(!parent.is_empty()).then_some(parent),
            "timestamp":time(minute),"message":message})
    }
    fn asks(text: &str) -> Value {
        json!({"role":"user","content":[{"type":"text","text":text}]})
    }
    fn says(text: &str, stop: &str) -> Value {
        json!({"role":"assistant","content":[{"type":"text","text":text}],"stopReason":stop})
    }

    #[tokio::test]
    async fn every_turn_of_a_long_record_is_given_and_a_record_that_grows_adds_its_own() {
        let file = File::new();
        // Longer than a page of the record holds.
        let long = "x".repeat(super::super::PAGE_BYTES as usize);
        let at = file.add(&[
            json!({"type":"session","version":3,"id":"s"}),
            pi("u1", "", 1, asks("first\nand more of it")),
            pi("a1", "u1", 3, says(&long, "stop")),
            pi("u2", "a1", 4, asks("second")),
            pi("a2", "u2", 9, says(&long, "error")),
            pi("t", "a2", 10, asks("[ZeroLux] A command ended.")),
            pi("a3", "t", 11, says("seen", "stop")),
            pi(
                "u3",
                "a3",
                12,
                asks("[ZeroLux] \"Plans\"\nChat: c; delivery: d\n\"Ben\" [message m]:\n> third"),
            ),
        ]);
        let mut expected = vec![
            turn(at[1], "first", 1, Some(3), false),
            turn(at[3], "second", 4, Some(11), false),
            turn(at[7], "third", 12, None, false),
        ];
        assert_eq!(file.turns("pi").await, expected);
        let more = file.add(&[
            pi("a4", "u3", 14, says("done", "stop")),
            pi("u4", "a4", 15, asks("fourth")),
            pi("a5", "u4", 16, says("no", "error")),
        ]);
        expected[2].to = Some(time(14));
        expected.push(turn(more[1], "fourth", 15, Some(16), true));
        assert_eq!(file.turns("pi").await, expected);
        assert_eq!(file.turns("pi").await, expected);
    }

    #[tokio::test]
    async fn turns_left_for_another_branch_or_corrected_are_gone_and_a_record_anew_is_read_again() {
        let file = File::new();
        let at = file.add(&[
            json!({"type":"session","version":3,"id":"s"}),
            pi("u1", "", 1, asks("first")),
            pi("a1", "u1", 2, says("one", "stop")),
            pi("u2", "a1", 3, asks("second")),
            pi("a2", "u2", 4, says("two", "stop")),
        ]);
        assert_eq!(file.turns("pi").await.len(), 2);
        let again = file.add(&[pi("u3", "a1", 5, asks("instead"))]);
        assert_eq!(
            file.turns("pi").await,
            [
                turn(at[1], "first", 1, Some(2), false),
                turn(again[0], "instead", 5, None, false),
            ]
        );

        let file = File::new();
        let user = |id: &str, parent: &str, minute, text: &str| {
            json!({"type":"user","uuid":id,"parentUuid":parent,"timestamp":time(minute),
                "message":{"role":"user","content":text}})
        };
        let answer = |id: &str, parent: &str, minute| {
            json!({"type":"assistant","uuid":id,"parentUuid":parent,"timestamp":time(minute),
                "message":{"role":"assistant","id":id,"stop_reason":"end_turn",
                    "content":[{"type":"text","text":"ok"}]}})
        };
        let at = file.add(&[
            user("u1", "root", 1, "first"),
            answer("a1", "u1", 2),
            user("u2", "a1", 3, "second"),
            answer("a2", "u2", 4),
        ]);
        assert_eq!(file.turns("claude-code").await.len(), 2);
        let again = file.add(&[user("u3", "a1", 6, "second, corrected")]);
        let expected = [
            turn(at[0], "first", 1, Some(2), false),
            turn(again[0], "second, corrected", 6, None, false),
        ];
        assert_eq!(file.turns("claude-code").await, expected);
        // The same whether it is read as it grows or whole.
        READ.lock().unwrap().remove(&file.path());
        assert_eq!(file.turns("claude-code").await, expected);
        std::fs::remove_file(file.path()).unwrap();
        let anew = file.add(&[user("n", "root", 7, "anew")]);
        assert_eq!(
            file.turns("claude-code").await,
            [turn(anew[0], "anew", 7, None, false)]
        );
    }

    #[tokio::test]
    async fn the_plan_is_what_the_record_says_of_it_from_its_beginning_however_long_ago() {
        let file = File::new();
        let calls = |id: &str, parent: &str, minute, call: &str, name: &str, input: Value| {
            pi(
                id,
                parent,
                minute,
                json!({"role":"assistant","stopReason":"toolUse",
                    "content":[{"type":"toolCall","id":call,"name":name,"arguments":input}]}),
            )
        };
        let gives = |id: &str, parent: &str, minute, call: &str, error: bool| {
            pi(
                id,
                parent,
                minute,
                json!({"role":"toolResult","toolCallId":call,"toolName":"update_plan",
                    "isError":error,"content":[{"type":"text","text":"ok"}]}),
            )
        };
        let plan = |step: &str| json!({"plan":[{"step":step,"status":"pending"}]});
        let long = "x".repeat(super::super::PAGE_BYTES as usize);
        let at = file.add(&[
            json!({"type":"session","version":3,"id":"s"}),
            pi("u1", "", 1, asks("first")),
            calls("c1", "u1", 2, "p1", "update_plan", plan("older")),
            gives("r1", "c1", 2, "p1", false),
            calls("c2", "r1", 3, "p2", "update_plan", plan("aspen")),
            gives("r2", "c2", 3, "p2", false),
            calls("c3", "r2", 4, "b", "bash", json!({"command":"ls"})),
            gives("r3", "c3", 4, "b", false),
            pi("a1", "r3", 5, says(&long, "stop")),
            pi("u2", "a1", 6, asks("second")),
            pi("a2", "u2", 7, says(&long, "stop")),
        ]);
        let kept = async || -> Vec<u64> {
            let said = turns("pi", &file.path()).await.unwrap();
            said.plan.iter().map(|item| item.at).collect()
        };
        assert_eq!(kept().await, [at[4], at[5]]);
        assert_eq!(kept().await, [at[4], at[5]]);
        // One refused leaves the plan there was; the next one taken is the plan.
        let refused = file.add(&[
            calls("c4", "a2", 8, "p3", "update_plan", plan("refused")),
            gives("r4", "c4", 8, "p3", true),
        ]);
        assert_eq!(kept().await, [at[4], at[5], refused[0], refused[1]]);
        let taken = file.add(&[
            calls("c5", "r4", 9, "p4", "update_plan", plan("birch")),
            gives("r5", "c5", 9, "p4", false),
        ]);
        assert_eq!(kept().await, taken);
        // On another branch it is the one that branch has.
        file.add(&[pi("u3", "r3", 10, asks("instead"))]);
        assert_eq!(kept().await, [at[4], at[5]]);
    }

    #[tokio::test]
    async fn a_codex_record_gives_its_turns_and_an_empty_one_none() {
        let file = File::new();
        let event = |kind: &str, minute| json!({"timestamp":time(minute),"type":"event_msg","payload":{"type":kind,"turn_id":"t"}});
        let item = |role: &str, kind: &str, text: &str, minute| {
            json!({"timestamp":time(minute),"type":"response_item","payload":{"type":"message","role":role,
                "content":[{"type":kind,"text":text}]}})
        };
        let at = file.add(&[
            event("task_started", 1),
            item("user", "input_text", "first", 1),
            item("assistant", "output_text", "one", 2),
            event("task_complete", 3),
            event("task_started", 5),
            item("user", "input_text", "second", 5),
        ]);
        assert_eq!(
            file.turns("codex").await,
            [
                turn(at[1], "first", 1, Some(3), false),
                turn(at[5], "second", 5, None, false),
            ]
        );
        let empty = File::new();
        empty.add(&[]);
        assert_eq!(empty.turns("codex").await, []);
    }
}
