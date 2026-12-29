//! pi keeps every branch of a session in its one file: each entry names its parent, and pi
//! stands on the last entry written. Its reader is given the branch pi stands on, the entries
//! from that one up to its root, in the file's own order and at its own offsets. What was left
//! for another branch stays in the file and is not served; reads of the file as it is see all.
use super::{Record, back_file, read_file};
use serde::Deserialize;
use std::{
    collections::{HashMap, VecDeque},
    io::{self, BufRead, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex},
};

/// The branch in sight in a session's file, as far as the file was read.
pub(super) struct Sight {
    /// The stretches of the file on it, in order, each `[from, to)`: the last ends where
    /// reading did.
    stretches: Vec<(u64, u64)>,
    /// Where the file last took another branch than the one before it: 0 if it never did.
    /// Whoever holds events read under another value reads again from the end.
    pub(super) branched: u64,
    /// The end of the last whole line read: nothing after it is served under this sight.
    end: u64,
}

/// One line of pi's file, as far as its place in the tree goes.
#[derive(Deserialize)]
struct Line {
    #[serde(rename = "type")]
    kind: Option<String>,
    id: Option<String>,
    #[serde(rename = "parentId")]
    parent: Option<String>,
}

/// A session file's tree, read as the file grows.
#[derive(Default)]
struct Tree {
    /// How the file begins: one written anew, as pi does to move it to its current format,
    /// begins otherwise and is read again whole.
    head: Vec<u8>,
    /// The end of the last whole line read.
    read: u64,
    ids: HashMap<String, u32>,
    /// Each entry in the file's order: where its line starts, and its parent among them.
    entries: Vec<(u64, Option<u32>)>,
    branched: u64,
    sight: Option<Arc<Sight>>,
}

/// The trees of the files last read, by path.
type Trees = VecDeque<(PathBuf, Arc<Mutex<Tree>>)>;
static TREES: LazyLock<Mutex<Trees>> = LazyLock::new(Default::default);
const HEAD: usize = 128;

impl Tree {
    /// Reads what the file gained, and says what is in sight now.
    fn follow(&mut self, path: &Path) -> io::Result<Arc<Sight>> {
        let mut file = std::fs::File::open(path)?;
        let len = file.metadata()?.len();
        let mut head = vec![0; HEAD.min(len as usize)];
        file.read_exact(&mut head)?;
        if len < self.read || !head.starts_with(&self.head) {
            *self = Tree::default();
        }
        if head.len() > self.head.len() {
            self.head = head;
        }
        if len == self.read
            && let Some(sight) = &self.sight
        {
            return Ok(sight.clone());
        }
        file.seek(SeekFrom::Start(self.read))?;
        let mut lines = io::BufReader::new(file);
        let mut line = Vec::new();
        // Whether another branch was taken since the sight last said: its stretches change.
        let mut turned = self.sight.is_none();
        loop {
            line.clear();
            let read = lines.read_until(b'\n', &mut line)?;
            // A line still being written is read once it is whole.
            if read == 0 || line.last() != Some(&b'\n') {
                break;
            }
            let at = self.read;
            self.read += read as u64;
            let Ok(Line {
                kind,
                id: Some(id),
                parent,
            }) = serde_json::from_slice(&line)
            else {
                continue;
            };
            // The header names the session, and is no entry of its tree.
            if kind.as_deref() == Some("session") {
                continue;
            }
            let index = self.entries.len() as u32;
            // One whose parent is not in the file begins a tree of its own, as pi reads it.
            let parent = parent.and_then(|parent| self.ids.get(&parent).copied());
            if index > 0 && parent != Some(index - 1) {
                self.branched = at;
                turned = true;
            }
            self.ids.insert(id, index);
            self.entries.push((at, parent));
        }
        let stretches = match &self.sight {
            // Only more of the same branch: its last stretch runs on.
            Some(sight) if !turned => {
                let mut stretches = sight.stretches.clone();
                if let Some(last) = stretches.last_mut() {
                    last.1 = self.read;
                }
                stretches
            }
            _ => self.stretches(),
        };
        let sight = Arc::new(Sight {
            stretches,
            branched: self.branched,
            end: self.read,
        });
        self.sight = Some(sight.clone());
        Ok(sight)
    }

