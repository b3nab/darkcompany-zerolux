//! Git beside a session: what changed in its folder, staged and not, each change's diff, the
//! commit, the push and the branch's pull request. All of it through `git`, and GitHub's `gh`
//! for pull requests, run in the session's folder on the computer the session runs on.

use zerolux_extension::{Caller, Context, Extension, Program, Value, export, json, serde_json};

/// How long a push or a pull request may take: they wait for another computer.
const REMOTE_SECONDS: u64 = 600;

#[derive(Default)]
pub struct Git;

/// What git says about a folder's repository.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Status {
    /// The branch checked out; none when HEAD is detached.
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub changes: Vec<Change>,
}

/// A changed path, with git's two letters: the index's and the working tree's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub path: String,
    /// Where a renamed or copied file came from.
    pub from: Option<String>,
    pub staged: String,
    pub unstaged: String,
}

impl Status {
    fn json(&self) -> Value {
        json!({
            "branch": self.branch, "upstream": self.upstream,
            "ahead": self.ahead, "behind": self.behind,
            "changes": self.changes.iter().map(|change| json!({
                "path": change.path, "from": change.from,
                "staged": change.staged, "unstaged": change.unstaged,
            })).collect::<Vec<_>>(),
        })
    }
}

/// Reads `git status --porcelain=v2 --branch -z`.
pub fn parse_status(out: &str) -> Status {
    let mut status = Status::default();
    let mut fields = out.split('\0').filter(|field| !field.is_empty());
    while let Some(field) = fields.next() {
        let mut parts = field.splitn(2, ' ');
        let (kind, rest) = (
            parts.next().unwrap_or_default(),
            parts.next().unwrap_or_default(),
        );
        match kind {
            "#" => {
                let mut header = rest.splitn(2, ' ');
                match (header.next(), header.next()) {
                    (Some("branch.head"), Some(head)) if head != "(detached)" => {
                        status.branch = Some(head.to_owned())
                    }
                    (Some("branch.upstream"), Some(upstream)) => {
                        status.upstream = Some(upstream.to_owned())
                    }
                    (Some("branch.ab"), Some(counts)) => {
                        for count in counts.split(' ') {
                            if let Some(ahead) = count.strip_prefix('+') {
                                status.ahead = ahead.parse().unwrap_or_default();
                            } else if let Some(behind) = count.strip_prefix('-') {
                                status.behind = behind.parse().unwrap_or_default();
                            }
                        }
                    }
                    _ => {}
                }
            }
            // Ordinary, renamed or copied (its origin is the next field), and unmerged.
            "1" | "2" | "u" => {
                let skip = match kind {
                    "1" => 7,
                    "2" => 8,
                    _ => 9,
                };
                let columns: Vec<&str> = rest.splitn(skip + 1, ' ').collect();
                let letters = columns.first().copied().unwrap_or("..");
                let path = columns.get(skip).copied().unwrap_or_default().to_owned();
                let from = (kind == "2").then(|| fields.next().unwrap_or_default().to_owned());
                status.changes.push(Change {
                    path,
                    from,
                    staged: letters.chars().next().unwrap_or('.').to_string(),
                    unstaged: letters.chars().nth(1).unwrap_or('.').to_string(),
                });
            }
            "?" => status.changes.push(Change {
                path: rest.to_owned(),
                from: None,
                staged: ".".into(),
                unstaged: "?".into(),
            }),
            _ => {}
        }
    }
    status
}

/// A path its person names: inside the folder.
fn inside(path: &str) -> Result<&str, String> {
    let relative = std::path::Path::new(path);
    if path.is_empty()
        || relative.is_absolute()
        || relative
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err("Name a path inside the session's folder".into());
    }
    Ok(path)
}

/// The paths an action is given, each inside the folder.
fn paths(input: &Value) -> Result<Vec<&str>, String> {
    let names: Vec<&str> = input["paths"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    if names.is_empty() {
        return Err("Name the paths".into());
    }
    names.into_iter().map(inside).collect()
}

/// What `gh` said went wrong, in a sentence: that it is not signed in, or else its own first
/// line, without the steps it prints after it.
fn gh_said(stderr: &str) -> String {
    if stderr.contains("gh auth login") {
        return "Sign in to GitHub's gh on the session's computer for pull requests".into();
    }
    stderr
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("gh failed")
        .to_owned()
}

/// How a program ended.
struct Ended {
    ok: bool,
    code: Option<i64>,
    stdout: String,
    stderr: String,
}

/// Where the programs run: beside one session, for whoever asked.
struct Beside<'a> {
    context: &'a Context,
    caller: &'a Caller,
    session: &'a str,
}

