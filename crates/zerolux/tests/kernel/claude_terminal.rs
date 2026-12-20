//! Terminal-origin Claude recovery through real discovery/hire/reconnect, with fake native
//! processes and history. No real Claude executable, model, credentials or personal session.
#![cfg(unix)]

use nix::{
    sys::signal::{Signal, killpg},
    unistd::Pid,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::unix::{
        fs::{PermissionsExt, symlink},
        net::UnixStream,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

use crate::fixture::Fixture;

struct Terminal {
    process: Fixture,
    socket: PathBuf,
}
impl Drop for Terminal {
    fn drop(&mut self) {
        let _ = nix::sys::signal::kill(Pid::from_raw(self.process.id() as i32), Signal::SIGKILL);
        let _ = fs::remove_file(&self.socket);
    }
}
struct Hosts(PathBuf);
impl Drop for Hosts {
    fn drop(&mut self) {
        let Ok(entries) = fs::read_dir(&self.0) else {
            return;
        };
        for entry in entries.flatten() {
            if entry.path().extension().and_then(|v| v.to_str()) != Some("json") {
                continue;
            }
            let Ok(bytes) = fs::read(entry.path()) else {
                continue;
            };
            let Ok(d) = serde_json::from_slice::<Value>(&bytes) else {
                continue;
            };
            let Some(endpoint) = d["endpoint"].as_str() else {
                continue;
            };
            let Ok(mut socket) = UnixStream::connect(endpoint) else {
                continue;
            };
            let _ = socket.set_read_timeout(Some(Duration::from_secs(1)));
            if writeln!(
                socket,
                "{}",
                json!({"method":"describe","nonce":d["nonce"]})
            )
            .is_err()
            {
                continue;
            }
            let mut line = String::new();
            if BufReader::new(socket).read_line(&mut line).is_err() {
                continue;
            }
            let Ok(reply) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if reply["instance_id"] == d["instance_id"]
                && reply["native_session_id"] == d["native_session_id"]
                && let Some(pid) = d["pid"].as_i64()
            {
                let _ = killpg(Pid::from_raw(pid as i32), Signal::SIGTERM);
            }
        }
    }
}
use crate::owner;

fn executable(name: &str) -> PathBuf {
    std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|dir| dir.join(name))
        .find(|path| path.is_file())
        .unwrap_or_else(|| panic!("Install {name} for isolated integration tests"))
        .canonicalize()
        .unwrap()
}
fn script(path: &Path, body: &str) {
    fs::write(path, body).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
}
fn isolated(command: &mut Command, root: &Path) {
    command
        .env_clear()
        .env("HOME", root.join("home"))
        .env("TMPDIR", root)
        .env(
            "PATH",
            format!(
                "{}:{}:/usr/bin:/bin",
                root.join("bin").display(),
                owner::bun_dir().display()
            ),
        )
        .env("CODEX_HOME", root.join("home/.codex"))
        .env("CLAUDE_CONFIG_DIR", root.join("home/.claude"))
        .current_dir(root.join("work"))
        .stdin(Stdio::null());
}
fn start(root: &Path, port: u16) -> Fixture {
    let log = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("kernel.log"))
        .unwrap();
    let mut command = Command::new(env!("CARGO_BIN_EXE_zerolux"));
    command
        .args(["serve", "--port", &port.to_string(), "--database"])
        .arg(root.join("fixture.db"))
        .arg("--web-dir")
        .arg(root.join("work"))
        .args(owner::auth_entry_args());
    isolated(&mut command, root);
    command
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log));
    Fixture::spawn(command)
}
async fn ready(client: &reqwest::Client, base: &str) {
    for _ in 0..400 {
        if client
            .get(format!("{base}/api/health"))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
        {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("Fixture kernel did not start");
}
async fn api(client: &reqwest::Client, base: &str, path: &str, body: Option<Value>) -> Value {
    let request = body.map_or_else(
        || client.get(format!("{base}/api{path}")),
        |b| client.post(format!("{base}/api{path}")).json(&b),
    );
    let response = request.send().await.unwrap();
    let status = response.status();
    let text = response.text().await.unwrap();
    assert!(status.is_success(), "{path}: {status}: {text}");
    serde_json::from_str(&text).unwrap()
}
async fn wait(
    client: &reqwest::Client,
    base: &str,
    path: &str,
    predicate: impl Fn(&Value) -> bool,
) -> Value {
    tokio::time::timeout(Duration::from_secs(35), async {
        loop {
            let value = api(client, base, path, None).await;
            if predicate(&value) {
                return value;
            }
            tokio::time::sleep(Duration::from_millis(80)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("Fixture state did not settle at {path}"))
}
async fn until(predicate: impl Fn() -> bool) {
    for _ in 0..400 {
        if predicate() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("Fixture process did not reach the expected state");
}
fn trace(root: &Path) -> Vec<Value> {
    fs::read_to_string(root.join("work/runner-trace.jsonl"))
        .unwrap_or_default()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn entrusted_terminal_is_resumed_after_exit_without_changing_context() {
    let temporary = tempfile::Builder::new()
        .prefix("zct-")
        .tempdir_in("/tmp")
        .unwrap();
    let root = temporary.path().canonicalize().unwrap();
    for dir in ["bin", "home", "work"] {
        fs::create_dir(root.join(dir)).unwrap();
    }
    let bun = executable("bun");
    symlink(
        executable("livekit-server"),
        root.join("bin/livekit-server"),
    )
    .unwrap();
    script(&root.join("bin/codex"), "#!/bin/sh\nexit 1\n");
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../harnesses/claude/src/fixtures")
        .canonicalize()
        .unwrap();
    script(
        &root.join("bin/bun"),
        &format!(
            "#!/bin/sh\ncase \"$1\" in */harnesses/claude/src/runner.ts) shift; exec \"{}\" \"{}\" \"$@\" ;; *) exec \"{}\" \"$@\" ;; esac\n",
            bun.display(),
            fixtures.join("owned-harness.ts").display(),
            bun.display()
        ),
    );
    let native = uuid::Uuid::new_v4().to_string();
    let workspace = root.join("work");
    let mut command = Command::new(&bun);
    command
        .arg(fixtures.join("terminal-harness.ts"))
        .arg(&workspace)
        .arg(&native);
    isolated(&mut command, &root);
    command.stdout(Stdio::null()).stderr(Stdio::null());
    let process = Fixture::spawn(command);
    let pid = process.id();
    let mut terminal = Terminal {
        process,
        socket: format!("/tmp/cc-socks/{pid}.sock").into(),
    };
    until(|| workspace.join("terminal-ready").is_file()).await;
    script(
        &root.join("bin/claude"),
        &format!(
            "#!/bin/sh\nprintf '%s\\n' '{}'\n",
            json!([
                {"sessionId":native,"cwd":workspace,"pid":pid,"kind":"interactive","name":"Terminal fixture"}
            ])
        ),
    );
    let _hosts = Hosts(root.join("links/claude"));
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let base = format!("http://127.0.0.1:{port}");
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(75))
        .build()
        .unwrap();
    let kernel = start(&root, port);
    ready(&client, &base).await;
    let base = owner::workspace(&base, &root).await;
    let client = owner::client(&base, Duration::from_secs(75)).await;
    let discovered = api(&client, &base, "/sessions/discover", None).await;
    let candidate = discovered["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["native_session_id"] == native && s["availability"] == "attachable")
        .unwrap();
    let hired = api(
        &client,
        &base,
        "/sessions/attach",
        Some(json!({"discovered_session_id":candidate["id"],"name":"Entrusted Claude"})),
    )
    .await;
    let original = hired["session"]["id"].as_str().unwrap();
    let actor = hired["actor"]["id"].as_str().unwrap();
    assert_eq!(hired["session"]["origin"], "attached");
    assert!(
        trace(&root).is_empty(),
        "Hire must not launch a managed session"
    );
    let chat = api(&client, &base, "/conversations", Some(json!({"kind":"dm","title":"Terminal continuity","members":[{"actor_id":actor,"session_id":original}]}))).await;
    let messages = format!(
        "/conversations/{}/messages",
        chat["conversation"]["id"].as_str().unwrap()
    );
    api(&client, &base, &messages, Some(json!({"id":uuid::Uuid::new_v4().to_string(),"text":"Input delivered in the terminal."}))).await;
    wait(&client, &base, &messages, |v| {
        v["messages"][0]["deliveries"][0]["status"] == "read"
    })
    .await;
    assert!(trace(&root).is_empty());
    let history = root.join(format!(
        "home/.claude/projects/terminal-fixture/{native}.jsonl"
    ));
    let before = fs::read(&history).unwrap();
    let history_hash = format!("{:x}", Sha256::digest(&before));
    nix::sys::signal::kill(Pid::from_raw(terminal.process.id() as i32), Signal::SIGKILL).unwrap();
    terminal.process.0.wait().await.unwrap();
    assert!(
        terminal.socket.exists(),
        "Leave a stale native inbox, as a terminal crash can"
    );
    // No Resume call, manual relink or kernel restart: the production reconnect loop acts.
    // The same session continues, now through the owned runner.
    let sessions = wait(&client, &base, "/sessions", |v| {
        v["sessions"].as_array().unwrap().iter().any(|s| {
            s["native_session_id"] == native && s["origin"] == "owned" && s["status"] == "connected"
        })
    })
    .await;
    let resumed = sessions["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["status"] == "connected")
        .unwrap();
    let id = resumed["id"].as_str().unwrap();
    assert_eq!(id, original, "one session per native context");
    assert_eq!(resumed["native_session_id"], native);
    assert_eq!(resumed["actor_id"], actor);
    assert_eq!(resumed["workspace"], workspace.to_str().unwrap());
    assert_eq!(resumed["origin"], "owned");
    until(|| trace(&root).iter().any(|r| r["event"] == "start")).await;
    let rows = trace(&root);
    let starts: Vec<_> = rows.iter().filter(|r| r["event"] == "start").collect();
    assert_eq!(starts.len(), 1);
    assert_eq!(starts[0]["resume"], true);
    assert_eq!(
        starts[0]["mode"], "auto",
        "Recovery must preserve the native terminal's mode"
    );
    assert_eq!(starts[0]["session"], native);
    assert_eq!(starts[0]["history"], history_hash);
    assert!(
        !rows.iter().any(|r| r["event"] == "input"),
        "No startup prompt or old-input replay"
    );
    assert_eq!(fs::read(&history).unwrap(), before);
    let messages_now = api(&client, &base, &messages, None).await;
    assert_eq!(
        messages_now["messages"][0]["deliveries"][0]["status"],
        "read"
    );
    api(&client, &base, &messages, Some(json!({"id":uuid::Uuid::new_v4().to_string(),"text":"Fresh input after terminal closure."}))).await;
    let approvals = wait(&client, &base, "/chat/approvals", |v| {
        v["approvals"].as_array().is_some_and(|a| !a.is_empty())
    })
    .await;
    api(
        &client,
        &base,
        &format!(
            "/chat/approvals/{}/decision",
            approvals["approvals"][0]["id"].as_str().unwrap()
        ),
        Some(json!({"decision":"allow"})),
    )
    .await;
    wait(&client, &base, &messages, |v| {
        v["messages"]
            .as_array()
            .is_some_and(|rows| rows.iter().any(|r| r["text"] == "Fixture operation done."))
    })
    .await;
    // What started it so far: the fixture's code is never the one this kernel activated, so
    // a settings refresh that finds it at rest may update it, and it starts again at the next
    // input. Nothing starts it after Stop.
    let count_starts = |rows: &[Value]| rows.iter().filter(|r| r["event"] == "start").count();
    let started = count_starts(&trace(&root));
    let stopped = api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    assert!(stopped["session"]["attention_reason"].is_null());
    drop(kernel);
    let _kernel = start(&root, port);
    ready(&client, &base).await;
    // Longer than the relink a kernel runs as it starts: explicit Stop stays stopped. Every
    // later sweep runs the same relink, on the same sessions.
    tokio::time::sleep(Duration::from_secs(3)).await;
    let sessions = api(&client, &base, "/sessions", None).await;
    assert!(
        sessions["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["status"] == "stopped")
    );
    let rows = trace(&root);
    assert_eq!(
        count_starts(&rows),
        started,
        "the stopped session was started again: {rows:?}\nFixture kernel: {}",
        fs::read_to_string(root.join("kernel.log")).unwrap_or_default()
    );
}

/// A Claude Code open in a terminal, a fixture of one, and a fixture kernel its person linked
/// it to as it runs there: nothing of ZeroLux runs it. Dropped in this order: the kernel, the
/// runners it started, the terminal, their folder.
struct Linked {
    _kernel: Fixture,
    _hosts: Hosts,
    terminal: Option<Terminal>,
    client: reqwest::Client,
    base: String,
    root: PathBuf,
    workspace: PathBuf,
    history: PathBuf,
    native: String,
    pid: u32,
    session: String,
    _temporary: tempfile::TempDir,
}

/// What Claude Code lists of the terminal's session: `status` is `idle` between its turns.
/// Written whole, then put in place: the kernel never reads half of it.
fn list(root: &Path, workspace: &Path, native: &str, pid: u32, status: &str) {
    listed(root, workspace, native, &[(pid, status)]);
}

/// What Claude Code lists of a session open more than once, each an interactive one by its
/// process: the one a runner of ZeroLux's runs is listed as the one in a terminal is.
fn listed(root: &Path, workspace: &Path, native: &str, open: &[(u32, &str)]) {
    let next = root.join("bin/claude.next");
    let sessions: Vec<Value> = open
        .iter()
        .map(|(pid, status)| {
            json!({"sessionId":native,"cwd":workspace,"pid":pid,"kind":"interactive","name":"Terminal fixture","status":status})
        })
        .collect();
    script(
        &next,
        &format!("#!/bin/sh\nprintf '%s\\n' '{}'\n", json!(sessions)),
    );
    fs::rename(next, root.join("bin/claude")).unwrap();
}

async fn linked(status: &str) -> Linked {
    let temporary = tempfile::Builder::new()
        .prefix("zct-")
        .tempdir_in("/tmp")
        .unwrap();
    let root = temporary.path().canonicalize().unwrap();
    for dir in ["bin", "home", "work"] {
        fs::create_dir(root.join(dir)).unwrap();
    }
    let bun = executable("bun");
    symlink(
        executable("livekit-server"),
        root.join("bin/livekit-server"),
    )
    .unwrap();
    script(&root.join("bin/codex"), "#!/bin/sh\nexit 1\n");
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../harnesses/claude/src/fixtures")
        .canonicalize()
        .unwrap();
    script(
        &root.join("bin/bun"),
        &format!(
            "#!/bin/sh\ncase \"$1\" in */harnesses/claude/src/runner.ts) shift; exec \"{}\" \"{}\" \"$@\" ;; *) exec \"{}\" \"$@\" ;; esac\n",
            bun.display(),
            fixtures.join("owned-harness.ts").display(),
            bun.display()
        ),
    );
    let native = uuid::Uuid::new_v4().to_string();
    let workspace = root.join("work");
    let mut command = Command::new(&bun);
    command
        .arg(fixtures.join("terminal-harness.ts"))
        .arg(&workspace)
        .arg(&native);
    isolated(&mut command, &root);
    command.stdout(Stdio::null()).stderr(Stdio::null());
    let process = Fixture::spawn(command);
    let pid = process.id();
    let terminal = Terminal {
        process,
        socket: format!("/tmp/cc-socks/{pid}.sock").into(),
    };
    until(|| workspace.join("terminal-ready").is_file()).await;
    list(&root, &workspace, &native, pid, status);
    let hosts = Hosts(root.join("links/claude"));
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let base = format!("http://127.0.0.1:{port}");
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(75))
        .build()
        .unwrap();
    let kernel = start(&root, port);
    ready(&client, &base).await;
    let base = owner::workspace(&base, &root).await;
    let client = owner::client(&base, Duration::from_secs(75)).await;
    let discovered = api(&client, &base, "/sessions/discover", None).await;
    let candidate = discovered["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["native_session_id"] == native.as_str() && s["availability"] == "attachable")
        .unwrap();
    let hired = api(
        &client,
        &base,
        "/sessions/attach",
        Some(json!({"discovered_session_id":candidate["id"],"name":"Entrusted Claude"})),
    )
    .await;
    assert_eq!(hired["session"]["origin"], "attached");
    assert!(trace(&root).is_empty(), "nothing of ZeroLux runs it yet");
    Linked {
        _kernel: kernel,
        _hosts: hosts,
        terminal: Some(terminal),
        client,
        base,
        history: root.join(format!(
            "home/.claude/projects/terminal-fixture/{native}.jsonl"
        )),
        root,
        workspace,
        session: hired["session"]["id"].as_str().unwrap().to_owned(),
        native,
        pid,
        _temporary: temporary,
    }
}

impl Linked {
    /// Reaps the terminal's Claude Code when it ends, as the shell of its terminal does: how
    /// it ended.
    fn reaped(&mut self) -> tokio::task::JoinHandle<(Terminal, std::process::ExitStatus)> {
        let mut terminal = self.terminal.take().unwrap();
        tokio::spawn(async move {
            let status = terminal.process.0.wait().await.unwrap();
            (terminal, status)
        })
    }

    /// The session once ZeroLux runs it itself: the same one, connected.
    async fn under_zerolux(&self) -> Value {
        let sessions = wait(&self.client, &self.base, "/sessions", |v| {
            v["sessions"].as_array().unwrap().iter().any(|s| {
                s["native_session_id"] == self.native.as_str()
                    && s["origin"] == "owned"
                    && s["status"] == "connected"
            })
        })
        .await;
        let all = sessions["sessions"].as_array().unwrap();
        assert_eq!(all.len(), 1, "one session per native context");
        assert_eq!(all[0]["id"], self.session.as_str());
        all[0].clone()
    }

    /// What ZeroLux's runner was given as input, once it was given some.
    async fn inputs(&self) -> Vec<Value> {
        let root = self.root.clone();
        until(move || trace(&root).iter().any(|r| r["event"] == "input")).await;
        trace(&self.root)
            .into_iter()
            .filter(|r| r["event"] == "input")
            .collect()
    }

    /// A turn runs in the terminal, as its person typing there starts one.
    async fn turn_running(&self) {
        let mut history = fs::OpenOptions::new()
            .append(true)
            .open(&self.history)
            .unwrap();
        writeln!(
            history,
            "{}",
            json!({"type":"user","sessionId":self.native,"cwd":self.workspace,"origin":{"kind":"human"},"message":{"role":"user","content":"Typed in the terminal."}})
        )
        .unwrap();
        wait(&self.client, &self.base, "/sessions", |v| {
            v["sessions"][0]["activity"] == "working"
        })
        .await;
    }
}

fn running(pid: u32) -> bool {
    nix::sys::signal::kill(Pid::from_raw(pid as i32), None).is_ok()
}

/// The times ZeroLux's runner started a Claude Code for the session.
fn starts(root: &Path) -> Vec<Value> {
    trace(root)
        .into_iter()
        .filter(|r| r["event"] == "start")
        .collect()
}

impl Linked {
    /// What its person writes to it from ZeroLux.
    async fn written(&self, text: &str) {
        api(
            &self.client,
            &self.base,
            &format!("/sessions/{}/input", self.session),
            Some(json!({ "text": text })),
        )
        .await;
    }

    /// The turn that runs under ZeroLux ends: what it asks is allowed, and the session rests.
    async fn rests_under_zerolux(&self) {
        let approvals = wait(&self.client, &self.base, "/chat/approvals", |v| {
            v["approvals"].as_array().is_some_and(|a| !a.is_empty())
        })
        .await;
        api(
            &self.client,
            &self.base,
            &format!(
                "/chat/approvals/{}/decision",
                approvals["approvals"][0]["id"].as_str().unwrap()
            ),
            Some(json!({"decision":"allow"})),
        )
        .await;
        wait(&self.client, &self.base, "/sessions", |v| {
            v["sessions"][0]["activity"] == "idle"
        })
        .await;
    }

    /// Its person opens the session again by hand, in a terminal: another Claude Code on the
    /// same session, beside `ours`, the one ZeroLux's runner runs. Claude Code lists both.
    /// Something is done there, which its record then holds: how the record is from then on.
    async fn opened_again(&mut self, ours: u32) -> String {
        let ready = self.workspace.join("terminal-ready");
        fs::remove_file(&ready).unwrap();
        let fixtures = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../harnesses/claude/src/fixtures")
            .canonicalize()
            .unwrap();
        let mut command = Command::new(executable("bun"));
        command
            .arg(fixtures.join("terminal-harness.ts"))
            .arg(&self.workspace)
            .arg(&self.native);
        isolated(&mut command, &self.root);
        command.stdout(Stdio::null()).stderr(Stdio::null());
        let process = Fixture::spawn(command);
        self.pid = process.id();
        self.terminal = Some(Terminal {
            process,
            socket: format!("/tmp/cc-socks/{}.sock", self.pid).into(),
        });
        until(|| ready.is_file()).await;
        let mut history = fs::OpenOptions::new()
            .append(true)
            .open(&self.history)
            .unwrap();
        for line in [
            json!({"type":"user","sessionId":self.native,"cwd":self.workspace,"origin":{"kind":"human"},"message":{"role":"user","content":"Typed in the terminal it was opened in again."}}),
            json!({"type":"assistant","sessionId":self.native,"cwd":self.workspace,"message":{"role":"assistant","content":[{"type":"text","text":"Done there."}]}}),
            json!({"type":"system","subtype":"turn_duration","sessionId":self.native}),
        ] {
            writeln!(history, "{line}").unwrap();
        }
        listed(
            &self.root,
            &self.workspace,
            &self.native,
            &[(ours, "idle"), (self.pid, "idle")],
        );
        format!("{:x}", Sha256::digest(fs::read(&self.history).unwrap()))
    }

    /// Taken under ZeroLux by what its person wrote, and at rest there: the Claude Code that
    /// ZeroLux's runner runs for it, by its process.
    async fn taken_and_at_rest(&mut self) -> u32 {
        let ended = self.reaped();
        self.written("Written from ZeroLux.").await;
        tokio::time::timeout(Duration::from_secs(20), ended)
            .await
            .expect("the terminal's Claude Code did not end")
            .unwrap();
        self.under_zerolux().await;
        self.rests_under_zerolux().await;
        let started = starts(&self.root);
        assert_eq!(started.len(), 1);
        let ours = started[0]["native_pid"].as_u64().unwrap() as u32;
        assert!(running(ours));
        ours
    }
}

/// A session ZeroLux took under its runner, opened again by hand in a terminal and worked in
/// there: the runner's own Claude Code, kept from before, knows nothing of that work. What its
/// person then writes from ZeroLux ends the one they opened, as closing its terminal does, and
/// reaches a Claude Code started again from the record as it is now; the one kept from before
/// is gone.
#[tokio::test(flavor = "multi_thread")]
async fn a_claude_code_under_zerolux_opened_again_by_hand_is_taken_again_knowing_what_was_done_there()
 {
    use std::os::unix::process::ExitStatusExt;
    let mut fixture = linked("idle").await;
    let ours = fixture.taken_and_at_rest().await;
    let record = fixture.opened_again(ours).await;
    let ended = fixture.reaped();
    fixture.written("Written from ZeroLux again.").await;
    let (_terminal, status) = tokio::time::timeout(Duration::from_secs(40), ended)
        .await
        .expect("the Claude Code opened again by hand did not end")
        .unwrap();
    assert_eq!(status.signal(), Some(nix::libc::SIGHUP));
    fixture.under_zerolux().await;
    let root = fixture.root.clone();
    until(move || starts(&root).len() == 2).await;
    let started = starts(&fixture.root);
    assert_eq!(started[1]["resume"], true);
    assert_eq!(started[1]["session"], fixture.native.as_str());
    // From the record with what was done in the terminal, and with the permissions it has.
    assert_eq!(started[1]["history"], record.as_str());
    assert_eq!(started[1]["mode"], "auto");
    assert_ne!(started[1]["pid"], started[0]["pid"]);
    until(move || !running(ours)).await;
    // Their words reached the one started again, once, as their own.
    let root = fixture.root.clone();
    until(move || {
        trace(&root)
            .iter()
            .filter(|r| r["event"] == "input")
            .count()
            == 2
    })
    .await;
    let inputs = fixture.inputs().await;
    assert_eq!(inputs[1]["pid"], started[1]["pid"]);
    assert!(inputs.iter().all(|input| input["origin"] == "human"));
}

/// The same, with nothing written from ZeroLux: within a while the session goes back to where
/// its person opened it. The runner's own Claude Code is ended, at rest; the one they opened
/// is never touched, and nothing is started again.
#[tokio::test(flavor = "multi_thread")]
async fn a_claude_code_under_zerolux_opened_again_by_hand_goes_back_to_where_it_is_open_and_is_left_running()
 {
    let mut fixture = linked("idle").await;
    let ours = fixture.taken_and_at_rest().await;
    let record = fixture.opened_again(ours).await;
    tokio::time::timeout(Duration::from_secs(90), async {
        loop {
            let sessions = api(&fixture.client, &fixture.base, "/sessions", None).await;
            let all = sessions["sessions"].as_array().unwrap();
            assert_eq!(all.len(), 1, "one session per native context");
            if all[0]["origin"] == "attached" && all[0]["status"] == "connected" {
                assert_eq!(all[0]["id"], fixture.session.as_str());
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    })
    .await
    .unwrap_or_else(|_| {
        panic!(
            "the session did not go back to where it was opened again\nFixture kernel: {}",
            fs::read_to_string(fixture.root.join("kernel.log")).unwrap_or_default()
        )
    });
    until(move || !running(ours)).await;
    assert!(running(fixture.pid));
    assert_eq!(starts(&fixture.root).len(), 1);
    // Nothing reached the one they opened as another session's message.
    assert_eq!(
        format!("{:x}", Sha256::digest(fs::read(&fixture.history).unwrap())),
        record
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn what_its_person_writes_to_a_claude_code_in_a_terminal_reaches_it_under_zerolux_as_theirs()
{
    use std::os::unix::process::ExitStatusExt;
    let mut fixture = linked("idle").await;
    let before = fs::read(&fixture.history).unwrap();
    let ended = fixture.reaped();
    api(
        &fixture.client,
        &fixture.base,
        &format!("/sessions/{}/input", fixture.session),
        Some(json!({"text":"Written from ZeroLux."})),
    )
    .await;
    // Its terminal's Claude Code is ended as closing the terminal ends it.
    let (_terminal, status) = tokio::time::timeout(Duration::from_secs(20), ended)
        .await
        .expect("the terminal's Claude Code did not end")
        .unwrap();
    assert_eq!(status.signal(), Some(nix::libc::SIGHUP));
    // The same session goes on under ZeroLux, with the permissions its terminal had.
    fixture.under_zerolux().await;
    let inputs = fixture.inputs().await;
    let rows = trace(&fixture.root);
    let starts: Vec<_> = rows.iter().filter(|r| r["event"] == "start").collect();
    assert_eq!(starts.len(), 1);
    assert_eq!(starts[0]["resume"], true);
    assert_eq!(starts[0]["session"], fixture.native.as_str());
    assert_eq!(starts[0]["mode"], "auto");
    // Their words reach it once, as their own.
    assert_eq!(inputs.len(), 1, "{rows:?}");
    assert_eq!(inputs[0]["origin"], "human");
    // Nothing reached the terminal's Claude Code as another session's message.
    assert_eq!(fs::read(&fixture.history).unwrap(), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn compact_from_zerolux_reaches_a_claude_code_in_a_terminal_as_its_person_typing_it() {
    use std::os::unix::process::ExitStatusExt;
    let mut fixture = linked("idle").await;
    let before = fs::read(&fixture.history).unwrap();
    let ended = fixture.reaped();
    let started = api(
        &fixture.client,
        &fixture.base,
        &format!("/sessions/{}/compact", fixture.session),
        Some(json!({})),
    )
    .await;
    assert_eq!(started["started"], true);
    let (_terminal, status) = tokio::time::timeout(Duration::from_secs(20), ended)
        .await
        .expect("the terminal's Claude Code did not end")
        .unwrap();
    assert_eq!(status.signal(), Some(nix::libc::SIGHUP));
    // Claude Code's own command, as its person's input to the session ZeroLux now runs.
    fixture.under_zerolux().await;
    let inputs = fixture.inputs().await;
    assert_eq!(inputs.len(), 1);
    assert_eq!(inputs[0]["origin"], "human");
    assert_eq!(fs::read(&fixture.history).unwrap(), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_written_while_a_turn_runs_in_the_terminal_waits_for_it_and_goes_under_zerolux_as_it_ends()
 {
    use std::os::unix::process::ExitStatusExt;
    let mut fixture = linked("busy").await;
    fixture.turn_running().await;
    let before = fs::read(&fixture.history).unwrap();
    let queue = format!("/sessions/{}/queue", fixture.session);
    let taken = api(
        &fixture.client,
        &fixture.base,
        &format!("/sessions/{}/input", fixture.session),
        Some(json!({"text":"Written meanwhile from ZeroLux."})),
    )
    .await;
    // It waits in ZeroLux, said why: nothing is ended, nothing of ZeroLux runs the session,
    // and the terminal's Claude Code is told nothing.
    assert!(taken["queued"].is_object(), "{taken}");
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert!(running(fixture.pid));
    assert!(trace(&fixture.root).is_empty());
    assert_eq!(fs::read(&fixture.history).unwrap(), before);
    let waiting = api(&fixture.client, &fixture.base, &queue, None).await;
    assert_eq!(waiting["queue"].as_array().unwrap().len(), 1);
    assert!(waiting["error"].is_string(), "{waiting}");
    // The turn ends in the terminal: nobody writes again, and the session is taken.
    let ended = fixture.reaped();
    list(
        &fixture.root,
        &fixture.workspace,
        &fixture.native,
        fixture.pid,
        "idle",
    );
    writeln!(
        fs::OpenOptions::new()
            .append(true)
            .open(&fixture.history)
            .unwrap(),
        "{}",
        json!({"type":"system","subtype":"turn_duration","sessionId":fixture.native})
    )
    .unwrap();
    let (_terminal, status) = tokio::time::timeout(Duration::from_secs(40), ended)
        .await
        .expect("the terminal's Claude Code did not end once its turn had")
        .unwrap();
    assert_eq!(status.signal(), Some(nix::libc::SIGHUP));
    fixture.under_zerolux().await;
    let inputs = fixture.inputs().await;
    assert_eq!(inputs.len(), 1);
    assert_eq!(inputs[0]["origin"], "human");
    wait(&fixture.client, &fixture.base, &queue, |v| {
        v["queue"].as_array().is_some_and(|queue| queue.is_empty())
    })
    .await;
}

/// With a turn running in the terminal and words of its person waiting for it in ZeroLux,
/// `stop` stops that turn from ZeroLux: the terminal's Claude Code ends as closing its terminal
/// ends it, and the session goes on under ZeroLux, where what is handed to it is theirs.
/// `stop` says whether what waited is then the session's next turn by itself.
async fn stopped_from_zerolux(stop: impl AsyncFnOnce(&Linked) -> bool) {
    use std::os::unix::process::ExitStatusExt;
    let mut fixture = linked("busy").await;
    fixture.turn_running().await;
    let taken = api(
        &fixture.client,
        &fixture.base,
        &format!("/sessions/{}/input", fixture.session),
        Some(json!({"text":"Written meanwhile from ZeroLux."})),
    )
    .await;
    assert!(taken["queued"].is_object(), "{taken}");
    let ended = fixture.reaped();
    let emptied = stop(&fixture).await;
    let (_terminal, status) = tokio::time::timeout(Duration::from_secs(20), ended)
        .await
        .expect("the terminal's Claude Code did not end")
        .unwrap();
    assert_eq!(status.signal(), Some(nix::libc::SIGHUP));
    fixture.under_zerolux().await;
    if emptied {
        wait(
            &fixture.client,
            &fixture.base,
            &format!("/sessions/{}/queue", fixture.session),
            |v| v["queue"].as_array().is_some_and(|queue| queue.is_empty()),
        )
        .await;
    }
    let inputs = fixture.inputs().await;
    assert!(
        inputs.iter().all(|input| input["origin"] == "human"),
        "{:?}",
        trace(&fixture.root)
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn interrupt_stops_the_turn_that_runs_in_the_terminal_and_the_session_goes_on_under_zerolux()
{
    stopped_from_zerolux(async |fixture| {
        let stopped = api(
            &fixture.client,
            &fixture.base,
            &format!("/sessions/{}/interrupt", fixture.session),
            Some(json!({})),
        )
        .await;
        assert_eq!(stopped["interrupted"], true);
        // What waited for that turn is the session's next one, by itself.
        true
    })
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn stop_and_send_stops_the_turn_that_runs_in_the_terminal_as_interrupt_does() {
    stopped_from_zerolux(async |fixture| {
        api(
            &fixture.client,
            &fixture.base,
            &format!("/sessions/{}/input", fixture.session),
            Some(json!({"text":"Stop, and read this.","mode":"interrupt"})),
        )
        .await;
        // Its words start the turn; what waited before goes after it, as in any session.
        false
    })
    .await;
}
