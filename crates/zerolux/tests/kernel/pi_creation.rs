//! Production pi creation/reconnect path; isolated fake native pi, real extension, no model.
#![cfg(unix)]
use nix::{
    sys::signal::{Signal, kill, killpg},
    unistd::Pid,
};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    os::unix::{
        fs::{PermissionsExt, symlink},
        net::UnixStream,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use crate::fixture::Fixture;

struct Diagnostics(PathBuf);
impl Drop for Diagnostics {
    fn drop(&mut self) {
        if !std::thread::panicking() {
            return;
        }
        eprintln!(
            "Fixture kernel: {}",
            fs::read_to_string(self.0.join("kernel.log")).unwrap_or_default()
        );
        if let Ok(files) = fs::read_dir(self.0.join("links/pi")) {
            for file in files.flatten() {
                if file.path().extension().and_then(|x| x.to_str()) == Some("log") {
                    eprintln!(
                        "Fixture host: {}",
                        fs::read_to_string(file.path()).unwrap_or_default()
                    );
                }
            }
        }
    }
}
struct Hosts(PathBuf);
impl Drop for Hosts {
    fn drop(&mut self) {
        let Ok(files) = fs::read_dir(&self.0) else {
            return;
        };
        for file in files.flatten() {
            if file.path().extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Ok(bytes) = fs::read(file.path()) else {
                continue;
            };
            let Ok(d) = serde_json::from_slice::<Value>(&bytes) else {
                continue;
            };
            let Some(endpoint) = d["endpoint"].as_str() else {
                continue;
            };
            // Authenticate the fixture's still-live host before touching its process group.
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
    let output = Command::new("/usr/bin/which").arg(name).output().unwrap();
    assert!(
        output.status.success(),
        "Install {name} for isolated integration tests"
    );
    PathBuf::from(String::from_utf8(output.stdout).unwrap().trim())
}
fn script(path: &Path, body: &str) {
    fs::write(path, body).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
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
        .args(owner::auth_entry_args())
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
        .stdin(Stdio::null())
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log));
    Fixture::spawn(command)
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
async fn ready(client: &reqwest::Client, base: &str) {
    for _ in 0..200 {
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
    panic!("fixture kernel readiness");
}
fn starts(root: &Path) -> Vec<Value> {
    fs::read_to_string(root.join("home/native-starts.jsonl"))
        .unwrap_or_default()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}
async fn connected(client: &reqwest::Client, base: &str, native: &str) -> Value {
    for _ in 0..200 {
        let list = api(client, base, "/sessions", None).await;
        if let Some(session) = list["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["native_session_id"] == native && s["status"] == "connected")
        {
            return session.clone();
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("pi reconnect did not complete");
}

fn fixture_workspace() -> (tempfile::TempDir, PathBuf) {
    // macOS sockaddr_un is short; even a canonicalized TMPDIR must fit its socket path.
    let temporary = tempfile::Builder::new()
        .prefix("zpi-")
        .tempdir_in("/tmp")
        .unwrap();
    let root = temporary.path().canonicalize().unwrap();
    for name in ["home", "work", "bin"] {
        fs::create_dir_all(root.join(name)).unwrap();
    }
    for name in ["bun", "livekit-server"] {
        symlink(executable(name), root.join("bin").join(name)).unwrap();
    }
    script(&root.join("bin/claude"), "#!/bin/sh\nprintf '[]\\n'\n");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../harnesses/pi/src/fixtures/rpc-harness.ts")
        .canonicalize()
        .unwrap();
    script(
        &root.join("bin/pi"),
        &format!(
            "#!/bin/sh\nexec '{}' '{}' \"$@\"\n",
            executable("bun").display(),
            fixture.display()
        ),
    );
    (temporary, root)
}

#[tokio::test(flavor = "multi_thread")]
async fn editing_through_the_console_api_continues_before_the_input_in_the_same_pi() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap();
    let route = format!("/sessions/{id}");
    let native = created["session"]["native_session_id"].clone();
    let [kept, original, later, edited] =
        std::array::from_fn::<_, 4, _>(|_| uuid::Uuid::new_v4().to_string());
    for text in [&kept, &original, &later] {
        api(
            &client,
            &base,
            &format!("{route}/input"),
            Some(json!({"mode":"steer","text":text})),
        )
        .await;
    }
    let events = api(&client, &base, &format!("{route}/events?after=0"), None).await;
    let at = events["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["type"] == "input" && e["text"] == original)
        .unwrap()["at"]
        .as_u64()
        .unwrap();
    api(
        &client,
        &base,
        &format!("{route}/edit-input"),
        Some(json!({"at":at,"text":edited})),
    )
    .await;
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let events = api(&client, &base, &format!("{route}/events?after=0"), None).await;
        let rows = events["events"].as_array().unwrap();
        if let Some(last) = rows.iter().rev().find(|e| e["type"] == "text")
            && let Some(answer) = last["text"]
                .as_str()
                .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
            && answer.last() == Some(&edited)
        {
            assert_eq!(answer, [kept, edited]);
            assert!(
                rows.iter()
                    .any(|e| e["type"] == "input_edited" && e["before"] == at)
            );
            break;
        }
        assert!(Instant::now() < deadline, "corrected turn was not recorded");
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    let sessions = api(&client, &base, "/sessions", None).await;
    let sessions = sessions["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0]["id"], id);
    assert_eq!(sessions[0]["native_session_id"], native);
    assert_eq!(starts(&root).len(), 1);
    let stopped = api(&client, &base, &format!("{route}/stop"), Some(json!({}))).await;
    assert_eq!(stopped["session"]["status"], "stopped");
    // Written to, the stopped session goes on with those words: nothing to press first.
    let after = uuid::Uuid::new_v4().to_string();
    api(
        &client,
        &base,
        &format!("{route}/input"),
        Some(json!({"mode":"steer","text":after})),
    )
    .await;
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let events = api(&client, &base, &format!("{route}/events?after=0"), None).await;
        if events["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["type"] == "input" && event["text"] == after)
        {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "the stopped session did not take the words"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let sessions = api(&client, &base, "/sessions", None).await;
    let sessions = sessions["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0]["id"], id);
    assert_eq!(sessions[0]["native_session_id"], native);
    assert_eq!(sessions[0]["status"], "connected");
    assert_eq!(starts(&root).len(), 2);
    api(&client, &base, &format!("{route}/stop"), Some(json!({}))).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_pi_provider_whose_sign_in_expired_is_signed_in_again_and_the_same_session_goes_on() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    // pi keeps a sign-in its provider no longer renews.
    let home = root.join("home");
    fs::create_dir_all(home.join(".pi/agent")).unwrap();
    fs::write(
        home.join(".pi/agent/auth.json"),
        r#"{"fixture":{"type":"oauth"}}"#,
    )
    .unwrap();
    fs::write(home.join("signed-out"), "").unwrap();
    let code = uuid::Uuid::new_v4().to_string();
    fs::write(home.join("sign-in-code"), &code).unwrap();
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let host = created["session"]["host_id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"].clone();
    let route = format!("/sessions/{id}");
    let [first, second] = std::array::from_fn::<_, 2, _>(|_| uuid::Uuid::new_v4().to_string());
    let until = async |what: &str, path: &str, done: &dyn Fn(&Value) -> bool| {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let read = api(&client, &base, path, None).await;
            if done(&read) {
                return read;
            }
            assert!(Instant::now() < deadline, "{what}: {read}");
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    };
    let session = |list: &Value| {
        list["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|session| session["id"] == id.as_str())
            .cloned()
            .unwrap()
    };
    api(
        &client,
        &base,
        &format!("{route}/input"),
        Some(json!({"mode":"steer","text":first})),
    )
    .await;
    // The turn fails with what to do about it: whose sign-in, in one line, and everything
    // the provider answered kept apart.
    let events = until(
        "no sign-in error",
        &format!("{route}/events?after=0"),
        &|read| {
            read["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|event| event["type"] == "error")
        },
    )
    .await;
    let error = events["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|event| event["type"] == "error")
        .unwrap();
    assert_eq!(error["code"], "signed_out");
    assert_eq!(error["provider"], "fixture");
    let (message, details) = (
        error["message"].as_str().unwrap(),
        error["details"].as_str().unwrap(),
    );
    assert!(!message.contains('\n') && message.len() < details.len());
    assert!(details.starts_with(message));
    let waiting = until(
        "the session does not say it is signed out",
        "/sessions",
        &|list| session(list)["last_error"] == "signed_out",
    )
    .await;
    assert_eq!(session(&waiting)["last_error_provider"], "fixture");
    let accounts = api(&client, &base, &format!("/hosts/{host}/accounts"), None).await;
    let account = &accounts["accounts"]["pi"]["accounts"][0];
    assert_eq!(account["provider"], "fixture");
    assert_eq!(account["status"], "signed_out");
    assert_eq!(account["method"], "oauth");

    // Signed in again from ZeroLux, step by step as pi asks.
    let login = format!("/hosts/{host}/accounts/pi/fixture/login");
    assert_eq!(
        api(&client, &base, &login, None).await["login"],
        Value::Null
    );
    let started = api(&client, &base, &login, Some(json!({}))).await;
    assert_eq!(started["login"]["state"], "waiting");
    assert_eq!(started["login"]["steps"][0]["type"], "auth_url");
    let asked = until("pi does not ask for the code", &login, &|read| {
        read["login"]["prompt"]["kind"] == "manual_code"
    })
    .await;
    assert_eq!(asked["login"]["provider"], "fixture");
    let answered = api(
        &client,
        &base,
        &format!("{login}/answer"),
        Some(json!({"value": code})),
    )
    .await;
    assert_eq!(answered["login"]["prompt"], Value::Null);
    until("the sign-in does not end", &login, &|read| {
        read["login"]["state"] == "done"
    })
    .await;
    // The session no longer reads as failed, and pi's account is ready.
    until(
        "the session still says it is signed out",
        "/sessions",
        &|list| {
            let session = session(list);
            session["last_error"].is_null() && session["last_error_provider"].is_null()
        },
    )
    .await;
    let accounts = api(&client, &base, &format!("/hosts/{host}/accounts"), None).await;
    assert_eq!(accounts["accounts"]["pi"]["accounts"][0]["status"], "ready");

    // Written to again, the same pi goes on: no restart, nothing sent again.
    api(
        &client,
        &base,
        &format!("{route}/input"),
        Some(json!({"mode":"steer","text":second})),
    )
    .await;
    let events = until(
        "the session does not go on",
        &format!("{route}/events?after=0"),
        &|read| {
            read["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|event| event["type"] == "text")
        },
    )
    .await;
    let answer = events["events"]
        .as_array()
        .unwrap()
        .iter()
        .rev()
        .find(|event| event["type"] == "text")
        .and_then(|event| event["text"].as_str())
        .and_then(|text| serde_json::from_str::<Vec<String>>(text).ok())
        .unwrap();
    assert_eq!(answer, [first, second]);
    let list = api(&client, &base, "/sessions", None).await;
    assert_eq!(session(&list)["native_session_id"], native);
    assert_eq!(starts(&root).len(), 1);
    // It expires again while pi's account was read as ready a moment ago: the turn that fails
    // for it says so at once, without waiting for that reading to grow old.
    fs::write(home.join("signed-out"), "").unwrap();
    api(
        &client,
        &base,
        &format!("{route}/input"),
        Some(json!({"mode":"steer","text":uuid::Uuid::new_v4().to_string()})),
    )
    .await;
    until(
        "the session does not say it is signed out again",
        "/sessions",
        &|list| session(list)["last_error"] == "signed_out",
    )
    .await;
    until(
        "pi's account still reads ready",
        &format!("/hosts/{host}/accounts"),
        &|read| read["accounts"]["pi"]["accounts"][0]["status"] == "signed_out",
    )
    .await;
    // A sign-in given up leaves nothing waiting.
    api(&client, &base, &login, Some(json!({}))).await;
    let gone = client
        .delete(format!("{base}/api{login}"))
        .send()
        .await
        .unwrap();
    assert!(gone.status().is_success());
    assert_eq!(gone.json::<Value>().await.unwrap()["login"], Value::Null);
    assert_eq!(
        api(&client, &base, &login, None).await["login"],
        Value::Null
    );
    api(&client, &base, &format!("{route}/stop"), Some(json!({}))).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn writing_to_an_agent_goes_on_in_its_folder_and_its_sessions_read_as_one_thread() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let people = api(&client, &base, "/workspace", None).await;
    let me = people["actors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|actor| actor["kind"] == "human")
        .unwrap()["id"]
        .clone();
    let agent = api(
        &client,
        &base,
        "/actors",
        Some(json!({"name":"Fixture agent","owner_id":me,"harness":"pi"})),
    )
    .await;
    let agent = agent["id"].as_str().unwrap().to_owned();
    assert!(agent_of(&client, &base, &agent).await["folder"].is_null());
    let words: [String; 8] = std::array::from_fn(|_| uuid::Uuid::new_v4().to_string());
    let write = async |body: Value| {
        api(
            &client,
            &base,
            &format!("/actors/{agent}/input"),
            Some(body),
        )
        .await
    };
    // What the session's pi answers: every input it has taken, in order.
    let answered = async |session: &str, taken: &[&String]| {
        let deadline = Instant::now() + Duration::from_secs(25);
        loop {
            let events = api(
                &client,
                &base,
                &format!("/sessions/{session}/events?after=0"),
                None,
            )
            .await;
            let last = events["events"]
                .as_array()
                .unwrap()
                .iter()
                .rev()
                .find(|event| event["type"] == "text")
                .and_then(|event| event["text"].as_str())
                .and_then(|text| serde_json::from_str::<Vec<String>>(text).ok());
            if last
                .as_ref()
                .is_some_and(|last| last.iter().eq(taken.iter().copied()))
            {
                return;
            }
            assert!(Instant::now() < deadline, "{session} answered {last:?}");
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    };
    let id = |written: &Value| written["session"]["id"].as_str().unwrap().to_owned();
    // The workspace's own folder, as this fixture made it.
    let work = fs::canonicalize(&root).unwrap();

    // It has no session yet: its first words start one, in the workspace's folder.
    let first = write(json!({"text": words[0]})).await;
    assert_eq!(first["created"], true);
    assert_eq!(first["session"]["actor_id"], agent.as_str());
    assert_eq!(
        fs::canonicalize(first["session"]["workspace"].as_str().unwrap()).unwrap(),
        work
    );
    let one = id(&first);
    answered(&one, &[&words[0]]).await;
    // Written to again, the same session goes on.
    let second = write(json!({"text": words[1]})).await;
    assert_eq!(
        (second["created"].clone(), id(&second)),
        (json!(false), one.clone())
    );
    answered(&one, &[&words[0], &words[1]]).await;
    // Stopped, it is started again by the words themselves: nothing to resume first.
    api(
        &client,
        &base,
        &format!("/sessions/{one}/stop"),
        Some(json!({})),
    )
    .await;
    let third = write(json!({"text": words[2]})).await;
    assert_eq!(
        (third["created"].clone(), id(&third)),
        (json!(false), one.clone())
    );
    answered(&one, &[&words[0], &words[1], &words[2]]).await;
    let native: Vec<Value> = starts(&root)
        .into_iter()
        .map(|start| start["native"].clone())
        .collect();
    assert_eq!(native.len(), 2);
    assert_eq!(native[0], native[1]);

    // A new session only when asked; after it, that one is where the folder's work goes on.
    let fourth = write(json!({"text": words[3], "new": true})).await;
    let two = id(&fourth);
    assert_eq!(fourth["created"], true);
    assert_ne!(two, one);
    answered(&two, &[&words[3]]).await;
    let fifth = write(json!({"text": words[4]})).await;
    assert_eq!(
        (fifth["created"].clone(), id(&fifth)),
        (json!(false), two.clone())
    );
    answered(&two, &[&words[3], &words[4]]).await;

    // Another folder becomes its own: the work there is another session, and goes on there.
    let other = root.join("other");
    fs::create_dir(&other).unwrap();
    let sixth = write(json!({"text": words[5], "folder": other})).await;
    let three = id(&sixth);
    assert_eq!(sixth["created"], true);
    assert_eq!(
        fs::canonicalize(sixth["session"]["workspace"].as_str().unwrap()).unwrap(),
        fs::canonicalize(&other).unwrap()
    );
    answered(&three, &[&words[5]]).await;
    let seventh = write(json!({"text": words[6]})).await;
    assert_eq!(id(&seventh), three);
    answered(&three, &[&words[5], &words[6]]).await;
    let kept = agent_of(&client, &base, &agent).await["folder"].clone();
    assert_eq!(
        fs::canonicalize(kept.as_str().unwrap()).unwrap(),
        fs::canonicalize(&other).unwrap()
    );

    // Its sessions read as one thread, oldest first; `current` is where words would go now.
    let thread = api(&client, &base, &format!("/actors/{agent}/thread"), None).await;
    let chapters: Vec<&str> = thread["chapters"]
        .as_array()
        .unwrap()
        .iter()
        .map(|chapter| chapter["session_id"].as_str().unwrap())
        .collect();
    assert_eq!(chapters, [one.as_str(), two.as_str(), three.as_str()]);
    assert_eq!(thread["current"], three.as_str());
    // Set back to the first folder, its work goes on in the last session there.
    let back = client
        .put(format!("{base}/api/actors/{agent}/folder"))
        .json(&json!({"folder": work}))
        .send()
        .await
        .unwrap();
    assert!(back.status().is_success());
    let thread = api(&client, &base, &format!("/actors/{agent}/thread"), None).await;
    assert_eq!(thread["current"], two.as_str());
    // Of two there, the one that last did something, not the one made last; and once one is
    // its main one, that one whatever the others do.
    let current = || async {
        api(&client, &base, &format!("/actors/{agent}/thread"), None).await["current"].clone()
    };
    api(
        &client,
        &base,
        &format!("/sessions/{one}/input"),
        Some(json!({"text": words[7]})),
    )
    .await;
    answered(&one, &[&words[0], &words[1], &words[2], &words[7]]).await;
    let deadline = Instant::now() + Duration::from_secs(20);
    while current().await != one.as_str() {
        assert!(
            Instant::now() < deadline,
            "its last work is not where it goes on"
        );
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
    let chosen = client
        .put(format!("{base}/api/actors/{agent}/main-session"))
        .json(&json!({"session_id": two}))
        .send()
        .await
        .unwrap();
    assert!(chosen.status().is_success());
    assert_eq!(current().await, two.as_str());
    // Nobody writes to an agent that is not theirs, or to a folder that is not there.
    for (path, body) in [
        (
            format!("/actors/{}/input", uuid::Uuid::new_v4()),
            json!({"text": "x"}),
        ),
        (
            format!("/actors/{agent}/input"),
            json!({"text": "x", "folder": root.join("missing")}),
        ),
    ] {
        let refused = client
            .post(format!("{base}/api{path}"))
            .json(&body)
            .send()
            .await
            .unwrap();
        assert!(refused.status().is_client_error(), "{path}");
    }
    assert_eq!(
        api(&client, &base, &format!("/actors/{agent}/thread"), None).await["chapters"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    // What its tools wrote is read from its sessions' own records: here the first session's
    // record gains a file written by pi's own tool, as pi records it.
    let record = starts(&root)[0]["file"].as_str().unwrap().to_owned();
    let made = format!("{}.md", uuid::Uuid::new_v4());
    {
        use std::io::Write;
        let mut file = fs::OpenOptions::new().append(true).open(&record).unwrap();
        for line in [
            json!({"type":"message","timestamp":"2026-12-04T10:00:00Z","message":{"role":"assistant","content":[
                {"type":"toolCall","id":"made","name":"write","arguments":{"path":made}}]}}),
            json!({"type":"message","timestamp":"2026-12-04T10:00:01Z","message":{"role":"toolResult",
                "toolCallId":"made","toolName":"write","content":[],"isError":false}}),
        ] {
            writeln!(file, "{line}").unwrap();
        }
    }
    let produced = api(&client, &base, &format!("/sessions/{one}/produced"), None).await;
    let files = produced["files"].as_array().unwrap();
    assert_eq!(files.len(), 1, "{produced}");
    assert!(files[0]["path"].as_str().unwrap().ends_with(&made));
    assert_eq!(files[0]["change"], "written");
    assert_eq!(files[0]["session_id"], one.as_str());
    assert_eq!(produced["complete"], true);
    assert_eq!(
        api(&client, &base, &format!("/sessions/{two}/produced"), None).await["files"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
    // All the agent's sessions together.
    let all = api(&client, &base, &format!("/actors/{agent}/produced"), None).await;
    assert_eq!(all["files"], produced["files"]);
    for session in [&one, &two, &three] {
        api(
            &client,
            &base,
            &format!("/sessions/{session}/stop"),
            Some(json!({})),
        )
        .await;
    }
}

/// One of the workspace's actors, as the workspace lists it.
async fn agent_of(client: &reqwest::Client, base: &str, id: &str) -> Value {
    api(client, base, "/workspace", None).await["actors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|actor| actor["id"] == id)
        .cloned()
        .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_in_a_chat_from_its_person_makes_a_stopped_session_go_on_and_answer() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let actor = created["actor"]["id"].as_str().unwrap().to_owned();
    connected(&client, &base, &native).await;
    let conversation = api(
        &client,
        &base,
        "/conversations",
        Some(json!({"kind":"dm","title":"Fixture",
            "members":[{"actor_id":actor,"session_id":id}]})),
    )
    .await;
    let room = conversation["conversation"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let said = async |count: usize, why: &str| {
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let history = api(
                &client,
                &base,
                &format!("/conversations/{room}/messages"),
                None,
            )
            .await;
            let messages = history["messages"].as_array().unwrap().clone();
            if messages.len() == count {
                return messages;
            }
            assert!(Instant::now() < deadline, "{why}: {history}");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };
    let write = async |text: &str| {
        api(
            &client,
            &base,
            &format!("/conversations/{room}/messages"),
            Some(json!({"id":uuid::Uuid::new_v4().to_string(),"text":text})),
        )
        .await
    };
    // Its answer is in the chat before its turn is over: what follows waits for that.
    let at_rest = async || {
        for _ in 0..300 {
            let list = api(&client, &base, "/sessions", None).await;
            if list["sessions"].as_array().unwrap().iter().any(|s| {
                s["id"] == id.as_str() && s["status"] == "connected" && s["activity"] == "idle"
            }) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("the session's turn did not end");
    };
    write("Authorized fixture message").await;
    let first = said(2, "the running session did not answer").await;
    assert_eq!(first[1]["author_id"], actor);
    assert_eq!(starts(&root).len(), 1);
    at_rest().await;
    // Its person stops it, then writes to it in the chat: nothing else to press.
    let stopped = api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    assert_eq!(stopped["session"]["status"], "stopped");
    write("Authorized fixture message").await;
    let again = said(4, "the stopped session did not go on to answer").await;
    assert_eq!(again[3]["author_id"], actor);
    let session = connected(&client, &base, &native).await;
    assert_eq!(session["id"], id);
    assert_eq!(starts(&root).len(), 2);
    assert_eq!(starts(&root)[1]["native"], native);
    at_rest().await;
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// A pi whose host another version of ZeroLux started goes on under one of this kernel's
/// once it is at rest: the same session, started again on its saved file, and then left
/// where it is.
#[tokio::test(flavor = "multi_thread")]
async fn a_pi_under_a_host_of_another_version_goes_on_under_this_kernels_at_rest() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    // Under the host this kernel started it with, it stays as it is while it rests: longer
    // than the kernel takes to look at it again.
    tokio::time::sleep(Duration::from_secs(13)).await;
    let first = starts(&root);
    assert_eq!(first.len(), 1);
    let registry = root.join("links/pi");
    let hosts = || -> Vec<Value> {
        fs::read_dir(&registry)
            .unwrap()
            .flatten()
            .filter(|file| file.path().extension().and_then(|e| e.to_str()) == Some("json"))
            .filter_map(|file| serde_json::from_slice(&fs::read(file.path()).ok()?).ok())
            .filter(|host: &Value| host["native_session_id"] == native.as_str())
            .collect()
    };
    // Its person stops it, and a host as an earlier ZeroLux started them takes its place:
    // one that names no version.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    let gone = Instant::now() + Duration::from_secs(20);
    while !hosts().is_empty() {
        assert!(
            Instant::now() < gone,
            "the stopped session's host did not end"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let log = fs::File::create(registry.join("earlier.log")).unwrap();
    let mut command = Command::new(executable("bun"));
    command
        .arg(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../harnesses/pi/src/runner.ts")
                .canonicalize()
                .unwrap(),
        )
        .env_clear()
        .env("HOME", root.join("home"))
        .env("TMPDIR", &root)
        .env(
            "PATH",
            format!(
                "{}:{}:/usr/bin:/bin",
                root.join("bin").display(),
                owner::bun_dir().display()
            ),
        )
        .env("ZEROLUX_PI_REGISTRY", registry.canonicalize().unwrap())
        .env(
            "ZEROLUX_PI_CONFIG",
            json!({"nativeSessionId":native,"workspace":root.join("work"),
                "file":first[0]["file"],"pi":"pi"})
            .to_string(),
        )
        .current_dir(root.join("work"))
        .stdin(Stdio::null())
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log));
    let mut earlier = Fixture::spawn(command);
    let there = Instant::now() + Duration::from_secs(20);
    while hosts().is_empty() {
        assert!(Instant::now() < there, "the earlier host did not start");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    // Written to, the session goes on under the host that is there.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text":"Authorized fixture input"})),
    )
    .await;
    connected(&client, &base, &native).await;
    let under = Instant::now() + Duration::from_secs(20);
    while starts(&root).len() < 2 {
        assert!(
            Instant::now() < under,
            "the session did not go on under the earlier host"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(starts(&root)[1]["parent"], earlier.id());
    // At rest, the kernel has it go on under a host of its own: the same session.
    let moved = Instant::now() + Duration::from_secs(45);
    while starts(&root).len() < 3 {
        assert!(
            Instant::now() < moved,
            "the session stayed under the earlier host: {:?}",
            api(&client, &base, "/sessions", None).await
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let session = connected(&client, &base, &native).await;
    assert_eq!(session["id"], id);
    let now = starts(&root);
    assert_eq!(now[2]["native"], native);
    assert_eq!(now[2]["file"], first[0]["file"]);
    assert_ne!(now[2]["parent"], earlier.id());
    // The earlier host ended with its pi.
    assert!(earlier.0.wait().await.unwrap().success());
    // And there it stays: a host of this kernel's is not started again.
    tokio::time::sleep(Duration::from_secs(12)).await;
    assert_eq!(starts(&root).len(), 3);
    let session = connected(&client, &base, &native).await;
    assert_eq!(session["id"], id);
    let sessions = api(&client, &base, "/sessions", None).await;
    assert_eq!(sessions["sessions"].as_array().unwrap().len(), 1);
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// The same with a pi that takes its time to end, as a real one with a long session does:
/// longer than the kernel waits for its host to say it stopped. The session is not linked
/// again to the host that is ending; it goes on under a new one once that has ended.
#[tokio::test(flavor = "multi_thread")]
async fn a_pi_that_is_slow_to_end_still_goes_on_under_this_kernels_host() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    let first = starts(&root);
    let registry = root.join("links/pi");
    let hosts = || -> Vec<Value> {
        fs::read_dir(&registry)
            .unwrap()
            .flatten()
            .filter(|file| file.path().extension().and_then(|e| e.to_str()) == Some("json"))
            .filter_map(|file| serde_json::from_slice(&fs::read(file.path()).ok()?).ok())
            .filter(|host: &Value| host["native_session_id"] == native.as_str())
            .collect()
    };
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    let gone = Instant::now() + Duration::from_secs(20);
    while !hosts().is_empty() {
        assert!(
            Instant::now() < gone,
            "the stopped session's host did not end"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    // From here every pi of this home takes seven seconds to end.
    fs::write(root.join("home/slow-exit"), "7000").unwrap();
    let log = fs::File::create(registry.join("earlier.log")).unwrap();
    let mut command = Command::new(executable("bun"));
    command
        .arg(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../harnesses/pi/src/runner.ts")
                .canonicalize()
                .unwrap(),
        )
        .env_clear()
        .env("HOME", root.join("home"))
        .env("TMPDIR", &root)
        .env(
            "PATH",
            format!(
                "{}:{}:/usr/bin:/bin",
                root.join("bin").display(),
                owner::bun_dir().display()
            ),
        )
        .env("ZEROLUX_PI_REGISTRY", registry.canonicalize().unwrap())
        .env(
            "ZEROLUX_PI_CONFIG",
            json!({"nativeSessionId":native,"workspace":root.join("work"),
                "file":first[0]["file"],"pi":"pi"})
            .to_string(),
        )
        .current_dir(root.join("work"))
        .stdin(Stdio::null())
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log));
    let mut earlier = Fixture::spawn(command);
    let there = Instant::now() + Duration::from_secs(20);
    while hosts().is_empty() {
        assert!(Instant::now() < there, "the earlier host did not start");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text":"Authorized fixture input"})),
    )
    .await;
    connected(&client, &base, &native).await;
    // The earlier host has its pi. A slow machine may already have reached the kernel's own.
    let earlier_pi = {
        let now = starts(&root);
        assert!(now.len() >= 2, "the earlier host started no pi: {now:?}");
        Pid::from_raw(now[1]["pid"].as_i64().unwrap() as i32)
    };
    // The kernel has it go on under a host of its own, however long the earlier pi takes.
    let moved = Instant::now() + Duration::from_secs(60);
    loop {
        let now = starts(&root);
        let list = api(&client, &base, "/sessions", None).await;
        let session = list["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["id"] == id.as_str())
            .unwrap()
            .clone();
        // The kernel's pi starts only once the earlier one has ended.
        if now.len() >= 3 {
            assert_eq!(
                kill(earlier_pi, None),
                Err(nix::errno::Errno::ESRCH),
                "the kernel started a pi while the earlier one was still running"
            );
        }
        if now.len() == 3 && session["status"] == "connected" {
            assert_ne!(now[2]["parent"], earlier.id());
            break;
        }
        // Never a pi started again under the host that is ending.
        assert!(
            now.len() <= 3
                && now
                    .iter()
                    .skip(2)
                    .all(|start| start["parent"] != earlier.id()),
            "a pi was started under the host that was ending: {now:?}"
        );
        assert!(
            Instant::now() < moved,
            "the session did not go on under a host of this kernel: {session}"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    // The earlier host ended, with its pi.
    assert!(earlier.0.wait().await.unwrap().success());
    // What its person writes next is answered there.
    fs::remove_file(root.join("home/slow-exit")).unwrap();
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text":"Authorized fixture input, after"})),
    )
    .await;
    let session = connected(&client, &base, &native).await;
    assert_eq!(session["id"], id);
    assert_eq!(starts(&root).len(), 3);
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// What a person writes to a session that cannot go on is not lost: their words and their
/// image wait with the session, through a restart of the kernel, and reach it when it goes
/// on. The request is not an error of theirs.
#[tokio::test(flavor = "multi_thread")]
async fn what_a_person_writes_to_a_session_that_cannot_go_on_waits_and_reaches_it_later() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let free = || {
        std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    };
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    // Its pi cannot be started now: whatever asks it to go on fails.
    fs::rename(root.join("bin/pi"), root.join("bin/pi.away")).unwrap();
    let words = uuid::Uuid::new_v4().to_string();
    let written = api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text": words, "images": [{"media_type": "image/png", "data": "AQID"}]})),
    )
    .await;
    assert_eq!(written["queued"]["text"], words.as_str());
    let waiting = async |client: &reqwest::Client, base: &str| {
        api(client, base, &format!("/sessions/{id}/queue"), None).await["queue"]
            .as_array()
            .unwrap()
            .clone()
    };
    // Written to its agent, as the Console writes to an agent's session, they wait the same.
    let more = uuid::Uuid::new_v4().to_string();
    let actor = created["session"]["actor_id"].as_str().unwrap();
    let written = api(
        &client,
        &base,
        &format!("/actors/{actor}/input"),
        Some(json!({"text": more, "folder": root.join("work")})),
    )
    .await;
    assert_eq!(written["session"]["id"], id.as_str());
    assert_eq!(written["queued"]["text"], more.as_str());
    let kept = waiting(&client, &base).await;
    assert_eq!(kept.len(), 2);
    assert_eq!(kept[0]["text"], words.as_str());
    assert_eq!(kept[0]["images"].as_array().unwrap().len(), 1);
    assert_eq!(kept[1]["text"], more.as_str());
    assert_eq!(starts(&root).len(), 1);
    // The kernel is started again: what was written is still there, the same.
    drop(kernel);
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    assert_eq!(waiting(&client, &base).await, kept);
    // Its pi can be started again: the session goes on by itself and takes what waited.
    fs::rename(root.join("bin/pi.away"), root.join("bin/pi")).unwrap();
    let taken = Instant::now() + Duration::from_secs(90);
    loop {
        let events = api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await;
        if events["events"].as_array().unwrap().iter().any(|event| {
            // One person's words that waited together go as one message, in their order.
            event["type"] == "input"
                && event["text"].as_str().is_some_and(|text| {
                    text.find(&words)
                        .zip(text.find(&more))
                        .is_some_and(|(first, second)| first < second)
                })
        }) {
            break;
        }
        if Instant::now() >= taken {
            let list = api(&client, &base, "/sessions", None).await;
            let session = &list["sessions"][0];
            panic!(
                "what was written did not reach the session: status {} reason {} activity {} | queue {:?} | starts {} | events {:?}",
                session["status"],
                session["attention_reason"],
                session["activity"],
                waiting(&client, &base).await,
                starts(&root).len(),
                events["events"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|event| event["type"].clone())
                    .collect::<Vec<_>>()
            );
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert!(waiting(&client, &base).await.is_empty());
    let session = connected(&client, &base, &native).await;
    assert_eq!(session["id"], id);
    assert_eq!(starts(&root).len(), 2);
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// What a person writes to a session that could not go on waits in its queue; once the
/// session is linked again it reaches it then, not after the wait kept for a harness that
/// refused an input.
#[tokio::test(flavor = "multi_thread")]
async fn what_waited_because_its_session_could_not_go_on_reaches_it_once_linked_again() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    let status = async || {
        api(&client, &base, "/sessions", None).await["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["id"] == id.as_str())
            .unwrap()["status"]
            .clone()
    };
    // Its pi ends, and cannot start again for now.
    fs::rename(root.join("bin/pi"), root.join("bin/pi-away")).unwrap();
    kill(
        Pid::from_raw(starts(&root)[0]["pid"].as_i64().unwrap() as i32),
        Signal::SIGKILL,
    )
    .unwrap();
    let lost = Instant::now() + Duration::from_secs(60);
    while status().await != "attention" {
        assert!(Instant::now() < lost, "the kernel did not see its pi end");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    // What the person writes cannot make it go on: it waits.
    let words = uuid::Uuid::new_v4().to_string();
    let written = api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text": words})),
    )
    .await;
    assert_eq!(written["queued"]["text"], words.as_str());
    // pi can start again: the kernel links the session again, and what waited reaches it.
    fs::rename(root.join("bin/pi-away"), root.join("bin/pi")).unwrap();
    let back = Instant::now();
    loop {
        let events = api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await;
        if events["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["type"] == "input" && event["text"] == words.as_str())
        {
            break;
        }
        // The kernel looks again at a link it could not make within seconds; a harness that
        // refused an input waits 30.
        assert!(
            back.elapsed() < Duration::from_secs(20),
            "it did not reach the session once linked: status {}, queue {}",
            status().await,
            api(&client, &base, &format!("/sessions/{id}/queue"), None).await
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// A kernel that ends while it hands a queued input to the harness loses nothing: started
/// again, it finds the input still kept, sees that the session's record does not have it, and
/// hands it over. One the record already has is not handed over twice.
#[tokio::test(flavor = "multi_thread")]
async fn a_kernel_that_ends_while_it_hands_an_input_over_loses_nothing_and_repeats_nothing() {
    use sqlx::Row;
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let free = || {
        std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    };
    let database = async || {
        sqlx::sqlite::SqlitePool::connect(&format!(
            "sqlite://{}",
            root.join("fixture.db").display()
        ))
        .await
        .unwrap()
    };
    let now = || {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64
    };
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let workspace = base[origin.len()..].to_owned();
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    // Its turn lasts, so what is written next waits in the queue, with its image.
    fs::write(root.join("home/slow-turn"), "4000").unwrap();
    let input = format!("/sessions/{id}/input");
    api(
        &client,
        &base,
        &input,
        Some(json!({"text": "first", "mode": "queue"})),
    )
    .await;
    let words = uuid::Uuid::new_v4().to_string();
    let written = api(
        &client,
        &base,
        &input,
        Some(json!({"text": words, "mode": "queue",
            "images": [{"media_type": "image/png", "data": "AQID"}]})),
    )
    .await;
    let item = written["queued"]["id"].as_str().unwrap().to_owned();
    // The kernel ends as it hands the input over: taken out of the queue, never confirmed.
    drop(kernel);
    let db = database().await;
    let handed = sqlx::query("UPDATE queued_inputs SET sent_at = ? WHERE id = ?")
        .bind(now() - 120_000)
        .bind(&item)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(handed.rows_affected(), 1, "the input was not kept");
    db.close().await;

    let inputs = async |client: &reqwest::Client, base: &str| {
        api(
            client,
            base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "input" && event["text"] == words.as_str())
            .map(|event| event["images"].as_u64().unwrap_or(0))
            .collect::<Vec<_>>()
    };
    // The same person, signed in as before, at the kernel's new address.
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = format!("{origin}{workspace}");
    let taken = Instant::now() + Duration::from_secs(60);
    while inputs(&client, &base).await != [1] {
        assert!(
            Instant::now() < taken,
            "the input kept through the kernel's end did not reach the session: {:?}",
            api(&client, &base, "/sessions", None).await["sessions"][0]
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    }

    // Taken by the harness, it is kept no longer.
    let kept = async || {
        let db = database().await;
        let kept: Vec<(String, Option<i64>)> =
            sqlx::query("SELECT text, sent_at FROM queued_inputs WHERE session_id = ?")
                .bind(&id)
                .fetch_all(&db)
                .await
                .unwrap()
                .iter()
                .map(|row| (row.get(0), row.get(1)))
                .collect();
        db.close().await;
        kept
    };
    let let_go = Instant::now() + Duration::from_secs(20);
    while !kept().await.is_empty() {
        assert!(
            Instant::now() < let_go,
            "an input the harness took stayed kept"
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    // It ends again right after the harness took that input, before it heard so: the record
    // names it, and it is not handed over again.
    drop(kernel);
    let db = database().await;
    let session = sqlx::query("SELECT workspace_id, owner_id FROM sessions WHERE id = ?")
        .bind(&id)
        .fetch_one(&db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO queued_inputs (workspace_id, id, session_id, position, text, images_json, author_id, created_at, sent_at) VALUES (?, ?, ?, 1, ?, '[]', ?, ?, ?)",
    )
    .bind(session.get::<String, _>("workspace_id"))
    .bind(&item)
    .bind(&id)
    .bind(&words)
    .bind(session.get::<String, _>("owner_id"))
    .bind(now() - 120_000)
    .bind(now() - 120_000)
    .execute(&db)
    .await
    .unwrap();
    db.close().await;
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = format!("{origin}{workspace}");
    let settled = Instant::now() + Duration::from_secs(30);
    while !kept().await.is_empty() {
        assert!(
            Instant::now() < settled,
            "an input the record has stayed kept: {:?}",
            kept().await
        );
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(inputs(&client, &base).await, [1]);
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// Two inputs of the same words are two. The first is in the session's record; the second
/// was handed over as the kernel ended and never reached the session. Once the kernel is
/// back the second reaches it, once: neither is lost, neither is read twice.
#[tokio::test(flavor = "multi_thread")]
async fn two_inputs_of_the_same_words_stay_two_through_a_kernel_restart() {
    use sqlx::Row;
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let free = || {
        std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    };
    let database = async || {
        sqlx::sqlite::SqlitePool::connect(&format!(
            "sqlite://{}",
            root.join("fixture.db").display()
        ))
        .await
        .unwrap()
    };
    let now = || {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64
    };
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let workspace = base[origin.len()..].to_owned();
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    let words = uuid::Uuid::new_v4().to_string();
    let inputs = async |client: &reqwest::Client, base: &str| {
        api(
            client,
            base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "input" && event["text"] == words.as_str())
            .count()
    };
    let kept = async || {
        let db = database().await;
        let kept = sqlx::query("SELECT id FROM queued_inputs WHERE session_id = ?")
            .bind(&id)
            .fetch_all(&db)
            .await
            .unwrap()
            .len();
        db.close().await;
        kept
    };
    // The first: the session has it.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text": words})),
    )
    .await;
    let read = Instant::now() + Duration::from_secs(20);
    while inputs(&client, &base).await != 1 || kept().await != 0 {
        assert!(Instant::now() < read, "the first input did not settle");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    // The second, the same words, handed over as the kernel ends: kept, never confirmed.
    drop(kernel);
    let db = database().await;
    let session = sqlx::query("SELECT workspace_id, owner_id FROM sessions WHERE id = ?")
        .bind(&id)
        .fetch_one(&db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO queued_inputs (workspace_id, id, session_id, position, text, images_json, author_id, created_at, sent_at) VALUES (?, ?, ?, 1, ?, '[]', ?, ?, ?)",
    )
    .bind(session.get::<String, _>("workspace_id"))
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(&id)
    .bind(&words)
    .bind(session.get::<String, _>("owner_id"))
    .bind(now() - 120_000)
    .bind(now() - 120_000)
    .execute(&db)
    .await
    .unwrap();
    db.close().await;
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = format!("{origin}{workspace}");
    let both = Instant::now() + Duration::from_secs(60);
    while inputs(&client, &base).await != 2 || kept().await != 0 {
        assert!(
            Instant::now() < both,
            "the second input did not reach the session once: {} in the record, {} kept",
            inputs(&client, &base).await,
            kept().await
        );
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(inputs(&client, &base).await, 2);
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// What a person sends into a turn is read even when that turn is then stopped: the session
/// does not stay at rest holding words it took, and only what they wrote shows as theirs.
#[tokio::test(flavor = "multi_thread")]
async fn what_a_person_sends_into_a_turn_that_is_then_stopped_is_read_at_once() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    let session = async || api(&client, &base, "/sessions", None).await["sessions"][0].clone();
    let inputs = async || {
        api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "input")
            .map(|event| event["text"].as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>()
    };
    // Its next turn lasts: two minutes, unless it is stopped.
    fs::write(root.join("home/slow-turn"), "120000").unwrap();
    let (first, second) = (
        uuid::Uuid::new_v4().to_string(),
        uuid::Uuid::new_v4().to_string(),
    );
    let input = format!("/sessions/{id}/input");
    api(&client, &base, &input, Some(json!({"text": first}))).await;
    let working = Instant::now() + Duration::from_secs(20);
    while session().await["activity"] != "working" || inputs().await != std::slice::from_ref(&first)
    {
        assert!(Instant::now() < working, "the turn never showed");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    // Sent into that turn, the words wait in pi for its next step; then the turn is stopped.
    api(
        &client,
        &base,
        &input,
        Some(json!({"text": second, "mode": "steer"})),
    )
    .await;
    assert_eq!(inputs().await, std::slice::from_ref(&first));
    let stopped = api(
        &client,
        &base,
        &format!("/sessions/{id}/interrupt"),
        Some(json!({})),
    )
    .await;
    assert_eq!(stopped["interrupted"], true);
    let read = Instant::now() + Duration::from_secs(20);
    loop {
        let now = session().await;
        if inputs().await == [first.clone(), second.clone()] && now["activity"] == "idle" {
            break;
        }
        assert!(
            Instant::now() < read,
            "what was sent into the stopped turn was not read: activity {} inputs {:?}",
            now["activity"],
            inputs().await
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }

    // While a tool runs, pi takes what waits into the turn even as it is stopped, and ends
    // it before any model reads it: the words are in the record with no one to answer
    // them. They get the turn that does.
    fs::write(root.join("home/slow-turn"), "120000").unwrap();
    fs::write(root.join("home/abort-reads"), "").unwrap();
    let (third, fourth) = (
        uuid::Uuid::new_v4().to_string(),
        uuid::Uuid::new_v4().to_string(),
    );
    api(&client, &base, &input, Some(json!({"text": third}))).await;
    let working = Instant::now() + Duration::from_secs(20);
    while session().await["activity"] != "working" || inputs().await.last() != Some(&third) {
        assert!(Instant::now() < working, "the second turn never showed");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    api(
        &client,
        &base,
        &input,
        Some(json!({"text": fourth, "mode": "steer"})),
    )
    .await;
    let stopped = api(
        &client,
        &base,
        &format!("/sessions/{id}/interrupt"),
        Some(json!({})),
    )
    .await;
    assert_eq!(stopped["interrupted"], true);
    let answered = Instant::now() + Duration::from_secs(20);
    loop {
        let events = api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .clone();
        let read = events
            .iter()
            .position(|event| event["type"] == "input" && event["text"] == fourth.as_str());
        // The fixture's answer says every input its model was given.
        let said = events.iter().rposition(|event| {
            event["type"] == "text"
                && event["text"]
                    .as_str()
                    .is_some_and(|text| text.contains(&fourth))
        });
        if read.zip(said).is_some_and(|(read, said)| read < said)
            && session().await["activity"] == "idle"
        {
            break;
        }
        assert!(
            Instant::now() < answered,
            "what was read into the stopped turn was never answered: read {read:?}, answered {said:?}, activity {}",
            session().await["activity"]
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(inputs().await, [first, second, third, fourth]);
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// A session whose turn its person stopped is at rest: what they write next starts a turn
/// at once, and does not wait as if the stopped one were still starting.
#[tokio::test(flavor = "multi_thread")]
async fn what_a_person_writes_after_stopping_a_turn_starts_at_once() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    let session = async || api(&client, &base, "/sessions", None).await["sessions"][0].clone();
    let inputs = async || {
        api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "input")
            .map(|event| event["text"].as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>()
    };
    fs::write(root.join("home/slow-turn"), "120000").unwrap();
    let (first, next) = (
        uuid::Uuid::new_v4().to_string(),
        uuid::Uuid::new_v4().to_string(),
    );
    let input = format!("/sessions/{id}/input");
    // Written as the Composer sends it: to wait its turn, which at rest is now.
    let sent = api(
        &client,
        &base,
        &input,
        Some(json!({"text": first, "mode": "queue"})),
    )
    .await;
    assert!(sent["queued"].is_null(), "held back: {sent}");
    let working = Instant::now() + Duration::from_secs(20);
    while session().await["activity"] != "working" {
        assert!(Instant::now() < working, "the turn never showed");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let stopped = api(
        &client,
        &base,
        &format!("/sessions/{id}/interrupt"),
        Some(json!({})),
    )
    .await;
    assert_eq!(stopped["interrupted"], true);
    let rests = Instant::now() + Duration::from_secs(10);
    while session().await["activity"] != "idle" {
        assert!(Instant::now() < rests, "the stopped turn never ended");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let written = api(
        &client,
        &base,
        &input,
        Some(json!({"text": next, "mode": "queue"})),
    )
    .await;
    assert!(written["queued"].is_null(), "held back: {written}");
    let read = Instant::now() + Duration::from_secs(5);
    while inputs().await != [first.clone(), next.clone()] {
        assert!(
            Instant::now() < read,
            "what was written after the stop did not start a turn: {:?}",
            inputs().await
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// What a person sends into a turn waits in pi's own queue, in pi's memory, for the turn's
/// next step. ZeroLux keeps it until the session's record has it: a pi that ends before
/// reading it loses nothing, and the session that goes on reads it, once.
#[tokio::test(flavor = "multi_thread")]
async fn what_a_person_sends_into_a_turn_is_kept_until_the_session_has_it() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    let session = async || api(&client, &base, "/sessions", None).await["sessions"][0].clone();
    let inputs = async || {
        api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "input")
            .map(|event| event["text"].as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>()
    };
    let queue = async || api(&client, &base, &format!("/sessions/{id}/queue"), None).await;
    let kept_nowhere = |queue: &Value| queue["queue"] == json!([]) && queue["handing"] == json!([]);
    let input = format!("/sessions/{id}/input");
    let text = || uuid::Uuid::new_v4().to_string();

    // A turn that lasts, and words sent into it that pi reads at its next step.
    fs::write(root.join("home/slow-turn"), "4000").unwrap();
    let (first, second) = (text(), text());
    let taken = api(&client, &base, &input, Some(json!({"text": first}))).await;
    assert!(taken["kept"].is_string(), "{taken}");
    let working = Instant::now() + Duration::from_secs(20);
    while session().await["activity"] != "working" || inputs().await != std::slice::from_ref(&first)
    {
        assert!(Instant::now() < working, "the turn never showed");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let sent = api(
        &client,
        &base,
        &input,
        Some(json!({"text": second, "mode": "steer"})),
    )
    .await;
    let kept = sent["kept"].as_str().expect("kept by ZeroLux").to_owned();
    // In pi's queue: ZeroLux has it still, under the id it said.
    let held = queue().await;
    assert_eq!(held["queue"], json!([]));
    assert_eq!(held["handing"], json!([kept.clone()]));
    // Read at the turn's next step, it is kept no longer, and never handed over again.
    let read = Instant::now() + Duration::from_secs(30);
    loop {
        let now = queue().await;
        if inputs().await == [first.clone(), second.clone()]
            && session().await["activity"] == "idle"
            && kept_nowhere(&now)
        {
            break;
        }
        assert!(Instant::now() < read, "read, it was still kept: {now}");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    tokio::time::sleep(Duration::from_secs(7)).await;
    assert_eq!(inputs().await, [first.clone(), second.clone()]);
    assert!(kept_nowhere(&queue().await));
    // Its record says which input it is, by that id, whatever its words there.
    let named = api(
        &client,
        &base,
        &format!("/sessions/{id}/events?after=0"),
        None,
    )
    .await["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|event| event["type"] == "input" && event["text"] == second.as_str())
        .map(|event| event["kept"].clone());
    assert_eq!(named, Some(json!([kept])));

    // Another turn that lasts, and words sent into it: pi ends before reading them.
    fs::write(root.join("home/slow-turn"), "120000").unwrap();
    let (third, fourth) = (text(), text());
    api(&client, &base, &input, Some(json!({"text": third}))).await;
    let working = Instant::now() + Duration::from_secs(20);
    while session().await["activity"] != "working" || inputs().await.last() != Some(&third) {
        assert!(Instant::now() < working, "the second turn never showed");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let sent = api(
        &client,
        &base,
        &input,
        Some(json!({"text": fourth, "mode": "steer"})),
    )
    .await;
    let kept = sent["kept"].as_str().expect("kept by ZeroLux").to_owned();
    assert_eq!(queue().await["handing"], json!([kept]));
    let pi = starts(&root);
    assert_eq!(pi.len(), 1);
    kill(
        Pid::from_raw(pi[0]["pid"].as_i64().unwrap() as i32),
        Signal::SIGKILL,
    )
    .unwrap();
    // The session goes on in a pi started again, which reads what the other never did.
    let read = Instant::now() + Duration::from_secs(120);
    loop {
        let now = queue().await;
        if inputs().await == [first.clone(), second.clone(), third.clone(), fourth.clone()]
            && session().await["activity"] == "idle"
            && kept_nowhere(&now)
        {
            break;
        }
        assert!(
            Instant::now() < read,
            "what pi ended with was not read: inputs {:?}, queue {now}, session {}",
            inputs().await,
            session().await
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert_eq!(starts(&root).len(), 2);
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(
        inputs().await,
        [first, second, third, fourth],
        "handed over twice"
    );
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// A kernel and a pi session of its own, whose pi writes its session's file with its first
/// answer, as one begun in a terminal does.
async fn unwritten_pi(root: &Path) -> (Fixture, String, reqwest::Client, String, PathBuf) {
    fs::write(root.join("home/unwritten-record"), "").unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let kernel = start(root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    connected(
        &client,
        &base,
        created["session"]["native_session_id"].as_str().unwrap(),
    )
    .await;
    let file = PathBuf::from(starts(root)[0]["file"].as_str().unwrap());
    assert!(!file.exists());
    (kernel, base, client, id, file)
}

/// What a pi reads before its session's file is written is in its memory alone: ZeroLux keeps
/// it until the file has it, and never hands it over again.
#[tokio::test(flavor = "multi_thread")]
async fn what_a_pi_reads_before_writing_its_record_is_kept_until_the_record_has_it() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let (_kernel, base, client, id, file) = unwritten_pi(&root).await;
    let session = async || api(&client, &base, "/sessions", None).await["sessions"][0].clone();
    let inputs = async || {
        api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "input")
            .map(|event| event["text"].as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>()
    };
    let queue = async || api(&client, &base, &format!("/sessions/{id}/queue"), None).await;

    // Its first turn lasts longer than ZeroLux waits for a record to name what it read.
    fs::write(root.join("home/slow-turn"), "9000").unwrap();
    let first = uuid::Uuid::new_v4().to_string();
    let sent = api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text": first})),
    )
    .await;
    let kept = sent["kept"].as_str().expect("kept by ZeroLux").to_owned();
    let working = Instant::now() + Duration::from_secs(20);
    while session().await["activity"] != "working" {
        assert!(Instant::now() < working, "the turn never showed");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    tokio::time::sleep(Duration::from_secs(6)).await;
    assert!(!file.exists());
    let held = queue().await;
    assert_eq!(held["queue"], json!([]), "{held}");
    assert_eq!(held["handing"], json!([kept]), "{held}");
    // Its file written with the answer, it is kept no longer, and is in the session once.
    let read = Instant::now() + Duration::from_secs(30);
    loop {
        let now = queue().await;
        if inputs().await == std::slice::from_ref(&first)
            && session().await["activity"] == "idle"
            && now["queue"] == json!([])
            && now["handing"] == json!([])
        {
            break;
        }
        assert!(Instant::now() < read, "read, it was still kept: {now}");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    tokio::time::sleep(Duration::from_secs(7)).await;
    assert_eq!(inputs().await, [first], "handed over twice");
    let after = queue().await;
    assert_eq!(
        (&after["queue"], &after["handing"]),
        (&json!([]), &json!([]))
    );
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// A pi that ends before writing its session's file leaves nothing of what it read: that waits
/// again in the session's queue, and reaches the session, as itself, once pi starts again.
#[tokio::test(flavor = "multi_thread")]
async fn a_pi_that_ends_before_writing_its_record_loses_nothing_and_goes_on_as_itself() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let (_kernel, base, client, id, file) = unwritten_pi(&root).await;
    let session = async || api(&client, &base, "/sessions", None).await["sessions"][0].clone();
    let inputs = async || {
        api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "input")
            .map(|event| event["text"].as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>()
    };
    let queue = async || api(&client, &base, &format!("/sessions/{id}/queue"), None).await;

    fs::write(root.join("home/slow-turn"), "120000").unwrap();
    let first = uuid::Uuid::new_v4().to_string();
    let sent = api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text": first})),
    )
    .await;
    let kept = sent["kept"].as_str().expect("kept by ZeroLux").to_owned();
    let working = Instant::now() + Duration::from_secs(20);
    while session().await["activity"] != "working" {
        assert!(Instant::now() < working, "the turn never showed");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(queue().await["handing"], json!([kept]));

    // pi ends with it in its memory alone, and cannot start again for now.
    fs::rename(root.join("bin/pi"), root.join("bin/pi-away")).unwrap();
    fs::remove_file(root.join("home/unwritten-record")).unwrap();
    let started = starts(&root);
    kill(
        Pid::from_raw(started[0]["pid"].as_i64().unwrap() as i32),
        Signal::SIGKILL,
    )
    .unwrap();
    let back = Instant::now() + Duration::from_secs(60);
    loop {
        let now = queue().await;
        if now["queue"][0]["text"] == first.as_str() && now["handing"] == json!([]) {
            break;
        }
        assert!(Instant::now() < back, "it did not wait again: {now}");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert!(!file.exists());

    // pi starts again: on the same session, which reads it once.
    fs::rename(root.join("bin/pi-away"), root.join("bin/pi")).unwrap();
    let read = Instant::now() + Duration::from_secs(120);
    loop {
        let now = queue().await;
        if inputs().await == std::slice::from_ref(&first)
            && session().await["activity"] == "idle"
            && now["queue"] == json!([])
            && now["handing"] == json!([])
        {
            break;
        }
        assert!(
            Instant::now() < read,
            "it did not reach the session: inputs {:?}, queue {now}, session {}",
            inputs().await,
            session().await
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let again = starts(&root);
    assert_eq!(again.len(), 2);
    assert_eq!(again[1]["native"], started[0]["native"]);
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(inputs().await, [first], "handed over twice");
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// What a harness that is there does not take is not lost with the page that sent it: it
/// waits in the session's queue, with why, and goes again. One the harness takes after all,
/// later than it was waited for, is never handed to it twice.
#[tokio::test(flavor = "multi_thread")]
async fn what_a_harness_does_not_take_waits_in_the_queue_and_is_never_handed_twice() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    let session = async || api(&client, &base, "/sessions", None).await["sessions"][0].clone();
    let inputs = async || {
        api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| event["type"] == "input")
            .map(|event| event["text"].as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>()
    };
    let queue = async || api(&client, &base, &format!("/sessions/{id}/queue"), None).await;
    let input = format!("/sessions/{id}/input");
    let (first, second) = (
        uuid::Uuid::new_v4().to_string(),
        uuid::Uuid::new_v4().to_string(),
    );

    // pi drops what it is handed, and says nothing: the words wait, and why is said.
    fs::write(root.join("home/drop-input"), "").unwrap();
    let refused = api(&client, &base, &input, Some(json!({"text": first}))).await;
    let item = refused["queued"]["id"]
        .as_str()
        .expect("kept in the queue")
        .to_owned();
    let waiting = queue().await;
    assert_eq!(waiting["queue"][0]["id"], item);
    assert_eq!(waiting["queue"][0]["text"], first);
    assert!(waiting["error"].is_string(), "{waiting}");
    assert!(inputs().await.is_empty());
    // Sent again, pi takes them: they are in the session once, and nothing waits.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/queue/{item}/send"),
        Some(json!({})),
    )
    .await;
    let read = Instant::now() + Duration::from_secs(20);
    while inputs().await != std::slice::from_ref(&first) || session().await["activity"] != "idle" {
        assert!(Instant::now() < read, "what waited was not read");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let after = queue().await;
    assert_eq!(after["queue"], json!([]));
    assert!(after["error"].is_null(), "{after}");

    // pi takes these only after it was waited for: refused, they wait, then pi has them.
    fs::write(root.join("home/late-input"), "5000").unwrap();
    let refused = api(&client, &base, &input, Some(json!({"text": second}))).await;
    let item = refused["queued"]["id"]
        .as_str()
        .expect("kept in the queue")
        .to_owned();
    let read = Instant::now() + Duration::from_secs(20);
    while inputs().await != [first.clone(), second.clone()] || session().await["activity"] != "idle"
    {
        assert!(Instant::now() < read, "pi never took them late");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    // Sent again by their person, the session has them already: nothing is handed over.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/queue/{item}/send"),
        Some(json!({})),
    )
    .await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(inputs().await, [first, second], "handed over twice");
    assert_eq!(queue().await["queue"], json!([]));
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn creation_and_both_restart_paths_keep_one_native_identity_without_replaying_input() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let base = format!("http://127.0.0.1:{port}");
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(65))
        .build()
        .unwrap();
    let kernel = start(&root, port);
    ready(&client, &base).await;
    let base = owner::workspace(&base, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let invalid = client
        .post(format!("{base}/api/sessions"))
        .json(&json!({"harness":"pi","name":"","workspace":"relative"}))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), 400);
    assert!(starts(&root).is_empty());
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let session = &created["session"];
    let native = session["native_session_id"].as_str().unwrap().to_owned();
    let actor = created["actor"]["id"].as_str().unwrap().to_owned();
    let original = starts(&root);
    assert_eq!(original.len(), 1);
    assert_eq!(original[0]["native"], native);
    assert_eq!(original[0]["explicit_model"], false);
    // The session's settings are its harness's, read and changed through it.
    let settings_path = format!("/sessions/{}/settings", session["id"].as_str().unwrap());
    let settings = api(&client, &base, &settings_path, None).await;
    assert_eq!(settings["values"]["model"], "fixture/native-model");
    assert_eq!(settings["values"]["effort"], "high");
    assert_eq!(settings["models"].as_array().unwrap().len(), 2);
    let response = client
        .patch(format!("{base}/api{settings_path}"))
        .json(&json!({"model":"fixture/native-alternate", "effort":"low"}))
        .send()
        .await
        .unwrap();
    assert!(response.status().is_success());
    let changed: Value = response.json().await.unwrap();
    assert_eq!(changed["values"]["model"], "fixture/native-alternate");
    assert_eq!(changed["values"]["effort"], "low");
    // The agent's own settings are what its new sessions start with, the owner's to set.
    assert_eq!(created["actor"]["model"], Value::Null);
    assert_eq!(
        starts(&root).len(),
        1,
        "A live setting does not restart native pi"
    );
    assert!(
        !root.join("home/native-inputs.jsonl").exists(),
        "creation submitted a synthetic prompt"
    );
    let conversation=api(&client,&base,"/conversations",Some(json!({"kind":"dm","title":"Fixture","members":[{"actor_id":actor,"session_id":session["id"]}]}))).await;
    let room = conversation["conversation"]["id"].as_str().unwrap();
    api(
        &client,
        &base,
        &format!("/conversations/{room}/messages"),
        Some(json!({"id":uuid::Uuid::new_v4().to_string(),"text":"Authorized fixture message"})),
    )
    .await;
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let history = api(
            &client,
            &base,
            &format!("/conversations/{room}/messages"),
            None,
        )
        .await;
        if history["messages"].as_array().unwrap().len() == 2 {
            assert_eq!(history["messages"][1]["author_id"], actor);
            break;
        }
        assert!(Instant::now() < deadline, "fixture reply missing");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let inputs = fs::read(root.join("home/native-inputs.jsonl")).unwrap();
    let history = fs::read(original[0]["file"].as_str().unwrap()).unwrap();
    drop(kernel); // Kernel lifetime never owns native RPC stdin.
    assert!(
        kill(
            Pid::from_raw(original[0]["pid"].as_i64().unwrap() as i32),
            None
        )
        .is_ok()
    );
    let kernel = start(&root, port);
    ready(&client, &base).await;
    let rebound = connected(&client, &base, &native).await;
    assert_eq!(rebound["actor_id"], actor);
    assert_eq!(starts(&root), original);
    assert_eq!(
        fs::read(root.join("home/native-inputs.jsonl")).unwrap(),
        inputs
    );
    // Certainly dead native execution: the normal reconnect loop restores the same file.
    kill(
        Pid::from_raw(original[0]["pid"].as_i64().unwrap() as i32),
        Signal::SIGTERM,
    )
    .unwrap();
    for _ in 0..200 {
        if starts(&root).len() == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let restored = connected(&client, &base, &native).await;
    let resumed = starts(&root);
    assert_eq!(resumed.len(), 2);
    assert_eq!(resumed[1]["native"], native);
    assert_eq!(resumed[1]["file"], original[0]["file"]);
    // pi resumes its session with its own model and effort: nothing chooses them for it.
    assert_eq!(resumed[1]["explicit_model"], false);
    assert!(
        fs::read(resumed[1]["file"].as_str().unwrap())
            .unwrap()
            .starts_with(&history)
    );
    assert_eq!(
        fs::read(root.join("home/native-inputs.jsonl")).unwrap(),
        inputs
    );
    api(
        &client,
        &base,
        &format!("/sessions/{}/stop", restored["id"].as_str().unwrap()),
        Some(json!({})),
    )
    .await;
    drop(kernel);
    let _kernel = start(&root, port);
    ready(&client, &base).await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(starts(&root).len(), 2, "owner Stop was undone by recovery");
    // A pi that cannot start says so, and the session waits for its person; once pi is
    // there again, Resume starts it, whatever was left behind.
    let launcher = fs::read(root.join("bin/pi")).unwrap();
    script(&root.join("bin/pi"), "#!/bin/sh\nexit 127\n");
    let failed = client
        .post(format!(
            "{base}/api/sessions/{}/resume",
            restored["id"].as_str().unwrap()
        ))
        .json(&json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(failed.status(), 503);
    let failure: Value = failed.json().await.unwrap();
    assert_eq!(failure["code"], "pi_runtime_unavailable");
    let listed = api(&client, &base, "/sessions", None).await;
    let failed_session = listed["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|candidate| candidate["id"] == restored["id"])
        .unwrap();
    assert_eq!(failed_session["native_session_id"], native);
    assert_eq!(failed_session["status"], "attention");
    assert!(
        failed_session["attention_reason"]
            .as_str()
            .is_some_and(|reason| !reason.is_empty())
    );
    assert_eq!(starts(&root).len(), 2);
    assert_eq!(
        fs::read(root.join("home/native-inputs.jsonl")).unwrap(),
        inputs
    );
    let stopped = api(
        &client,
        &base,
        &format!("/sessions/{}/stop", restored["id"].as_str().unwrap()),
        Some(json!({})),
    )
    .await;
    assert_eq!(stopped["session"]["status"], "stopped");
    fs::write(root.join("bin/pi"), launcher).unwrap();
    let resumed = api(
        &client,
        &base,
        &format!("/sessions/{}/resume", restored["id"].as_str().unwrap()),
        Some(json!({})),
    )
    .await;
    assert_eq!(resumed["session"]["native_session_id"], native);
    assert_eq!(resumed["session"]["origin"], "owned");
    assert_eq!(resumed["actor"]["id"], actor);
    assert_eq!(
        resumed["actor"]["created_at"],
        created["actor"]["created_at"]
    );
    assert_eq!(starts(&root).len(), 3);
    assert_eq!(starts(&root)[2]["native"], native);
    assert_eq!(starts(&root)[2]["file"], original[0]["file"]);
    assert_eq!(
        fs::read(root.join("home/native-inputs.jsonl")).unwrap(),
        inputs
    );
    api(
        &client,
        &base,
        &format!(
            "/sessions/{}/stop",
            resumed["session"]["id"].as_str().unwrap()
        ),
        Some(json!({})),
    )
    .await;
    // The same saved context is opened by an isolated terminal fixture. Explicit owner
    // takeover closes that terminal cooperatively, then ordinary recovery owns the launch.
    let log = fs::File::create(root.join("terminal.log")).unwrap();
    let mut command = Command::new(root.join("bin/pi"));
    command
        .arg("--session")
        .arg(original[0]["file"].as_str().unwrap())
        .env_clear()
        .env("HOME", root.join("home"))
        .env("TMPDIR", &root)
        .env(
            "PATH",
            format!("{}:/usr/bin:/bin", root.join("bin").display()),
        )
        .current_dir(root.join("work"))
        .stdin(Stdio::piped())
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log));
    let mut terminal = Fixture::spawn(command);
    let mut candidate = None;
    for _ in 0..100 {
        let found = api(&client, &base, "/sessions/discover", None).await;
        candidate = found["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["native_session_id"] == native && s["availability"] == "attachable")
            .cloned();
        if candidate.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let hired = api(
        &client,
        &base,
        "/sessions/attach",
        Some(json!({
            "discovered_session_id":candidate.expect("terminal discovery")["id"],
            "name":"", "actor_id":actor
        })),
    )
    .await;
    assert_eq!(hired["session"]["origin"], "attached");
    assert_eq!(starts(&root).len(), 4);
    // The terminal accepts a takeover only once idle and in sync with its kernel: right
    // after Hire its link may still be syncing, so the owner's request is repeated until
    // the terminal is ready, never forced.
    let hired_id = hired["session"]["id"].as_str().unwrap();
    connected(&client, &base, &native).await;
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let response = client
            .post(format!("{base}/api/sessions/{hired_id}/takeover"))
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        let status = response.status();
        let text = response.text().await.unwrap();
        if status.is_success() {
            break;
        }
        assert!(
            status == 400 && Instant::now() < deadline,
            "takeover: {status}: {text}"
        );
        // Preflight refusal leaves the live terminal attached. Once takeover starts,
        // the kernel records attention before asking it to exit: never retry that intent.
        let current = api(&client, &base, &format!("/sessions/{hired_id}"), None).await;
        assert_eq!(current["session"]["status"], "connected", "{text}");
        assert_eq!(current["session"]["origin"], "attached");
        assert_eq!(current["session"]["native_session_id"], native);
        assert!(terminal.0.try_wait().unwrap().is_none());
        assert_eq!(starts(&root).len(), 4);
        assert_eq!(
            fs::read(root.join("home/native-inputs.jsonl")).unwrap(),
            inputs
        );
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    assert!(terminal.0.wait().await.unwrap().success());
    let taken = connected(&client, &base, &native).await;
    assert_eq!(taken["actor_id"], actor);
    assert_eq!(taken["origin"], "owned");
    assert_eq!(starts(&root).len(), 5);
    assert_eq!(starts(&root)[4]["file"], original[0]["file"]);
    assert_eq!(
        fs::read(root.join("home/native-inputs.jsonl")).unwrap(),
        inputs
    );
    api(
        &client,
        &base,
        &format!("/sessions/{}/stop", taken["id"].as_str().unwrap()),
        Some(json!({})),
    )
    .await;

    let configured = api(&client, &base, "/sessions", Some(json!({"harness":"pi",
        "name":"", "actor_id":actor, "workspace":root.join("work"), "model":"fixture/native-model", "effort":"medium"
    }))).await;
    assert_ne!(configured["session"]["native_session_id"], native);
    assert_eq!(configured["actor"]["id"], actor);
    assert_eq!(starts(&root)[5]["model"], "fixture/native-model");
    assert_eq!(starts(&root)[5]["effort"], "medium");
    assert_eq!(
        fs::read(root.join("home/native-inputs.jsonl")).unwrap(),
        inputs
    );
    api(
        &client,
        &base,
        &format!(
            "/sessions/{}/stop",
            configured["session"]["id"].as_str().unwrap()
        ),
        Some(json!({})),
    )
    .await;
}

/// A pi session on a person's computer joined to the workspace: that computer starts pi under
/// its own runner, with its own pi, and the runner's integration links to the kernel.
#[tokio::test(flavor = "multi_thread")]
async fn a_pi_session_runs_on_a_joined_computer() {
    let temporary = tempfile::Builder::new()
        .prefix("zph-")
        .tempdir_in("/tmp")
        .unwrap();
    let root = temporary.path().canonicalize().unwrap();
    for name in ["home", "laptop", "work", "bin"] {
        fs::create_dir_all(root.join(name)).unwrap();
    }
    for name in ["bun", "livekit-server"] {
        symlink(executable(name), root.join("bin").join(name)).unwrap();
    }
    script(&root.join("bin/claude"), "#!/bin/sh\nprintf '[]\\n'\n");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../harnesses/pi/src/fixtures/rpc-harness.ts")
        .canonicalize()
        .unwrap();
    script(
        &root.join("bin/pi"),
        &format!(
            "#!/bin/sh\nexec '{}' '{}' \"$@\"\n",
            executable("bun").display(),
            fixture.display()
        ),
    );
    let _hosts = Hosts(root.join("joined/links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let _joined = Diagnostics(root.join("joined"));
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let base = format!("http://127.0.0.1:{port}");
    let plain = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(65))
        .build()
        .unwrap();
    let _kernel = start(&root, port);
    ready(&plain, &base).await;
    let kernel = base.clone();
    let base = owner::workspace(&base, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let linked = api(&client, &base, "/hosts/link", Some(json!({}))).await;
    let host = linked["host"]["id"].as_str().unwrap().to_owned();
    // As a person types it on the other computer: in small letters, without its dash, at the
    // kernel's address alone. The code says which workspace.
    let code = linked["code"]
        .as_str()
        .unwrap()
        .replace('-', "")
        .to_lowercase();
    // The computer runs as its own user would: its own home, its own pi.
    let computer = |args: &[&str]| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_zerolux"));
        command
            .arg("host")
            .arg("--data-dir")
            .arg(root.join("joined"))
            .args(args)
            .env_clear()
            .env("HOME", root.join("laptop"))
            .env("TMPDIR", &root)
            .env(
                "PATH",
                format!(
                    "{}:{}:/usr/bin:/bin",
                    root.join("bin").display(),
                    owner::bun_dir().display()
                ),
            )
            .current_dir(root.join("work"))
            .stdin(Stdio::null());
        command
    };
    let joined = computer(&["join", &kernel, &code]).output().unwrap();
    assert!(joined.status.success(), "{joined:?}");
    let log = fs::File::create(root.join("joined.log")).unwrap();
    let mut command = computer(&["run"]);
    command
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log));
    let _running = Fixture::spawn(command);
    let mut online = false;
    for _ in 0..200 {
        let hosts = api(&client, &base, "/hosts", None).await;
        if hosts["hosts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|h| h["id"] == host && h["online"] == true)
        {
            online = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(
        online,
        "{}",
        fs::read_to_string(root.join("joined.log")).unwrap()
    );
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","workspace":root.join("work"),"host":host})),
    )
    .await;
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(created["session"]["host_id"], host);
    // Started with the computer's own pi, not the kernel's.
    assert!(starts(&root).is_empty());
    assert_eq!(
        fs::read_to_string(root.join("laptop/native-starts.jsonl"))
            .unwrap()
            .lines()
            .count(),
        1
    );
    let session = connected(&client, &base, &native).await;
    let id = session["id"].as_str().unwrap();
    // Its record is read on the computer, where pi keeps it.
    let events = api(&client, &base, &format!("/sessions/{id}/events"), None).await;
    assert!(events["events"].is_array(), "{events}");
    // What its pi holds is read and changed there, through the computer.
    let holds = api(&client, &base, &format!("/sessions/{id}/harness"), None).await;
    assert!(
        holds["ways"]
            .as_array()
            .is_some_and(|ways| !ways.is_empty())
    );
    let changed = api(
        &client,
        &base,
        &format!("/sessions/{id}/harness"),
        Some(json!({"way":"auto_compact", "value":false})),
    )
    .await;
    assert!(
        changed["ways"]
            .as_array()
            .unwrap()
            .iter()
            .any(|way| way["key"] == "auto_compact" && way["value"] == false),
        "{changed}"
    );
    // A command its person runs there, with no turn at work, is said to run and stopped there.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text":"!exec sleep 30"})),
    )
    .await;
    let harness = format!("/sessions/{id}/harness");
    let mut own = Value::Null;
    for _ in 0..100 {
        own = api(&client, &base, &harness, None).await["beside"][0].clone();
        if own["own"] == true {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(own["name"], "exec sleep 30", "{own}");
    api(&client, &base, &harness, Some(json!({"stop": own["id"]}))).await;
    let mut beside = Value::Null;
    for _ in 0..100 {
        beside = api(&client, &base, &harness, None).await["beside"].clone();
        if beside == json!([]) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(beside, json!([]));
    // Its page is made there by pi, and comes whole through the computer.
    let page = api(
        &client,
        &base,
        &format!("/sessions/{id}/harness/page"),
        Some(json!({})),
    )
    .await;
    assert!(
        page["text"].as_str().is_some_and(|text| !text.is_empty()),
        "{page}"
    );
    // The ways taken from an input are read there and gone to there: its record, kept on
    // that computer, is served by the one its pi stands on.
    for text in ["there first", "there second"] {
        if text == "there first" {
            api(
                &client,
                &base,
                &format!("/sessions/{id}/input"),
                Some(json!({"text": text})),
            )
            .await;
        } else {
            let at = place(
                &answered(&client, &base, id, &["there first"]).await,
                "there first",
            );
            api(
                &client,
                &base,
                &format!("/sessions/{id}/edit-input"),
                Some(json!({"at": at, "text": text})),
            )
            .await;
        }
        answered(&client, &base, id, &[text]).await;
    }
    let ways = api(&client, &base, &harness, None).await["branches"].clone();
    assert_eq!(ways[0]["now"], 2, "{ways}");
    assert_eq!(ways[0]["of"], 2, "{ways}");
    let gone = api(
        &client,
        &base,
        &harness,
        Some(json!({"branch": {"at": ways[0]["at"], "to": 1}})),
    )
    .await;
    assert_eq!(gone["branches"][0]["now"], 1, "{gone}");
    assert_eq!(in_sight(&client, &base, id).await, ["there first"]);
    api(
        &client,
        &base,
        &harness,
        Some(json!({"branch": {"at": gone["branches"][0]["at"], "to": 2}})),
    )
    .await;
    assert_eq!(in_sight(&client, &base, id).await, ["there second"]);
    // A fork is made there by pi and opened there.
    let forked = client
        .post(format!("{base}/api/sessions/{id}/fork"))
        .json(&json!({}))
        .send()
        .await
        .unwrap();
    let status = forked.status();
    let forked: Value = forked.json().await.unwrap();
    assert!(status.is_success(), "{forked}");
    assert_eq!(forked["session"]["host_id"], host);
    // Its controls reach its integration there, also after that computer's ZeroLux restarts.
    let interrupted = api(
        &client,
        &base,
        &format!("/sessions/{id}/interrupt"),
        Some(json!({})),
    )
    .await;
    assert_eq!(interrupted["interrupted"], false, "{interrupted}");
    drop(_running);
    let log = fs::OpenOptions::new()
        .append(true)
        .open(root.join("joined.log"))
        .unwrap();
    let mut command = computer(&["run"]);
    command
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log));
    let _running = Fixture::spawn(command);
    let mut again = Value::Null;
    for _ in 0..200 {
        let answer = client
            .post(format!("{base}/api/sessions/{id}/interrupt"))
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        if answer.status().is_success() {
            again = answer.json().await.unwrap();
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(again["interrupted"], false, "{again}");
    let laptop_starts = || -> Vec<Value> {
        fs::read_to_string(root.join("laptop/native-starts.jsonl"))
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    };
    let before = laptop_starts();
    let stopped = api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    assert_eq!(stopped["session"]["status"], "stopped");
    // Stopped, it starts again there on its saved file, with that computer's pi, and takes
    // what its person writes.
    let resumed = api(
        &client,
        &base,
        &format!("/sessions/{id}/resume"),
        Some(json!({})),
    )
    .await;
    assert_eq!(resumed["session"]["id"], id);
    assert_eq!(resumed["session"]["native_session_id"], native);
    assert_eq!(resumed["session"]["host_id"], host);
    let session = connected(&client, &base, &native).await;
    assert_eq!(session["id"], id);
    let after = laptop_starts();
    assert_eq!(after.len(), before.len() + 1);
    assert_eq!(after.last().unwrap()["native"], native);
    assert!(starts(&root).is_empty());
    // With an image, which travels with the words and is kept on that computer for its pi;
    // ZeroLux keeps the input under an id until the record there has it, and names it by it.
    let written = uuid::Uuid::new_v4().to_string();
    let taken = api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"mode":"steer","text":written,
            "images":[{"media_type":"image/png","data":"AQID"}]})),
    )
    .await;
    let kept = taken["kept"].as_str().expect("kept by ZeroLux").to_owned();
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let events = api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await;
        if let Some(input) = events["events"]
            .as_array()
            .unwrap()
            .iter()
            .find(|event| event["type"] == "input" && event["text"] == written)
        {
            assert_eq!(input["images"], 1, "{input}");
            assert_eq!(input["kept"], json!([kept]), "{input}");
            break;
        }
        assert!(
            Instant::now() < deadline,
            "the input did not reach pi there"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

/// The session's events from the start, once its last answer lists exactly `inputs`: the
/// fixture's pi answers with every input of the branch it stands on.
async fn answered(client: &reqwest::Client, base: &str, id: &str, inputs: &[&str]) -> Value {
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        let page = api(
            client,
            base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await;
        let last = page["events"]
            .as_array()
            .unwrap()
            .iter()
            .rev()
            .find(|event| event["type"] == "text")
            .and_then(|event| serde_json::from_str::<Vec<String>>(event["text"].as_str()?).ok());
        if last.as_deref().is_some_and(|said| said == inputs) {
            return page;
        }
        assert!(Instant::now() < deadline, "no answer to {inputs:?}: {page}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// The inputs in sight in the session's record, as its reader is given them from the start
/// and from the end: the same both ways.
async fn in_sight(client: &reqwest::Client, base: &str, id: &str) -> Vec<String> {
    let mut read = Vec::new();
    for cursor in ["after=0", "before=9007199254740991"] {
        let page = api(
            client,
            base,
            &format!("/sessions/{id}/events?{cursor}"),
            None,
        )
        .await;
        read.push(
            page["events"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|event| event["type"] == "input")
                .map(|event| event["text"].as_str().unwrap().to_owned())
                .collect::<Vec<_>>(),
        );
    }
    assert_eq!(read[0], read[1]);
    read.remove(0)
}

/// Where an input is in the record the session's reader is given.
fn place(page: &Value, text: &str) -> u64 {
    page["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|event| event["type"] == "input" && event["text"] == text)
        .unwrap_or_else(|| panic!("{text} is not in sight: {page}"))["at"]
        .as_u64()
        .unwrap()
}

/// A person corrects a message of theirs in a pi session, sees each way taken from it with
/// everything that followed there, and what they write next goes on from the one in sight:
/// through pi's own tree, with no turn and no word to its model for going from one to the other.
#[tokio::test(flavor = "multi_thread")]
async fn the_ways_taken_from_an_input_of_a_pi_session_are_shown_gone_to_and_gone_on_from() {
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let free = || {
        std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    };
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let holds = format!("/sessions/{id}/harness");
    let (input, edit) = (
        format!("/sessions/{id}/input"),
        format!("/sessions/{id}/edit-input"),
    );
    let say = |text: &'static str| api(&client, &base, &input, Some(json!({"text": text})));
    let correct = |at: u64, text: &'static str| {
        api(&client, &base, &edit, Some(json!({"at": at, "text": text})))
    };
    let go = |at: u64, to: u64| {
        api(
            &client,
            &base,
            &holds,
            Some(json!({"branch": {"at": at, "to": to}})),
        )
    };
    say("begin").await;
    answered(&client, &base, &id, &["begin"]).await;
    say("the first way").await;
    let page = answered(&client, &base, &id, &["begin", "the first way"]).await;
    // No other way was taken yet: nothing is said of any.
    assert!(api(&client, &base, &holds, None).await["branches"].is_null());
    assert_eq!(page["branched"], 0);
    let first = place(&page, "the first way");
    correct(first, "the second way").await;
    let page = answered(&client, &base, &id, &["begin", "the second way"]).await;
    let second = place(&page, "the second way");
    // The way left is no longer in sight, from the start or from the end.
    assert_eq!(
        in_sight(&client, &base, &id).await,
        ["begin", "the second way"]
    );
    let corrected = page["branched"].as_u64().unwrap();
    assert!(corrected > first);
    // Its two ways are said at the place of the one in sight.
    assert_eq!(
        api(&client, &base, &holds, None).await["branches"],
        json!([{"at": second, "now": 2, "of": 2}])
    );
    // How the session reads to who lists it, once its record's end was looked at.
    let listed = || async {
        let session =
            api(&client, &base, &format!("/sessions/{id}"), None).await["session"].clone();
        json!([
            session["summary"],
            session["output_at"],
            session["last_turn"],
            session["title"],
            session["seen_at"]
        ])
    };
    let mut before = Value::Null;
    for _ in 0..100 {
        before = listed().await;
        if before[0]
            .as_str()
            .is_some_and(|said| said.contains("the second way"))
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(
        before[0]
            .as_str()
            .is_some_and(|said| said.contains("the second way")),
        "{before}"
    );
    // Back to the first way: it is in sight again with what followed there.
    let state = go(second, 1).await;
    assert_eq!(state["branches"], json!([{"at": first, "now": 1, "of": 2}]));
    assert_eq!(
        in_sight(&client, &base, &id).await,
        ["begin", "the first way"]
    );
    let page = answered(&client, &base, &id, &["begin", "the first way"]).await;
    // Whoever held the other way is told it is no longer the one in sight.
    let returned = page["branched"].as_u64().unwrap();
    assert!(returned > corrected);
    // Going there is no new work: its summary, its last output and its title stay as they
    // were, however long its record is watched.
    tokio::time::sleep(Duration::from_millis(2500)).await;
    assert_eq!(listed().await, before);
    // The way it is on already: nothing moves.
    go(first, 1).await;
    assert_eq!(
        answered(&client, &base, &id, &["begin", "the first way"]).await["branched"],
        returned
    );
    // What is written next goes on from there, and takes no other branch.
    say("on from the first").await;
    let page = answered(
        &client,
        &base,
        &id,
        &["begin", "the first way", "on from the first"],
    )
    .await;
    assert_eq!(page["branched"], returned);
    // A way taken inside that one is its own.
    let inner = place(&page, "on from the first");
    correct(inner, "on from the first, again").await;
    let page = answered(
        &client,
        &base,
        &id,
        &["begin", "the first way", "on from the first, again"],
    )
    .await;
    let again = place(&page, "on from the first, again");
    assert_eq!(
        api(&client, &base, &holds, None).await["branches"],
        json!([{"at": first, "now": 1, "of": 2}, {"at": again, "now": 2, "of": 2}])
    );
    // To the second way and back: each is entered where it was left.
    let state = go(first, 2).await;
    assert_eq!(
        state["branches"],
        json!([{"at": second, "now": 2, "of": 2}])
    );
    assert_eq!(
        in_sight(&client, &base, &id).await,
        ["begin", "the second way"]
    );
    let state = go(second, 1).await;
    assert_eq!(
        state["branches"],
        json!([{"at": first, "now": 1, "of": 2}, {"at": again, "now": 2, "of": 2}])
    );
    let there = ["begin", "the first way", "on from the first, again"];
    assert_eq!(in_sight(&client, &base, &id).await, there);
    // No such way, and no input there: refused, and nothing moves.
    for refused in [
        json!({"at": first, "to": 3}),
        json!({"at": first + 1, "to": 1}),
    ] {
        let response = client
            .post(format!("{base}/api{holds}"))
            .json(&json!({"branch": refused}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::BAD_REQUEST);
    }
    // While it works pi moves nowhere, and says so.
    fs::write(root.join("home/slow-turn"), "1500").unwrap();
    say("it takes a while").await;
    for _ in 0..100 {
        if in_sight(&client, &base, &id)
            .await
            .last()
            .map(String::as_str)
            == Some("it takes a while")
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let response = client
        .post(format!("{base}/api{holds}"))
        .json(&json!({"branch": {"at": first, "to": 2}}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), reqwest::StatusCode::BAD_REQUEST);
    let working = [there.as_slice(), &["it takes a while"]].concat();
    answered(&client, &base, &id, &working).await;
    // The kernel is started again: the record reads the same from the file alone.
    drop(kernel);
    let port = free();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    assert_eq!(in_sight(&client, &base, &id).await, working);
    // Stopped, it is asked for the second way: its pi starts again and goes there, and what
    // is written next goes on from it.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    let state = api(
        &client,
        &base,
        &holds,
        Some(json!({"branch": {"at": first, "to": 2}})),
    )
    .await;
    assert_eq!(
        state["branches"],
        json!([{"at": second, "now": 2, "of": 2}])
    );
    assert_eq!(
        in_sight(&client, &base, &id).await,
        ["begin", "the second way"]
    );
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text": "after it rested"})),
    )
    .await;
    answered(
        &client,
        &base,
        &id,
        &["begin", "the second way", "after it rested"],
    )
    .await;
    // Stopped again and written to: the pi that opens its file stands where it was left.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text": "and once more"})),
    )
    .await;
    answered(
        &client,
        &base,
        &id,
        &[
            "begin",
            "the second way",
            "after it rested",
            "and once more",
        ],
    )
    .await;
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn what_a_pi_session_holds_is_read_and_changed_through_pi_and_its_person_runs_commands_in_it()
{
    let (_temp, root) = fixture_workspace();
    let _hosts = Hosts(root.join("links/pi"));
    let _diagnostics = Diagnostics(root.clone());
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let origin = format!("http://127.0.0.1:{port}");
    let _kernel = start(&root, port);
    ready(&reqwest::Client::new(), &origin).await;
    let base = owner::workspace(&origin, &root).await;
    let client = owner::client(&base, Duration::from_secs(65)).await;
    let created = api(
        &client,
        &base,
        "/sessions",
        Some(json!({"harness":"pi","name":"Fixture pi","workspace":root.join("work")})),
    )
    .await;
    let id = created["session"]["id"].as_str().unwrap().to_owned();
    let native = created["session"]["native_session_id"]
        .as_str()
        .unwrap()
        .to_owned();
    connected(&client, &base, &native).await;
    let path = format!("/sessions/{id}/harness");
    let way = |holds: &Value, key: &str| {
        holds["ways"]
            .as_array()
            .unwrap()
            .iter()
            .find(|way| way["key"] == key)
            .map_or(Value::Null, |way| way["value"].clone())
    };
    // What pi itself says: its ways as its host set them, nothing it does not have.
    let holds = api(&client, &base, &path, None).await;
    assert_eq!(way(&holds, "auto_compact"), true);
    assert_eq!(way(&holds, "auto_retry"), true);
    assert_eq!(way(&holds, "steering"), "all");
    assert_eq!(holds["servers"], json!([]));
    assert!(holds["version"].as_str().is_some_and(|v| !v.is_empty()));
    // Changed through pi's own commands, by the host that runs it.
    let changed = api(
        &client,
        &base,
        &path,
        Some(json!({"way":"auto_compact", "value":false})),
    )
    .await;
    assert_eq!(way(&changed, "auto_compact"), false);
    let one = api(
        &client,
        &base,
        &path,
        Some(json!({"way":"steering", "value":"one-at-a-time"})),
    )
    .await;
    assert_eq!(way(&one, "steering"), "one-at-a-time");
    let asked = || -> Vec<Value> {
        fs::read_to_string(root.join("home/native-rpc.jsonl"))
            .unwrap_or_default()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    };
    assert!(
        asked()
            .iter()
            .any(|asked| asked["type"] == "set_auto_compaction" && asked["enabled"] == false)
    );
    // What pi does not offer is refused.
    let refused = client
        .post(format!("{base}/api{path}"))
        .json(&json!({"way":"fast", "value":true}))
        .send()
        .await
        .unwrap();
    assert_eq!(refused.status(), reqwest::StatusCode::BAD_REQUEST);
    // Its page is pi's own export of this session: its text whole, and no file of it left in
    // the session's folder.
    assert_eq!(holds["exports"], true);
    let page_of = || async {
        api(&client, &base, &format!("{path}/page"), Some(json!({}))).await["text"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let page = page_of().await;
    assert!(page.contains(&native), "{page}");
    assert_eq!(fs::read_dir(root.join("work")).unwrap().count(), 0);
    // A command of its person's own: pi's bash, in the session's folder, with no turn.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text":"!echo ran > made-by-its-person"})),
    )
    .await;
    let mut ran = Vec::new();
    for _ in 0..100 {
        ran = api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| {
                event["id"]
                    .as_str()
                    .is_some_and(|id| id.starts_with("own:"))
            })
            .cloned()
            .collect();
        if ran.len() == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(root.join("work/made-by-its-person").is_file());
    assert_eq!(ran[0]["type"], "tool_call", "{ran:?}");
    assert_eq!(ran[0]["input"]["command"], "echo ran > made-by-its-person");
    assert_eq!(ran[1]["type"], "tool_result");
    assert_eq!(ran[1]["error"], false);
    // One that runs on shows what it prints as it comes and is listed beside pi's work,
    // where it is stopped with no turn to interrupt.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/input"),
        Some(json!({"text":"!echo began; exec sleep 30"})),
    )
    .await;
    let began = std::time::Instant::now();
    let mut listed = Value::Null;
    let mut shown = Value::Null;
    for _ in 0..100 {
        listed = api(&client, &base, &path, None).await["beside"][0].clone();
        shown = api(&client, &base, &format!("/sessions/{id}/live"), None).await;
        if listed.is_object()
            && shown["items"].as_array().is_some_and(|items| {
                items.iter().any(|item| {
                    item["id"] == listed["id"]
                        && item["tool"]["input"]["command"] == listed["name"]
                        && item["text"]
                            .as_str()
                            .is_some_and(|text| text.contains("began"))
                })
            })
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(listed["name"], "echo began; exec sleep 30", "{shown}");
    // Said to be its person's own: the apps offer Stop for it with no turn at work.
    assert_eq!(listed["own"], true);
    let after = api(&client, &base, &path, Some(json!({"stop": listed["id"]}))).await;
    assert!(after["beside"].is_array(), "{after}");
    let mut ended = Value::Null;
    for _ in 0..100 {
        let events = api(
            &client,
            &base,
            &format!("/sessions/{id}/events?after=0"),
            None,
        )
        .await;
        ended = events["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|event| {
                event["type"] == "tool_result"
                    && event["id"]
                        .as_str()
                        .is_some_and(|id| id.starts_with("own:"))
            })
            .nth(1)
            .cloned()
            .unwrap_or_default();
        if ended.is_object() && api(&client, &base, &path, None).await["beside"] == json!([]) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(ended["error"], true, "{ended}");
    assert!(began.elapsed() < Duration::from_secs(20));
    assert_eq!(api(&client, &base, &path, None).await["beside"], json!([]));
    assert!(
        api(&client, &base, &format!("/sessions/{id}/live"), None).await["items"]
            .as_array()
            .is_some_and(|items| items.iter().all(|item| item["id"] != listed["id"]))
    );
    // Stopped and written to again, the pi it starts is given the way its person chose.
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    assert_eq!(
        way(&api(&client, &base, &path, None).await, "steering"),
        "one-at-a-time"
    );
    let before = asked().len();
    api(
        &client,
        &base,
        &path,
        Some(json!({"way":"auto_retry", "value":false})),
    )
    .await;
    let again = asked();
    let restored = api(&client, &base, &path, None).await;
    assert_eq!(way(&restored, "auto_compact"), false);
    assert_eq!(way(&restored, "auto_retry"), false);
    assert!(
        again[before..]
            .iter()
            .any(|asked| asked["type"] == "set_steering_mode" && asked["mode"] == "one-at-a-time"),
        "{again:?}"
    );
    assert!(
        again[before..]
            .iter()
            .any(|asked| asked["type"] == "set_auto_retry" && asked["enabled"] == false)
    );
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
    // At rest too: its pi goes on to make the page, and no turn starts for it.
    assert_eq!(page_of().await, page);
    let restored = api(&client, &base, &path, None).await;
    assert_eq!(way(&restored, "auto_compact"), false);
    assert_eq!(way(&restored, "auto_retry"), false);
    api(
        &client,
        &base,
        &format!("/sessions/{id}/stop"),
        Some(json!({})),
    )
    .await;
}
