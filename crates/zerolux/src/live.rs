//! What a session is producing right now, before its harness writes it to the native record:
//! text, reasoning and command output as they stream. Held in memory only; once a step is
//! complete the native record is its source of truth.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::store::Error;

/// Kept of one item: its latest output, when it grows past this.
const ITEM_BYTES: usize = 256 * 1024;
const ITEMS: usize = 64;
const CHANGES: usize = 256;
const QUEUED: usize = 50;
/// Kept of the inputs an integration says its session took.
const TAKEN: usize = 256;
/// What a queued input shows of its text.
const QUEUED_TEXT: usize = 500;
/// What a running tool shows of each text it was given: the record has it whole.
const TOOL_TEXT: usize = 2000;
const APPEND_BYTES: usize = 64 * 1024;
/// A notice stays well under what one realtime data packet carries.
pub const NOTICE_BYTES: usize = 12 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// The agent's words.
    Text,
    /// Its reasoning.
    Thinking,
    /// A running tool's output, such as a command's.
    Output,
}

/// The tool whose output an item is, as its harness names it, with what it was given.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tool {
    pub name: String,
    #[serde(default)]
    pub input: serde_json::Value,
}

/// An item of the step in progress, with what it produced so far.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub kind: Kind,
    pub text: String,
    /// A tool's output: the tool, as its harness said when the tool started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool: Option<Tool>,
}

/// What an integration reports, in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Change {
    /// More of an item; the first one opens it, with the tool whose output it is.
    Append {
        item: String,
        kind: Kind,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tool: Option<Tool>,
    },
    /// All of an item so far, from a harness that reports output whole.
    Set {
        item: String,
        kind: Kind,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tool: Option<Tool>,
    },
    /// The item is complete: the native record has it.
    Done { item: String },
    /// The turn ended: nothing is in progress.
    Clear,
    /// The owner's inputs waiting in the harness's queue, all of them, oldest first; and, by
    /// the ids ZeroLux keeps them by, those it read into its turn that its session's record
    /// does not hold yet, in the harness's memory alone as the queued ones are, and those its
    /// session took from that queue into its record.
    Queue {
        items: Vec<Queued>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        reading: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        taken: Vec<String>,
    },
    /// How full the context is and what the session has used, as the harness counts them.
    Usage(Usage),
    /// The goal the session works toward on its own, as its harness keeps it; none when cleared.
    Goal { goal: Option<Goal> },
    /// The harness started or ended compacting its context, inside a turn or between turns.
    Compacting { active: bool },
}

/// What a session works toward across turns until it is done, and what that has used so far.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Goal {
    pub objective: String,
    /// `active`, `paused`, `blocked`, `usage_limited`, `budget_limited` or `complete`.
    pub status: String,
    #[serde(default)]
    pub token_budget: Option<i64>,
    #[serde(default)]
    pub tokens_used: i64,
    #[serde(default)]
    pub time_used_seconds: i64,
}

impl Goal {
    /// Codex's own goal, as it reports it.
    pub fn from_codex(goal: &serde_json::Value) -> Option<Self> {
        Some(Self {
            objective: goal["objective"].as_str()?.to_owned(),
            status: match goal["status"].as_str()? {
                "usageLimited" => "usage_limited".into(),
                "budgetLimited" => "budget_limited".into(),
                status => status.to_owned(),
            },
            token_budget: goal["tokenBudget"].as_i64(),
            tokens_used: goal["tokensUsed"].as_i64().unwrap_or_default(),
            time_used_seconds: goal["timeUsedSeconds"].as_i64().unwrap_or_default(),
        })
    }
}

/// How full a session's context is, and what it has used so far; unknown when absent.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    #[serde(default)]
    pub context_tokens: Option<u64>,
    #[serde(default)]
    pub context_window: Option<u64>,
    #[serde(default)]
    pub total_tokens: Option<u64>,
    #[serde(default)]
    pub cost_usd: Option<f64>,
}