impl Beside<'_> {
    fn run(
        &self,
        program: &str,
        args: &[&str],
        writes: bool,
        seconds: u64,
    ) -> Result<Ended, String> {
        let ran = self.context.run_in_session(
            self.caller,
            self.session,
            Program {
                program,
                args,
                input: None,
                // Neither asks its person anything: there is no terminal to answer in.
                env: &[("GIT_TERMINAL_PROMPT", "0"), ("GH_PROMPT_DISABLED", "1")],
                seconds: Some(seconds),
                writes,
            },
        )?;
        Ok(Ended {
            ok: ran.code == Some(0),
            code: ran.code,
            stdout: ran.stdout,
            stderr: ran.stderr,
        })
    }

    /// `git` to its end: what it printed, or its own message when it failed.
    fn git(&self, args: &[&str], writes: bool) -> Result<String, String> {
        let ended = self.run("git", args, writes, 60)?;
        // `git diff --no-index` ends with 1 when the files differ.
        if !ended.ok && !(ended.code == Some(1) && args.contains(&"--no-index")) {
            let message = ended.stderr.trim();
            return Err(if message.is_empty() {
                "git failed".into()
            } else {
                message.to_owned()
            });
        }
        Ok(ended.stdout)
    }

    /// GitHub's `gh` to its end, however it ended.
    fn gh(&self, args: &[&str], writes: bool) -> Result<Ended, String> {
        self.run("gh", args, writes, REMOTE_SECONDS)
            .map_err(|_| "Install GitHub's gh and sign in to it for pull requests".to_owned())
    }

    fn status(&self) -> Result<Status, String> {
        // Each untracked file on its own, never a folder of them.
        let out = self.git(
            &[
                "status",
                "--porcelain=v2",
                "--branch",
                "--untracked-files=all",
                "-z",
            ],
            false,
        )?;
        Ok(parse_status(&out))
    }

    fn tracked(&self, path: &str) -> bool {
        self.git(&["ls-files", "--error-unmatch", "--", path], false)
            .is_ok()
    }

    /// The changes git sees, for a path or all of them: those not staged yet, or the staged
    /// ones. An untracked file shows as added whole.
    fn diff(&self, path: Option<&str>, staged: bool) -> Result<String, String> {
        let mut args = vec!["diff", "--no-color", "--no-ext-diff"];
        if staged {
            args.push("--cached");
        }
        match path {
            Some(path) => {
                let path = inside(path)?;
                if !staged && !self.tracked(path) {
                    self.git(
                        &["diff", "--no-color", "--no-index", "--", "/dev/null", path],
                        false,
                    )
                } else {
                    args.extend(["--", path]);
                    self.git(&args, false)
                }
            }
            None => self.git(&args, false),
        }
    }

    /// Throws away the paths' changes that are not staged: a tracked file goes back to its
    /// staged or committed version, an untracked one is removed.
    fn discard(&self, names: &[&str]) -> Result<(), String> {
        let mut tracked = Vec::new();
        for name in names {
            if self.tracked(name) {
                tracked.push(*name);
            } else {
                self.git(&["clean", "-f", "-q", "--", name], true)?;
            }
        }
        if !tracked.is_empty() {
            self.git(
                &[&["restore", "--worktree", "--"][..], &tracked].concat(),
                true,
            )?;
        }
        Ok(())
    }

    /// Pushes the branch; one without an upstream gets one on `origin`.
    fn push(&self) -> Result<(), String> {
        let args: &[&str] = if self.status()?.upstream.is_some() {
            &["push", "-q"]
        } else {
            &["push", "-q", "--set-upstream", "origin", "HEAD"]
        };
        let ended = self.run("git", args, true, REMOTE_SECONDS)?;
        if !ended.ok {
            let message = ended.stderr.trim();
            return Err(if message.is_empty() {
                "git push failed".into()
            } else {
                message.to_owned()
            });
        }
        Ok(())
    }

    /// The pull request of the branch, with its checks; null when there is none.
    fn pull_request(&self) -> Result<Value, String> {
        let ended = self.gh(
            &[
                "pr",
                "view",
                "--json",
                "number,url,title,state,isDraft,mergeable,reviewDecision,statusCheckRollup,headRefName,baseRefName",
            ],
            false,
        )?;
        if !ended.ok {
            if ended.stderr.contains("no pull requests found") {
                return Ok(Value::Null);
            }
            return Err(gh_said(&ended.stderr));
        }
        serde_json::from_str(&ended.stdout).map_err(|error| error.to_string())
    }

    /// Opens a pull request for the branch: its address.
    fn open_pull_request(&self, title: &str, body: &str, draft: bool) -> Result<String, String> {
        let title = title.trim();
        if title.is_empty() {
            return Err("Write a title".into());
        }
        let mut args = vec!["pr", "create", "--title", title, "--body", body];
        if draft {
            args.push("--draft");
        }
        let ended = self.gh(&args, true)?;
        if !ended.ok {
            return Err(gh_said(&ended.stderr));
        }
        Ok(ended
            .stdout
            .lines()
            .rev()
            .find(|line| line.starts_with("http"))
            .unwrap_or_default()
            .to_owned())
    }
}

