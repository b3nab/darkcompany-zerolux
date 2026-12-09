use super::Beside;

impl Beside<'_> {
    pub(super) fn resolve(&self, path: &str, side: &str) -> Result<(), String> {
        let path = self.path(path)?;
        let (stage, checkout) = match side {
            "ours" => ("2", "--ours"),
            "theirs" => ("3", "--theirs"),
            _ => return Err("Choose a side of the conflict".into()),
        };
        let unmerged = self.git(&["ls-files", "--unmerged", "-z", "--", path], false)?;
        let mut stages = unmerged
            .split_terminator('\0')
            .filter_map(|row| {
                let (entry, name) = row.split_once('\t')?;
                let (_, stage) = entry.rsplit_once(' ')?;
                (name == path).then_some(stage)
            })
            .peekable();
        if stages.peek().is_none() {
            return Err("Select a conflicted file".into());
        }
        if stages.any(|s| s == stage) {
            self.git(&["checkout", checkout, "--", path], true)?;
            self.git(&["add", "--", path], true)?;
        } else {
            // A missing index stage means this side deleted the file.
            self.git(&["rm", "--", path], true)?;
        }
        Ok(())
    }

    pub(super) fn finish_operation(&self, abort: bool) -> Result<(), String> {
        let op = self.operation()?.ok_or("No Git operation is in progress")?;
        self.git(&[op, if abort { "--abort" } else { "--continue" }], true)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::{json, tests::Repo};
    use std::fs;

    fn commit(repo: &Repo, data: &[u8], msg: &str) {
        fs::write(repo.dir.join("file"), data).unwrap();
        repo.git(&["add", "--", "file"]);
        repo.git(&["commit", "-qm", msg]);
    }

    #[test]
    fn resolves_add_add_and_both_deleted_by_index_stage() {
        let repo = Repo::new();
        fs::write(repo.dir.join("old"), "renamed\n").unwrap();
        repo.git(&["add", "old"]);
        repo.git(&["commit", "-qm", "root"]);
        repo.git(&["branch", "topic"]);
        repo.git(&["mv", "old", "left"]);
        commit(&repo, &[0, 0xfd], "ours");
        repo.git(&["switch", "topic"]);
        repo.git(&["mv", "old", "right"]);
        commit(&repo, &[0, 0xfe], "theirs");
        repo.git(&["switch", "main"]);
        assert!(repo.try_git(&["merge", "topic"]).is_err());
        assert_eq!(
            repo.action("status", json!({})).unwrap()["operation"],
            "merge"
        );
        assert!(repo.action("continue", json!({})).is_err());
        assert!(
            repo.action("resolve", json!({"path":".","side":"ours"}))
                .is_err()
        );
        assert!(
            repo.action("resolve", json!({"path":"old","side":"invalid"}))
                .is_err()
        );
        for (path, side) in [
            ("old", "ours"),
            ("left", "ours"),
            ("right", "ours"),
            ("file", "theirs"),
        ] {
            repo.action("resolve", json!({"path":path, "side":side}))
                .unwrap();
        }
        assert!(!repo.dir.join("old").exists());
        assert!(!repo.dir.join("right").exists());
        assert_eq!(fs::read(repo.dir.join("left")).unwrap(), b"renamed\n");
        assert_eq!(fs::read(repo.dir.join("file")).unwrap(), [0, 0xfe]);
        assert!(repo.git(&["ls-files", "-u"]).is_empty());
        repo.action("continue", json!({})).unwrap();
        assert_eq!(
            repo.git(&["show", "-s", "--format=%P", "HEAD"])
                .split_whitespace()
                .count(),
            2
        );
    }

    #[test]
    fn abort_and_continue_preserve_the_native_operation() {
        for operation in ["merge", "rebase", "cherry-pick", "revert"] {
            let repo = Repo::new();
            commit(&repo, b"root\n", "root");
            repo.git(&["switch", "-c", "topic"]);
            commit(&repo, b"topic\n", "topic");
            repo.git(&["switch", "main"]);
            commit(&repo, b"main\n", "main");
            let args = if operation == "revert" {
                // Reverting this earlier change conflicts with a later edit to the same line.
                commit(&repo, b"later\n", "later");
                vec!["revert", "--no-edit", "HEAD~1"]
            } else {
                vec![operation, "topic"]
            };
            let head = repo.git(&["rev-parse", "HEAD"]);
            let original = fs::read(repo.dir.join("file")).unwrap();
            assert!(repo.try_git(&args).is_err());
            assert_eq!(
                repo.action("status", json!({})).unwrap()["operation"],
                operation
            );
            repo.action("abort", json!({})).unwrap();
            assert_eq!(repo.git(&["rev-parse", "HEAD"]), head);
            assert_eq!(fs::read(repo.dir.join("file")).unwrap(), original);
            assert!(repo.try_git(&args).is_err());
            repo.action("resolve", json!({"path":"file","side":"theirs"}))
                .unwrap();
            repo.action("continue", json!({})).unwrap();
            assert!(repo.action("status", json!({})).unwrap()["operation"].is_null());
            assert_eq!(repo.git(&["branch", "--show-current"]).trim_end(), "main");
            assert!(repo.git(&["ls-files", "-u"]).is_empty());
            assert!(repo.action("abort", json!({})).is_err());
        }
    }
}
