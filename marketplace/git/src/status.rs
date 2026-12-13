use std::collections::HashMap;

use super::{Beside, Value, json};

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Status {
    pub repo: bool,
    pub unborn: bool,
    /// Whether there is a remote to publish to, fetch and pull from.
    pub remote: bool,
    pub operation: Option<&'static str>,
    pub head: Option<String>,
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    /// With commits on both sides, how a pull joins them: `merge`, `rebase`, or none when only
    /// a fast-forward is allowed.
    pub reconcile: Option<&'static str>,
    pub changes: Vec<Change>,
    pub discarded: Vec<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub path: String,
    pub from: Option<String>,
    pub staged: String,
    pub unstaged: String,
    pub conflict: bool,
    pub binary: bool,
    pub added: Option<u64>,
    pub removed: Option<u64>,
}

impl Status {
    pub(super) fn json(&self) -> Value {
        json!({
            "repo": self.repo, "unborn": self.unborn, "remote": self.remote,
            "operation": self.operation,
            "head": self.head, "branch": self.branch, "upstream": self.upstream,
            "ahead": self.ahead, "behind": self.behind, "reconcile": self.reconcile,
            "discarded": self.discarded,
            "changes": self.changes.iter().map(|change| json!({
                "path": change.path, "from": change.from,
                "staged": change.staged, "unstaged": change.unstaged,
                "conflict": change.conflict, "binary": change.binary,
                "added": change.added, "removed": change.removed,
            })).collect::<Vec<_>>(),
        })
    }
}

/// A successful porcelain v2 query. Rename origins occupy the following NUL field.
pub fn parse_status(out: &str) -> Status {
    let mut status = Status {
        repo: true,
        ..Status::default()
    };
    let mut deleted = HashMap::<&str, usize>::new();
    let mut fields = out.split_terminator('\0');
    while let Some(field) = fields.next() {
        let Some((kind, rest)) = field.split_once(' ') else {
            continue;
        };
        if kind == "#" {
            match rest.split_once(' ') {
                Some(("branch.oid", "(initial)")) => status.unborn = true,
                Some(("branch.oid", oid)) => status.head = Some(oid.into()),
                Some(("branch.head", name)) if name != "(detached)" => {
                    status.branch = Some(name.into())
                }
                Some(("branch.upstream", name)) => status.upstream = Some(name.into()),
                Some(("branch.ab", counts)) => {
                    if let Some((ahead, behind)) = counts.split_once(' ') {
                        status.ahead = ahead.strip_prefix('+').and_then(|n| n.parse().ok());
                        status.behind = behind.strip_prefix('-').and_then(|n| n.parse().ok());
                    }
                }
                _ => {}
            }
            continue;
        }
        let (letters, path) = match kind {
            "?" => (".?", rest),
            "1" | "2" | "u" => {
                let skip = match kind {
                    "1" => 7,
                    "2" => 8,
                    _ => 9,
                };
                let mut columns = rest.splitn(skip + 1, ' ');
                let Some(xy) = columns.next() else { continue };
                let Some(path) = columns.nth(skip - 1) else {
                    continue;
                };
                (xy, path)
            }
            _ => continue,
        };
        // A staged deletion recreated on disk has separate tracked and untracked records.
        if kind == "?"
            && let Some(i) = deleted.remove(path)
        {
            status.changes[i].unstaged = "?".into();
            continue;
        }
        if letters == "D." {
            deleted.insert(path, status.changes.len());
        }
        let mut letters = letters.chars();
        status.changes.push(Change {
            path: path.into(),
            from: if kind == "2" {
                fields.next().map(String::from)
            } else {
                None
            },
            staged: letters.next().unwrap_or('.').to_string(),
            unstaged: letters.next().unwrap_or('.').to_string(),
            conflict: kind == "u",
            binary: false,
            added: None,
            removed: None,
        });
    }
    status
}

type LineCounts = Option<(u64, u64)>;

/// Numstat with -z gives both names of a rename, without quoting or splitting the path.
pub(super) fn numstat(out: &str) -> Result<HashMap<&str, LineCounts>, String> {
    let mut stats = HashMap::new();
    let mut fields = out.split_terminator('\0');
    while let Some(field) = fields.next() {
        let mut columns = field.splitn(3, '\t');
        let (Some(added), Some(removed), Some(mut path)) =
            (columns.next(), columns.next(), columns.next())
        else {
            return Err("Invalid Git numstat".into());
        };
        if path.is_empty() {
            fields.next().ok_or("Missing rename origin")?;
            path = fields.next().ok_or("Missing rename destination")?;
        }
        let counts = if added == "-" && removed == "-" {
            None
        } else {
            Some((
                added.parse().map_err(|_| "Invalid added count")?,
                removed.parse().map_err(|_| "Invalid removed count")?,
            ))
        };
        stats.insert(path, counts);
    }
    Ok(stats)
}