impl Eq for Usage {}

/// An input of the owner's, waiting for its turn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Queued {
    pub id: String,
    /// The start of its text.
    pub text: String,
    /// Whether it can still be taken back or rewritten in the harness's queue.
    #[serde(default)]
    pub changeable: bool,
}

/// A session's live state: what is in progress, and the number of the last change.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct State {
    pub seq: u64,
    pub items: Vec<Item>,
    pub queue: Vec<Queued>,
    pub usage: Option<Usage>,
    pub goal: Option<Goal>,
    /// The harness is compacting its context; the end of a turn does not end it.
    pub compacting: bool,
    /// Queued inputs the native record says the running turn already took, before the
    /// integration knows: kept out of its queue until it drops them itself.
    #[serde(skip)]
    pub absorbed: std::collections::HashSet<String>,
    /// Whether the integration linked now has said what its queue holds.
    #[serde(skip)]
    pub queue_reported: bool,
    /// Inputs the harness read into its turn that its session's record does not hold yet.
    #[serde(skip)]
    pub reading: Vec<String>,
    /// Inputs the integration says its session took from its queue into the record, the
    /// latest ones.
    #[serde(skip)]
    pub taken: Vec<String>,
}

/// Changes as they were applied, numbered from `first`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Applied {
    pub first: u64,
    pub changes: Vec<Change>,
}

#[derive(Default)]
pub struct Live {
    sessions: std::sync::Mutex<HashMap<String, State>>,
}

impl Live {
    pub fn state(&self, session: &str) -> State {
        self.sessions
            .lock()
            .expect("live state")
            .get(session)
            .cloned()
            .unwrap_or_default()
    }

    /// Applies an integration's changes and numbers them.
    pub fn apply(&self, session: &str, changes: Vec<Change>) -> Result<Applied, Error> {
        if changes.len() > CHANGES
            || changes.iter().any(|change| match change {
                Change::Append {
                    item, text, tool, ..
                }
                | Change::Set {
                    item, text, tool, ..
                } => {
                    item.is_empty()
                        || item.len() > 200
                        || text.len() > APPEND_BYTES
                        || tool
                            .as_ref()
                            .is_some_and(|tool| tool.name.is_empty() || tool.name.len() > 200)
                }
                Change::Done { item } => item.is_empty() || item.len() > 200,
                Change::Clear | Change::Compacting { .. } => false,
                Change::Usage(usage) => usage
                    .cost_usd
                    .is_some_and(|cost| !cost.is_finite() || cost < 0.0),
                Change::Queue {
                    items,
                    reading,
                    taken,
                } => {
                    items.len() > QUEUED
                        || items.iter().any(|queued| queued.id.len() > 200)
                        || reading.len() > QUEUED
                        || taken.len() > QUEUED
                        || reading.iter().chain(taken).any(|id| id.len() > 200)
                }
                Change::Goal { goal } => goal
                    .as_ref()
                    .is_some_and(|goal| goal.objective.len() > APPEND_BYTES),
            })
        {
            return Err(Error::Invalid("Invalid live changes".into()));
        }
        let mut changes = pieces(changes);
        let mut sessions = self.sessions.lock().expect("live state");
        let state = sessions.entry(session.to_owned()).or_default();
        let first = state.seq + 1;
        for change in &mut changes {
            let whole = matches!(change, Change::Set { .. });
            match change {
                Change::Append {
                    item,
                    kind,
                    text,
                    tool,
                }
                | Change::Set {
                    item,
                    kind,
                    text,
                    tool,
                } => {
                    match state.items.iter_mut().find(|open| &open.id == item) {
                        Some(open) => {
                            if whole {
                                open.text.clone_from(text);
                            } else {
                                open.text.push_str(text);
                            }
                            if tool.is_some() {
                                open.tool.clone_from(tool);
                            }
                        }
                        None => {
                            if state.items.len() == ITEMS {
                                state.items.remove(0);
                            }
                            state.items.push(Item {
                                id: item.clone(),
                                kind: *kind,
                                text: text.clone(),
                                tool: tool.clone(),
                            });
                        }
                    }
                    if let Some(open) = state.items.iter_mut().find(|open| &open.id == item)
                        && open.text.len() > ITEM_BYTES
                    {
                        let mut cut = open.text.len() - ITEM_BYTES;
                        while !open.text.is_char_boundary(cut) {
                            cut += 1;
                        }
                        open.text.drain(..cut);
                    }
                }
                Change::Done { item } => state.items.retain(|open| &open.id != item),
                Change::Clear => state.items.clear(),
                Change::Queue {
                    items,
                    reading,
                    taken,
                } => {
                    tracing::info!(
                        session,
                        waiting = items.len(),
                        reading = reading.len(),
                        "Queue reported"
                    );
                    state.reading.clone_from(reading);
                    // Said of the session whatever integration says it next: kept as said.
                    for id in taken.iter() {
                        if !state.taken.contains(id) {
                            state.taken.push(id.clone());
                        }
                    }
                    let over = state.taken.len().saturating_sub(TAKEN);
                    state.taken.drain(..over);
                    state
                        .absorbed
                        .retain(|id| items.iter().any(|queued| &queued.id == id));
                    items.retain(|queued| !state.absorbed.contains(&queued.id));
                    state.queue.clone_from(items);
                    state.queue_reported = true;
                }
                Change::Usage(usage) => state.usage = Some(usage.clone()),
                Change::Goal { goal } => state.goal.clone_from(goal),
                Change::Compacting { active } => state.compacting = *active,
            }
            state.seq += 1;
        }
        Ok(Applied { first, changes })
    }

