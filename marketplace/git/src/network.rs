use super::*;

impl Beside<'_> {
    pub(super) fn remote_action(&self, name: &str) -> Result<Value, String> {
        let ended = match name {
            "fetch" => self.run("git", &["fetch"], true, REMOTE_SECONDS)?,
            "pull" => {
                let mut args = vec!["pull", "--no-autostash"];
                // As git joins them once told how: a merge, unless the repository says otherwise.
                if !self.reconcile()?.1 {
                    args.push("--no-rebase");
                }
                let before = self.operation()?;
                let ended = self.run("git", &args, true, REMOTE_SECONDS)?;
                // Stopped at conflicts, the merge or the rebase is under way, not failed: the
                // view shows them, and the ways on and out.
                if !ended.ok && before.is_none() && self.operation()?.is_some() {
                    return Ok(json!({}));
                }
                ended
            }
            "push" => {
                let ended = self.push_branch()?;
                // The remote went ahead. Read what it has, so that the status counts what
                // there is to pull; nothing is forced.
                if !ended.ok && ended.stderr.contains("[rejected]") {
                    let _ = self.run("git", &["fetch"], true, REMOTE_SECONDS);
                    return Err("The remote has commits this branch does not have".into());
                }
                ended
            }
            _ => unreachable!(),
        };
        if !ended.ok {
            return Err(ended.error());
        }
        if name == "push" {
            return Ok(self.status()?.json());
        }
        Ok(json!({}))
    }

    /// How a pull joins the branch with a remote that went its own way, as the repository's
    /// configuration says (`branch.<name>.rebase`, else `pull.rebase`; `pull.ff`), and whether
    /// it says anything: else a merge. None when only a fast-forward is allowed.
    pub(super) fn reconcile(&self) -> Result<(Option<&'static str>, bool), String> {
        let branch = self.run("git", &["symbolic-ref", "--short", "-q", "HEAD"], false, 60)?;
        let own = format!("branch.{}.rebase", branch.stdout.trim_end());
        let found = self.run(
            "git",
            &[
                "config",
                "-z",
                "--get-regexp",
                r"^pull\.(rebase|ff)$|^branch\..*\.rebase$",
            ],
            false,
            60,
        )?;
        if !found.ok && found.code != Some(1) {
            return Err(found.error());
        }
        let (mut rebase, mut pull_rebase, mut ff) = (None, None, None);
        // The last of a setting wins, as the most local one comes last.
        for entry in found.stdout.split_terminator('\0') {
            // A setting with no value is true.
            let (key, value) = entry.split_once('\n').unwrap_or((entry, "true"));
            // Git's false; any other value of a rebase setting rebases: true, merges, interactive.
            let rebases = !matches!(
                value.to_ascii_lowercase().as_str(),
                "false" | "no" | "off" | "0" | ""
            );
            if key == own {
                rebase = Some(rebases);
            } else if key == "pull.rebase" {
                pull_rebase = Some(rebases);
            } else if key == "pull.ff" {
                ff = Some(value == "only");
            }
        }
        let rebase = rebase.or(pull_rebase);
        // A configured fast-forward only comes before a configured rebase, as in git.
        let how = match (ff, rebase) {
            (Some(true), _) => None,
            (_, Some(true)) => Some("rebase"),
            _ => Some("merge"),
        };
        Ok((how, rebase.is_some() || ff.is_some()))
    }

    fn push_branch(&self) -> Result<Ended, String> {
        let branch = self.git(&["symbolic-ref", "HEAD"], false)?;
        let branch = branch.trim_end();
        let info = self.git(
            &[
                "for-each-ref",
                "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(push:remotename)",
                branch,
            ],
            false,
        )?;
        let mut fields = info.trim_end_matches('\n').split('\0');
        let upstream_remote = fields.next().unwrap_or_default();
        let upstream_ref = fields.next().unwrap_or_default();
        let publish = upstream_ref.is_empty();
        let remote = if publish {
            "origin"
        } else {
            fields
                .next()
                .filter(|name| !name.is_empty())
                .unwrap_or(upstream_remote)
        };

        // An explicit, non-forced refspec prevents remote.*.push or a mirror setting from
        // replacing remote history. Keep Git's configured destination and push.default.
        let mirror = format!("remote.{remote}.mirror=false");
        let mut args = vec!["-c", mirror.as_str(), "push", "-q"];
        if publish {
            args.extend(["--set-upstream", "--", remote, "HEAD"]);
            return self.run("git", &args, true, REMOTE_SECONDS);
        }
        let configured = self.run(
            "git",
            &[
                "config",
                "-z",
                "--get-all",
                &format!("remote.{remote}.push"),
            ],
            false,
            60,
        )?;
        args.extend(["--", remote]);
        let refspec: String;
        match configured.code {
            Some(0) => args.extend(
                configured
                    .stdout
                    .split_terminator('\0')
                    .map(|s| s.trim_start_matches('+')),
            ),
            Some(1) => {
                let mode = self.git(
                    &["config", "--get", "--default=simple", "push.default"],
                    false,
                )?;
                refspec = match mode.trim_end().to_ascii_lowercase().as_str() {
                    "matching" => ":".into(),
                    "current" => format!("HEAD:{branch}"),
                    "simple" if remote != upstream_remote || upstream_ref == branch => {
                        format!("HEAD:{branch}")
                    }
                    "upstream" | "tracking" if remote == upstream_remote => {
                        format!("HEAD:{upstream_ref}")
                    }
                    _ => return Err("The branch has no push destination under push.default".into()),
                };
                args.push(&refspec);
            }
            _ => return Err(configured.error()),
        }
        self.run("git", &args, true, REMOTE_SECONDS)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::Repo;
    use std::fs;

    #[test]
    fn push_follows_the_configured_push_remote_and_destination() {
        let repo = Repo::new();
        let temp = repo.dir.parent().unwrap();
        let origin = temp.join("origin.git");
        let fork = temp.join("fork.git");
        for (name, path) in [("origin", &origin), ("fork", &fork)] {
            let path = path.to_str().unwrap();
            repo.git(&["init", "--bare", "-b", "main", path]);
            repo.git(&["remote", "add", name, path]);
        }
        repo.git(&["commit", "--allow-empty", "-qm", "root"]);
        repo.action("push", json!({})).unwrap();
        let root = repo.git(&["rev-parse", "HEAD"]);
        repo.git(&["commit", "--allow-empty", "-qm", "work"]);
        let work = repo.git(&["rev-parse", "HEAD"]);
        repo.git(&["config", "remote.pushDefault", "fork"]);
        repo.action("push", json!({})).unwrap();
        assert_eq!(
            repo.git(&["-C", fork.to_str().unwrap(), "rev-parse", "main"]),
            work
        );
        assert_eq!(
            repo.git(&["-C", origin.to_str().unwrap(), "rev-parse", "main"]),
            root
        );
        repo.git(&["config", "branch.main.pushRemote", "origin"]);
        repo.git(&["config", "remote.origin.push", "HEAD:refs/heads/review"]);
        repo.git(&["config", "remote.origin.mirror", "true"]);
        repo.action("push", json!({})).unwrap();
        assert_eq!(
            repo.git(&["-C", origin.to_str().unwrap(), "rev-parse", "review"]),
            work
        );
        assert_eq!(
            repo.git(&["-C", origin.to_str().unwrap(), "rev-parse", "main"]),
            root
        );
        assert_eq!(repo.git(&["rev-parse", "@{upstream}"]), root);
    }

    #[test]
    fn a_refused_push_reads_what_the_remote_has_and_a_failure_is_git_s_verdict() {
        let repo = Repo::new();
        let bare = repo.dir.parent().unwrap().join("remote.git");
        let bare = bare.to_str().unwrap();
        repo.git(&["init", "--bare", "-b", "main", bare]);
        repo.git(&["remote", "add", "origin", bare]);
        repo.git(&["commit", "--allow-empty", "-qm", "root"]);
        repo.action("push", json!({})).unwrap();
        let peer = Repo::new();
        peer.git(&["remote", "add", "origin", bare]);
        peer.git(&["fetch", "-q", "origin"]);
        peer.git(&["reset", "-q", "--hard", "origin/main"]);
        peer.git(&["commit", "--allow-empty", "-qm", "remote"]);
        peer.git(&["push", "-q", "origin", "HEAD:main"]);
        repo.git(&["commit", "--allow-empty", "-qm", "local"]);
        let ours = repo.git(&["rev-parse", "HEAD"]);
        assert!(repo.action("push", json!({})).is_err());
        assert_eq!(ours, repo.git(&["rev-parse", "HEAD"]));
        assert_eq!(
            peer.git(&["rev-parse", "HEAD"]),
            repo.git(&["-C", bare, "rev-parse", "main"])
        );
        // Without a fetch of the person's, the status counts what there is to pull.
        let status = repo.action("status", json!({})).unwrap();
        assert_eq!(
            (&status["ahead"], &status["behind"]),
            (&json!(1), &json!(1))
        );
        // A pull told to only fast-forward says it cannot, not where it fetched from.
        repo.git(&["config", "pull.ff", "only"]);
        peer.git(&["commit", "--allow-empty", "-qm", "again"]);
        peer.git(&["push", "-q", "origin", "HEAD:main"]);
        let refused = repo.action("pull", json!({})).unwrap_err();
        assert!(
            !refused.contains(bare.trim_end_matches(".git")),
            "{refused}"
        );
        assert_eq!(ours, repo.git(&["rev-parse", "HEAD"]));
    }

    #[test]
    fn publish_fetch_fast_forward_and_force_nothing() {
        let repo = Repo::new();
        let bare = repo.dir.parent().unwrap().join("remote.git");
        let bare = bare.to_str().unwrap();
        repo.git(&["init", "--bare", "-b", "main", bare]);
        repo.git(&["remote", "add", "origin", bare]);
        repo.git(&["commit", "--allow-empty", "-qm", "root"]);
        repo.action("push", json!({})).unwrap();
        assert_eq!(
            repo.git(&["rev-parse", "@{u}"]),
            repo.git(&["rev-parse", "HEAD"])
        );
        let peer = Repo::new();
        peer.git(&["remote", "add", "origin", bare]);
        peer.git(&["fetch", "origin"]);
        peer.git(&["reset", "--hard", "origin/main"]);
        fs::write(peer.dir.join("peer"), "remote").unwrap();
        peer.git(&["add", "."]);
        peer.git(&["commit", "-qm", "remote"]);
        peer.git(&["push", "origin", "HEAD:main"]);
        repo.action("fetch", json!({})).unwrap();
        assert_eq!(repo.action("status", json!({})).unwrap()["behind"], 1);
        repo.action("pull", json!({})).unwrap();
        assert_eq!(
            repo.git(&["rev-parse", "HEAD"]),
            peer.git(&["rev-parse", "HEAD"])
        );
        repo.git(&["commit", "--allow-empty", "-qm", "local"]);
        peer.git(&["commit", "--allow-empty", "-qm", "competing"]);
        peer.git(&["push", "origin", "HEAD:main"]);
        repo.git(&["config", "remote.origin.push", "+HEAD:refs/heads/main"]);
        repo.git(&["config", "pull.ff", "only"]);
        let ours = repo.git(&["rev-parse", "HEAD"]);
        assert!(repo.action("push", json!({})).is_err());
        assert!(repo.action("pull", json!({})).is_err());
        assert_eq!(ours, repo.git(&["rev-parse", "HEAD"]));
        assert_eq!(
            peer.git(&["rev-parse", "HEAD"]),
            repo.git(&["rev-parse", "origin/main"])
        );
        let status = repo.action("status", json!({})).unwrap();
        assert_eq!(
            (&status["ahead"], &status["behind"]),
            (&json!(1), &json!(1))
        );
    }

    /// A clone of the remote with a commit of its own, pushed: the remote goes ahead of `repo`.
    fn ahead(bare: &str, file: &str, text: &str) -> Repo {
        let peer = Repo::new();
        peer.git(&["remote", "add", "origin", bare]);
        peer.git(&["fetch", "-q", "origin"]);
        peer.git(&["reset", "-q", "--hard", "origin/main"]);
        fs::write(peer.dir.join(file), text).unwrap();
        peer.git(&["add", "."]);
        peer.git(&["commit", "-qm", "theirs"]);
        peer.git(&["push", "-q", "origin", "HEAD:main"]);
        peer
    }

    #[test]
    fn a_pull_joins_branches_that_went_apart_as_configured_else_with_a_merge() {
        let repo = Repo::new();
        let bare = repo.dir.parent().unwrap().join("remote.git");
        let bare = bare.to_str().unwrap();
        repo.git(&["init", "--bare", "-b", "main", bare]);
        repo.git(&["remote", "add", "origin", bare]);
        fs::write(repo.dir.join("shared"), "one\n").unwrap();
        repo.action("commit", json!({"message":"root","all":true}))
            .unwrap();
        repo.action("push", json!({})).unwrap();
        let mut round = 0;
        // Theirs and ours, each a commit the other has not, in the files named; the remote's
        // read.
        let mut apart = |theirs: &str, ours: &str| {
            round += 1;
            let peer = ahead(bare, theirs, "theirs\n");
            fs::write(repo.dir.join(ours), "ours\n").unwrap();
            repo.action(
                "commit",
                json!({"message":format!("ours {round}"),"all":true}),
            )
            .unwrap();
            repo.action("fetch", json!({})).unwrap();
            let status = repo.action("status", json!({})).unwrap();
            assert_eq!(
                (&status["ahead"], &status["behind"]),
                (&json!(1), &json!(1))
            );
            (
                peer.git(&["rev-parse", "HEAD"]),
                repo.git(&["rev-parse", "HEAD"]),
                status,
            )
        };
        let parents = || repo.git(&["show", "-s", "--format=%P", "HEAD"]);

        // Told nothing: a merge of the two, and nothing left to pull.
        let (theirs, ours, status) = apart("a", "a2");
        assert_eq!(status["reconcile"], "merge");
        repo.action("pull", json!({})).unwrap();
        assert_eq!(
            parents().trim_end(),
            format!("{} {}", ours.trim_end(), theirs.trim_end())
        );
        let status = repo.action("status", json!({})).unwrap();
        assert_eq!(
            (&status["ahead"], &status["behind"]),
            (&json!(2), &json!(0))
        );
        assert!(status["reconcile"].is_null());
        repo.action("push", json!({})).unwrap();

        // Told to rebase: ours on theirs, one parent.
        repo.git(&["config", "pull.rebase", "true"]);
        let (theirs, _, status) = apart("b", "b2");
        assert_eq!(status["reconcile"], "rebase");
        repo.action("pull", json!({})).unwrap();
        assert_eq!(parents(), theirs);
        repo.action("push", json!({})).unwrap();

        // The branch's own word over the pull's.
        repo.git(&["config", "branch.main.rebase", "false"]);
        let (theirs, ours, status) = apart("c", "c2");
        assert_eq!(status["reconcile"], "merge");
        repo.action("pull", json!({})).unwrap();
        assert_eq!(
            parents().trim_end(),
            format!("{} {}", ours.trim_end(), theirs.trim_end())
        );
        repo.action("push", json!({})).unwrap();

        // Told to only fast-forward: refused, and nothing moves.
        repo.git(&["config", "pull.ff", "only"]);
        let (_, ours, status) = apart("d", "d2");
        assert!(status["reconcile"].is_null());
        assert!(repo.action("pull", json!({})).is_err());
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), ours);
        repo.git(&["config", "--unset", "pull.ff"]);
        repo.git(&["config", "--unset", "pull.rebase"]);
        repo.git(&["config", "--unset", "branch.main.rebase"]);
        repo.action("pull", json!({})).unwrap();
        repo.action("push", json!({})).unwrap();

        // Both sides on the same line: the merge stops at the conflict, which is no failure.
        let (theirs, ours, _) = apart("shared", "shared");
        repo.action("pull", json!({})).unwrap();
        let status = repo.action("status", json!({})).unwrap();
        assert_eq!(status["operation"], "merge");
        assert_eq!(status["changes"][0]["conflict"], true);
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), ours);
        assert_eq!(repo.git(&["rev-parse", "MERGE_HEAD"]), theirs);
        // With one under way, a pull says why it cannot.
        assert!(repo.action("pull", json!({})).is_err());
    }
}