fn action(name: &str, title: &str, description: &str, effects: &str, more: Value) -> Value {
    let mut properties = json!({"session_id": {"type": "string"}});
    for (key, schema) in more.as_object().into_iter().flatten() {
        properties[key] = schema.clone();
    }
    json!({"name": name, "title": title, "description": description, "effects": effects,
        "input": {"type": "object", "required": ["session_id"], "properties": properties}})
}

impl Extension for Git {
    fn initialize(&self, _context: &Context) -> Result<Value, String> {
        let text = || json!({"type": "string"});
        let named = || json!({"paths": {"type": "array", "items": {"type": "string"}}});
        let mut push = action(
            "push",
            "Push",
            "Pushes the session's branch; one without an upstream gets one on origin",
            "write",
            json!({}),
        );
        push["seconds"] = json!(REMOTE_SECONDS);
        let mut pull_request = action(
            "pull_request",
            "Pull request",
            "The pull request of the session's branch with its checks, through GitHub's gh",
            "read",
            json!({}),
        );
        pull_request["seconds"] = json!(REMOTE_SECONDS);
        let mut open = action(
            "open_pull_request",
            "Open a pull request",
            "Opens a pull request for the session's branch, through GitHub's gh",
            "write",
            json!({"title": text(), "body": text(), "draft": {"type": "boolean"}}),
        );
        open["seconds"] = json!(REMOTE_SECONDS);
        Ok(json!({
            "actions": [
                action("status", "Changes", "What git says changed in the session's folder: its branch, and each path staged or not", "read", json!({})),
                action("count", "Count the changes", "How many paths changed in the session's folder", "read", json!({})),
                action("diff", "Diff", "The changes of a path, or of all: those not staged, or the staged ones", "read",
                    json!({"path": text(), "staged": {"type": "boolean"}})),
                action("stage", "Stage", "Stages paths' changes for the next commit", "write", named()),
                action("unstage", "Unstage", "Takes paths' changes out of the next commit; the folder keeps them", "write", named()),
                action("discard", "Discard", "Throws away paths' changes that are not staged", "destructive", named()),
                action("commit", "Commit", "Commits what is staged, with a message", "write", json!({"message": text()})),
                push,
                pull_request,
                open,
            ],
            "events": [
                {"name": "changed", "description": "Git changed a session's repository: `{session_id}`"},
            ],
            "ui": [
                {"space": "session", "name": "changes", "title": "Changes", "icon": "git-branch",
                    "badge": "count", "view": {"kind": "native", "entry": "ui/native/changes.js"}},
            ],
        }))
    }

    fn action(
        &self,
        context: &Context,
        name: &str,
        input: Value,
        caller: Caller,
    ) -> Result<Value, String> {
        let text = |key: &str| input[key].as_str().unwrap_or_default();
        let session = text("session_id");
        if session.is_empty() {
            return Err("Name the session".into());
        }
        let beside = Beside {
            context,
            caller: &caller,
            session,
        };
        let done = self.run(&beside, name, &input);
        // Whoever shows this repository reads it again, whether the change went through or
        // stopped halfway.
        if matches!(
            name,
            "stage" | "unstage" | "discard" | "commit" | "push" | "open_pull_request"
        ) {
            let _ = context.publish("changed", json!({"session_id": session}));
        }
        done
    }
}