    /// Queued inputs the running turn took, as its native record says: out of the queue now,
    /// and out of what the integration reports until it drops them too. The change, when the
    /// queue held any of them.
    pub fn absorb(&self, session: &str, ids: &[String]) -> Option<Applied> {
        let mut sessions = self.sessions.lock().expect("live state");
        let state = sessions.get_mut(session)?;
        let held: Vec<String> = ids
            .iter()
            .filter(|id| state.queue.iter().any(|queued| &&queued.id == id))
            .cloned()
            .collect();
        if held.is_empty() {
            return None;
        }
        state.absorbed.extend(held);
        let absorbed = &state.absorbed;
        state.queue.retain(|queued| !absorbed.contains(&queued.id));
        state.seq += 1;
        Some(Applied {
            first: state.seq,
            changes: vec![Change::Queue {
                items: state.queue.clone(),
                reading: state.reading.clone(),
                taken: Vec::new(),
            }],
        })
    }

    /// The session no longer runs here.
    pub fn forget(&self, session: &str) {
        self.sessions.lock().expect("live state").remove(session);
    }
}

impl Applied {
    /// The changes in notices that each fit in one realtime packet.
    pub fn notices(self) -> Vec<Applied> {
        let mut notices: Vec<Applied> = Vec::new();
        let mut bytes = 0;
        for (n, change) in self.changes.into_iter().enumerate() {
            let size = serde_json::to_string(&change).map_or(0, |text| text.len());
            match notices.last_mut() {
                Some(notice) if bytes + size <= NOTICE_BYTES => {
                    bytes += size;
                    notice.changes.push(change);
                }
                _ => {
                    bytes = size;
                    notices.push(Applied {
                        first: self.first + n as u64,
                        changes: vec![change],
                    });
                }
            }
        }
        notices
    }
}

