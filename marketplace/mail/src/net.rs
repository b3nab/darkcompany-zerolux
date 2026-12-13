//! Connections to mail servers: TCP with TLS from the start, upgraded with STARTTLS, or plain for
//! a server on this computer; and HTTPS for CalDAV and Google's APIs. Certificates are checked as
//! this computer's system checks them, so a server signed by a company's own authority works
//! once the system trusts it.

use std::{
    io::{Read, Write},
    net::{TcpStream, ToSocketAddrs},
    sync::{Arc, OnceLock},
    time::Duration,
};

use zerolux_extension::{Value, serde_json};

/// How long a server may keep us waiting.
pub const TIMEOUT: Duration = Duration::from_secs(60);

/// How a connection is kept private.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Security {
    /// TLS from the start: IMAP on 993, SMTP on 465.
    Tls,
    /// Plain, then upgraded: IMAP on 143, SMTP on 587.
    StartTls,
    /// Never: only for a server on this computer or a test.
    None,
}

impl Security {
    pub fn parse(text: &str) -> Result<Self, String> {
        match text {
            "" | "tls" => Ok(Self::Tls),
            "starttls" => Ok(Self::StartTls),
            "none" => Ok(Self::None),
            other => Err(format!("No security `{other}`: tls, starttls or none")),
        }
    }
}

/// A server and how to reach it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Server {
    pub host: String,
    pub port: u16,
    pub security: Security,
}

/// A connection, private or not.
pub enum Stream {
    Plain(TcpStream),
    Tls(Box<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>),
}

impl Read for Stream {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Self::Plain(stream) => stream.read(buffer),
            Self::Tls(stream) => stream.read(buffer),
        }
    }
}

impl Write for Stream {
    fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
        match self {
            Self::Plain(stream) => stream.write(buffer),
            Self::Tls(stream) => stream.write(buffer),
        }
    }

    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            Self::Plain(stream) => stream.flush(),
            Self::Tls(stream) => stream.flush(),
        }
    }
}

impl std::fmt::Debug for Stream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Plain(_) => "Plain",
            Self::Tls(_) => "Tls",
        })
    }
}

fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

fn tls_config() -> Result<Arc<rustls::ClientConfig>, String> {
    static CONFIG: OnceLock<Result<Arc<rustls::ClientConfig>, String>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            use rustls_platform_verifier::BuilderVerifierExt;
            let config = rustls::ClientConfig::builder_with_provider(provider())
                .with_safe_default_protocol_versions()
                .map_err(|error| error.to_string())?
                .with_platform_verifier()
                .map_err(|error| error.to_string())?
                .with_no_client_auth();
            Ok(Arc::new(config))
        })
        .clone()
}

/// A TCP connection to a server, with the timeouts every read and write keeps.
pub fn tcp(host: &str, port: u16) -> Result<TcpStream, String> {
    let addresses = (host, port)
        .to_socket_addrs()
        .map_err(|error| format!("{host} cannot be found: {error}"))?;
    let mut failed = None;
    for address in addresses {
        match TcpStream::connect_timeout(&address, Duration::from_secs(15)) {
            Ok(stream) => {
                stream
                    .set_read_timeout(Some(TIMEOUT))
                    .and_then(|()| stream.set_write_timeout(Some(TIMEOUT)))
                    .map_err(|error| error.to_string())?;
                return Ok(stream);
            }
            Err(error) => failed = Some(error),
        }
    }
    Err(match failed {
        Some(error) => format!("{host}:{port} cannot be reached: {error}"),
        None => format!("{host} cannot be found"),
    })
}

/// TLS over a connection, its handshake done, so that a certificate refused says so here.
pub fn tls(host: &str, mut tcp: TcpStream) -> Result<Stream, String> {
    let name = rustls::pki_types::ServerName::try_from(host.to_owned())
        .map_err(|_| format!("`{host}` is not a server's name"))?;
    let mut connection =
        rustls::ClientConnection::new(tls_config()?, name).map_err(|error| error.to_string())?;
    while connection.is_handshaking() {
        connection
            .complete_io(&mut tcp)
            .map_err(|error| format!("TLS with {host} failed: {error}"))?;
    }
    Ok(Stream::Tls(Box::new(rustls::StreamOwned::new(
        connection, tcp,
    ))))
}

fn tls_for_http() -> ureq::tls::TlsConfig {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    TlsConfig::builder()
        .provider(TlsProvider::Rustls)
        .root_certs(RootCerts::PlatformVerifier)
        .unversioned_rustls_crypto_provider(provider())
        .build()
}

