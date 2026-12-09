//! Git beside a session: what changed in its folder, staged and not, each change's diff, the
//! commit, the push and the branch's pull request. All of it through `git`, and GitHub's `gh`
//! for pull requests, run in the session's folder on the computer the session runs on.

use zerolux_extension::{Caller, Context, Extension, Program, Value, export, json, serde_json};

/// How long a push or a pull request may take: they wait for another computer.
const REMOTE_SECONDS: u64 = 600;

#[derive(Default)]
pub struct Git;

mod commit;
mod conflict;
mod discard;
mod history;
mod hunk;
mod network;
mod status;
pub use status::{Change, Status, parse_status};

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

impl Ended {
    fn error(&self) -> String {
        self.stderr
            .lines()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("Git failed")
            .to_owned()
    }
}

/// Every process goes through the caller's session, including repository discovery.
struct Beside<'a> {
    execute: &'a dyn Fn(Program<'_>) -> Result<zerolux_extension::Ran, String>,
    root: Option<String>,
}

impl<'a> Beside<'a> {
    /// Interpret paths on the session's operating system, even when the kernel is elsewhere.
    fn path<'p>(&self, path: &'p str) -> Result<&'p str, String> {
        let root = self.root.as_deref().unwrap_or_default();
        let windows = root.starts_with("//")
            || root.starts_with(r"\")
            || root.as_bytes().get(1) == Some(&b':');
        let outside = path.starts_with('/')
            || path.split('/').any(|part| part == "..")
            || (windows
                && (path.starts_with('\\')
                    || path.as_bytes().get(1) == Some(&b':')
                    || path.split(['/', '\\']).any(|part| part == "..")));
        if path.is_empty() || path.contains('\0') || outside {
            return Err("Name a path inside the repository".into());
        }
        Ok(path)
    }

    fn paths<'p>(&self, input: &'p Value) -> Result<Vec<&'p str>, String> {
        let names = input["paths"]
            .as_array()
            .filter(|names| !names.is_empty())
            .ok_or("Name the paths")?;
        names
            .iter()
            .map(|name| self.path(name.as_str().ok_or("Name a file")?))
            .collect()
    }

    fn discover(
        execute: &'a dyn Fn(Program<'_>) -> Result<zerolux_extension::Ran, String>,
    ) -> Result<Self, String> {
        let mut beside = Self {
            execute,
            root: None,
        };
        let found = beside.run("git", &["rev-parse", "--show-toplevel"], false, 60)?;
        if found.ok {
            let path = found.stdout.strip_suffix('\n').unwrap_or(&found.stdout);
            beside.root = Some(path.to_owned());
        } else if !(found.code == Some(128)
            && (found
                .stderr
                .starts_with("fatal: not a git repository (or any")
                || found.stderr.trim_end() == "fatal: this operation must be run in a work tree"))
        {
            return Err(found.error());
        }
        Ok(beside)
    }

    fn run(
        &self,
        program: &str,
        args: &[&str],
        writes: bool,
        seconds: u64,
    ) -> Result<Ended, String> {
        self.run_input(program, args, writes, seconds, None)
    }

    fn run_input(
        &self,
        program: &str,
        args: &[&str],
        writes: bool,
        seconds: u64,
        input: Option<&str>,
    ) -> Result<Ended, String> {
        let mut argv = Vec::new();
        if program == "git" {
            if let Some(root) = &self.root {
                argv.extend(["-C", root]);
            }
            argv.push("--literal-pathspecs");
            if !writes {
                argv.push("--no-optional-locks");
            }
        }
        argv.extend_from_slice(args);
        let ran = (self.execute)(Program {
            program,
            args: &argv,
            input,
            writes,
            seconds: Some(seconds),
            env: &[
                ("LC_ALL", "C"),
                ("GIT_TERMINAL_PROMPT", "0"),
                ("GH_PROMPT_DISABLED", "1"),
                ("GIT_EDITOR", ":"),
                ("GIT_SEQUENCE_EDITOR", ":"),
                ("GIT_MERGE_AUTOEDIT", "no"),
            ],
        })?;
        Ok(Ended {
            ok: ran.code == Some(0),
            code: ran.code,
            stdout: ran.stdout,
            stderr: ran.stderr,
        })
    }

    fn git(&self, args: &[&str], writes: bool) -> Result<String, String> {
        self.git_input(args, writes, None)
    }

    fn git_input(
        &self,
        args: &[&str],
        writes: bool,
        input: Option<&str>,
    ) -> Result<String, String> {
        let ended = self.run_input("git", args, writes, 60, input)?;
        if ended.ok
            || (ended.code == Some(1)
                && args.starts_with(&["diff"])
                && args
                    .iter()
                    .take_while(|arg| **arg != "--")
                    .any(|arg| *arg == "--no-index"))
        {
            Ok(ended.stdout)
        } else {
            Err(ended.error())
        }
    }

    /// GitHub's `gh` to its end, however it ended.
    fn gh(&self, args: &[&str], writes: bool) -> Result<Ended, String> {
        self.run("gh", args, writes, REMOTE_SECONDS)
            .map_err(|_| "Install GitHub's gh and sign in to it for pull requests".to_owned())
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
        let hunk = || json!({"path":text(),"hunk":{"type":"integer","minimum":0},"header":text()});
        let remote = |name, title, description| {
            let mut action = action(name, title, description, "write", json!({}));
            action["seconds"] = json!(REMOTE_SECONDS);
            action
        };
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
                    json!({"path": text(), "staged": {"type": "boolean"},"commit":text()})),
                action("stage", "Stage", "Stages paths' changes for the next commit", "write", named()),
                action("unstage", "Unstage", "Takes paths' changes out of the next commit; the folder keeps them", "write", named()),
                action("discard", "Discard", "Throws away paths' changes that are not staged", "destructive", named()),
                action("commit", "Commit", "Commits what is staged, with a message", "write", json!({"message":text(),"amend":{"type":"boolean"},"all":{"type":"boolean"}})),
                action("stage_hunk", "Stage hunk", "Stages one hunk", "write", hunk()),
                action("unstage_hunk", "Unstage hunk", "Removes one hunk from the index", "write", hunk()),
                action("discard_hunk", "Discard hunk", "Discards one working tree hunk", "destructive", hunk()),
                action("undo_discard", "Undo discard", "Restores discarded changes", "write", json!({"id":text()})),
                action("undo_commit", "Undo commit", "Returns the last unpublished commit to the index", "write", json!({})),
                action("history","History","Lists commits in pages","read",json!({"after":text(),"limit":{"type":"integer","minimum":1}})),
                action("commit_files","Commit files","Lists the files changed by a commit","read",json!({"oid":text()})),
                action("branches","Branches","Lists local and remote branches","read",json!({})),
                action("switch_branch","Switch branch","Checks out a branch","write",json!({"name":text()})),
                action("create_branch","Create branch","Creates and checks out a branch","write",json!({"name":text(),"from":text()})),
                action("resolve","Resolve conflict","Stages the selected side of a conflict","write",json!({"path":text(),"side":{"type":"string","enum":["ours","theirs"]}})),
                action("abort","Abort operation","Aborts the current Git operation","destructive",json!({})),
                action("continue","Continue operation","Continues the current Git operation","write",json!({})),
                remote("fetch", "Fetch", "Updates remote tracking branches"),
                remote("pull", "Pull", "Fast-forwards the branch from its upstream"),
                remote("push", "Push", "Pushes the branch or publishes it on origin"),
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
        let execute = |program: Program<'_>| context.run_in_session(&caller, session, program);
        let done = Beside::discover(&execute).and_then(|beside| self.run(&beside, name, &input));
        // Whoever shows this repository reads it again, whether the change went through or
        // stopped halfway.
        if matches!(
            name,
            "stage"
                | "unstage"
                | "discard"
                | "commit"
                | "push"
                | "stage_hunk"
                | "unstage_hunk"
                | "discard_hunk"
                | "undo_discard"
                | "undo_commit"
                | "fetch"
                | "pull"
                | "switch_branch"
                | "create_branch"
                | "resolve"
                | "abort"
                | "continue"
                | "open_pull_request"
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
            "count" => Ok(json!({"count": beside.count()?})),
            "diff" => {
                let path = input["path"].as_str().filter(|path| !path.is_empty());
                let diff = if let Some(oid) = input["commit"].as_str() {
                    beside.commit_diff(oid, path)?
                } else {
                    beside.diff(path, input["staged"] == true)?
                };
                Ok(json!({"diff":diff}))
            }
            "stage" => {
                beside.stage(&beside.paths(input)?)?;
                Ok(beside.status()?.json())
            }
            "unstage" => {
                beside.unstage(&beside.paths(input)?)?;
                Ok(beside.status()?.json())
            }
            "discard" => {
                let record = beside.discard(&beside.paths(input)?)?;
                let mut status = beside.status()?.json();
                status["discarded"] = record;
                Ok(status)
            }
            "commit" => beside.commit(input),
            "undo_commit" => beside.undo_commit(),
            "fetch" | "pull" | "push" => beside.remote_action(name),
            "pull_request" => Ok(json!({"pull_request": beside.pull_request()?})),
            "open_pull_request" => Ok(json!({"url": beside.open_pull_request(
                text("title"),
                text("body"),
                input["draft"] == true,
            )?})),
            "stage_hunk" | "unstage_hunk" => {
                let reverse = name == "unstage_hunk";
                let patch = beside.hunk_patch(input, reverse)?;
                beside.apply_hunk(&patch, true, reverse)?;
                Ok(json!({}))
            }
            "discard_hunk" => {
                let patch = beside.hunk_patch(input, false)?;
                Ok(json!({"discarded":beside.save_discard_hunk(text("path"), &patch)?}))
            }
            "undo_discard" => {
                beside.undo_discard(text("id"))?;
                Ok(json!({}))
            }
            "history" => {
                let limit = input
                    .get("limit")
                    .map(|v| v.as_u64().ok_or("Choose a positive page size"))
                    .transpose()?;
                beside.history(input["after"].as_str(), limit)
            }
            "commit_files" => beside.commit_files(text("oid")),
            "branches" => beside.branches(),
            "switch_branch" => {
                beside.switch_branch(text("name"))?;
                Ok(json!({}))
            }
            "create_branch" => {
                beside.create_branch(text("name"), input["from"].as_str())?;
                Ok(json!({}))
            }
            "resolve" => {
                beside.resolve(text("path"), text("side"))?;
                Ok(json!({}))
            }
            "abort" | "continue" => {
                beside.finish_operation(name == "abort")?;
                Ok(json!({}))
            }
            other => Err(format!("No action `{other}`")),
        }
    }
}

export!(Git::default);

#[cfg(test)]
mod legacy_tests {
    use super::*;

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
    fn paths_are_named_inside_the_folder_only() {
        let mut beside = Beside {
            root: Some("/work".into()),
            execute: &|_| unreachable!(),
        };
        assert!(beside.path(r"a\..\b").is_ok());
        beside.root = Some(r"C:\work".into());
        for path in [r"C:\outside", r"a\..\outside", r"\\server\path", r"\rooted"] {
            assert!(beside.path(path).is_err());
        }
        assert_eq!(
            beside
                .paths(&json!({"paths": ["a.txt", "src/b.rs"]}))
                .unwrap(),
            ["a.txt", "src/b.rs"]
        );
        for wrong in [
            json!({}),
            json!({"paths": []}),
            json!({"paths": ["../outside"]}),
            json!({"paths": ["ok.txt", "a/../../b"]}),
            json!({"paths": [""]}),
        ] {
            assert!(beside.paths(&wrong).is_err(), "{wrong}");
        }
        #[cfg(unix)]
        assert!(beside.paths(&json!({"paths": ["/etc/hosts"]})).is_err());
    }
}

#[cfg(test)]
mod tests;
