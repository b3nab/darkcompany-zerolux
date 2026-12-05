//! Conversations: messages joined by the Message-IDs they answer and refer to, by the thread a
//! service names (Gmail's), or, for a reply that says neither, by its subject and its people.

use std::collections::{BTreeSet, HashMap};
use zerolux_extension::{Value, json};

/// Prefixes replies and forwards put before a subject, in the languages mail is written in.
const PREFIXES: &[&str] = &[
    "re", "fw", "fwd", "aw", "wg", "sv", "vs", "antw", "rif", "r", "i", "tr", "res", "enc",
];

/// A subject without what replies and forwards put before it, lowercase, its spaces single.
pub fn subject_key(subject: &str) -> String {
    let mut rest = subject.trim();
    loop {
        let before = rest;
        // `[list]` tags lead mailing lists' subjects.
        if rest.starts_with('[')
            && let Some(end) = rest.find(']')
        {
            rest = rest[end + 1..].trim_start();
        }
        if let Some(colon) = rest.find(':') {
            let word = rest[..colon].trim().to_lowercase();
            // `Re[2]:` counts its replies.
            let word = word.split('[').next().unwrap_or_default().trim();
            if PREFIXES.contains(&word) {
                rest = rest[colon + 1..].trim_start();
            }
        }
        if rest == before {
            break;
        }
    }
    rest.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

/// Whether a subject says it answers or forwards another.
fn answers(subject: &str) -> bool {
    subject_key(subject)
        != subject
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
}

fn email(person: &Value) -> Option<String> {
    person["email"]
        .as_str()
        .filter(|email| !email.is_empty())
        .map(str::to_lowercase)
}

/// Everyone a message is between, but the account itself.
fn people(message: &Value, own: &str) -> BTreeSet<String> {
    std::iter::once(&message["from"])
        .chain(message["to"].as_array().into_iter().flatten())
        .chain(message["cc"].as_array().into_iter().flatten())
        .filter_map(email)
        .filter(|email| email != own)
        .collect()
}

/// The Message-IDs a message names: its own, the one it answers, those it refers to.
fn named(message: &Value) -> impl Iterator<Item = String> + '_ {
    std::iter::once(&message["message_id"])
        .chain(std::iter::once(&message["in_reply_to"]))
        .chain(message["references"].as_array().into_iter().flatten())
        .filter_map(|id| id.as_str())
        .map(|id| id.trim_matches(['<', '>', ' ']).to_owned())
        .filter(|id| !id.is_empty())
}

struct Sets(Vec<usize>);

impl Sets {
    fn root(&mut self, at: usize) -> usize {
        let mut at = at;
        while self.0[at] != at {
            self.0[at] = self.0[self.0[at]];
            at = self.0[at];
        }
        at
    }
    fn join(&mut self, a: usize, b: usize) {
        let (a, b) = (self.root(a), self.root(b));
        if a != b {
            self.0[b.max(a)] = a.min(b);
        }
    }
}

/// Messages in their conversations, by their places in `messages`, each oldest first, the
/// conversation that began first first.
pub fn group(messages: &[Value], own: &str) -> Vec<Vec<usize>> {
    let own = own.to_lowercase();
    let mut sets = Sets((0..messages.len()).collect());
    // The first message naming an id stands for it.
    let mut first: HashMap<String, usize> = HashMap::new();
    for (at, message) in messages.iter().enumerate() {
        let thread = message["thread"].as_str().filter(|t| !t.is_empty());
        for id in named(message).chain(thread.map(|t| format!("thread:{t}"))) {
            match first.get(&id) {
                Some(&seen) => sets.join(seen, at),
                None => {
                    first.insert(id, at);
                }
            }
        }
    }
    // A reply that names nothing it answers joins what has its subject and its people.
    let mut alike: HashMap<(String, BTreeSet<String>), Vec<usize>> = HashMap::new();
    for (at, message) in messages.iter().enumerate() {
        let subject = message["subject"].as_str().unwrap_or_default();
        let key = subject_key(subject);
        let between = people(message, &own);
        if !key.is_empty() && !between.is_empty() {
            alike.entry((key, between)).or_default().push(at);
        }
    }
    for group in alike.values() {
        let replies = group
            .iter()
            .any(|&at| answers(messages[at]["subject"].as_str().unwrap_or_default()));
        if replies {
            for &at in &group[1..] {
                sets.join(group[0], at);
            }
        }
    }
    let mut groups: HashMap<usize, Vec<usize>> = HashMap::new();
    for at in 0..messages.len() {
        groups.entry(sets.root(at)).or_default().push(at);
    }
    let mut groups: Vec<Vec<usize>> = groups.into_values().collect();
    for group in &mut groups {
        group.sort_by_key(|&at| (messages[at]["date"].as_i64().unwrap_or(0), at));
    }
    groups.sort_by_key(|group| (messages[group[0]]["date"].as_i64().unwrap_or(0), group[0]));
    groups
}