impl Beside<'_> {
    pub(super) fn porcelain(&self) -> Result<Status, String> {
        if self.root.is_none() {
            return Ok(Status::default());
        }
        let out = self.git(
            &[
                "status",
                "--porcelain=v2",
                "--branch",
                "--ahead-behind",
                "--untracked-files=all",
                "--renames",
                "--ignore-submodules=none",
                "-z",
            ],
            false,
        )?;
        Ok(parse_status(&out))
    }

    pub(super) fn count(&self) -> Result<usize, String> {
        Ok(self.porcelain()?.changes.len())
    }

    /// The session can be on another computer. Query the per-worktree sequencer there,
    /// including an interactive rebase stopped at 'break' with no REBASE_HEAD.
    pub(super) fn operation(&self) -> Result<Option<&'static str>, String> {
        let git_dir = self.git(&["rev-parse", "--absolute-git-dir"], false)?;
        let state = self.run(
            "git",
            &[
                "-C",
                git_dir.strip_suffix('\n').unwrap_or(&git_dir),
                "grep",
                "--no-index",
                "--no-color",
                "--no-line-number",
                "--no-column",
                "--no-heading",
                "-H",
                "-m1",
                "-o",
                "-e",
                "^[^ ]*",
                "--",
                "rebase-merge/head-name",
                "rebase-apply/head-name",
                "sequencer/todo",
            ],
            false,
            60,
        )?;
        if state.code != Some(1) && !state.ok {
            return Err(state.error());
        }
        for line in state.stdout.lines() {
            if line.starts_with("rebase-") {
                return Ok(Some("rebase"));
            }
            match line.strip_prefix("sequencer/todo:") {
                Some("pick") => return Ok(Some("cherry-pick")),
                Some("revert") => return Ok(Some("revert")),
                _ => {}
            }
        }
        // Git resolves these in both file-backed and reftable repositories.
        let heads = self.git_input(
            &["cat-file", "--batch-check=%(objecttype)"],
            false,
            Some("MERGE_HEAD\nCHERRY_PICK_HEAD\nREVERT_HEAD\n"),
        )?;
        Ok(heads
            .lines()
            .zip(["merge", "cherry-pick", "revert"])
            .find_map(|(kind, op)| (kind == "commit").then_some(op)))
    }

    pub(super) fn status(&self) -> Result<Status, String> {
        let mut status = self.porcelain()?;
        if !status.repo {
            return Ok(status);
        }
        status.operation = self.operation()?;
        status.discarded = self.discarded()?;
        status.remote = !self.git(&["remote"], false)?.is_empty();
        if status.branch.is_some() && status.ahead > Some(0) && status.behind > Some(0) {
            status.reconcile = self.reconcile()?.0;
        }
        if status.changes.is_empty() {
            return Ok(status);
        }

        let args = [
            "diff",
            "--no-relative",
            "--no-ext-diff",
            "--no-textconv",
            "--find-renames",
            "--numstat",
            "-z",
        ];
        let work = self.git(&args, false)?;
        let index = self.git(&[&args[..], &["--cached"]].concat(), false)?;
        let work = numstat(&work)?;
        let index = numstat(&index)?;
        for change in &mut status.changes {
            let path = change.path.as_str();
            let on_disk = if change.unstaged == "?" {
                // An embedded repository is reported as a directory, not as file contents.
                if path.ends_with('/') {
                    continue;
                }
                let new_file = self.git(
                    &[&args[..], &["--no-index", "--", "/dev/null", path]].concat(),
                    false,
                )?;
                let stats = numstat(&new_file)?;
                *stats.get(path).ok_or("The untracked file changed")?
            } else {
                work.get(path).copied().unwrap_or(Some((0, 0)))
            };
            let staged = index.get(path).copied().unwrap_or(Some((0, 0)));
            let counts = on_disk.zip(staged).map(|((a, r), (x, y))| (a + x, r + y));
            change.binary = counts.is_none();
            if !change.conflict
                && let Some((added, removed)) = counts
            {
                change.added = Some(added);
                change.removed = Some(removed);
            }
        }
        Ok(status)
    }

    pub(super) fn diff(&self, path: Option<&str>, staged: bool) -> Result<String, String> {
        let mut args = vec![
            "diff",
            "--no-color",
            "--no-relative",
            "--no-ext-diff",
            "--no-textconv",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--full-index",
            "--find-renames",
            "-U3",
        ];
        if staged {
            args.push("--cached");
        }
        let Some(path) = path else {
            return self.git(&args, false);
        };
        let path = self.path(path)?;
        let status = self.porcelain()?;
        let change = status.changes.iter().find(|c| c.path == path);
        if !staged && change.is_some_and(|c| c.unstaged == "?" && !c.path.ends_with('/')) {
            args.extend(["--no-index", "--", "/dev/null", path]);
        } else {
            args.push("--");
            if let Some(c) = change
                && matches!(if staged { &*c.staged } else { &*c.unstaged }, "R" | "C")
                && let Some(from) = c.from.as_deref()
            {
                args.push(from);
            }
            args.push(path);
        }
        self.git(&args, false)
    }

    fn change_index(&self, command: &[&str], paths: &[&str], undo: bool) -> Result<(), String> {
        let status = self.porcelain()?;
        let mut named = paths.to_vec();
        for c in &status.changes {
            let side = if undo { &c.staged } else { &c.unstaged };
            if side == "R"
                && paths.contains(&c.path.as_str())
                && let Some(from) = &c.from
            {
                named.push(from);
            }
        }
        // The paths go in on its input, however many: a program's arguments hold only so many.
        let mut args = command.to_vec();
        args.extend(["--pathspec-from-file=-", "--pathspec-file-nul"]);
        let input: String = named.iter().map(|path| format!("{path}\0")).collect();
        self.git_input(&args, true, Some(&input))?;
        Ok(())
    }

    pub(super) fn stage(&self, paths: &[&str]) -> Result<(), String> {
        self.change_index(&["add"], paths, false)
    }

    pub(super) fn unstage(&self, paths: &[&str]) -> Result<(), String> {
        // With paths, reset updates only the index and also works on an unborn branch.
        self.change_index(&["reset", "-q"], paths, true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{PATTERN_NAME, Repo, TABBED_NAME};
    use std::fs;

    fn change<'a>(status: &'a Value, path: &str) -> &'a Value {
        status["changes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["path"] == path)
            .unwrap()
    }

    #[test]
    fn unborn_status_and_unstage_preserve_file_contents_and_both_side_counts() {
        let repo = Repo::new();
        let name = PATTERN_NAME;
        fs::write(repo.dir.join(name), "one\ntwo\n").unwrap();
        fs::write(repo.dir.join("test1a.md"), "plain\n").unwrap();
        let new = repo.action("status", json!({})).unwrap();
        assert_eq!(new["unborn"], true);
        assert_eq!(new["remote"], false);
        repo.git(&["remote", "add", "elsewhere", "../elsewhere.git"]);
        assert_eq!(repo.action("status", json!({})).unwrap()["remote"], true);
        assert!(new["head"].is_null() && new["ahead"].is_null() && new["behind"].is_null());
        let file = change(&new, name);
        assert_eq!(file["conflict"], false);
        assert_eq!(file["unstaged"], "?");
        assert_eq!(file["added"], 2);
        repo.action("stage", json!({"paths":[name]})).unwrap();
        assert_eq!(repo.git(&["ls-files"]), format!("{name}\n"));
        fs::write(repo.dir.join(name), "one\nthree\n").unwrap();
        let status = repo.action("status", json!({})).unwrap();
        let file = change(&status, name);
        assert_eq!((&file["added"], &file["removed"]), (&json!(3), &json!(1)));
        assert_eq!(repo.action("count", json!({})).unwrap()["count"], 2);
        repo.action("unstage", json!({"paths":[name]})).unwrap();
        assert!(repo.git(&["ls-files"]).is_empty());
        assert_eq!(
            fs::read_to_string(repo.dir.join(name)).unwrap(),
            "one\nthree\n"
        );
    }

    #[test]
    fn as_many_files_as_chosen_are_staged() {
        let repo = Repo::new();
        let folder = "f".repeat(70);
        fs::create_dir(repo.dir.join(&folder)).unwrap();
        // More than a program's arguments hold: about 1.3 MB of paths.
        let names: Vec<String> = (0..8000)
            .map(|n| format!("{folder}/{n:05}-{}", "n".repeat(80)))
            .collect();
        for name in &names {
            fs::write(repo.dir.join(name), "x\n").unwrap();
        }
        repo.action("stage", json!({"paths": names})).unwrap();
        assert_eq!(repo.git(&["ls-files"]).lines().count(), 8000);
    }

    #[test]
    fn a_recreated_staged_deletion_counts_once_with_both_sides() {
        let repo = Repo::new();
        fs::write(repo.dir.join("x"), "old\n").unwrap();
        repo.git(&["add", "x"]);
        repo.git(&["commit", "-qm", "root"]);
        repo.git(&["rm", "x"]);
        fs::write(repo.dir.join("x"), "new\nlines\n").unwrap();
        let status = repo.action("status", json!({})).unwrap();
        assert_eq!(repo.action("count", json!({})).unwrap()["count"], 1);
        let file = change(&status, "x");
        assert_eq!(
            (&file["staged"], &file["unstaged"]),
            (&json!("D"), &json!("?"))
        );
        assert_eq!((&file["added"], &file["removed"]), (&json!(2), &json!(1)));
    }

    #[test]
    fn rename_diff_and_unstage_include_both_names_from_a_subdirectory() {
        let repo = Repo::new();
        fs::write(repo.dir.join("old name"), "contents\n").unwrap();
        repo.git(&["add", "old name"]);
        repo.git(&["commit", "-qm", "root"]);
        let sub = repo.dir.join("folder");
        fs::create_dir(&sub).unwrap();
        let to = &format!("folder/{TABBED_NAME}");
        repo.git(&["mv", "old name", to]);
        let status = repo.action_at(&sub, "status", json!({})).unwrap();
        let file = change(&status, to);
        assert_eq!(file["from"], "old name");
        assert_eq!((&file["added"], &file["removed"]), (&json!(0), &json!(0)));
        let patch = repo
            .action_at(&sub, "diff", json!({"path":to,"staged":true}))
            .unwrap();
        assert!(
            patch["diff"]
                .as_str()
                .unwrap()
                .contains("\nrename from old name\n")
        );
        repo.action_at(&sub, "unstage", json!({"paths":[to]}))
            .unwrap();
        assert!(repo.git(&["diff", "--cached", "--name-only"]).is_empty());
        assert_eq!(fs::read(sub.join(TABBED_NAME)).unwrap(), b"contents\n");
        repo.git(&["switch", "--detach", "-q"]);
        let detached = repo.action("status", json!({})).unwrap();
        assert!(detached["branch"].is_null());
        assert_eq!(detached["unborn"], false);
        assert_eq!(
            detached["head"],
            repo.git(&["rev-parse", "HEAD"]).trim_end()
        );
    }

    #[test]
    fn binary_counts_for_untracked_staged_and_modified_files() {
        let repo = Repo::new();
        fs::write(repo.dir.join("binary"), [0, 0xff]).unwrap();
        for step in 0..3 {
            if step == 1 {
                repo.git(&["add", "binary"]);
            }
            if step == 2 {
                repo.git(&["commit", "-qm", "root"]);
                fs::write(repo.dir.join("binary"), [0, 5]).unwrap();
            }
            let status = repo.action("status", json!({})).unwrap();
            let file = change(&status, "binary");
            assert_eq!(file["binary"], true);
            assert!(file["added"].is_null() && file["removed"].is_null());
        }
    }

    #[test]
    fn all_unmerged_record_types_are_conflicts() {
        let repo = Repo::new();
        fs::write(repo.dir.join("moved"), "moving\n").unwrap();
        fs::write(repo.dir.join("edited"), "start\n").unwrap();
        repo.git(&["add", "."]);
        repo.git(&["commit", "-qm", "root"]);
        repo.git(&["branch", "other"]);
        for (branch, moved) in [("main", "left"), ("other", "right")] {
            repo.git(&["switch", "-q", branch]);
            repo.git(&["mv", "moved", moved]);
            fs::write(repo.dir.join("new"), branch).unwrap();
            fs::write(repo.dir.join("edited"), branch).unwrap();
            repo.git(&["add", "."]);
            repo.git(&["commit", "-qm", branch]);
        }
        assert!(repo.try_git(&["merge", "main"]).is_err());
        let status = repo.action("status", json!({})).unwrap();
        assert_eq!(status["operation"], "merge");
        for (path, xy) in [("new", "A"), ("moved", "D"), ("edited", "U")] {
            let file = change(&status, path);
            assert_eq!(file["conflict"], true);
            assert_eq!(file["staged"], xy);
            assert_eq!(file["unstaged"], xy);
            assert!(file["added"].is_null() && file["removed"].is_null());
        }
    }
}
