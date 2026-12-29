//! A corrected prompt is a new native user entry with the original prompt's parent.
//! Claude keeps both in the file. Tell readers where their visible branch diverges, even
//! when the two entries arrive on different pages. Raw /output and its offsets never change.
use super::{Event, Item, PAGE_BYTES, Path, Record, project, read_back};
use std::io;

/// A boundary and its summary form one event. A manual compaction also records
/// the command after them. Leave a partially written group at the next cursor.
fn unfinished(rows: &[Record], more: bool) -> Option<usize> {
    let i = rows
        .iter()
        .rposition(|r| r.record["subtype"] == "compact_boundary")?;
    let boundary = &rows[i].record;
    let mut summary = false;
    for row in &rows[i + 1..] {
        if row.record["isCompactSummary"] == true {
            summary = true;
        } else if !project("claude-code", std::slice::from_ref(row)).is_empty() {
            return None;
        }
    }
    (!summary
        || more
        || boundary["compactMetadata"]["trigger"] == "manual"
        || boundary["compact_metadata"]["trigger"] == "manual")
        .then_some(i)
}

/// Keep a compaction together across page limits, in either reading direction.
pub(super) async fn together(
    path: &Path,
    rows: &mut Vec<Record>,
    first: Option<&mut u64>,
    next: &mut u64,
    end: u64,
) -> io::Result<()> {
    if let Some(first) = first {
        while *first > 0 {
            let Some(item) = rows.iter().find_map(|row| {
                project("claude-code", std::slice::from_ref(row))
                    .into_iter()
                    .next()
            }) else {
                break;
            };
            if !matches!(item.event, Event::Compacted { summary: Some(_) })
                && !item.requests_compaction()
            {
                break;
            }
            let (mut older, from, ..) = read_back(path, *first, PAGE_BYTES).await?;
            if from >= *first {
                break;
            }
            older.append(rows);
            *rows = older;
            *first = from;
        }
    } else {
        while *next < end && unfinished(rows, true).is_some() {
            let (more, until, _) = super::read(path, *next).await?;
            if until <= *next {
                break;
            }
            rows.extend(more);
            *next = until;
        }
    }
    if let Some(i) = unfinished(rows, false) {
        *next = rows[i].at;
        rows.truncate(i);
    }
    Ok(())
}

fn parent(row: &Record) -> Option<&str> {
    let r = &row.record;
    (r["type"] == "user"
        && r["isSidechain"] != true
        && r["isMeta"] != true
        && r["isCompactSummary"] != true
        && r["uuid"].is_string())
    .then(|| r["parentUuid"].as_str())
    .flatten()
}

// Stop at the actual parent in a linear history; only an older *sibling input* is
// evidence of replacement. Messages with the same words need not be related at all.
fn sibling(rows: &[Record], anchor: &str, id: &str) -> Option<Option<u64>> {
    for row in rows.iter().rev() {
        if row.record["uuid"].as_str() == Some(anchor) {
            return Some(None);
        }
        if parent(row) == Some(anchor)
            && row.record["uuid"].as_str() != Some(id)
            && project("claude-code", std::slice::from_ref(row))
                .iter()
                .any(|e| matches!(e.event, Event::Input { .. }))
        {
            return Some(Some(row.at));
        }
    }
    None
}