/// A conversation as lists show it, from its messages, oldest first: who wrote in it, its
/// latest message and when it came, how many there are.
pub fn conversation(messages: Vec<Value>, own: &str) -> Value {
    let own = own.to_lowercase();
    let first = &messages[0];
    let latest = messages
        .iter()
        .rev()
        .find(|message| message["draft"] != true)
        .unwrap_or(&messages[messages.len() - 1])
        .clone();
    // Named by where it began: the same on every page that shows it.
    let id = first["thread"]
        .as_str()
        .filter(|thread| !thread.is_empty())
        .map(str::to_owned)
        .or_else(|| named(first).next())
        .unwrap_or_else(|| first["id"].as_str().unwrap_or_default().to_owned());
    let mut writers: Vec<Value> = Vec::new();
    for message in &messages {
        let from = &message["from"];
        if let Some(address) = email(from)
            && !writers
                .iter()
                .any(|w| email(w).as_deref() == Some(&address))
        {
            let mut writer = from.clone();
            writer["me"] = json!(address == own);
            writers.push(writer);
        }
    }
    let subject = messages
        .iter()
        .find_map(|m| m["subject"].as_str().filter(|s| !s.is_empty()))
        .unwrap_or_default();
    json!({
        "id": id,
        "account": first["account"],
        "subject": subject,
        "date": latest["date"],
        "unread": latest["unread"],
        "flagged": messages.iter().any(|m| m["flagged"] == true),
        "has_attachments": messages.iter().any(|m| m["has_attachments"] == true),
        "count": messages.iter().filter(|m| m["draft"] != true).count(),
        "participants": writers,
        "latest": latest,
        "messages": messages,
    })
}

/// Conversations from messages, the latest first; only those holding one of `listed`, the
/// messages a page shows, as the account's sent ones answer them.
pub fn conversations(messages: Vec<Value>, own: &str, listed: &BTreeSet<String>) -> Vec<Value> {
    let mut seen = BTreeSet::new();
    let messages: Vec<Value> = messages
        .into_iter()
        .filter(|m| seen.insert(m["id"].as_str().unwrap_or_default().to_owned()))
        .collect();
    let mut found: Vec<Value> = group(&messages, own)
        .into_iter()
        .filter(|group| {
            group
                .iter()
                .any(|&at| listed.contains(messages[at]["id"].as_str().unwrap_or_default()))
        })
        .map(|group| {
            conversation(
                group.into_iter().map(|at| messages[at].clone()).collect(),
                own,
            )
        })
        .collect();
    found.sort_by_key(|c| std::cmp::Reverse(c["date"].as_i64().unwrap_or(0)));
    found
}