/// The agent every HTTP request goes through. It follows no redirect by itself: CalDAV's
/// discovery follows them as WebDAV asks, keeping the method.
pub fn http() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::Agent::config_builder()
            .tls_config(tls_for_http())
            .timeout_global(Some(TIMEOUT))
            .http_status_as_error(false)
            .allow_non_standard_methods(true)
            .max_redirects(0)
            .user_agent("ZeroLux Mail")
            .build()
            .new_agent()
    })
}

/// The agent of short GETs that follow redirects: what does not answer within seconds is not
/// there.
fn quick() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::Agent::config_builder()
            .tls_config(tls_for_http())
            .timeout_global(Some(Duration::from_secs(6)))
            .http_status_as_error(false)
            .max_redirects(3)
            .user_agent("ZeroLux Mail")
            .build()
            .new_agent()
    })
}

/// A short GET that follows redirects, as looking for a domain's servers asks.
pub fn fetch_quick(url: &str) -> Result<Answer, String> {
    let mut response = quick().get(url).call().map_err(|error| error.to_string())?;
    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .with_config()
        .limit(1024 * 1024)
        .read_to_string()
        .map_err(|error| error.to_string())?;
    Ok(Answer {
        status,
        location: None,
        etag: None,
        body,
    })
}

/// The agent of files fetched whole from anywhere, such as a message's remote images, following
/// redirects as the library does.
fn files() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::Agent::config_builder()
            .tls_config(tls_for_http())
            .timeout_global(Some(TIMEOUT))
            .http_status_as_error(false)
            .user_agent("ZeroLux Mail")
            .build()
            .new_agent()
    })
}

/// An image or other file at an address: its type and bytes, whole.
pub fn fetch_bytes(url: &str) -> Result<(String, Vec<u8>), String> {
    let mut response = files().get(url).call().map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("{url} answered {}", response.status()));
    }
    let kind = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let bytes = response
        .body_mut()
        .with_config()
        .limit(u64::MAX)
        .read_to_vec()
        .map_err(|error| error.to_string())?;
    Ok((kind, bytes))
}

/// Whether a server takes connections at a port, within `wait`.
pub fn reachable(host: &str, port: u16, wait: Duration) -> bool {
    (host, port)
        .to_socket_addrs()
        .ok()
        .and_then(|mut addresses| addresses.next())
        .is_some_and(|address| TcpStream::connect_timeout(&address, wait).is_ok())
}

/// An answer over HTTP: its status, headers we need, and body as text.
pub struct Answer {
    pub status: u16,
    pub location: Option<String>,
    pub etag: Option<String>,
    pub body: String,
}

impl Answer {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    pub fn json(&self) -> Result<Value, String> {
        if self.body.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(&self.body).map_err(|error| format!("Not JSON: {error}"))
    }
}

/// Sends a request, any method, with headers and a body, and reads the whole answer.
pub fn request(
    method: &str,
    url: &str,
    headers: &[(&str, &str)],
    body: Option<&[u8]>,
) -> Result<Answer, String> {
    let mut builder = ureq::http::Request::builder().method(method).uri(url);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let request = builder
        .body(body.map(<[u8]>::to_vec).unwrap_or_default())
        .map_err(|error| error.to_string())?;
    let host = request.uri().host().unwrap_or(url).to_owned();
    let mut response = http()
        .run(request)
        .map_err(|error| format!("{host} cannot be reached: {error}"))?;
    let header = |name: &str| {
        response
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    };
    let (location, etag) = (header("location"), header("etag"));
    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .with_config()
        .limit(u64::MAX)
        .read_to_string()
        .map_err(|error| format!("{host} answered in part: {error}"))?;
    Ok(Answer {
        status,
        location,
        etag,
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::caldav::tests::fake_server;

    #[test]
    fn an_answer_is_read_whole_whatever_its_size() {
        let big = "x".repeat(65 * 1024 * 1024);
        let (base, _) = fake_server(vec![("GET", "/big", 200, big.clone())]);
        let answer = request("GET", &format!("{base}/big"), &[], None).unwrap();
        assert_eq!(answer.body.len(), big.len());
    }

    #[test]
    fn a_file_is_fetched_whole_whatever_its_size() {
        let picture = "p".repeat(4 * 1024 * 1024);
        let (base, _) = fake_server(vec![("GET", "/photo.png", 200, picture.clone())]);
        let (_, bytes) = fetch_bytes(&format!("{base}/photo.png")).unwrap();
        assert_eq!(bytes.len(), picture.len());
    }
}
