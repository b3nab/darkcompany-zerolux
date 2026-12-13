use super::*;

impl Beside<'_> {
    pub(super) fn commit(&self, input: &Value) -> Result<Value, String> {
        let message = input["message"].as_str().unwrap_or_default().trim();
        if message.is_empty() {
            return Err("Write a commit message".into());
        }
        let mut args = vec!["commit", "-q", "-F", "-"];
        if input["amend"] == true {
            args.push("--amend");
            // The message alone: what is staged stays for the next commit.
            if input["only"] == true {
                args.push("--only");
            }
        }
        if input["all"] == true {
            self.git(&["add", "--all", "--", "."], true)?;
        }
        self.git_input(&args, true, Some(message))?;
        let oid = self.git(&["rev-parse", "--verify", "HEAD"], false)?;
        Ok(json!({"oid":oid.trim_end(),"commit":oid.trim_end()}))
    }

    pub(super) fn undo_commit(&self) -> Result<Value, String> {
        let tip = self.git(&["rev-parse", "--verify", "HEAD"], false)?;
        let tip = tip.trim_end();
        let published = self.git(
            &[
                "for-each-ref",
                "--count=1",
                "--format=%(refname)",
                "--contains",
                tip,
                "refs/remotes/",
            ],
            false,
        )?;
        if !published.is_empty() {
            return Err("This commit is already on a remote branch".into());
        }
        if self.operation()?.is_some() {
            return Err("Finish the current Git operation before undoing its tip".into());
        }
        let commit = self.git(&["cat-file", "commit", tip], false)?;
        let parent = commit
            .lines()
            .take_while(|line| !line.is_empty())
            .find_map(|line| line.strip_prefix("parent "));
        if let Some(first) = parent {
            // A soft move leaves the index intact. Compare the old tip under Git's ref lock.
            self.git(
                &["update-ref", "-m", "undo commit", "HEAD", first, tip],
                true,
            )?;
        } else {
            // Removing the tip returns the first commit to an unborn branch with its index intact.
            let branch = self.git(&["symbolic-ref", "HEAD"], false)?;
            self.git(&["update-ref", "-d", branch.trim_end(), tip], true)?;
        }
        Ok(json!({}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::Repo;
    use std::fs;

    #[cfg(unix)]
    #[test]
    fn a_refused_commit_says_all_its_hook_said() {
        use std::os::unix::fs::PermissionsExt;
        let repo = Repo::new();
        fs::write(repo.dir.join("a.txt"), "a\n").unwrap();
        let hook = repo.dir.join(".git/hooks/pre-commit");
        fs::write(
            &hook,
            "#!/bin/sh\necho 'lint: a.txt line 1 is too long'\n\
echo 'lint: a.txt line 2 holds a tab' >&2\necho 'error: 2 problems' >&2\nexit 1\n",
        )
        .unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        let refused = repo
            .action("commit", json!({"message": "Add a", "all": true}))
            .unwrap_err();
        assert!(refused.contains("line 1 is too long"), "{refused}");
        assert!(refused.contains("line 2 holds a tab"), "{refused}");
    }

    #[test]
    fn commit_all_amend_and_undo_preserve_index_and_worktree() {
        let repo = Repo::new();
        fs::write(repo.dir.join("first"), "one").unwrap();
        let commit = repo
            .action("commit", json!({"message":"root","all":true}))
            .unwrap();
        assert_eq!(commit["oid"], commit["commit"]);
        let root = repo.git(&["rev-parse", "HEAD"]);
        assert_eq!(commit["oid"], root.trim_end());
        repo.action("undo_commit", json!({})).unwrap();
        assert!(repo.try_git(&["rev-parse", "--verify", "HEAD"]).is_err());
        assert_eq!(repo.git(&["show", ":first"]), "one");
        repo.action("commit", json!({"message":"root"})).unwrap();
        let root = repo.git(&["rev-parse", "HEAD"]);
        fs::write(repo.dir.join("first"), "two").unwrap();
        fs::write(repo.dir.join("new"), "new").unwrap();
        repo.action("commit", json!({"message":"next","all":true}))
            .unwrap();
        let before = repo.git(&["rev-parse", "HEAD"]);
        fs::write(repo.dir.join("new"), "unstaged").unwrap();
        let amend = repo
            .action("commit", json!({"message":"edited","amend":true}))
            .unwrap();
        assert_ne!(before.trim_end(), amend["oid"]);
        assert_eq!(repo.git(&["rev-parse", "HEAD^"]), root);
        assert_eq!(repo.git(&["show", "HEAD:new"]), "new");
        repo.git(&["update-ref", "refs/remotes/origin/other", "HEAD"]);
        assert!(repo.action("undo_commit", json!({})).is_err());
        assert_eq!(repo.git(&["rev-parse", "HEAD"]).trim_end(), amend["oid"]);
        repo.git(&["update-ref", "-d", "refs/remotes/origin/other"]);
        repo.action("undo_commit", json!({})).unwrap();
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), root);
        assert_eq!(repo.git(&["show", ":first"]), "two");
        assert_eq!(repo.git(&["show", ":new"]), "new");
        assert_eq!(
            fs::read_to_string(repo.dir.join("new")).unwrap(),
            "unstaged"
        );
    }

    #[test]
    fn the_last_message_alone_is_rewritten_and_what_is_staged_stays_staged() {
        let repo = Repo::new();
        fs::write(repo.dir.join("kept"), "one").unwrap();
        repo.action("commit", json!({"message":"root","all":true}))
            .unwrap();
        let root = repo.git(&["rev-parse", "HEAD"]);
        fs::write(repo.dir.join("kept"), "two").unwrap();
        repo.action(
            "commit",
            json!({"message":"Export invoices\n\nAs CSV, with totals.","all":true}),
        )
        .unwrap();
        let tree = repo.git(&["rev-parse", "HEAD^{tree}"]);
        // The history holds the whole message, to start from.
        let history = repo.action("history", json!({"limit":1})).unwrap();
        assert_eq!(
            history["commits"][0]["message"],
            "Export invoices\n\nAs CSV, with totals."
        );
        fs::write(repo.dir.join("staged"), "new").unwrap();
        repo.git(&["add", "staged"]);
        repo.action(
            "commit",
            json!({"message":"Export invoices as CSV\n\nWith totals.","amend":true,"only":true}),
        )
        .unwrap();
        assert_eq!(
            repo.git(&["log", "-1", "--format=%B"]).trim_end(),
            "Export invoices as CSV\n\nWith totals."
        );
        assert_eq!(repo.git(&["rev-parse", "HEAD^"]), root);
        assert_eq!(repo.git(&["rev-parse", "HEAD^{tree}"]), tree);
        assert_eq!(repo.git(&["diff", "--cached", "--name-only"]), "staged\n");
    }
}
