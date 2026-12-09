use super::*;
use std::time::{SystemTime, UNIX_EPOCH};

// refs/worktree is private to the checked-out worktree, including in a linked worktree.
const DISCARDED: &str = "refs/worktree/zerolux/discarded/";

// A diff may represent a type change with a delete and an add. Lines of file content
// always have a unified-diff prefix and cannot provide mode metadata.
fn file_modes(patch: &str) -> impl Iterator<Item = &str> {
    patch.lines().filter_map(|line| {
        if let Some(index) = line.strip_prefix("index ") {
            return index.split_once(' ').map(|(_, mode)| mode);
        }
        [
            "old mode ",
            "new mode ",
            "new file mode ",
            "deleted file mode ",
        ]
        .iter()
        .find_map(|prefix| line.strip_prefix(prefix))
    })
}

impl Beside<'_> {
    pub(super) fn discarded(&self) -> Result<Vec<Value>, String> {
        let listing = self.git(
            &[
                "for-each-ref",
                "--sort=-taggerdate",
                "--format=%(objectname)%09%(taggerdate:unix)%09%(contents:subject)",
                DISCARDED,
            ],
            false,
        )?;
        listing
            .lines()
            .map(|line| {
                let mut fields = line.splitn(3, '\t');
                let id = fields.next().ok_or("Missing discarded change")?;
                let at: u64 = fields
                    .next()
                    .and_then(|v| v.parse().ok())
                    .ok_or("Invalid discard time")?;
                let paths: Vec<String> = serde_json::from_str(fields.next().unwrap_or_default())
                    .map_err(|e| e.to_string())?;
                Ok(json!({"id":id,"at":at,"paths":paths}))
            })
            .collect()
    }

    pub(super) fn discard(&self, names: &[&str]) -> Result<Value, String> {
        let status = self.porcelain()?;
        let mut patches = vec![];
        for name in names {
            let path = self.path(name)?;
            let change = status
                .changes
                .iter()
                .find(|c| c.path == path && c.unstaged != ".")
                .ok_or("Select a changed file")?;
            if path.ends_with('/') || path.contains(char::REPLACEMENT_CHARACTER) {
                return Err("Select a single file with an unambiguous path".into());
            }
            if change.conflict {
                return Err("Resolve the conflict before discarding this file".into());
            }
            let mut args = vec![
                "diff",
                "--binary",
                "--full-index",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--no-relative",
                "--no-renames",
                "--src-prefix=a/",
                "--dst-prefix=b/",
            ];
            if change.unstaged == "?" {
                args.extend(["--no-index", "--", "/dev/null", path]);
            } else {
                args.extend(["--", path]);
            }
            let mut patch = self.git(&args, false)?;
            if patch.contains(char::REPLACEMENT_CHARACTER) {
                // A file can contain non-UTF-8 text with no NUL. Ask Git to encode its bytes
                // as a binary patch before passing it through sessions.run's text transport.
                let attr =
                    self.git_input(&["hash-object", "-w", "--stdin"], true, Some("* -diff\n"))?;
                let entry = format!("100644 blob {}\t.gitattributes\n", attr.trim());
                let tree = self.git_input(&["mktree"], true, Some(&entry))?;
                let source = format!("--attr-source={}", tree.trim());
                args.insert(0, &source);
                let result = self.run("git", &args, false, 60)?;
                if !(result.ok || (change.unstaged == "?" && result.code == Some(1))) {
                    return Err(result.error());
                }
                patch = result.stdout;
                if patch.contains(char::REPLACEMENT_CHARACTER) {
                    return Err("The file could not be read losslessly".into());
                }
            }
            if patch.is_empty() || file_modes(&patch).any(|mode| mode == "160000") {
                return Err("Select a changed file".into());
            }
            patches.push(patch);
        }
        self.save_and_discard(names, &patches)
    }

    pub(super) fn save_discard_hunk(&self, path: &str, patch: &str) -> Result<Value, String> {
        self.save_and_discard(&[self.path(path)?], &[patch.to_owned()])
    }

    /// Check that a clean/smudge conversion would reproduce the exact bytes being removed.
    fn check_round_trip(&self, path: &str, patch: &str) -> Result<(), String> {
        let last = patch
            .rsplit_once("\ndiff --git ")
            .map_or(patch, |(_, last)| last);
        if last.lines().any(|l| l.starts_with("deleted file mode "))
            || file_modes(last).last() == Some("120000")
        {
            return Ok(());
        }
        let attrs = self.git(
            &[
                "check-attr",
                "-z",
                "text",
                "crlf",
                "eol",
                "filter",
                "ident",
                "working-tree-encoding",
                "--",
                path,
            ],
            false,
        )?;
        let conversion = attrs
            .split_terminator('\0')
            .skip(2)
            .step_by(3)
            .any(|v| v != "unspecified" && v != "unset");
        if !conversion
            && self
                .git(
                    &["config", "--default", "false", "--get", "core.autocrlf"],
                    false,
                )?
                .trim()
                == "false"
        {
            return Ok(());
        }
        let original = self.git(&["hash-object", "--no-filters", "--", path], false)?;
        let blob = self.git(&["hash-object", "-w", "--", path], true)?;
        let smudged = self.git(
            &[
                "cat-file",
                "--filters",
                &format!("--path={path}"),
                blob.trim(),
            ],
            false,
        )?;
        let restored = self.git_input(&["hash-object", "--stdin"], false, Some(&smudged))?;
        if restored != original {
            return Err(format!("Git cannot restore the original bytes of {path}"));
        }
        Ok(())
    }

    fn save_and_discard(&self, paths: &[&str], patches: &[String]) -> Result<Value, String> {
        let combined = patches.concat();
        for (path, patch) in paths.iter().zip(patches) {
            self.check_round_trip(path, patch)?;
        }
        self.git_input(
            &["apply", "--reverse", "--check", "--whitespace=nowarn", "-"],
            false,
            Some(&combined),
        )?;
        // Publish the recovery before touching any path. An interrupted apply or undo leaves
        // the complete group reachable, independent of the index, branch and stash stack.
        let stored = serde_json::to_string(patches).map_err(|e| e.to_string())?;
        let blob = self.git_input(&["hash-object", "-w", "--stdin"], true, Some(&stored))?;
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?;
        let names = serde_json::to_string(paths).map_err(|e| e.to_string())?;
        let tag = format!(
            "object {}\ntype blob\ntag discard-{}\ntagger ZeroLux <git@zerolux.invalid> {} +0000\n\n{names}\n",
            blob.trim(),
            at.as_nanos(),
            at.as_secs()
        );
        let id = self.git_input(&["mktag"], true, Some(&tag))?;
        let id = id.trim();
        self.git(&["update-ref", &format!("{DISCARDED}{id}"), id, ""], true)?;
        self.apply_hunk(&combined, false, true)?;
        Ok(json!({"id":id,"paths":paths,"at":at.as_secs()}))
    }

    pub(super) fn undo_discard(&self, id: &str) -> Result<(), String> {
        if !matches!(id.len(), 40 | 64) || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Select a discarded change".into());
        }
        let reference = format!("{DISCARDED}{id}");
        let stored = self.git(&["cat-file", "blob", &format!("{reference}^{{}}")], false)?;
        let patches: Vec<String> = serde_json::from_str(&stored).map_err(|e| e.to_string())?;
        let mut pending = String::new();
        for patch in patches {
            if let Err(error) = self.git_input(
                &["apply", "--check", "--whitespace=nowarn", "-"],
                false,
                Some(&patch),
            ) {
                // A process may have stopped halfway through writing a group. Files already
                // at their original state need no action. A conflicting edit keeps the recovery.
                self.git_input(
                    &["apply", "--check", "--reverse", "--whitespace=nowarn", "-"],
                    false,
                    Some(&patch),
                )
                .map_err(|_| error)?;
            } else {
                pending.push_str(&patch);
            }
        }
        if !pending.is_empty() {
            self.apply_hunk(&pending, false, false)?;
        }
        self.git(&["update-ref", "-d", &reference, id], true)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::Repo;
    use std::fs;

    #[test]
    fn discarded_groups_survive_reopening_and_restore_bytes_and_index() {
        let repo = Repo::new();
        let write = |path: &str, data: &[u8]| fs::write(repo.dir.join(path), data).unwrap();
        write("mixed", b"first\n");
        write("removed", b"revive this\0\xff");
        repo.git(&["add", "."]);
        repo.git(&["commit", "-qm", "base"]);
        write("mixed", b"staged\r\n");
        repo.git(&["add", "mixed"]);
        let tree = repo.git(&["write-tree"]);
        write("mixed", b"staged\r\nwork mode 160000\r\n");
        write("new [a]\nfile", b"\0\xff\xfe\n");
        write("non-utf8", b"text\xff\n");
        write("empty", b"");
        fs::remove_file(repo.dir.join("removed")).unwrap();
        let paths = ["mixed", "new [a]\nfile", "removed", "non-utf8", "empty"];
        let action = repo.action("discard", json!({"paths":paths})).unwrap();
        let discarded = &action["discarded"];
        assert_eq!(discarded["paths"], json!(paths));
        assert!(discarded["at"].is_u64());
        assert_eq!(
            repo.action("status", json!({})).unwrap()["discarded"],
            json!([discarded])
        );
        assert_eq!(fs::read(repo.dir.join("mixed")).unwrap(), b"staged\r\n");
        assert_eq!(
            fs::read(repo.dir.join("removed")).unwrap(),
            b"revive this\0\xff"
        );
        for name in ["new [a]\nfile", "non-utf8", "empty"] {
            assert!(!repo.dir.join(name).exists());
        }
        // A conflict on the very last path leaves the entire group and the backup intact.
        write("empty", b"somebody's work");
        let undo = json!({"id":discarded["id"]});
        assert!(repo.action("undo_discard", undo.clone()).is_err());
        assert_eq!(fs::read(repo.dir.join("mixed")).unwrap(), b"staged\r\n");
        assert_eq!(
            fs::read(repo.dir.join("empty")).unwrap(),
            b"somebody's work"
        );
        assert_eq!(
            repo.action("status", json!({})).unwrap()["discarded"],
            json!([discarded])
        );
        fs::remove_file(repo.dir.join("empty")).unwrap();
        // Simulate interruption after restoring one member of the group.
        write("non-utf8", b"text\xff\n");
        repo.action("undo_discard", undo.clone()).unwrap();
        assert_eq!(
            repo.action("status", json!({})).unwrap()["discarded"],
            json!([])
        );
        assert_eq!(
            fs::read(repo.dir.join("mixed")).unwrap(),
            b"staged\r\nwork mode 160000\r\n"
        );
        assert_eq!(
            fs::read(repo.dir.join("new [a]\nfile")).unwrap(),
            b"\0\xff\xfe\n"
        );
        assert_eq!(fs::read(repo.dir.join("non-utf8")).unwrap(), b"text\xff\n");
        assert!(fs::read(repo.dir.join("empty")).unwrap().is_empty());
        assert!(!repo.dir.join("removed").exists());
        assert_eq!(repo.git(&["write-tree"]), tree);
        assert!(repo.action("undo_discard", undo).is_err());
    }

    #[test]
    fn hunk_undo_preserves_other_changes_and_discard_checks_git_conversions() {
        let repo = Repo::new();
        let path = "source";
        fs::write(repo.dir.join(".gitattributes"), b"source text eol=crlf\n").unwrap();
        let base: String = (0..35).map(|i| format!("line {i}\r\n")).collect();
        fs::write(repo.dir.join(path), &base).unwrap();
        repo.git(&["add", "."]);
        let changed = base
            .replace("line 4\r\n", "four\r\n")
            .replace("line 30\r\n", "thirty\r\n");
        fs::write(repo.dir.join(path), &changed).unwrap();
        let diff = repo.action("diff", json!({"path":path})).unwrap();
        let header = diff["diff"]
            .as_str()
            .unwrap()
            .lines()
            .find(|line| line.starts_with("@@ "))
            .unwrap();
        let result = repo
            .action(
                "discard_hunk",
                json!({"path":path,"hunk":0,"header":header}),
            )
            .unwrap();
        let retained = base.replace("line 30\r\n", "thirty\r\n");
        assert_eq!(fs::read_to_string(repo.dir.join(path)).unwrap(), retained);
        let another = retained.replace("thirty\r\n", "more work\r\n");
        fs::write(repo.dir.join(path), &another).unwrap();
        repo.action("undo_discard", json!({"id":result["discarded"]["id"]}))
            .unwrap();
        assert_eq!(
            fs::read_to_string(repo.dir.join(path)).unwrap(),
            another.replace("line 4\r\n", "four\r\n")
        );
        let lossy = base.replace("line 4\r\n", "four 120000\n");
        fs::write(repo.dir.join(path), &lossy).unwrap();
        assert!(repo.action("discard", json!({"paths":[path]})).is_err());
        assert_eq!(fs::read_to_string(repo.dir.join(path)).unwrap(), lossy);
        assert_eq!(
            repo.action("status", json!({})).unwrap()["discarded"],
            json!([])
        );
    }

    #[cfg(unix)]
    #[test]
    fn discarding_restores_file_mode_and_symlink_without_following_it() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let repo = Repo::new();
        fs::write(repo.dir.join("tool"), b"code").unwrap();
        symlink("old-target", repo.dir.join("link")).unwrap();
        repo.git(&["add", "."]);
        repo.git(&["commit", "-qm", "base"]);
        fs::set_permissions(repo.dir.join("tool"), fs::Permissions::from_mode(0o755)).unwrap();
        fs::remove_file(repo.dir.join("link")).unwrap();
        symlink("new-target", repo.dir.join("link")).unwrap();
        let group = repo
            .action("discard", json!({"paths":["tool","link"]}))
            .unwrap();
        assert_eq!(
            fs::metadata(repo.dir.join("tool"))
                .unwrap()
                .permissions()
                .mode()
                & 0o111,
            0
        );
        assert_eq!(
            fs::read_link(repo.dir.join("link")).unwrap().to_str(),
            Some("old-target")
        );
        // A previous undo may already have restored the mode when it was interrupted.
        fs::set_permissions(repo.dir.join("tool"), fs::Permissions::from_mode(0o755)).unwrap();
        repo.action("undo_discard", json!({"id":group["discarded"]["id"]}))
            .unwrap();
        assert_ne!(
            fs::metadata(repo.dir.join("tool"))
                .unwrap()
                .permissions()
                .mode()
                & 0o111,
            0
        );
        assert_eq!(
            fs::read_link(repo.dir.join("link")).unwrap().to_str(),
            Some("new-target")
        );
    }
}
