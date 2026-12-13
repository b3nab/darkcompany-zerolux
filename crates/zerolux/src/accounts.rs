//! A person's harness accounts on a host: the computer's own for its person, and for a guest
//! their own, kept in their harness folders. Claude Code says whether it is signed in and signs
//! in again from ZeroLux; a guest's Claude Code also takes their token or API key, Codex signs
//! in through its own daemon, and pi keeps a guest's providers' keys. Secrets are written once,
//! readable by the kernel's user only, and never shown again.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, LazyLock, Mutex},
    time::Duration,
};

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{homes::Homes, sessions};

/// How Claude Code signs in for a guest: the long-lived token `claude setup-token` prints, or an
/// Anthropic API key. Given to it in its own environment.
const CLAUDE_FILE: &str = "zerolux-account.json";
/// How long a Codex device sign-in, or a Claude Code sign-in, may wait for the person.
const DEVICE_WAIT: Duration = Duration::from_secs(15 * 60);
/// How long Claude Code may take to say its account, or the address to sign in at.
const CLAUDE_WAIT: Duration = Duration::from_secs(30);
/// The line pi's account helper writes each record on.
const PI_RECORD: &str = "ZEROLUX_PI_ACCOUNT=";
/// How long pi may take to resolve its credentials, or to say a sign-in's first step.
const PI_WAIT: Duration = Duration::from_secs(45);
/// How long what pi said of its credentials stands while they do not change: a sign-in that
/// works until it could expire unnoticed, one that does not until pi may try it again.
const PI_READY: Duration = Duration::from_secs(300);
const PI_REFUSED: Duration = Duration::from_secs(60);
/// How long a sign-in that ended can still be read.
const PI_ENDED: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Serialize, Default)]
pub struct Accounts {
    pub claude: Claude,
    pub codex: Codex,
    pub pi: Pi,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Claude {
    /// How it signs in: a guest's `oauth_token` or `api_key` given to ZeroLux; otherwise as
    /// Claude Code says, `claude.ai`, `oauth_token`, `api_key`, `api_key_helper` or
    /// `third_party`. None while it is signed out.
    pub method: Option<String>,
    /// Claude Code can work: its sign-in is there.
    pub signed_in: bool,
    pub email: Option<String>,
    /// Its plan, as Claude Code names it (`max`).
    pub plan: Option<String>,
    /// The plan as it is named to people, once the plan's usage has been read.
    pub plan_name: Option<String>,
    /// A sign-in started from ZeroLux waits for the person.
    pub signing_in: bool,
    /// Why Claude Code could not say.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Codex {
    pub signed_in: bool,
    /// `chatgpt` or `api_key`.
    pub method: Option<String>,
    pub email: Option<String>,
    pub plan: Option<String>,
    /// The plan as Codex names it to people (`Pro 100`).
    pub plan_name: Option<String>,
    /// Why Codex could not say.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Pi {
    /// The providers pi has a key or a sign-in for.
    pub providers: Vec<String>,
    /// Each of them as pi itself resolves it now.
    pub accounts: Vec<PiProvider>,
    /// Why pi could not say.
    pub error: Option<String>,
}

/// One of pi's providers with a stored credential.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PiProvider {
    pub provider: String,
    /// The provider as pi names it to people.
    pub name: String,
    /// `oauth` or `api_key`.
    pub method: String,
    /// `ready`; `signed_out` when pi could not renew the sign-in, which has to be made
    /// again; `missing` when the credential resolves to nothing.
    pub status: String,
    /// Whether it is a subscription's sign-in.
    #[serde(default)]
    pub subscription: bool,
}

