use super::*;

impl Beside<'_> {
    pub(super) fn remote_action(&self, name: &str) -> Result<Value, String> {
        let ended = match name {
            "fetch" => self.run("git", &["fetch"], true, REMOTE_SECONDS)?,
            "pull" => self.run(
                "git",
                &["pull", "--ff-only", "--no-rebase", "--no-autostash"],
                true,
                REMOTE_SECONDS,
            )?,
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
        // A pull that cannot fast-forward says so, not where it fetched from.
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
    fn publish_fetch_fast_forward_and_reject_divergent_updates() {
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
        repo.git(&["config", "pull.rebase", "true"]);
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
}
