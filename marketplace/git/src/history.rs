use std::collections::HashSet;

use super::{Beside, Value, json, status::numstat};

/// Keep the same comparison for the file list and its patch, including roots and merges.
const SHOW: &[&str] = &[
    "show",
    "--format=",
    "--no-notes",
    "--no-show-signature",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--diff-merges=first-parent",
    "--root",
    "-M",
];

struct File<'a> {
    letter: char,
    path: &'a str,
    from: Option<&'a str>,
}

fn named_files(output: &str) -> Result<Vec<File<'_>>, String> {
    let mut fields = output.split_terminator('\0');
    let mut files = Vec::new();
    while let Some(record) = fields.next() {
        let letter = record.chars().next().ok_or("Missing change type")?;
        let first = fields.next().ok_or("Missing changed path")?;
        let (from, path) = if matches!(letter, 'R' | 'C') {
            (
                Some(first),
                fields.next().ok_or("Missing destination path")?,
            )
        } else {
            (None, first)
        };
        files.push(File { letter, path, from });
    }
    Ok(files)
}

impl Beside<'_> {
    fn commit_id(&self, revision: &str) -> Result<String, String> {
        if revision.is_empty() {
            return Err("Select a commit".into());
        }
        let oid = self.git(
            &[
                "rev-parse",
                "--verify",
                "--end-of-options",
                &format!("{revision}^{{commit}}"),
            ],
            false,
        )?;
        Ok(oid.trim_end().to_owned())
    }

    /// The branch pull requests go into: the remote's default one, else `main` or `master`,
    /// the remote's before the local one.
    fn base(&self) -> Result<Option<String>, String> {
        let default = "refs/remotes/origin/HEAD";
        let names = [
            "refs/remotes/origin/main",
            "refs/remotes/origin/master",
            "refs/heads/main",
            "refs/heads/master",
        ];
        let found = self.git(
            &[
                &["for-each-ref", "--format=%(refname)%00%(symref)", default][..],
                &names[..],
            ]
            .concat(),
            false,
        )?;
        let found: Vec<_> = found.lines().filter_map(|l| l.split_once('\0')).collect();
        Ok(found
            .iter()
            .find_map(|(name, target)| (*name == default && !target.is_empty()).then_some(*target))
            .or_else(|| {
                names
                    .into_iter()
                    .find(|name| found.iter().any(|(found, _)| found == name))
            })
            .map(str::to_owned))
    }

    /// With `own`, only the commits the base branch does not have: the branch's own.
    pub(super) fn history(
        &self,
        after: Option<&str>,
        limit: Option<u64>,
        own: bool,
    ) -> Result<Value, String> {
        let limit = limit.unwrap_or(50);
        if limit == 0 {
            return Err("Choose a positive page size".into());
        }
        let tip = self.run("git", &["rev-parse", "--verify", "-q", "HEAD"], false, 60)?;
        if tip.code == Some(1) {
            return Ok(json!({"commits": [], "more": false}));
        }
        if !tip.ok {
            return Err(tip.error());
        }
        let tip = tip.stdout.trim_end();
        let base = if own { self.base()? } else { None };
        let not = base.as_ref().map(|base| format!("^{base}"));
        // On the base branch itself the range is empty: none of its commits is a branch's own.
        let range: Vec<&str> = [Some(tip), not.as_deref(), Some("--")]
            .into_iter()
            .flatten()
            .collect();
        let offset = if let Some(after) = after {
            let after = self.commit_id(after)?;
            self.git(&[&["rev-list", "--topo-order"][..], &range].concat(), false)?
                .lines()
                .position(|oid| oid == after)
                .ok_or("The commit is no longer in this history")?
                + 1
        } else {
            0
        };
        let page = self.git(
            &[
                &[
                    "log",
                    "--topo-order",
                    "--no-show-signature",
                    "--no-notes",
                    "--format=%H%x00%h%x00%P%x00%s%x00%an%x00%at%x00%B",
                    "-z",
                    &format!("--skip={offset}"),
                    &format!("--max-count={}", limit.saturating_add(1)),
                ][..],
                &range,
            ]
            .concat(),
            false,
        )?;
        let fields: Vec<_> = page.split_terminator('\0').collect();
        let (records, trailing) = fields.as_chunks::<7>();
        if !trailing.is_empty() {
            return Err("Incomplete commit history".into());
        }
        let more = records.len() as u64 > limit;
        let records = &records[..records.len() - usize::from(more)];
        let oids: HashSet<_> = records.iter().map(|r| r[0]).collect();
        // Restrict the publication check to this page. Its outside parents are behind
        // every selected descendant in topological order.
        let mut revisions: String = records.iter().map(|r| format!("{}\n", r[0])).collect();
        for parent in records.iter().flat_map(|r| r[2].split_whitespace()) {
            if !oids.contains(parent) {
                revisions.push_str(&format!("^{parent}\n"));
            }
        }
        let local = self.git_input(
            &["rev-list", "--stdin", "--not", "--remotes"],
            false,
            Some(&revisions),
        )?;
        let local: HashSet<_> = local.lines().collect();
        let commits = records
            .iter()
            .map(|[oid, short, parents, subject, author, at, message]| {
                Ok(
                    json!({"oid":oid, "short":short, "subject":subject, "author":author,
                "message":message.trim_end(),
                "at":at.parse::<i64>().map_err(|e| e.to_string())?,
                "pushed":!local.contains(oid), "merge":parents.contains(' ')}),
                )
            })
            .collect::<Result<Vec<_>, String>>()?;
        let mut history = json!({"commits": commits, "more": more});
        if own {
            // Its name as a pull request's base: without its remote.
            history["base"] = json!(base.as_deref().map(|base| {
                base.strip_prefix("refs/remotes/origin/")
                    .or_else(|| base.strip_prefix("refs/heads/"))
                    .unwrap_or(base)
            }));
        }
        Ok(history)
    }

    fn commit_names(&self, oid: &str) -> Result<String, String> {
        self.git(&[SHOW, &["--name-status", "-z", oid, "--"]].concat(), false)
    }

    pub(super) fn commit_files(&self, oid: &str) -> Result<Value, String> {
        let oid = self.commit_id(oid)?;
        let names = self.commit_names(&oid)?;
        let stats = self.git(&[SHOW, &["--numstat", "-z", &oid, "--"]].concat(), false)?;
        let stats = numstat(&stats)?;
        let files = named_files(&names)?.into_iter().map(|file| {
            let counts = stats.get(file.path).ok_or("Missing file statistics")?;
            Ok(json!({"path":file.path, "from":file.from, "letter":file.letter,
                "added":counts.map(|(added, _)| added), "removed":counts.map(|(_, removed)| removed)}))
        }).collect::<Result<Vec<_>, String>>()?;
        Ok(json!({"files":files}))
    }

    pub(super) fn commit_diff(&self, oid: &str, path: Option<&str>) -> Result<String, String> {
        let oid = self.commit_id(oid)?;
        let mut args = [SHOW, &["-p", &oid, "--"]].concat();
        let names;
        if let Some(path) = path {
            let path = self.path(path)?;
            names = self.commit_names(&oid)?;
            if let Some(from) = named_files(&names)?
                .iter()
                .find(|f| f.path == path)
                .and_then(|f| f.from)
            {
                args.push(from);
            }
            args.push(path);
        }
        self.git(&args, false)
    }

    pub(super) fn branches(&self) -> Result<Value, String> {
        let current = self.git(&["branch", "--show-current"], false)?;
        let current = current.trim_end();
        let rows = self.git(
            &[
                "for-each-ref",
                "--format=%(refname)%00%(symref)%00%(upstream:short)%00%(upstream:track,nobracket)",
                "refs/heads",
                "refs/remotes",
            ],
            false,
        )?;
        let mut local = Vec::new();
        let mut remote = Vec::new();
        for line in rows.lines() {
            let fields: Vec<_> = line.split('\0').collect();
            let [reference, symref, upstream, track] = fields[..] else {
                return Err("Incomplete branch information".into());
            };
            if let Some(name) = reference.strip_prefix("refs/heads/") {
                let upstream = (!upstream.is_empty()).then_some(upstream);
                let mut ahead = upstream.filter(|_| track != "gone").map(|_| 0u64);
                let mut behind = ahead;
                for count in track.split(", ") {
                    if let Some(n) = count.strip_prefix("ahead ") {
                        ahead = Some(n.parse::<u64>().map_err(|e| e.to_string())?);
                    } else if let Some(n) = count.strip_prefix("behind ") {
                        behind = Some(n.parse::<u64>().map_err(|e| e.to_string())?);
                    }
                }
                local.push(
                    json!({"name":name, "upstream":upstream, "ahead":ahead, "behind":behind}),
                );
            } else if let Some(name) = reference.strip_prefix("refs/remotes/")
                && symref.is_empty()
            {
                remote.push(name);
            }
        }
        Ok(
            json!({"current":(!current.is_empty()).then_some(current), "local":local, "remote":remote}),
        )
    }

    fn branch_name(&self, name: &str) -> Result<(), String> {
        let checked = self.git(&["check-ref-format", "--branch", name], false)?;
        if checked.trim_end() != name {
            return Err("Choose a branch name".into());
        }
        Ok(())
    }

    pub(super) fn switch_branch(&self, name: &str) -> Result<(), String> {
        self.branch_name(name)?;
        let remote = format!("refs/remotes/{name}");
        let local = format!("refs/heads/{name}");
        let refs = self.git(
            &[
                "for-each-ref",
                "--format=%(refname)%00%(upstream)%00%(upstream:remoteref)",
                "refs/heads",
                &remote,
            ],
            false,
        )?;
        let mut has_local = false;
        let mut has_remote = false;
        let mut tracking = None;
        for row in refs.lines() {
            let fields: Vec<_> = row.split('\0').collect();
            let [reference, upstream, remote_branch] = fields[..] else {
                return Err("Incomplete branch information".into());
            };
            has_local |= reference == local;
            has_remote |= reference == remote;
            if upstream == remote && (tracking.is_none() || reference == remote_branch) {
                tracking = reference.strip_prefix("refs/heads/");
            }
        }
        let args = if has_local || !has_remote {
            vec!["switch", "--", name]
        } else if let Some(branch) = tracking {
            vec!["switch", "--", branch]
        } else {
            vec!["switch", "--track", "--", name]
        };
        self.git(&args, true)?;
        Ok(())
    }

    pub(super) fn create_branch(&self, name: &str, from: Option<&str>) -> Result<(), String> {
        self.branch_name(name)?;
        let mut args = vec!["switch", "-c", name];
        if let Some(from) = from {
            args.extend(["--", from]);
        }
        self.git(&args, true)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::{json, tests::Repo};
    use std::{collections::HashSet, fs};

    #[test]
    fn history_pages_include_both_sides_of_a_merge_across_new_commits() {
        let repo = Repo::new();
        for limit in [json!(-1), json!(1.5)] {
            assert!(repo.action("history", json!({"limit": limit})).is_err());
        }
        assert_eq!(
            repo.action("history", json!({})).unwrap(),
            json!({"commits":[],"more":false})
        );
        repo.git(&["commit", "--allow-empty", "-qm", "root"]);
        let root = repo.git(&["rev-parse", "HEAD"]);
        repo.git(&["switch", "-c", "topic"]);
        repo.git(&["commit", "--allow-empty", "-qm", "topic"]);
        let topic = repo.git(&["rev-parse", "HEAD"]);
        repo.git(&[
            "update-ref",
            "refs/remotes/published/topic",
            topic.trim_end(),
        ]);
        repo.git(&["switch", "main"]);
        repo.git(&["commit", "--allow-empty", "-qm", "main"]);
        let main = repo.git(&["rev-parse", "HEAD"]);
        repo.git(&["merge", "-qm", "merge", "topic"]);
        let merge = repo.git(&["rev-parse", "HEAD"]);
        let first = repo.action("history", json!({"limit":2})).unwrap();
        assert_eq!(first["more"], true);
        let commits = first["commits"].as_array().unwrap();
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0]["oid"], merge.trim_end());
        assert_eq!(commits[0]["merge"], true);
        assert_eq!(commits[0]["pushed"], false);
        assert!(commits[0]["at"].is_i64());
        repo.git(&["commit", "--allow-empty", "-qm", "later"]);
        let second = repo
            .action("history", json!({"limit":2, "after":commits[1]["oid"]}))
            .unwrap();
        assert_eq!(second["more"], false);
        let mut seen = HashSet::new();
        for commit in commits.iter().chain(second["commits"].as_array().unwrap()) {
            let oid = commit["oid"].as_str().unwrap();
            assert!(seen.insert(oid));
            assert_eq!(
                commit["pushed"],
                [topic.trim_end(), root.trim_end()].contains(&oid)
            );
        }
        assert_eq!(
            seen,
            [
                merge.trim_end(),
                topic.trim_end(),
                main.trim_end(),
                root.trim_end()
            ]
            .into_iter()
            .collect()
        );
        assert!(repo.action("history", json!({"after":"--all"})).is_err());
    }

    #[test]
    fn a_branch_s_own_commits_are_those_its_base_does_not_have() {
        let repo = Repo::new();
        let subjects = |history: &crate::Value| -> Vec<String> {
            history["commits"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c["subject"].as_str().unwrap().to_owned())
                .collect()
        };
        repo.git(&["commit", "--allow-empty", "-qm", "root"]);
        repo.git(&["commit", "--allow-empty", "-qm", "on main"]);
        // With no base to compare with, as on the base branch itself, nothing is the branch's own.
        let own = repo.action("history", json!({"own":true})).unwrap();
        assert_eq!(subjects(&own), Vec::<String>::new());
        repo.git(&["switch", "-qc", "topic"]);
        repo.git(&["commit", "--allow-empty", "-qm", "first of topic"]);
        repo.git(&["commit", "--allow-empty", "-qm", "second of topic"]);
        let own = repo.action("history", json!({"own":true})).unwrap();
        assert_eq!(subjects(&own), ["second of topic", "first of topic"]);
        assert_eq!(own["more"], false);
        assert_eq!(own["base"], "main");
        let all = repo.action("history", json!({})).unwrap();
        assert_eq!(subjects(&all).len(), 4);
        assert!(all.get("base").is_none());
        // The remote's main, gone ahead of the local one, is the base; then its default branch.
        let topic = repo.git(&["rev-parse", "topic~1"]);
        repo.git(&["update-ref", "refs/remotes/origin/main", topic.trim_end()]);
        let own = repo.action("history", json!({"own":true})).unwrap();
        assert_eq!(subjects(&own), ["second of topic"]);
        let main = repo.git(&["rev-parse", "main"]);
        repo.git(&["update-ref", "refs/remotes/origin/trunk", main.trim_end()]);
        repo.git(&[
            "symbolic-ref",
            "refs/remotes/origin/HEAD",
            "refs/remotes/origin/trunk",
        ]);
        let own = repo
            .action("history", json!({"own":true, "limit":1}))
            .unwrap();
        assert_eq!(subjects(&own), ["second of topic"]);
        assert_eq!(own["more"], true);
        assert_eq!(own["base"], "trunk");
        let next = repo
            .action(
                "history",
                json!({"own":true, "after":own["commits"][0]["oid"]}),
            )
            .unwrap();
        assert_eq!(subjects(&next), ["first of topic"]);
    }

    #[test]
    fn file_list_and_diff_compare_roots_and_merges_and_follow_renames() {
        let repo = Repo::new();
        fs::write(repo.dir.join("old name"), "one\ntwo\nthree\n").unwrap();
        fs::write(repo.dir.join("binary"), [0, 0xff]).unwrap();
        repo.git(&["add", "--all"]);
        repo.git(&["commit", "-qm", "root"]);
        let root = repo.git(&["rev-parse", "HEAD"]);
        let files = repo
            .action("commit_files", json!({"oid":root.trim_end()}))
            .unwrap();
        assert_eq!(
            files["files"],
            json!([
                {"path":"binary","from":null,"letter":"A","added":null,"removed":null},
                {"path":"old name","from":null,"letter":"A","added":3,"removed":0}
            ])
        );
        let diff = repo
            .action("diff", json!({"commit":root.trim_end(), "path":"old name"}))
            .unwrap();
        assert!(diff["diff"].as_str().unwrap().contains("@@ -0,0 +1,3 @@"));
        repo.git(&["switch", "-c", "topic"]);
        repo.git(&["mv", "old name", "name with spaces"]);
        repo.git(&["commit", "-qm", "rename"]);
        repo.git(&["switch", "main"]);
        repo.git(&["commit", "--allow-empty", "-qm", "other"]);
        repo.git(&["merge", "-qm", "merge", "topic"]);
        let merge = repo.git(&["rev-parse", "HEAD"]);
        let files = repo
            .action("commit_files", json!({"oid":merge.trim_end()}))
            .unwrap();
        assert_eq!(
            files["files"],
            json!([
                {"path":"name with spaces","from":"old name","letter":"R","added":0,"removed":0}
            ])
        );
        let diff = repo
            .action(
                "diff",
                json!({"commit":merge.trim_end(), "path":"name with spaces"}),
            )
            .unwrap();
        assert!(
            diff["diff"]
                .as_str()
                .unwrap()
                .contains("rename from old name\nrename to name with spaces")
        );
        let blob = repo.git(&["rev-parse", "HEAD:binary"]);
        assert!(
            repo.action("diff", json!({"commit":blob.trim_end()}))
                .is_err()
        );
        let short = &merge.trim_end()[..10];
        assert_eq!(
            repo.action("commit_files", json!({"oid":short})).unwrap(),
            files
        );
        assert!(repo.action("diff", json!({"commit":"--all"})).is_err());
        assert!(
            repo.action("diff", json!({"commit":root.trim_end(), "path":"../file"}))
                .is_err()
        );
    }

    #[test]
    fn creates_and_switches_branches_without_overwriting_local_changes() {
        let repo = Repo::new();
        assert_eq!(
            repo.action("branches", json!({})).unwrap()["current"],
            "main"
        );
        fs::write(repo.dir.join("text"), "main\n").unwrap();
        repo.git(&["add", "text"]);
        repo.git(&["commit", "-qm", "main"]);
        let root = repo.git(&["rev-parse", "HEAD"]);
        repo.git(&["switch", "--detach"]);
        assert!(repo.action("branches", json!({})).unwrap()["current"].is_null());
        repo.action(
            "create_branch",
            json!({"name":"topic", "from":root.trim_end()}),
        )
        .unwrap();
        fs::write(repo.dir.join("text"), "topic\n").unwrap();
        repo.git(&["commit", "-qam", "topic"]);
        fs::write(repo.dir.join("text"), "my edit\n").unwrap();
        assert!(
            repo.action("switch_branch", json!({"name":"main"}))
                .is_err()
        );
        assert_eq!(fs::read(repo.dir.join("text")).unwrap(), b"my edit\n");
        assert!(
            repo.action("create_branch", json!({"name":"--force"}))
                .is_err()
        );
        assert!(
            repo.action("create_branch", json!({"name":"test", "from":"--force"}))
                .is_err()
        );
        assert_eq!(repo.git(&["branch", "--show-current"]).trim_end(), "topic");
        repo.git(&["restore", "text"]);
        repo.action("switch_branch", json!({"name":"main"}))
            .unwrap();
        repo.git(&["remote", "add", "origin", "."]);
        repo.git(&["fetch", "-q", "origin"]);
        repo.git(&["branch", "-D", "topic"]);
        repo.git(&[
            "symbolic-ref",
            "refs/remotes/origin/HEAD",
            "refs/remotes/origin/main",
        ]);
        let branches = repo.action("branches", json!({})).unwrap();
        assert_eq!(branches["remote"], json!(["origin/main", "origin/topic"]));
        assert!(branches["local"][0]["ahead"].is_null());
        repo.action("switch_branch", json!({"name":"origin/topic"}))
            .unwrap();
        repo.git(&["commit", "--allow-empty", "-qm", "another"]);
        let branches = repo.action("branches", json!({})).unwrap();
        assert_eq!(branches["current"], "topic");
        assert_eq!(
            branches["local"][1],
            json!({"name":"topic","upstream":"origin/topic","ahead":1,"behind":0})
        );
        repo.git(&["branch", "--track", "alias", "origin/topic"]);
        repo.action("switch_branch", json!({"name":"main"}))
            .unwrap();
        repo.action("switch_branch", json!({"name":"origin/topic"}))
            .unwrap();
        assert_eq!(repo.git(&["branch", "--show-current"]).trim_end(), "topic");
        repo.git(&["branch", "-D", "alias"]);
        repo.git(&["update-ref", "-d", "refs/remotes/origin/topic"]);
        assert!(repo.action("branches", json!({})).unwrap()["local"][1]["behind"].is_null());
    }
}
