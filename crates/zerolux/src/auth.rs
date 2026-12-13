//! Human identity: the Better Auth service, a child of this kernel, one for the instance. It
//! identifies an account and keeps its sessions; in each workspace the kernel finds the person
//! bound to that account and authorizes every request itself. The service listens on loopback
//! only and answers no one without the control token this process made for it.
//!
//! The kernel never reads the service's tables, and the service never reads the kernel's.
//! An unavailable service never becomes owner access: the request fails.

use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Weak},
    time::Duration,
};

use anyhow::{Context, Result, bail};
use axum::{
    body::Body,
    http::{HeaderMap, HeaderValue, Request, Response, StatusCode, header},
};
use serde::Deserialize;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::ChildStdin,
    sync::Mutex,
};

use crate::{db::Location, owned::Owned};

const CONTROL_HEADER: &str = "x-zerolux-auth-service";
const ENROLL_HEADER: &str = "x-zerolux-auth-enroll";
const CLIENT_IP_HEADER: &str = "x-zerolux-client-ip";
/// How often the kernel looks whether its service still runs.
const CHECK: Duration = Duration::from_secs(1);
const STARTUP: Duration = Duration::from_secs(30);
const SHUTDOWN: Duration = Duration::from_secs(8);
const REQUEST: Duration = Duration::from_secs(10);
/// What a public request may carry to the service, and nothing it could use to pose as the
/// kernel: the control and enroll headers are the kernel's alone.
const FORWARDED: [header::HeaderName; 9] = [
    header::AUTHORIZATION,
    header::COOKIE,
    header::CONTENT_TYPE,
    header::ORIGIN,
    header::REFERER,
    header::USER_AGENT,
    header::HeaderName::from_static("sec-fetch-site"),
    header::HeaderName::from_static("sec-fetch-mode"),
    header::HeaderName::from_static("sec-fetch-dest"),
];

/// How the service is started: from the checkout, or from an entrypoint shipped with the
/// binary. Secrets go over stdin, never the command line.
#[derive(Debug, Clone)]
pub struct AuthEntry {
    pub bun: PathBuf,
    pub entry: PathBuf,
}

impl AuthEntry {
    /// The service of this checkout, run from source.
    pub fn checkout(root: &Path) -> Self {
        Self {
            bun: crate::platform::executable("bun"),
            entry: root.join("services/auth/src/server.ts"),
        }
    }
}

/// A user the service knows, by the session their request carried.
#[derive(Debug, Clone, Deserialize)]
pub struct HumanSession {
    pub subject: String,
    pub session_id: String,
    pub expires_at: i64,
    pub name: String,
    pub email: String,
}

#[derive(Deserialize)]
#[serde(tag = "type")]
enum Startup {
    #[serde(rename = "ready")]
    Ready { version: u32, address: String },
    #[serde(rename = "failed")]
    Failed { reason: String },
}

/// The instance's service. The kernel starts it again whenever it ends, however it ended, so
/// that sign-in comes back on its own.
pub struct AuthService {
    inner: Arc<Inner>,
}

struct Inner {
    /// What starts it, as often as it ends: its program and its configuration.
    entry: AuthEntry,
    config: String,
    /// The service now; none once it is shut down.
    running: Mutex<Option<Running>>,
    /// The origins of this computer's networks it was last told, for its next start.
    network: std::sync::Mutex<Vec<String>>,
    control_token: String,
    client: reqwest::Client,
}

/// One run of the service: its process, its input, which it stops at the end of, and where it
/// listens.
struct Running {
    child: Owned,
    input: ChildStdin,
    address: String,
}

impl AuthService {
    /// Starts the service for the instance `instance_id` on the same database as the kernel,
    /// with the instance's `secret`. `base_url` is the origin its clients sign in at;
    /// `trusted_origins` the other exact origins they come from.
    pub async fn start(
        entry: &AuthEntry,
        instance_id: &str,
        database: &Location,
        secret: &str,
        base_url: &str,
        trusted_origins: &[String],
    ) -> Result<Self> {
        let control_token = random_token();
        let database = match database {
            Location::Sqlite(path) => serde_json::json!({
                "kind": "sqlite",
                "path": std::path::absolute(path).context("Resolve the database path")?,
            }),
            Location::Postgres(url) => serde_json::json!({ "kind": "postgres", "url": url }),
        };
        let config = serde_json::json!({
            "version": 1,
                        "instance_id": instance_id,
            "database": database,
            "base_url": base_url,
            "trusted_origins": trusted_origins,
            "secret": secret,
            "control_token": control_token,
        });
        let inner = Inner {
            entry: entry.clone(),
            config: config.to_string(),
            running: Mutex::default(),
            network: std::sync::Mutex::default(),
            control_token,
            client: reqwest::Client::builder()
                .timeout(REQUEST)
                .no_proxy()
                .build()
                .context("Build the authentication client")?,
        };
        *inner.running.lock().await = Some(inner.run().await?);
        let inner = Arc::new(inner);
        tokio::spawn(keep(Arc::downgrade(&inner)));
        Ok(Self { inner })
    }