/// The conversation `id` is in, among `messages`.
pub fn around(messages: Vec<Value>, own: &str, id: &str) -> Option<Value> {
    conversations(messages, own, &BTreeSet::from([id.to_owned()]))
        .into_iter()
        .next()
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWN: &str = "ada@example.org";

    fn message(id: &str, from: &str, to: &str, subject: &str, date: i64) -> Value {
        json!({"id": id, "account": "a1", "folder": "INBOX", "subject": subject, "date": date,
            "from": {"name": "", "email": from}, "to": [{"name": "", "email": to}], "cc": [],
            "message_id": format!("{id}@mail"), "in_reply_to": null, "references": [],
            "unread": false, "draft": false})
    }

    fn answering(mut reply: Value, to: &Value) -> Value {
        let parent = to["message_id"].as_str().unwrap().to_owned();
        let mut references: Vec<Value> = to["references"].as_array().cloned().unwrap_or_default();
        references.push(json!(parent));
        reply["in_reply_to"] = json!(parent);
        reply["references"] = json!(references);
        reply
    }

    fn ids(messages: &[Value], groups: &[Vec<usize>]) -> Vec<Vec<String>> {
        groups
            .iter()
            .map(|g| {
                g.iter()
                    .map(|&at| messages[at]["id"].as_str().unwrap().into())
                    .collect()
            })
            .collect()
    }

    #[test]
    fn subjects_lose_what_replies_and_forwards_put_before_them() {
        assert_eq!(
            subject_key("Re: RE: Fwd:  Seats for  January"),
            "seats for january"
        );
        assert_eq!(subject_key("[team] AW: Plan"), "plan");
        assert_eq!(subject_key("Re[2]: Plan"), "plan");
        assert_eq!(subject_key("Release: 2.0"), "release: 2.0");
        assert!(answers("Re: Plan"));
        assert!(!answers("Plan"));
    }

    #[test]
    fn replies_join_what_they_answer_even_when_its_root_is_missing() {
        let root = message("m1", "marco@ex.org", OWN, "Seats", 1);
        let mine = answering(message("m2", OWN, "marco@ex.org", "Re: Seats", 2), &root);
        let theirs = answering(message("m3", "marco@ex.org", OWN, "Re: Seats", 3), &mine);
        let other = message("m4", "bob@ex.org", OWN, "Lunch", 4);
        let all = vec![theirs.clone(), other.clone(), mine.clone(), root.clone()];
        assert_eq!(
            ids(&all, &group(&all, OWN)),
            vec![vec!["m1", "m2", "m3"], vec!["m4"]]
        );
        // Without the first message, the others still meet through the root they name.
        let rest = vec![theirs, mine];
        assert_eq!(group(&rest, OWN).len(), 1);
    }

    #[test]
    fn a_reply_naming_nothing_joins_by_subject_and_people_and_only_a_reply_does() {
        let asked = message("m1", "marco@ex.org", OWN, "Seats for January", 1);
        let answer = message("m2", OWN, "marco@ex.org", "Re: Seats for January", 2);
        let stranger = message("m3", "sam@ex.org", OWN, "Re: Seats for January", 3);
        let all = vec![asked, answer, stranger];
        assert_eq!(
            ids(&all, &group(&all, OWN)),
            vec![vec!["m1", "m2"], vec!["m3"]]
        );
        // Newsletters with the same subject stay apart.
        let weekly = vec![
            message("w1", "news@ex.org", OWN, "Weekly digest", 1),
            message("w2", "news@ex.org", OWN, "Weekly digest", 2),
        ];
        assert_eq!(group(&weekly, OWN).len(), 2);
    }

    #[test]
    fn a_service_thread_joins_its_messages() {
        let mut a = message("g1", "x@ex.org", OWN, "One", 1);
        let mut b = message("g2", OWN, "y@ex.org", "Other words", 2);
        a["thread"] = json!("t1");
        b["thread"] = json!("t1");
        assert_eq!(group(&[a, b], OWN).len(), 1);
    }

    #[test]
    fn a_conversation_takes_its_time_and_state_from_its_latest_message() {
        let mut root = message("m1", "marco@ex.org", OWN, "Seats", 1);
        root["unread"] = json!(true);
        root["thread"] = json!("m1@mail");
        let mine = answering(message("m2", OWN, "marco@ex.org", "Re: Seats", 9), &root);
        let mut draft = answering(message("m3", OWN, "marco@ex.org", "Re: Seats", 12), &mine);
        draft["draft"] = json!(true);
        let all = vec![mine.clone(), root.clone(), draft];
        let listed = BTreeSet::from(["m1".to_owned()]);
        let found = conversations(all, OWN, &listed);
        assert_eq!(found.len(), 1);
        let c = &found[0];
        assert_eq!(c["id"], "m1@mail");
        assert_eq!(c["subject"], "Seats");
        assert_eq!(c["date"], 9);
        assert_eq!(c["unread"], false);
        assert_eq!(c["count"], 2);
        assert_eq!(c["latest"]["id"], "m2");
        let writers: Vec<(&str, bool)> = c["participants"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| (p["email"].as_str().unwrap(), p["me"].as_bool().unwrap()))
            .collect();
        assert_eq!(writers, vec![("marco@ex.org", false), (OWN, true)]);
        assert_eq!(c["messages"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn only_conversations_with_a_listed_message_are_shown_each_message_once() {
        let a = message("m1", "x@ex.org", OWN, "One", 1);
        let sent = message("s1", OWN, "z@ex.org", "Alone", 5);
        let found = conversations(
            vec![a.clone(), sent, a],
            OWN,
            &BTreeSet::from(["m1".to_owned()]),
        );
        assert_eq!(found.len(), 1);
        assert_eq!(found[0]["count"], 1);
        assert!(around(found[0]["messages"].as_array().unwrap().clone(), OWN, "m1").is_some());
        assert!(around(vec![], OWN, "m1").is_none());
    }
}