/// Long text in pieces that each fit in a notice.
fn pieces(changes: Vec<Change>) -> Vec<Change> {
    let mut result = Vec::with_capacity(changes.len());
    for change in changes {
        let mut whole = matches!(change, Change::Set { .. });
        match change {
            Change::Append {
                item,
                kind,
                text,
                tool,
            }
            | Change::Set {
                item,
                kind,
                text,
                tool,
            } => {
                // Whole output arrives as its first piece, set, then the rest, appended; the
                // first piece says whose output it is.
                let mut tool = tool.map(shown);
                let mut rest = text.as_str();
                loop {
                    let mut cut = rest.len().min(NOTICE_BYTES / 2);
                    while !rest.is_char_boundary(cut) {
                        cut -= 1;
                    }
                    let (item, text, tool) = (item.clone(), rest[..cut].to_owned(), tool.take());
                    result.push(if whole {
                        Change::Set {
                            item,
                            kind,
                            text,
                            tool,
                        }
                    } else {
                        Change::Append {
                            item,
                            kind,
                            text,
                            tool,
                        }
                    });
                    whole = false;
                    rest = &rest[cut..];
                    if rest.is_empty() {
                        break;
                    }
                }
            }
            Change::Queue {
                items,
                reading,
                taken,
            } => result.push(Change::Queue {
                reading,
                taken,
                items: items
                    .into_iter()
                    .map(|queued| Queued {
                        text: queued.text.chars().take(QUEUED_TEXT).collect(),
                        id: queued.id,
                        changeable: queued.changeable,
                    })
                    .collect(),
            }),
            change => result.push(change),
        }
    }
    result
}

/// A tool as its running output shows it: each text it was given, up to `TOOL_TEXT`.
fn shown(mut tool: Tool) -> Tool {
    fn cut(value: &mut serde_json::Value) {
        match value {
            serde_json::Value::String(text) if text.chars().count() > TOOL_TEXT => {
                *text = text.chars().take(TOOL_TEXT).collect();
            }
            serde_json::Value::Array(values) => values.iter_mut().for_each(cut),
            serde_json::Value::Object(fields) => fields.values_mut().for_each(cut),
            _ => {}
        }
    }
    cut(&mut tool.input);
    tool
}

#[cfg(test)]
mod tests {
    use super::*;

    fn append(item: &str, kind: Kind, text: &str) -> Change {
        Change::Append {
            item: item.into(),
            kind,
            text: text.into(),
            tool: None,
        }
    }

    #[test]
    fn a_tools_output_says_which_tool_from_its_first_piece_on() {
        let live = Live::default();
        let tool = Tool {
            name: "exec_command".into(),
            input: serde_json::json!({"cmd": "x".repeat(TOOL_TEXT + 50), "workdir": "/w"}),
        };
        let opening = Change::Append {
            item: "exec-1".into(),
            kind: Kind::Output,
            text: "é".repeat(NOTICE_BYTES),
            tool: Some(tool.clone()),
        };
        let applied = live.apply("s", vec![opening]).unwrap();
        // Long output travels in pieces: the first says whose it is, the rest only add to it.
        let tools: Vec<_> = applied
            .changes
            .iter()
            .map(|change| match change {
                Change::Append { tool, .. } => tool.clone(),
                other => panic!("unexpected {other:?}"),
            })
            .collect();
        assert!(tools.len() > 1 && tools[1..].iter().all(Option::is_none));
        let shown = tools[0].clone().unwrap();
        assert_eq!(shown.name, tool.name);
        assert_eq!(shown.input["cmd"].as_str().unwrap().len(), TOOL_TEXT);
        assert_eq!(shown.input["workdir"], "/w");
        live.apply("s", vec![append("exec-1", Kind::Output, "more")])
            .unwrap();
        let state = live.state("s");
        assert_eq!(state.items[0].tool, Some(shown));
        assert!(state.items[0].text.ends_with("more"));
        // What the kernel holds says it to whoever reads it again.
        let read = serde_json::to_value(&state).unwrap();
        assert_eq!(read["items"][0]["tool"]["name"], "exec_command");
    }