    /// The stretches of the file on the way from its last entry to that entry's root.
    fn stretches(&self) -> Vec<(u64, u64)> {
        let Some(mut at) = self.entries.len().checked_sub(1) else {
            return vec![(0, self.read)];
        };
        let mut on = vec![false; self.entries.len()];
        loop {
            on[at] = true;
            match self.entries[at].1 {
                // A parent is always an earlier entry: the way ends.
                Some(parent) => at = parent as usize,
                None => break,
            }
        }
        let mut stretches = Vec::new();
        let mut from = None;
        for (index, (start, _)) in self.entries.iter().enumerate() {
            match (on[index], from) {
                // The header goes with the first entry.
                (true, None) => from = Some(if index == 0 { 0 } else { *start }),
                (false, Some(begun)) => {
                    stretches.push((begun, *start));
                    from = None;
                }
                _ => {}
            }
        }
        // The last entry is on its own way: a stretch is open, and ends where reading did.
        stretches.push((from.unwrap_or(self.read), self.read));
        stretches
    }
}

/// What is in sight in pi's session file at `path`, as it is now.
pub(super) async fn sight(path: &Path) -> io::Result<Arc<Sight>> {
    let path = path.to_owned();
    tokio::task::spawn_blocking(move || {
        let tree = {
            let mut trees = TREES.lock().expect("pi trees");
            let known = trees.iter().position(|(at, _)| *at == path);
            let tree = match known.and_then(|known| trees.remove(known)) {
                Some((_, tree)) => tree,
                None => Arc::default(),
            };
            if trees.len() == 64 {
                trees.pop_front();
            }
            trees.push_back((path.clone(), tree.clone()));
            tree
        };
        tree.lock().expect("pi tree").follow(&path)
    })
    .await
    .map_err(io::Error::other)?
}