pub(super) async fn page(path: &Path, rows: &[Record]) -> io::Result<Vec<Item>> {
    let mut events = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        let items = project("claude-code", std::slice::from_ref(row));
        if let Some(anchor) = parent(row)
            && let Some(input) = items
                .iter()
                .find(|e| matches!(e.event, Event::Input { .. }))
        {
            let id = row.record["uuid"].as_str().unwrap();
            let mut found = sibling(&rows[..i], anchor, id);
            let mut before = rows[0].at;
            while found.is_none() && before > 0 {
                let (older, first, _, _) = read_back(path, before, PAGE_BYTES).await?;
                found = sibling(&older, anchor, id);
                if first >= before {
                    break;
                }
                before = first;
            }
            if let Some(Some(before)) = found {
                events.push(Item {
                    at: row.at,
                    time: input.time.clone(),
                    event: Event::InputEdited { before },
                    truncated: None,
                });
            }
        }
        events.extend(items);
    }
    crate::native_events::claude_compactions(&mut events);
    Ok(events)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_output::{EventQuery, events_of};
    use serde_json::json;

    #[tokio::test]
    async fn claude_compaction_follows_its_command_once_on_forward_and_reopened_reads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fixture.jsonl");
        let mut file = String::new();
        let mut offsets = vec![];
        for row in [
            json!({"type":"system","subtype":"compact_boundary"}),
            json!({"type":"user","isCompactSummary":true,"message":{"content":"shorter"}}),
            json!({"type":"user","isMeta":true,"message":{"content":"caveat"}}),
            json!({"type":"user","message":{"content":"<command-name>/compact</command-name><command-args>keep this</command-args>"}}),
        ] {
            offsets.push(file.len() as u64);
            file.push_str(&row.to_string());
            file.push('\n');
        }
        std::fs::write(&path, &file).unwrap();
        for query in [
            EventQuery::default(),
            EventQuery {
                before: Some(u64::MAX),
                ..Default::default()
            },
        ] {
            let page = events_of("fixture", "claude-code", Some(path.clone()), query)
                .await
                .unwrap();
            assert_eq!(
                page.events
                    .into_iter()
                    .map(|item| (item.at, item.event))
                    .collect::<Vec<_>>(),
                [
                    (
                        offsets[3],
                        Event::Command {
                            text: "/compact keep this".into()
                        }
                    ),
                    (
                        offsets[1],
                        Event::Compacted {
                            summary: Some("shorter".into())
                        }
                    ),
                ]
            );
        }
    }

    #[tokio::test]
    async fn claude_compaction_is_not_split_by_a_live_or_large_page() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fixture.jsonl");
        let mut file = String::new();
        for row in [
            json!({"type":"system","subtype":"compact_boundary","compactMetadata":{"trigger":"manual"}}),
            json!({"type":"user","isCompactSummary":true,"message":{"content":"x".repeat(PAGE_BYTES as usize)}}),
        ] {
            file.push_str(&row.to_string());
            file.push('\n');
            std::fs::write(&path, &file).unwrap();
            let page = events_of(
                "fixture",
                "claude-code",
                Some(path.clone()),
                EventQuery::default(),
            )
            .await
            .unwrap();
            assert!(page.events.is_empty());
            assert_eq!(page.next, 0);
        }
        file.push_str(
            &json!({"type":"user","message":{"content":"<command-name>/compact</command-name>"}})
                .to_string(),
        );
        file.push('\n');
        std::fs::write(&path, &file).unwrap();
        let page = events_of(
            "fixture",
            "claude-code",
            Some(path.clone()),
            EventQuery::default(),
        )
        .await
        .unwrap();
        assert_eq!(page.next, file.len() as u64);
        let (back, first, ..) = super::super::back(&path, "claude-code", None, u64::MAX, None, 1)
            .await
            .unwrap();
        assert_eq!(first, 0);
        for events in [page.events, back] {
            assert!(matches!(
                events.as_slice(),
                [
                    Item {
                        event: Event::Command { .. },
                        ..
                    },
                    Item {
                        event: Event::Compacted { summary: Some(_) },
                        ..
                    }
                ]
            ));
        }
    }

    #[tokio::test]
    async fn a_replacement_cuts_the_abandoned_suffix_on_incremental_and_reopened_reads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fixture.jsonl");
        let mut file = String::new();
        let mut offsets = vec![];
        for (id, parent, role) in [
            (1, 0, "user"),
            (2, 1, "assistant"),
            (3, 2, "user"),
            (4, 3, "assistant"),
            (5, 4, "user"),
            (6, 5, "assistant"),
            (7, 2, "user"),
            (8, 7, "assistant"),
            (9, 2, "user"),
        ] {
            offsets.push(file.len() as u64);
            file.push_str(&json!({"type":role,"uuid":id.to_string(),"parentUuid":(parent!=0).then(||parent.to_string()),"message":{"role":role,"content":[{"type":"text","text":id.to_string()}]}}).to_string());
            file.push('\n');
        }
        std::fs::write(&path, &file).unwrap();
        for query in [
            EventQuery {
                after: Some(offsets[6]),
                ..Default::default()
            },
            EventQuery {
                before: Some(u64::MAX),
                ..Default::default()
            },
        ] {
            let page = events_of("fixture", "claude-code", Some(path.clone()), query)
                .await
                .unwrap();
            let cuts: Vec<_> = page
                .events
                .iter()
                .filter_map(|e| match e.event {
                    Event::InputEdited { before } => Some((e.at, before)),
                    _ => None,
                })
                .collect();
            assert_eq!(cuts, [(offsets[6], offsets[2]), (offsets[8], offsets[6])]);
        }
        assert_eq!(std::fs::read_to_string(path).unwrap(), file);
    }
}