    /// The process ID of the service now.
    pub async fn process_id(&self) -> Option<u32> {
        self.inner.running.lock().await.as_ref()?.child.id()
    }

    /// The user behind a request's cookie or signed bearer token, if any. `Err` is the
    /// service being unavailable, which is not an anonymous request.
    pub async fn session(
        &self,
        headers: &HeaderMap,
        client: Option<std::net::IpAddr>,
    ) -> Result<Option<HumanSession>> {
        let response = self
            .inner
            .private(
                reqwest::Method::GET,
                "/internal/session",
                headers,
                None,
                client,
                false,
            )
            .await?;
        if response.status() != StatusCode::OK {
            bail!(
                "The authentication service answered {} to a session check",
                response.status()
            );
        }
        Ok(response.json().await?)
    }

    /// The origins of this computer's networks a person signs in from, from now on: those
    /// given at its start that are not this computer's own or the public one are replaced.
    pub async fn trust(&self, origins: &[String]) -> Result<()> {
        *self.inner.network.lock().expect("network origins") = origins.to_vec();
        let address = self.inner.address().await?;
        self.inner.tell_origins(&address).await
    }

    /// Whether the instance has any account yet: until then, signing up needs no invitation.
    pub async fn has_accounts(&self) -> Result<bool> {
        #[derive(Deserialize)]
        struct Accounts {
            exists: bool,
        }
        let response = self
            .inner
            .private(
                reqwest::Method::GET,
                "/internal/accounts",
                &HeaderMap::new(),
                None,
                None,
                false,
            )
            .await?;
        if response.status() != StatusCode::OK {
            bail!(
                "The authentication service answered {} to an accounts check",
                response.status()
            );
        }
        Ok(response.json::<Accounts>().await?.exists)
    }

    /// Better Auth's own endpoint for a public request: status, cookies and the signed token
    /// come back as they are. `enroll` is the kernel's permission for a signup to happen.
    pub async fn proxy(
        &self,
        request: Request<Body>,
        enroll: bool,
        client: Option<std::net::IpAddr>,
    ) -> Result<Response<Body>> {
        let (parts, body) = request.into_parts();
        // The public path, as the client sent it: a nested router sees it without its prefix.
        let original = parts.extensions.get::<axum::extract::OriginalUri>();
        let uri = original.map_or(&parts.uri, |o| &o.0);
        let path = uri.path_and_query().map_or("/", |p| p.as_str());
        let body = axum::body::to_bytes(body, usize::MAX)
            .await
            .context("Read the authentication request")?;
        let response = self
            .inner
            .private(
                parts.method,
                path,
                &parts.headers,
                Some(body),
                client,
                enroll,
            )
            .await?;
        let status = response.status();
        let mut out = Response::builder().status(status);
        for (name, value) in response.headers() {
            if matches!(
                name.as_str(),
                "set-cookie" | "set-auth-token" | "content-type" | "cache-control" | "vary"
            ) {
                out = out.header(name, value);
            }
        }
        let body = response
            .bytes()
            .await
            .context("Read the service's answer")?;
        Ok(out
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::from(body))?)
    }

    /// Ends the service: its input closes, it stops; a service that does not is killed.
    pub async fn shutdown(&self) {
        let Some(running) = self.inner.running.lock().await.take() else {
            return;
        };
        drop(running.input);
        ended(running.child).await;
    }
}

impl Inner {
    /// One run of the service: started, given its configuration over its input, ready where
    /// it says it listens.
    async fn run(&self) -> Result<Running> {
        let mut command = crate::platform::command(&self.entry.bun);
        command
            .arg("--no-env-file")
            .arg(&self.entry.entry)
            .env_clear()
            .envs(crate::platform::essential_env())
            .env("NODE_ENV", "production")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        let mut child = Owned::spawn(command).with_context(|| {
            format!(
                "Start the authentication service {} with {}",
                self.entry.entry.display(),
                self.entry.bun.display()
            )
        })?;
        let mut stdin = child.stdin().expect("piped stdin");
        let stdout = child.stdout().expect("piped stdout");
        stdin
            .write_all(format!("{}\n", self.config).as_bytes())
            .await
            .context("Configure the authentication service")?;
        stdin.flush().await?;
        let mut lines = BufReader::new(stdout).lines();
        let first = tokio::time::timeout(STARTUP, lines.next_line()).await;
        let address = match first {
            Ok(Ok(Some(line))) => match serde_json::from_str::<Startup>(&line) {
                Ok(Startup::Ready {
                    version: 1,
                    address,
                }) => address,
                Ok(Startup::Ready { version, .. }) => {
                    child.stop(Duration::ZERO).await;
                    bail!(
                        "The authentication service speaks protocol {version}; this kernel speaks 1"
                    )
                }
                Ok(Startup::Failed { reason }) => {
                    ended(child).await;
                    bail!("The authentication service could not start ({reason})")
                }
                Err(_) => {
                    child.stop(Duration::ZERO).await;
                    bail!("The authentication service did not announce itself")
                }
            },
            Ok(Ok(None)) | Ok(Err(_)) => {
                ended(child).await;
                bail!("The authentication service ended before it was ready")
            }
            Err(_) => {
                child.stop(Duration::ZERO).await;
                bail!("The authentication service did not start in time")
            }
        };
        // Whatever else it prints is diagnostics; it never prints secrets.
        tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
        Ok(Running {
            child,
            input: stdin,
            address,
        })
    }