    #[test]
    fn changes_build_what_is_in_progress_and_are_numbered() {
        let live = Live::default();
        let applied = live
            .apply(
                "s",
                vec![
                    append("t", Kind::Thinking, "Let me "),
                    append("t", Kind::Thinking, "look"),
                    append("m", Kind::Text, "Hello"),
                ],
            )
            .unwrap();
        assert_eq!(applied.first, 1);
        let state = live.state("s");
        assert_eq!(state.seq, 3);
        assert_eq!(state.items[0].text, "Let me look");
        assert_eq!(state.items[1].kind, Kind::Text);
        let applied = live
            .apply("s", vec![Change::Done { item: "t".into() }])
            .unwrap();
        assert_eq!(applied.first, 4);
        assert_eq!(live.state("s").items.len(), 1);
        live.apply("s", vec![Change::Clear]).unwrap();
        assert_eq!(
            live.state("s"),
            State {
                seq: 5,
                ..State::default()
            }
        );
        assert_eq!(live.state("other"), State::default());
        live.forget("s");
        assert_eq!(live.state("s"), State::default());
    }

    #[test]
    fn long_output_keeps_its_end_and_reaches_clients_in_packets() {
        let live = Live::default();
        let chunk = "é".repeat(30 * 1024);
        let mut notices = Vec::new();
        for _ in 0..6 {
            notices.extend(
                live.apply("s", vec![append("cmd", Kind::Output, &chunk)])
                    .unwrap()
                    .notices(),
            );
        }
        let state = live.state("s");
        assert!(state.items[0].text.len() <= ITEM_BYTES);
        assert!(state.items[0].text.ends_with('é'));
        let mut seq = 1;
        for notice in &notices {
            assert_eq!(notice.first, seq);
            assert!(serde_json::to_string(notice).unwrap().len() < NOTICE_BYTES + 200);
            seq += notice.changes.len() as u64;
        }
        assert_eq!(seq - 1, state.seq);
    }

    #[test]
    fn whole_output_replaces_what_was_there() {
        let live = Live::default();
        live.apply("s", vec![append("cmd", Kind::Output, "line 1\n")])
            .unwrap();
        let set = |text: &str| Change::Set {
            item: "cmd".into(),
            kind: Kind::Output,
            text: text.into(),
            tool: None,
        };
        live.apply("s", vec![set("line 2\n")]).unwrap();
        assert_eq!(live.state("s").items[0].text, "line 2\n");
        let long = "y".repeat(NOTICE_BYTES * 2);
        let applied = live.apply("s", vec![set(&long)]).unwrap();
        assert!(matches!(applied.changes[0], Change::Set { .. }));
        assert!(matches!(applied.changes[1], Change::Append { .. }));
        assert_eq!(live.state("s").items[0].text, long);
    }

    #[test]
    fn the_queue_is_reported_whole_and_outlives_the_turn() {
        let live = Live::default();
        let queued = |id: &str, text: &str| Queued {
            id: id.into(),
            text: text.into(),
            changeable: false,
        };
        live.apply(
            "s",
            vec![Change::Queue {
                items: vec![
                    queued("q1", "then the docs"),
                    queued("q2", &"x".repeat(900)),
                ],
                reading: vec!["r1".into()],
                taken: vec!["t1".into()],
            }],
        )
        .unwrap();
        live.apply("s", vec![Change::Clear]).unwrap();
        let state = live.state("s");
        assert_eq!(state.queue.len(), 2);
        assert_eq!(state.queue[1].text.len(), QUEUED_TEXT);
        // What it read and its record does not hold yet is said with its queue, and until it
        // says otherwise.
        assert_eq!(state.reading, ["r1"]);
        live.apply(
            "s",
            vec![Change::Queue {
                items: vec![],
                reading: vec![],
                taken: vec![],
            }],
        )
        .unwrap();
        assert!(live.state("s").queue.is_empty());
        assert!(live.state("s").reading.is_empty());
        // What its session took stays said, whoever says what the queue holds next.
        assert_eq!(live.state("s").taken, ["t1"]);
    }