impl Git {
    fn run(&self, beside: &Beside, name: &str, input: &Value) -> Result<Value, String> {
        let text = |key: &str| input[key].as_str().unwrap_or_default();
        match name {
            "status" => Ok(beside.status()?.json()),
            // A folder git does not know holds no changes to count.
            "count" => {
                Ok(json!({"count": beside.status().map_or(0, |status| status.changes.len())}))
            }
            "diff" => Ok(json!({"diff": beside.diff(
                input["path"].as_str().filter(|path| !path.is_empty()),
                input["staged"] == true,
            )?})),
            "stage" => {
                beside.git(&[&["add", "--"][..], &paths(input)?].concat(), true)?;
                Ok(beside.status()?.json())
            }
            "unstage" => {
                beside.git(
                    &[&["restore", "--staged", "--"][..], &paths(input)?].concat(),
                    true,
                )?;
                Ok(beside.status()?.json())
            }
            "discard" => {
                beside.discard(&paths(input)?)?;
                Ok(beside.status()?.json())
            }
            "commit" => {
                let message = text("message").trim();
                if message.is_empty() {
                    return Err("Write a commit message".into());
                }
                beside.git(&["commit", "-q", "-m", message], true)?;
                Ok(json!({"commit": beside.git(&["rev-parse", "HEAD"], false)?.trim()}))
            }
            "push" => {
                beside.push()?;
                Ok(beside.status()?.json())
            }
            "pull_request" => Ok(json!({"pull_request": beside.pull_request()?})),
            "open_pull_request" => Ok(json!({"url": beside.open_pull_request(
                text("title"),
                text("body"),
                input["draft"] == true,
            )?})),
            other => Err(format!("No action `{other}`")),
        }
    }
}

export!(Git::default);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_status_reads_the_branch_and_every_kind_of_change() {
        let out = [
            "# branch.oid 1234",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +2 -1",
            "1 .M N... 100644 100644 100644 aaa bbb src/lib.rs",
            "1 A. N... 000000 100644 100644 000 ccc docs/new file.md",
            "2 R. N... 100644 100644 100644 ddd eee R100 src/now.rs",
            "src/before.rs",
            "u UU N... 100644 100644 100644 100644 f g h conflict.txt",
            "? notes.txt",
        ]
        .join("\0");
        let status = parse_status(&out);
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.upstream.as_deref(), Some("origin/main"));
        assert_eq!((status.ahead, status.behind), (2, 1));
        let summary: Vec<_> = status
            .changes
            .iter()
            .map(|c| {
                (
                    c.path.as_str(),
                    c.from.as_deref(),
                    c.staged.as_str(),
                    c.unstaged.as_str(),
                )
            })
            .collect();
        assert_eq!(
            summary,
            vec![
                ("src/lib.rs", None, ".", "M"),
                ("docs/new file.md", None, "A", "."),
                ("src/now.rs", Some("src/before.rs"), "R", "."),
                ("conflict.txt", None, "U", "U"),
                ("notes.txt", None, ".", "?"),
            ]
        );
        assert_eq!(
            status.json()["changes"][2],
            json!({"path": "src/now.rs", "from": "src/before.rs", "staged": "R", "unstaged": "."})
        );
    }

    #[test]
    fn what_gh_says_is_said_in_a_sentence() {
        let signed_out = "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n";
        assert!(!gh_said(signed_out).contains('\n'));
        assert_ne!(gh_said(signed_out), signed_out.lines().next().unwrap());
        assert_eq!(
            gh_said("\nno git remotes found\nrun this in a repository\n"),
            "no git remotes found"
        );
        assert!(!gh_said("").is_empty());
    }

    #[test]
    fn a_detached_head_has_no_branch() {
        let status = parse_status("# branch.oid 1234\0# branch.head (detached)\0");
        assert_eq!(status, Status::default());
    }

    #[test]
    fn paths_are_named_inside_the_folder_only() {
        assert_eq!(
            paths(&json!({"paths": ["a.txt", "src/b.rs"]})).unwrap(),
            ["a.txt", "src/b.rs"]
        );
        for wrong in [
            json!({}),
            json!({"paths": []}),
            json!({"paths": ["../outside"]}),
            json!({"paths": ["ok.txt", "a/../../b"]}),
            json!({"paths": [""]}),
        ] {
            assert!(paths(&wrong).is_err(), "{wrong}");
        }
        #[cfg(unix)]
        assert!(paths(&json!({"paths": ["/etc/hosts"]})).is_err());
    }
}