    /// Where the service listens now.
    async fn address(&self) -> Result<String> {
        self.running
            .lock()
            .await
            .as_ref()
            .map(|running| running.address.clone())
            .context("The authentication service is shut down")
    }

    /// Tells the service at `address` the origins of this computer's networks.
    async fn tell_origins(&self, address: &str) -> Result<()> {
        let origins = self.network.lock().expect("network origins").clone();
        let body = serde_json::to_vec(&serde_json::json!({ "origins": origins }))?;
        let response = self
            .call(
                address,
                reqwest::Method::PUT,
                "/internal/origins",
                &HeaderMap::new(),
                Some(body.into()),
                None,
                false,
            )
            .await?;
        if response.status() != StatusCode::OK {
            bail!(
                "The authentication service answered {} to its new origins",
                response.status()
            );
        }
        Ok(())
    }

    async fn private(
        &self,
        method: reqwest::Method,
        path: &str,
        headers: &HeaderMap,
        body: Option<axum::body::Bytes>,
        client: Option<std::net::IpAddr>,
        enroll: bool,
    ) -> Result<reqwest::Response> {
        let address = self.address().await?;
        self.call(&address, method, path, headers, body, client, enroll)
            .await
    }

    /// Only the listed public headers cross; the kernel's own (control, enroll, client
    /// address) are set here and never taken from the caller.
    #[allow(clippy::too_many_arguments)]
    async fn call(
        &self,
        address: &str,
        method: reqwest::Method,
        path: &str,
        headers: &HeaderMap,
        body: Option<axum::body::Bytes>,
        client: Option<std::net::IpAddr>,
        enroll: bool,
    ) -> Result<reqwest::Response> {
        let mut request = self
            .client
            .request(method, format!("{address}{path}"))
            .header(CONTROL_HEADER, &self.control_token);
        for name in FORWARDED {
            for value in headers.get_all(&name) {
                request = request.header(&name, value);
            }
        }
        if let Some(client) = client {
            request = request.header(CLIENT_IP_HEADER, client.to_string());
        }
        if enroll {
            request = request.header(ENROLL_HEADER, HeaderValue::from_static("1"));
        }
        if let Some(body) = body {
            request = request.body(body);
        }
        request
            .send()
            .await
            .context("The authentication service is not answering")
    }
}

/// Starts the service again whenever it ends, until it is shut down: a kernel that runs never
/// stays without sign-in. A start that fails is tried again, less often each time. Requests
/// wait for a start under way, then reach the new run.
async fn keep(inner: Weak<Inner>) {
    let mut failures = 0;
    loop {
        tokio::time::sleep(CHECK * 2u32.pow(failures.min(5))).await;
        let Some(inner) = inner.upgrade() else {
            return;
        };
        let mut running = inner.running.lock().await;
        let Some(current) = running.as_mut() else {
            return;
        };
        match current.child.try_wait() {
            Ok(None) => continue,
            Ok(Some(status)) if failures == 0 => {
                tracing::warn!(%status, "The authentication service ended; starting it again");
            }
            Ok(Some(_)) => {}
            Err(error) => {
                tracing::warn!(%error, "The authentication service is lost; starting it again");
            }
        }
        match inner.run().await {
            Ok(next) => {
                if let Err(error) = inner.tell_origins(&next.address).await {
                    tracing::warn!(
                        error = format!("{error:#}"),
                        "The authentication service did not take this computer's origins"
                    );
                }
                *current = next;
                failures = 0;
                tracing::info!("The authentication service runs again");
            }
            Err(error) => {
                failures += 1;
                tracing::error!(
                    error = format!("{error:#}"),
                    "The authentication service did not start again"
                );
            }
        }
    }
}

fn random_token() -> String {
    crate::store::random_token()
}

/// Ends a service that was told to stop or reported failure, within a deadline, with what
/// it started.
async fn ended(mut child: Owned) {
    let _ = tokio::time::timeout(SHUTDOWN, child.wait()).await;
    child.stop(Duration::ZERO).await;
}

/// A file only this user reads, written whole or not at all.
pub(crate) async fn write_private(path: &Path, content: &str) -> Result<()> {
    let temporary = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4().simple()));
    {
        let mut options = tokio::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        options.mode(0o600);
        let mut file = options
            .open(&temporary)
            .await
            .with_context(|| format!("Write {}", temporary.display()))?;
        file.write_all(content.as_bytes()).await?;
        file.flush().await?;
    }
    tokio::fs::rename(&temporary, path)
        .await
        .with_context(|| format!("Place {}", path.display()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_private_file_is_replaced_whole_with_private_permissions() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("token");
        std::fs::write(&path, "old").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        }
        write_private(&path, "new").await.unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        assert_eq!(
            std::fs::read_dir(dir.path()).unwrap().count(),
            1,
            "no leftovers"
        );
    }
}