    #[test]
    fn an_input_the_turn_took_leaves_the_queue_until_the_integration_drops_it_too() {
        let live = Live::default();
        let queued = |id: &str| Queued {
            id: id.into(),
            text: id.into(),
            changeable: false,
        };
        live.apply(
            "s",
            vec![Change::Queue {
                items: vec![queued("q1"), queued("q2")],
                reading: vec![],
                taken: vec![],
            }],
        )
        .unwrap();
        // The native record says the running turn took q1.
        let applied = live
            .absorb("s", &["q1".into(), "elsewhere".into()])
            .unwrap();
        assert_eq!(
            applied.changes,
            [Change::Queue {
                items: vec![queued("q2")],
                reading: vec![],
                taken: vec![],
            }]
        );
        assert_eq!(applied.first, live.state("s").seq);
        assert!(live.absorb("s", &["q1".into()]).is_none());
        // The integration still lists it: kept out.
        let reported = live
            .apply(
                "s",
                vec![Change::Queue {
                    items: vec![queued("q1"), queued("q2"), queued("q3")],
                    reading: vec![],
                    taken: vec![],
                }],
            )
            .unwrap();
        assert_eq!(
            reported.changes,
            [Change::Queue {
                items: vec![queued("q2"), queued("q3")],
                reading: vec![],
                taken: vec![],
            }]
        );
        // Once it drops it, the same ID would show again: it is no longer kept out.
        live.apply(
            "s",
            vec![Change::Queue {
                items: vec![],
                reading: vec![],
                taken: vec![],
            }],
        )
        .unwrap();
        live.apply(
            "s",
            vec![Change::Queue {
                items: vec![queued("q1")],
                reading: vec![],
                taken: vec![],
            }],
        )
        .unwrap();
        assert_eq!(live.state("s").queue, vec![queued("q1")]);
        assert!(live.absorb("unknown", &["q1".into()]).is_none());
    }

    #[test]
    fn compacting_outlives_the_end_of_a_turn_until_it_ends() {
        let live = Live::default();
        live.apply(
            "s",
            vec![Change::Compacting { active: true }, Change::Clear],
        )
        .unwrap();
        assert!(live.state("s").compacting);
        live.apply("s", vec![Change::Compacting { active: false }])
            .unwrap();
        assert!(!live.state("s").compacting);
        assert_eq!(
            serde_json::from_value::<Change>(
                serde_json::json!({"type":"compacting","active":true})
            )
            .unwrap(),
            Change::Compacting { active: true }
        );
    }

    #[test]
    fn the_latest_usage_is_kept() {
        let live = Live::default();
        let usage = Usage {
            context_tokens: Some(42_000),
            context_window: Some(200_000),
            total_tokens: None,
            cost_usd: Some(0.5),
        };
        live.apply("s", vec![Change::Usage(usage.clone()), Change::Clear])
            .unwrap();
        assert_eq!(live.state("s").usage, Some(usage));
        assert_eq!(
            serde_json::to_value(Change::Usage(Usage::default())).unwrap()["type"],
            "usage"
        );
        assert!(
            live.apply(
                "s",
                vec![Change::Usage(Usage {
                    cost_usd: Some(f64::NAN),
                    ..Usage::default()
                })]
            )
            .is_err()
        );
    }

    #[test]
    fn oversized_or_unnamed_changes_are_refused_whole() {
        let live = Live::default();
        assert!(live.apply("s", vec![append("", Kind::Text, "x")]).is_err());
        assert!(
            live.apply(
                "s",
                vec![append("m", Kind::Text, &"x".repeat(APPEND_BYTES + 1))]
            )
            .is_err()
        );
        assert!(live.apply("s", vec![Change::Clear; CHANGES + 1]).is_err());
        assert_eq!(live.state("s"), State::default());
    }
}