impl Sight {
    /// As `read`, of the branch in sight alone: whole records from `after`, about a page of
    /// them, where the next begins, and the end of what is in sight.
    pub(super) async fn forward(
        &self,
        path: &Path,
        after: u64,
    ) -> io::Result<(Vec<Record>, u64, u64)> {
        if after > self.end {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "cursor past the end",
            ));
        }
        let (mut records, mut next, mut read) = (Vec::new(), after, 0);
        for (from, to) in self.stretches.iter().copied() {
            if to <= after {
                continue;
            }
            let start = from.max(after);
            let (rows, stop, _) = read_file(path, start, Some(to)).await?;
            records.extend(rows);
            read += stop - start;
            next = stop;
            // A page is full, or the file is no longer as it was read.
            if stop < to || read >= super::PAGE_BYTES {
                break;
            }
        }
        Ok((records, next, self.end))
    }

    /// As `read_back`, of the branch in sight alone: whole records that end at or before
    /// `before`, about `budget` bytes of them, in order, with where they start (0 once
    /// nothing in sight is before them), where the last one ends, and the end of what is in
    /// sight.
    pub(super) async fn backward(
        &self,
        path: &Path,
        before: u64,
        budget: u64,
    ) -> io::Result<(Vec<Record>, u64, u64, u64)> {
        let before = before.min(self.end);
        let (mut records, mut first, mut stop, mut left) = (Vec::new(), 0, 0, budget.max(1));
        // The stretches that begin before it, the latest first.
        let earlier: Vec<_> = self.stretches.iter().rev().copied().collect();
        let earlier: Vec<_> = earlier.into_iter().filter(|s| s.0 < before).collect();
        for (index, (from, to)) in earlier.iter().copied().enumerate() {
            let upto = to.min(before);
            // One byte more reaches the end of the line before the stretch: its first line
            // is then read as whole.
            let window = left.min(upto - from) + u64::from(from > 0);
            let (mut rows, _, end, _) = back_file(path, upto, window).await?;
            rows.retain(|row| row.at >= from);
            let Some(began) = rows.first().map(|row| row.at) else {
                continue;
            };
            if records.is_empty() {
                stop = end;
            }
            left = left.saturating_sub(upto - began);
            rows.append(&mut records);
            records = rows;
            // More of this stretch is before, or of the ones before it.
            first = if began > from || index + 1 < earlier.len() {
                began
            } else {
                0
            };
            if began > from || left == 0 {
                break;
            }
        }
        Ok((records, first, stop, self.end))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A session file of pi's, written entry by entry: each names its parent.
    struct File {
        dir: tempfile::TempDir,
        text: String,
        at: HashMap<&'static str, u64>,
    }

    impl File {
        fn new() -> Self {
            let file = Self {
                dir: tempfile::tempdir().unwrap(),
                text: format!("{}\n", json!({"type":"session","version":3,"id":"s"})),
                at: HashMap::new(),
            };
            std::fs::write(file.path(), &file.text).unwrap();
            file
        }
        fn path(&self) -> PathBuf {
            self.dir.path().join("session.jsonl")
        }
        /// Appends entries `(id, parent)`: `""` for no parent.
        fn add(&mut self, entries: &[(&'static str, &str)]) {
            for (id, parent) in entries {
                self.at.insert(id, self.text.len() as u64);
                self.text.push_str(&format!(
                    "{}\n",
                    json!({"type":"custom","id":id,
                        "parentId":(!parent.is_empty()).then_some(parent)})
                ));
            }
            std::fs::write(self.path(), &self.text).unwrap();
        }
        fn ids(records: &[Record]) -> Vec<String> {
            records
                .iter()
                .filter(|row| row.record["type"] != "session")
                .map(|row| row.record["id"].as_str().unwrap().to_owned())
                .collect()
        }
        /// The whole branch in sight, read forward from the start.
        async fn forward(&self) -> Vec<String> {
            let sight = sight(&self.path()).await.unwrap();
            let (mut all, mut after) = (Vec::new(), 0);
            loop {
                let (records, next, end) = sight.forward(&self.path(), after).await.unwrap();
                all.extend(Self::ids(&records));
                if next >= end {
                    return all;
                }
                assert!(next > after);
                after = next;
            }
        }
        /// The same, read back from the end a line or two at a time.
        async fn backward(&self) -> Vec<String> {
            let sight = sight(&self.path()).await.unwrap();
            let (mut all, mut before) = (Vec::new(), u64::MAX);
            loop {
                let (records, first, ..) = sight.backward(&self.path(), before, 60).await.unwrap();
                let mut page = Self::ids(&records);
                page.append(&mut all);
                all = page;
                if first == 0 {
                    return all;
                }
                assert!(first < before);
                before = first;
            }
        }
        async fn branched(&self) -> u64 {
            sight(&self.path()).await.unwrap().branched
        }
    }

    #[tokio::test]
    async fn the_branch_pi_stands_on_is_served_forward_and_back_and_an_older_one_again_once_it_returns()
     {
        let mut file = File::new();
        // One input, answered; corrected, and answered again.
        file.add(&[("u1", ""), ("a1", "u1"), ("u2", "a1"), ("a2", "u2")]);
        assert_eq!(file.forward().await, ["u1", "a1", "u2", "a2"]);
        assert_eq!(file.branched().await, 0);
        file.add(&[("edit", "a1"), ("u3", "edit"), ("a3", "u3")]);
        for read in [file.forward().await, file.backward().await] {
            assert_eq!(read, ["u1", "a1", "edit", "u3", "a3"]);
        }
        let corrected = file.branched().await;
        assert_eq!(corrected, file.at["edit"]);
        // Back on the older way, with nothing written there yet but where pi stands.
        file.add(&[("stand", "a2")]);
        for read in [file.forward().await, file.backward().await] {
            assert_eq!(read, ["u1", "a1", "u2", "a2", "stand"]);
        }
        assert_eq!(file.branched().await, file.at["stand"]);
        // What is written next goes on from there, and takes no other branch.
        file.add(&[("u4", "stand"), ("a4", "u4")]);
        for read in [file.forward().await, file.backward().await] {
            assert_eq!(read, ["u1", "a1", "u2", "a2", "stand", "u4", "a4"]);
        }
        assert_eq!(file.branched().await, file.at["stand"]);
        // A branch inside that one, then back to the corrected way and back again.
        file.add(&[("inner", "stand"), ("u5", "inner")]);
        assert_eq!(
            file.backward().await,
            ["u1", "a1", "u2", "a2", "stand", "inner", "u5"]
        );
        file.add(&[("there", "a3")]);
        for read in [file.forward().await, file.backward().await] {
            assert_eq!(read, ["u1", "a1", "edit", "u3", "a3", "there"]);
        }
        file.add(&[("back", "u5")]);
        for read in [file.forward().await, file.backward().await] {
            assert_eq!(
                read,
                ["u1", "a1", "u2", "a2", "stand", "inner", "u5", "back"]
            );
        }
        // The same from the file alone, as after the kernel started again.
        TREES.lock().unwrap().clear();
        assert_eq!(
            file.forward().await,
            ["u1", "a1", "u2", "a2", "stand", "inner", "u5", "back"]
        );
        assert_eq!(file.branched().await, file.at["back"]);
    }

    #[tokio::test]
    async fn a_first_input_corrected_begins_another_tree_and_a_file_written_anew_is_read_again() {
        let mut file = File::new();
        file.add(&[("u1", ""), ("a1", "u1"), ("again", ""), ("u2", "again")]);
        for read in [file.forward().await, file.backward().await] {
            assert_eq!(read, ["again", "u2"]);
        }
        // An entry whose parent the file does not hold begins a tree too.
        file.add(&[("lost", "nowhere")]);
        assert_eq!(file.backward().await, ["lost"]);
        // Reading from where a reader stood serves only what is in sight after it.
        let sight = sight(&file.path()).await.unwrap();
        let (records, next, end) = sight.forward(&file.path(), file.at["a1"]).await.unwrap();
        assert_eq!(File::ids(&records), ["lost"]);
        assert_eq!(next, end);
        assert!(sight.forward(&file.path(), end + 1).await.is_err());
        // Written anew and shorter, nothing of the old tree is kept.
        let mut anew = File::new();
        anew.add(&[("x", "")]);
        std::fs::write(file.path(), &anew.text).unwrap();
        assert_eq!(file.forward().await, ["x"]);
    }

    #[tokio::test]
    async fn a_reader_is_told_when_the_branch_changed_and_a_return_to_an_older_one_is_no_new_work()
    {
        use crate::native_events::Event;
        use crate::native_output::{EventQuery, events_of, read_tail};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.jsonl");
        let mut text = format!("{}\n", json!({"type":"session","version":3,"id":"s"}));
        let mut minute = 0;
        // Appends an entry, and says where its line starts.
        let mut add = |id: &str, parent: &str, body: serde_json::Value| {
            minute += 1;
            let mut entry = body;
            entry["id"] = json!(id);
            entry["parentId"] = json!((!parent.is_empty()).then_some(parent));
            entry["timestamp"] = json!(format!("2026-12-29T10:{minute:02}:00.000Z"));
            let at = text.len() as u64;
            text.push_str(&format!("{entry}\n"));
            std::fs::write(&path, &text).unwrap();
            at
        };
        let asked =
            |words: &str| json!({"type":"message","message":{"role":"user","content":words}});
        let said = |words: &str| {
            json!({"type":"message","message":{"role":"assistant","stopReason":"stop",
                "content":[{"type":"text","text":words}]}})
        };
        let stands = || json!({"type":"custom","customType":"zerolux-leaf","data":{}});
        // What the session said, as its reader is given it from the start and from the end.
        let shown = |branched: u64| {
            let path = path.clone();
            async move {
                let mut both = Vec::new();
                for query in [
                    EventQuery {
                        after: Some(0),
                        ..Default::default()
                    },
                    EventQuery {
                        before: Some(u64::MAX),
                        ..Default::default()
                    },
                ] {
                    let page = events_of("s", "pi", Some(path.clone()), query)
                        .await
                        .unwrap();
                    assert_eq!(page.branched, Some(branched));
                    both.push(
                        page.events
                            .into_iter()
                            .filter_map(|item| match item.event {
                                Event::Text { text } => Some(text),
                                _ => None,
                            })
                            .collect::<Vec<_>>(),
                    );
                }
                assert_eq!(both[0], both[1]);
                both.remove(0)
            }
        };
        add("u0", "", asked("begin"));
        add("a0", "u0", said("zero"));
        let first = add("u1", "a0", asked("the first way"));
        add("a1", "u1", said("one"));
        assert_eq!(shown(0).await, ["zero", "one"]);
        // Its input corrected: the first way is left for the second.
        let edited = add(
            "edit",
            "a0",
            json!({"type":"custom","customType":"zerolux-input-edited","data":{"at":first}}),
        );
        add("u2", "edit", asked("the second way"));
        add("a2", "u2", said("two"));
        assert_eq!(shown(edited).await, ["zero", "two"]);
        let ending = read_tail(&path, "pi").await;
        assert_eq!(ending.summary.as_deref(), Some("two"));
        // Back on the first way: it is in sight again, and nothing of the session is new work.
        let returned = add("stand", "a1", stands());
        assert_eq!(shown(returned).await, ["zero", "one"]);
        assert_eq!(read_tail(&path, "pi").await, ending);
        // What is said next goes on from there.
        add("u3", "stand", asked("on from the first"));
        add("a3", "u3", said("three"));
        assert_eq!(shown(returned).await, ["zero", "one", "three"]);
        let ending = read_tail(&path, "pi").await;
        assert_eq!(ending.summary.as_deref(), Some("three"));
        assert_eq!(ending.last_turn.as_deref(), Some("completed"));
    }

    #[tokio::test]
    async fn a_line_still_being_written_is_not_in_sight_until_it_is_whole() {
        let mut file = File::new();
        file.add(&[("u1", ""), ("a1", "u1")]);
        let whole = file.text.len() as u64;
        std::fs::write(
            file.path(),
            format!("{}{{\"type\":\"custom\",\"id\":\"half", file.text),
        )
        .unwrap();
        let sight = sight(&file.path()).await.unwrap();
        let (records, next, end) = sight.forward(&file.path(), 0).await.unwrap();
        assert_eq!(File::ids(&records), ["u1", "a1"]);
        assert_eq!((next, end), (whole, whole));
        let (records, _, stop, _) = sight
            .backward(&file.path(), u64::MAX, 1 << 20)
            .await
            .unwrap();
        assert_eq!(File::ids(&records), ["u1", "a1"]);
        assert_eq!(stop, whole);
    }
}