/// A sign-in to one of pi's providers, as far as it has come: what pi told the person, and
/// what it asks now.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PiLoginView {
    pub provider: String,
    /// `waiting`, `done` or `failed`.
    pub state: String,
    pub error: Option<String>,
    /// `auth_url`, `device_code`, `info` and `progress`, in the order pi gave them.
    pub steps: Vec<Value>,
    /// What pi waits for: `kind` is `text`, `secret`, `select` or `manual_code`.
    pub prompt: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClaudeAccount {
    pub oauth_token: Option<String>,
    pub api_key: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CodexAccount {
    pub api_key: Option<String>,
    /// Sign in with ChatGPT on another device, with a code.
    #[serde(default)]
    pub device_code: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PiAccount {
    pub provider: String,
    pub api_key: String,
}

fn secret(value: &str, label: &str) -> Result<String> {
    let value = value.trim();
    ensure!(
        !value.is_empty() && !value.chars().any(char::is_whitespace),
        crate::store::Error::Invalid(format!("Paste the {label} on its own"))
    );
    Ok(value.to_owned())
}

/// Writes `value` to `path`, readable by the kernel's user only, replacing what was there.
fn write_private(path: &Path, value: &Value) -> Result<()> {
    let staged = path.with_extension("next");
    {
        use std::io::Write;
        let mut options = std::fs::OpenOptions::new();
        options.create(true).truncate(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&staged)?;
        file.write_all(serde_json::to_string_pretty(value)?.as_bytes())?;
        file.sync_all()?;
    }
    std::fs::rename(&staged, path)?;
    Ok(())
}

fn read_json(path: &Path) -> Value {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_else(|| json!({}))
}

/// A guest's folders: what only a guest keeps through ZeroLux. Claude Code keeps no token or
/// key it is given: it takes them from each process's environment, which ZeroLux sets for a
/// guest's sessions only; the computer's own person signs in to it with its own sign-in.
fn guest(homes: &Homes) -> Result<PathBuf> {
    match homes.root() {
        Some(root) => Ok(root.to_owned()),
        None => bail!(crate::store::Error::Invalid(
            "On your own computer, sign in to the harnesses directly".into()
        )),
    }
}

/// What a guest's Claude Code is started with: their token or key, and nothing of the
/// computer's.
pub fn claude_env(homes: &Homes) -> Vec<(&'static str, String)> {
    let Some(dir) = homes.claude() else {
        return Vec::new();
    };
    let account = read_json(&dir.join(CLAUDE_FILE));
    match (account["oauth_token"].as_str(), account["api_key"].as_str()) {
        (Some(token), _) => vec![("CLAUDE_CODE_OAUTH_TOKEN", token.to_owned())],
        (None, Some(key)) => vec![("ANTHROPIC_API_KEY", key.to_owned())],
        _ => Vec::new(),
    }
}

/// The person's accounts, as far as each harness says.
pub async fn read(homes: &Homes) -> Result<Accounts> {
    let given = homes
        .claude()
        .map(|dir| read_json(&dir.join(CLAUDE_FILE)))
        .unwrap_or_else(|| json!({}));
    let given = ["oauth_token", "api_key"]
        .into_iter()
        .find(|key| given[key].is_string())
        .map(str::to_owned);
    let mut claude = match claude_status(&crate::platform::executable("claude"), homes).await {
        Ok(status) => status,
        Err(error) => Claude {
            error: Some(format!("{error:#}")),
            ..Claude::default()
        },
    };
    claude.method = given.or(claude.method);
    claude.signing_in = signing_in(homes);
    let pi = match homes.pi() {
        Some(dir) => read_json(&dir.join("auth.json")),
        None => sessions::agent_dir()
            .map(|dir| read_json(&dir.join("auth.json")))
            .unwrap_or_else(|_| json!({})),
    };
    let codex = match codex_account(homes).await {
        Ok(codex) => codex,
        Err(error) => Codex {
            error: Some(format!("{error:#}")),
            ..Codex::default()
        },
    };
    Ok(Accounts {
        claude,
        codex,
        pi: Pi {
            providers: pi
                .as_object()
                .map(|providers| providers.keys().cloned().collect())
                .unwrap_or_default(),
            ..Pi::default()
        },
    })
}

/// Where pi keeps `homes`' credentials.
fn pi_auth(homes: &Homes) -> Result<PathBuf> {
    Ok(match homes.pi() {
        Some(dir) => dir,
        None => sessions::agent_dir()?,
    }
    .join("auth.json"))
}

/// What pi last said of the credentials in a file, or why it could not, and the file as it
/// was then.
struct PiStatus {
    stamp: Option<(std::time::SystemTime, u64)>,
    at: std::time::Instant,
    said: std::result::Result<Vec<PiProvider>, String>,
}

static PI_STATUS: LazyLock<Mutex<HashMap<PathBuf, PiStatus>>> = LazyLock::new(Default::default);
/// One asking of pi at a time: whoever asks meanwhile takes what the first one hears.
static PI_ASKING: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(Default::default);

fn stamp(path: &Path) -> Option<(std::time::SystemTime, u64)> {
    let metadata = std::fs::metadata(path).ok()?;
    Some((metadata.modified().ok()?, metadata.len()))
}

/// pi's providers with a stored credential, as pi resolves each now: `helper` is pi's account
/// helper, ready to run. Asked again only when the credentials changed or what pi said is
/// old, since each asking may have pi renew a sign-in with its provider.
pub async fn pi_accounts(
    homes: &Homes,
    helper: impl FnOnce() -> Result<tokio::process::Command>,
) -> Result<Vec<PiProvider>> {
    let path = pi_auth(homes)?;
    if stamp(&path).is_none() {
        return Ok(Vec::new());
    }
    let _asking = PI_ASKING.lock().await;
    let now = stamp(&path);
    if let Some(kept) = PI_STATUS.lock().unwrap().get(&path) {
        let ready = kept
            .said
            .as_ref()
            .is_ok_and(|accounts| accounts.iter().all(|account| account.status == "ready"));
        if kept.stamp == now && kept.at.elapsed() < if ready { PI_READY } else { PI_REFUSED } {
            return kept.said.clone().map_err(anyhow::Error::msg);
        }
    }
    let said = ask_pi(helper).await;
    PI_STATUS.lock().unwrap().insert(
        path.clone(),
        PiStatus {
            // Renewing a sign-in rewrites the file: what pi said is of the file as it is now.
            stamp: stamp(&path),
            at: std::time::Instant::now(),
            said: said
                .as_ref()
                .map(Clone::clone)
                .map_err(|error| format!("{error:#}")),
        },
    );
    said
}

/// A session's pi just failed to renew a sign-in with these credentials: what pi said of them
/// before no longer stands, and it is asked again.
pub fn pi_refused(homes: &Homes) {
    if let Ok(path) = pi_auth(homes) {
        PI_STATUS.lock().unwrap().remove(&path);
    }
}

/// pi's account helper, run once for how its credentials resolve.
async fn ask_pi(
    helper: impl FnOnce() -> Result<tokio::process::Command>,
) -> Result<Vec<PiProvider>> {
    let mut command = helper()?;
    command
        .env("ZEROLUX_PI_ACCOUNT", "status")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(PI_WAIT, command.output())
        .await
        .context("pi did not say its accounts in time")?
        .context("Cannot run pi")?;
    let said = String::from_utf8_lossy(&output.stdout);
    let record: Value = said
        .lines()
        .rev()
        .find_map(|line| line.strip_prefix(PI_RECORD))
        .and_then(|record| serde_json::from_str(record).ok())
        .context("pi did not say its accounts")?;
    if record["type"] != "status" {
        bail!(
            "pi could not read its accounts{}",
            record["error"]
                .as_str()
                .map(|error| format!(": {error}"))
                .unwrap_or_default()
        );
    }
    serde_json::from_value(record["accounts"].clone()).context("pi did not say its accounts")
}

/// A sign-in to one of pi's providers in progress: pi's helper, what it said, and its input.
struct PiLogin {
    view: Mutex<PiLoginView>,
    answers: tokio::sync::mpsc::Sender<Value>,
    said: tokio::sync::Notify,
    /// Its person gave it up: pi's helper is ended whatever it waits for.
    stop: tokio::sync::Notify,
    ended: Mutex<Option<std::time::Instant>>,
}

/// Sign-ins to pi's providers, one per provider and credentials file.
static PI_LOGINS: LazyLock<Mutex<PiLogins>> = LazyLock::new(Default::default);
/// By credentials file and provider.
type PiLogins = HashMap<(PathBuf, String), Arc<PiLogin>>;

fn pi_provider(provider: &str) -> Result<&str> {
    let provider = provider.trim();
    ensure!(
        !provider.is_empty()
            && provider.len() <= 100
            && provider
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')),
        crate::store::Error::Invalid("Name the provider as pi does, such as `anthropic`".into())
    );
    Ok(provider)
}

/// The sign-in to `provider` as far as it has come, while it runs and for a minute after.
pub fn pi_login(homes: &Homes, provider: &str) -> Result<Option<PiLoginView>> {
    let key = (pi_auth(homes)?, pi_provider(provider)?.to_owned());
    let mut logins = PI_LOGINS.lock().unwrap();
    let Some(login) = logins.get(&key) else {
        return Ok(None);
    };
    if login
        .ended
        .lock()
        .unwrap()
        .is_some_and(|at| at.elapsed() >= PI_ENDED)
    {
        logins.remove(&key);
        return Ok(None);
    }
    Ok(Some(login.view.lock().unwrap().clone()))
}

/// Starts pi's own sign-in to `provider`, or joins the one already waiting, and answers how
/// far it has come once pi has said its first step. `helper` is pi's account helper, ready
/// to run; `changed` hears every step, and its end.
pub async fn start_pi_login(
    homes: &Homes,
    provider: &str,
    mut helper: tokio::process::Command,
    changed: impl Fn(&PiLoginView) + Send + Sync + 'static,
) -> Result<PiLoginView> {
    let provider = pi_provider(provider)?.to_owned();
    let path = pi_auth(homes)?;
    let key = (path.clone(), provider.clone());
    if let Some(view) = pi_login(homes, &provider)?
        && view.state == "waiting"
    {
        return Ok(view);
    }
    homes.prepare()?;
    helper
        .env("ZEROLUX_PI_ACCOUNT", "login")
        .env("ZEROLUX_PI_ACCOUNT_PROVIDER", &provider)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let mut child = helper.spawn().context("Cannot run pi")?;
    let mut stdin = child.stdin.take().context("pi has no input")?;
    let stdout = child.stdout.take().context("pi has no output")?;
    let (answers, mut answered) = tokio::sync::mpsc::channel::<Value>(4);
    let login = Arc::new(PiLogin {
        view: Mutex::new(PiLoginView {
            provider,
            state: "waiting".into(),
            error: None,
            steps: Vec::new(),
            prompt: None,
        }),
        answers,
        said: tokio::sync::Notify::new(),
        stop: tokio::sync::Notify::new(),
        ended: Mutex::new(None),
    });
    PI_LOGINS.lock().unwrap().insert(key, login.clone());
    let told = login.clone();
    tokio::spawn(async move {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
        let mut lines = tokio::io::BufReader::new(stdout).lines();
        let tell = |change: &dyn Fn(&mut PiLoginView)| {
            let view = {
                let mut view = told.view.lock().unwrap();
                change(&mut view);
                view.clone()
            };
            told.said.notify_waiters();
            changed(&view);
        };
        let finished = tokio::time::timeout(DEVICE_WAIT, async {
            loop {
                tokio::select! {
                    line = lines.next_line() => {
                        let Ok(Some(line)) = line else { return "pi ended the sign-in" };
                        let Some(record) = line
                            .strip_prefix(PI_RECORD)
                            .and_then(|record| serde_json::from_str::<Value>(record).ok())
                        else {
                            continue;
                        };
                        match record["type"].as_str() {
                            Some("step") => tell(&|view| view.steps.push(record["step"].clone())),
                            Some("prompt") => {
                                tell(&|view| view.prompt = Some(record["prompt"].clone()))
                            }
                            Some("done") => {
                                // What pi said of these credentials no longer stands, for
                                // whoever reads the accounts on hearing it is done.
                                PI_STATUS.lock().unwrap().remove(&path);
                                tell(&|view| {
                                    view.state = "done".into();
                                    view.prompt = None;
                                });
                                return "";
                            }
                            Some("failed") => {
                                tell(&|view| {
                                    view.state = "failed".into();
                                    view.prompt = None;
                                    view.error = record["error"].as_str().map(str::to_owned);
                                });
                                return "";
                            }
                            _ => {}
                        }
                    }
                    Some(answer) = answered.recv() => {
                        let _ = stdin.write_all(format!("{answer}\n").as_bytes()).await;
                        let _ = stdin.flush().await;
                    }
                    () = told.stop.notified() => return "Cancelled",
                }
            }
        })
        .await;
        let _ = child.kill().await;
        // pi ended, or was given up, without saying how it went.
        if told.view.lock().unwrap().state == "waiting" {
            let why = finished.unwrap_or("The sign-in was not completed in time");
            tell(&|view| {
                view.state = "failed".into();
                view.prompt = None;
                view.error = Some(why.into());
            });
        }
        *told.ended.lock().unwrap() = Some(std::time::Instant::now());
        // What pi said of this file's credentials no longer stands.
        PI_STATUS.lock().unwrap().remove(&path);
    });
    // Its first step, or its end, is what whoever started it shows first.
    let first = async {
        loop {
            let said = login.said.notified();
            {
                let view = login.view.lock().unwrap();
                if view.state != "waiting" || view.prompt.is_some() || !view.steps.is_empty() {
                    return;
                }
            }
            said.await;
        }
    };
    let _ = tokio::time::timeout(PI_WAIT, first).await;
    Ok(login.view.lock().unwrap().clone())
}

/// What the person answers to the sign-in's prompt.
pub async fn answer_pi_login(homes: &Homes, provider: &str, value: &str) -> Result<PiLoginView> {
    let key = (pi_auth(homes)?, pi_provider(provider)?.to_owned());
    let login = PI_LOGINS.lock().unwrap().get(&key).cloned();
    let login = login.context(crate::store::Error::Invalid(
        "No sign-in is waiting; start it again".into(),
    ))?;
    {
        let mut view = login.view.lock().unwrap();
        ensure!(
            view.state == "waiting" && view.prompt.is_some(),
            crate::store::Error::Invalid("The sign-in is not asking anything".into())
        );
        view.prompt = None;
    }
    login
        .answers
        .send(json!({"value": value}))
        .await
        .map_err(|_| crate::store::Error::Invalid("The sign-in ended; start it again".into()))?;
    Ok(login.view.lock().unwrap().clone())
}

/// Ends the sign-in to `provider`, if one runs: pi is told, and nothing of it stays.
pub fn cancel_pi_login(homes: &Homes, provider: &str) -> Result<()> {
    let key = (pi_auth(homes)?, pi_provider(provider)?.to_owned());
    let login = PI_LOGINS.lock().unwrap().remove(&key);
    if let Some(login) = login {
        login.stop.notify_one();
    }
    Ok(())
}

/// Claude Code's account as `claude auth status` says it: signed in when it exits with 0.
async fn claude_status(program: &Path, homes: &Homes) -> Result<Claude> {
    let mut command = crate::platform::command(program);
    command
        .args(["auth", "status", "--json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    homes.apply(&mut command);
    let output = tokio::time::timeout(CLAUDE_WAIT, command.output())
        .await
        .context("Claude Code did not say its account in time")?
        .context("Cannot run Claude Code")?;
    let status: Value =
        serde_json::from_slice(&output.stdout).context("Claude Code did not say its account")?;
    let signed_in = output.status.success() && status["loggedIn"] != false;
    let text = |key: &str| status[key].as_str().map(str::to_owned);
    Ok(Claude {
        method: text("authMethod").filter(|method| signed_in && method != "none"),
        signed_in,
        email: text("email"),
        plan: text("subscriptionType"),
        plan_name: None,
        signing_in: false,
        error: None,
    })
}

/// A Claude Code sign-in waiting for the person: the address to sign in at, and Claude Code's
/// input, for the code the browser shows when it cannot return to this computer.
struct Login {
    url: String,
    code: tokio::sync::mpsc::Sender<String>,
}

/// Sign-ins in progress, one per Claude Code configuration on this computer.
static LOGINS: LazyLock<Mutex<HashMap<String, Arc<Login>>>> = LazyLock::new(Default::default);

fn login_key(homes: &Homes) -> String {
    homes
        .claude()
        .map_or_else(String::new, |dir| dir.to_string_lossy().into_owned())
}

fn signing_in(homes: &Homes) -> bool {
    LOGINS.lock().unwrap().contains_key(&login_key(homes))
}

/// The address `claude auth login` prints to sign in from any browser.
fn login_url(output: &str) -> Option<String> {
    let after = &output[output.find("visit:")? + "visit:".len()..];
    let start = after.find("https://")?;
    let url: String = after[start..]
        .chars()
        .take_while(|c| !c.is_whitespace() && !c.is_control())
        .collect();
    (url.len() > "https://".len()).then_some(url)
}

/// Starts Claude Code's own sign-in with the person's Claude subscription, or joins the one
/// already waiting, and answers the address to sign in at. With `browser`, Claude Code also
/// opens the computer's browser, which returns to it by itself; otherwise the browser shows a
/// code to give back with [`claude_login_code`]. `done` hears whether it signed in.
pub async fn start_claude_login(
    program: &Path,
    homes: &Homes,
    browser: bool,
    done: impl FnOnce(bool) + Send + 'static,
) -> Result<String> {
    let key = login_key(homes);
    if let Some(login) = LOGINS.lock().unwrap().get(&key) {
        return Ok(login.url.clone());
    }
    homes.prepare()?;
    let mut command = crate::platform::command(program);
    command
        .args(["auth", "login", "--claudeai"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    homes.apply(&mut command);
    if !browser {
        // Claude Code opens the browser through `BROWSER` when it is set: nothing opens here.
        #[cfg(unix)]
        command.env("BROWSER", "true");
    }
    let mut child = command.spawn().context("Cannot run Claude Code")?;
    let mut stdin = child.stdin.take().context("Claude Code has no input")?;
    let stdout = child.stdout.take().context("Claude Code has no output")?;
    let stderr = child.stderr.take().context("Claude Code has no output")?;
    let (said, mut hear) = tokio::sync::mpsc::unbounded_channel::<String>();
    for mut stream in [
        Box::new(stdout) as Box<dyn tokio::io::AsyncRead + Send + Unpin>,
        Box::new(stderr),
    ] {
        let said = said.clone();
        tokio::spawn(async move {
            use tokio::io::AsyncReadExt;
            let mut buffer = [0u8; 4096];
            while let Ok(read) = stream.read(&mut buffer).await {
                if read == 0
                    || said
                        .send(String::from_utf8_lossy(&buffer[..read]).into())
                        .is_err()
                {
                    break;
                }
            }
        });
    }
    drop(said);
    let mut output = String::new();
    let url = tokio::time::timeout(CLAUDE_WAIT, async {
        while let Some(text) = hear.recv().await {
            output.push_str(&text);
            if let Some(url) = login_url(&output) {
                return Some(url);
            }
        }
        None
    })
    .await
    .ok()
    .flatten();
    let Some(url) = url else {
        let _ = child.kill().await;
        let said = output.lines().map(str::trim).rfind(|line| !line.is_empty());
        bail!(
            "Claude Code did not start its sign-in{}",
            said.map(|line| format!(": {line}")).unwrap_or_default()
        );
    };
    let (code, mut codes) = tokio::sync::mpsc::channel::<String>(1);
    let login = Arc::new(Login {
        url: url.clone(),
        code,
    });
    LOGINS.lock().unwrap().insert(key.clone(), login.clone());
    tokio::spawn(async move {
        use tokio::io::AsyncWriteExt;
        let finished = tokio::time::timeout(DEVICE_WAIT, async {
            loop {
                tokio::select! {
                    status = child.wait() => return status.is_ok_and(|status| status.success()),
                    Some(code) = codes.recv() => {
                        let _ = stdin.write_all(format!("{code}\n").as_bytes()).await;
                        let _ = stdin.flush().await;
                    }
                    // Its output is only read so that it never blocks.
                    Some(_) = hear.recv() => {}
                }
            }
        })
        .await;
        let signed_in = finished.unwrap_or(false);
        if !signed_in {
            let _ = child.kill().await;
        }
        {
            let mut logins = LOGINS.lock().unwrap();
            if logins
                .get(&key)
                .is_some_and(|kept| Arc::ptr_eq(kept, &login))
            {
                logins.remove(&key);
            }
        }
        done(signed_in);
    });
    Ok(url)
}

/// Gives the waiting sign-in the code its browser showed.
pub async fn claude_login_code(homes: &Homes, code: &str) -> Result<()> {
    let code = secret(code, "code")?;
    let login = LOGINS.lock().unwrap().get(&login_key(homes)).cloned();
    let login = login.context(crate::store::Error::Invalid(
        "No sign-in is waiting; start it again".into(),
    ))?;
    login
        .code
        .send(code)
        .await
        .map_err(|_| crate::store::Error::Invalid("The sign-in ended; start it again".into()))?;
    Ok(())
}

async fn codex_account(homes: &Homes) -> Result<Codex> {
    let endpoint = sessions::ensure_codex_daemon_in(homes).await?;
    let rpc = crate::codex::CodexRpc::connect(&endpoint).await?;
    let reply = rpc
        .request("account/read", json!({}))
        .await
        .context("Codex did not say its account")?;
    let account = &reply["account"];
    Ok(Codex {
        signed_in: account.is_object(),
        method: match account["type"].as_str() {
            Some("apiKey") => Some("api_key".into()),
            Some(other) => Some(other.to_owned()),
            None => None,
        },
        email: account["email"].as_str().map(str::to_owned),
        plan: account["planType"].as_str().map(str::to_owned),
        plan_name: account["planType"]
            .as_str()
            .and_then(crate::subscriptions::chatgpt_plan_name)
            .map(str::to_owned),
        error: None,
    })
}

/// Claude Code with the guest's token from `claude setup-token`, or their API key; or, with
/// neither, without either.
pub fn set_claude(homes: &Homes, account: ClaudeAccount) -> Result<()> {
    let root = guest(homes)?;
    let value = match (account.oauth_token, account.api_key) {
        (Some(token), None) => json!({"oauth_token": secret(&token, "token")?}),
        (None, Some(key)) => json!({"api_key": secret(&key, "API key")?}),
        (None, None) => {
            let path = root.join("claude").join(CLAUDE_FILE);
            if path.exists() {
                std::fs::remove_file(path)?;
            }
            return Ok(());
        }
        _ => bail!(crate::store::Error::Invalid(
            "Give a token or an API key, not both".into()
        )),
    };
    homes.prepare()?;
    write_private(&root.join("claude").join(CLAUDE_FILE), &value)
}

/// Signs the person's Codex in with their API key, or starts a ChatGPT sign-in with a code to
/// enter on another device: its address and code. The daemon finishes it and keeps the account.
pub async fn set_codex(homes: &Homes, account: CodexAccount) -> Result<Value> {
    let endpoint = sessions::ensure_codex_daemon_in(homes).await?;
    let rpc = crate::codex::CodexRpc::connect(&endpoint).await?;
    match (account.api_key, account.device_code) {
        (Some(key), false) => {
            rpc.request(
                "account/login/start",
                json!({"type": "apiKey", "apiKey": secret(&key, "API key")?}),
            )
            .await
            .context("Codex did not take the API key")?;
            Ok(json!({"signed_in": true}))
        }
        (None, true) => {
            let mut events = rpc.subscribe();
            let reply = rpc
                .request("account/login/start", json!({"type": "chatgptDeviceCode"}))
                .await
                .context(
                    "Codex did not start the sign-in; enable device code sign-in in ChatGPT's security settings",
                )?;
            let login = reply["loginId"].as_str().map(str::to_owned);
            // The sign-in belongs to this connection: it stays open until Codex finishes it.
            tokio::spawn(async move {
                let _ = tokio::time::timeout(DEVICE_WAIT, async {
                    while let Ok(event) = events.recv().await {
                        if event["method"] == "account/login/completed"
                            && event["params"]["loginId"].as_str() == login.as_deref()
                        {
                            break;
                        }
                    }
                })
                .await;
                drop(rpc);
            });
            Ok(json!({"verification_url": reply["verificationUrl"],
                "user_code": reply["userCode"]}))
        }
        _ => bail!(crate::store::Error::Invalid(
            "Give an API key, or ask for a code to sign in with ChatGPT".into()
        )),
    }
}

/// Signs the person's Codex out.
pub async fn clear_codex(homes: &Homes) -> Result<()> {
    let endpoint = sessions::ensure_codex_daemon_in(homes).await?;
    let rpc = crate::codex::CodexRpc::connect(&endpoint).await?;
    rpc.request("account/logout", json!({}))
        .await
        .context("Codex did not sign out")?;
    Ok(())
}

/// The person's key for one of pi's providers, where pi keeps it: in a guest's own agent
/// folder, else in the computer's. With an empty key, none.
pub fn set_pi(homes: &Homes, account: PiAccount) -> Result<()> {
    let provider = account.provider.trim();
    ensure!(
        !provider.is_empty()
            && provider
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')),
        crate::store::Error::Invalid("Name the provider as pi does, such as `anthropic`".into())
    );
    homes.prepare()?;
    let dir = match homes.pi() {
        Some(dir) => dir,
        None => sessions::agent_dir()?,
    };
    std::fs::create_dir_all(&dir)?;
    let path = dir.join("auth.json");
    let mut auth = read_json(&path);
    if !auth.is_object() {
        auth = json!({});
    }
    if account.api_key.trim().is_empty() {
        if let Some(providers) = auth.as_object_mut() {
            providers.remove(provider);
        }
    } else {
        auth[provider] = json!({"type": "api_key", "key": secret(&account.api_key, "API key")?});
    }
    write_private(&path, &auth)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A Claude Code that signs in once given `good#state`, and says so after.
    #[cfg(unix)]
    fn fake_claude(dir: &Path) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let program = dir.join("claude");
        std::fs::write(
            &program,
            r#"#!/bin/sh
state="$(dirname "$0")/signed-in"
case "$1 $2" in
"auth status")
  if [ -f "$state" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai","email":"ada@example.test","subscriptionType":"max"}'; exit 0; fi
  echo '{"loggedIn":false,"authMethod":"none"}'; exit 1;;
"auth login")
  printf 'Opening browser to sign in\nIf the browser did not open, visit: \033]8;;https://example.test/authorize?code=true\033\\https://example.test/authorize?code=true\033]8;;\033\\\nPaste code here if prompted > '
  read code
  if [ "$code" = "good#state" ]; then touch "$state"; exit 0; fi
  echo "Login failed"; exit 1;;
esac
"#,
        )
        .unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        program
    }

    /// pi's account helper as the installed pi runs it: it says one provider, signed out
    /// until a sign-in is given the right answer; `slow` never asks anything.
    #[cfg(unix)]
    fn fake_pi(dir: &Path) -> impl Fn() -> tokio::process::Command + use<> {
        use std::os::unix::fs::PermissionsExt;
        let program = dir.join("pi-account");
        std::fs::write(
            &program,
            r#"#!/bin/sh
dir="$(dirname "$0")"
echo "$ZEROLUX_PI_ACCOUNT" >> "$dir/runs"
record() { printf 'ZEROLUX_PI_ACCOUNT=%s\n' "$1"; }
case "$ZEROLUX_PI_ACCOUNT" in
status)
  if [ -f "$dir/signed-in" ]; then status=ready; else status=signed_out; fi
  echo "pi prints its own lines too"
  record "{\"type\":\"status\",\"accounts\":[{\"provider\":\"corp\",\"name\":\"Corp\",\"method\":\"oauth\",\"status\":\"$status\",\"subscription\":true}]}";;
login)
  record '{"type":"step","step":{"type":"auth_url","url":"http://127.0.0.1/authorize"}}'
  if [ "$ZEROLUX_PI_ACCOUNT_PROVIDER" = slow ]; then exec sleep 60; fi
  record '{"type":"prompt","prompt":{"kind":"manual_code","message":"m"}}'
  read answer
  case "$answer" in
  *good*) touch "$dir/signed-in"; record '{"type":"done"}';;
  *) record '{"type":"failed","error":"refused"}';;
  esac;;
esac
"#,
        )
        .unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        move || crate::platform::command(&program)
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn pi_says_how_each_stored_credential_resolves_and_is_asked_again_only_when_they_change()
    {
        let dir = tempfile::tempdir().unwrap();
        let helper = fake_pi(dir.path());
        let homes = Homes::guest(dir.path().join("ada"));
        let runs = || {
            std::fs::read_to_string(dir.path().join("runs"))
                .unwrap_or_default()
                .lines()
                .count()
        };
        // Without a credential pi is not started at all.
        assert_eq!(pi_accounts(&homes, || Ok(helper())).await.unwrap(), []);
        assert_eq!(runs(), 0);
        homes.prepare().unwrap();
        let auth = dir.path().join("ada/pi/auth.json");
        std::fs::write(&auth, r#"{"corp":{"type":"oauth"}}"#).unwrap();
        let read = pi_accounts(&homes, || Ok(helper())).await.unwrap();
        assert_eq!(read.len(), 1);
        assert_eq!(
            (read[0].provider.as_str(), read[0].status.as_str()),
            ("corp", "signed_out")
        );
        assert!(read[0].subscription);
        // Asked again at once, pi is not: its provider is not asked to renew every time.
        assert_eq!(pi_accounts(&homes, || Ok(helper())).await.unwrap(), read);
        assert_eq!(runs(), 1);
        // The credentials changed: what pi said of them no longer stands.
        std::fs::write(dir.path().join("signed-in"), "").unwrap();
        std::fs::write(&auth, r#"{"corp":{"type":"oauth","renewed":true}}"#).unwrap();
        let read = pi_accounts(&homes, || Ok(helper())).await.unwrap();
        assert_eq!(read[0].status, "ready");
        assert_eq!(runs(), 2);
        // A pi that cannot be run says so, and what it said before is not made up.
        std::fs::write(&auth, r#"{"corp":{"type":"oauth","renewed":2}}"#).unwrap();
        assert!(
            pi_accounts(&homes, || Ok(crate::platform::command(
                dir.path().join("missing")
            )))
            .await
            .is_err()
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_pi_provider_signs_in_again_step_by_step_and_a_given_up_sign_in_ends() {
        let dir = tempfile::tempdir().unwrap();
        let helper = fake_pi(dir.path());
        let homes = Homes::guest(dir.path().join("ada"));
        homes.prepare().unwrap();
        std::fs::write(dir.path().join("ada/pi/auth.json"), r#"{"corp":{}}"#).unwrap();
        assert_eq!(pi_login(&homes, "corp").unwrap(), None);
        assert!(answer_pi_login(&homes, "corp", "x").await.is_err());
        let (heard, mut hear) = tokio::sync::mpsc::unbounded_channel();
        let listen = |heard: tokio::sync::mpsc::UnboundedSender<PiLoginView>| {
            move |view: &PiLoginView| {
                let _ = heard.send(view.clone());
            }
        };
        // Started, it answers with pi's first step already there.
        let started = start_pi_login(&homes, "corp", helper(), listen(heard.clone()))
            .await
            .unwrap();
        assert_eq!(started.state, "waiting");
        assert_eq!(started.steps[0]["type"], "auth_url");
        // Asking again joins the sign-in already waiting: pi is not started twice.
        let joined = start_pi_login(&homes, "corp", helper(), listen(heard.clone()))
            .await
            .unwrap();
        assert_eq!(joined.steps, started.steps);
        let logins = || {
            std::fs::read_to_string(dir.path().join("runs"))
                .unwrap()
                .lines()
                .filter(|line| *line == "login")
                .count()
        };
        assert_eq!(logins(), 1);
        let asked =
            async |state: &str, hear: &mut tokio::sync::mpsc::UnboundedReceiver<PiLoginView>| {
                tokio::time::timeout(Duration::from_secs(10), async {
                    loop {
                        let view = hear.recv().await.unwrap();
                        if view.state == state && (state != "waiting" || view.prompt.is_some()) {
                            return view;
                        }
                    }
                })
                .await
                .unwrap()
            };
        assert_eq!(
            asked("waiting", &mut hear).await.prompt.unwrap()["kind"],
            "manual_code"
        );
        // A wrong answer ends it failed, with what pi said.
        let answered = answer_pi_login(&homes, "corp", "wrong").await.unwrap();
        assert_eq!(answered.prompt, None);
        let failed = asked("failed", &mut hear).await;
        assert_eq!(failed.error.as_deref(), Some("refused"));
        assert_eq!(pi_login(&homes, "corp").unwrap().unwrap().state, "failed");
        // An ended sign-in asks nothing; starting again is a new one, and the right answer
        // signs in.
        assert!(answer_pi_login(&homes, "corp", "good").await.is_err());
        start_pi_login(&homes, "corp", helper(), listen(heard.clone()))
            .await
            .unwrap();
        asked("waiting", &mut hear).await;
        answer_pi_login(&homes, "corp", "good").await.unwrap();
        assert_eq!(asked("done", &mut hear).await.prompt, None);
        assert_eq!(logins(), 2);
        assert_eq!(
            pi_accounts(&homes, || Ok(helper())).await.unwrap()[0].status,
            "ready"
        );
        // Given up while pi asks nothing, its process is ended and nothing of it stays.
        let slow = start_pi_login(&homes, "slow", helper(), listen(heard.clone()))
            .await
            .unwrap();
        assert_eq!((slow.state.as_str(), slow.prompt), ("waiting", None));
        cancel_pi_login(&homes, "slow").unwrap();
        assert_eq!(asked("failed", &mut hear).await.provider, "slow");
        assert_eq!(pi_login(&homes, "slow").unwrap(), None);
        // A provider pi could not be named as is refused before pi is started.
        assert!(
            start_pi_login(&homes, "no such/provider", helper(), |_| {})
                .await
                .is_err()
        );
        assert_eq!(logins(), 3);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn claude_code_signs_in_again_with_the_code_its_browser_shows() {
        let dir = tempfile::tempdir().unwrap();
        let program = fake_claude(dir.path());
        let homes = Homes::guest(dir.path().join("ada"));
        let before = claude_status(&program, &homes).await.unwrap();
        assert!(!before.signed_in);
        assert_eq!(before.method, None);
        let (heard, hear) = tokio::sync::oneshot::channel();
        let url = start_claude_login(&program, &homes, false, move |signed_in| {
            let _ = heard.send(signed_in);
        })
        .await
        .unwrap();
        assert_eq!(url, "https://example.test/authorize?code=true");
        assert!(signing_in(&homes));
        // Asking again joins the sign-in already waiting.
        let again = start_claude_login(&program, &homes, false, |_| {})
            .await
            .unwrap();
        assert_eq!(again, url);
        claude_login_code(&homes, " good#state ").await.unwrap();
        assert!(hear.await.unwrap());
        assert!(!signing_in(&homes));
        let after = claude_status(&program, &homes).await.unwrap();
        assert!(after.signed_in);
        assert_eq!(after.method.as_deref(), Some("claude.ai"));
        assert_eq!(after.plan.as_deref(), Some("max"));
        assert!(claude_login_code(&homes, "good#state").await.is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_wrong_code_ends_the_sign_in_signed_out() {
        let dir = tempfile::tempdir().unwrap();
        let program = fake_claude(dir.path());
        let homes = Homes::guest(dir.path().join("ada"));
        let (heard, hear) = tokio::sync::oneshot::channel();
        start_claude_login(&program, &homes, false, move |signed_in| {
            let _ = heard.send(signed_in);
        })
        .await
        .unwrap();
        claude_login_code(&homes, "wrong").await.unwrap();
        assert!(!hear.await.unwrap());
        assert!(!signing_in(&homes));
        assert!(!claude_status(&program, &homes).await.unwrap().signed_in);
    }

    #[test]
    fn a_guests_claude_and_pi_accounts_stay_in_their_folders_and_private() {
        let dir = tempfile::tempdir().unwrap();
        let homes = Homes::guest(dir.path().join("ada"));
        assert!(claude_env(&homes).is_empty());
        set_claude(
            &homes,
            ClaudeAccount {
                oauth_token: Some(" sk-ant-oat-fixture ".into()),
                api_key: None,
            },
        )
        .unwrap();
        assert_eq!(
            claude_env(&homes),
            vec![("CLAUDE_CODE_OAUTH_TOKEN", "sk-ant-oat-fixture".to_owned())]
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path().join("ada/claude").join(CLAUDE_FILE))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o077, 0);
        }
        assert!(
            set_claude(
                &homes,
                ClaudeAccount {
                    oauth_token: Some("a".into()),
                    api_key: Some("b".into()),
                },
            )
            .is_err()
        );
        set_claude(
            &homes,
            ClaudeAccount {
                oauth_token: None,
                api_key: None,
            },
        )
        .unwrap();
        assert!(claude_env(&homes).is_empty());
        set_pi(
            &homes,
            PiAccount {
                provider: "anthropic".into(),
                api_key: "sk-fixture".into(),
            },
        )
        .unwrap();
        let auth = read_json(&dir.path().join("ada/pi/auth.json"));
        assert_eq!(
            auth["anthropic"],
            json!({"type":"api_key","key":"sk-fixture"})
        );
        assert!(
            set_pi(
                &homes,
                PiAccount {
                    provider: "../x".into(),
                    api_key: "k".into(),
                },
            )
            .is_err()
        );
        // The computer's own accounts are not ZeroLux's to set.
        assert!(
            set_claude(
                &Homes::own(),
                ClaudeAccount {
                    oauth_token: Some("t".into()),
                    api_key: None,
                },
            )
            .is_err()
        );
    }
}
