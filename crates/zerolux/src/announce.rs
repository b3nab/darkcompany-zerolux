//! The kernel on the local network, by name: announced there so phones and computers find it
//! without an address typed, found the same way, and the name this computer answers to.
//! mDNS and DNS-SD only; what is served, and where, is the server's.

use std::{
    collections::HashMap,
    net::IpAddr,
    time::{Duration, Instant},
};

use anyhow::{Context, Result};
use mdns_sd::{HostnameResolutionEvent, IfKind, ServiceDaemon, ServiceEvent, ServiceInfo};
use serde::Serialize;

/// The service every kernel announces.
pub const SERVICE: &str = "_zerolux._tcp.local.";

/// What a kernel says of itself where it is announced.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kernel {
    /// Its instance: what its health names too, so who finds it knows it is the same.
    pub id: String,
    /// The computer it runs on.
    pub computer: String,
    /// The name that computer answers to on its networks, e.g. `studio.local`, when it has
    /// one: an address that stays the same when its addresses change.
    pub host: Option<String>,
    pub port: u16,
}

/// A kernel found on this computer's networks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Found {
    pub id: String,
    /// The computer it runs on, as it names itself.
    pub name: String,
    pub version: String,
    pub scheme: String,
    /// The name its computer answers to on the network, when it says one.
    pub host: Option<String>,
    pub addresses: Vec<IpAddr>,
    pub port: u16,
}

/// This computer's voice on its local networks, for a kernel while it runs.
///
/// Where the system answers for the local network's names itself and gives a way to speak
/// through it (macOS, with `dns-sd`), the kernel is announced through the system: a second
/// voice on the same computer is not heard by the first, so nothing on this computer would
/// find it, and the system follows the computer's addresses by itself. Elsewhere the kernel
/// speaks with a voice of its own.
pub struct Announce {
    /// The kernel's own voice, where it has one.
    own: Option<ServiceDaemon>,
    /// What is announced now.
    up: tokio::sync::Mutex<Option<Up>>,
}

enum Up {
    /// The system's own tool, announcing while it runs.
    System(crate::owned::Owned),
    /// A service of the kernel's own voice, by its full name.
    Own(String),
}

/// The system's tool that announces a service through its own responder.
const SYSTEM_TOOL: &str = "/usr/bin/dns-sd";

/// A label of a DNS name out of a computer's name: its letters, digits and hyphens.
fn label(name: &str) -> String {
    let label: String = name
        .split('.')
        .next()
        .unwrap_or_default()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    label.trim_matches('-').to_owned()
}

/// A voice of the kernel's own, off loopback: nobody finds a kernel there.
fn voice() -> Result<ServiceDaemon> {
    let daemon = ServiceDaemon::new().context("Join the local network's names")?;
    daemon
        .disable_interface(vec![IfKind::LoopbackV4, IfKind::LoopbackV6])
        .context("Leave loopback out of the local network's names")?;
    Ok(daemon)
}

/// What a kernel says of itself, as the pairs of its announcement.
fn said(kernel: &Kernel) -> Vec<(String, String)> {
    let mut said = vec![
        ("id".to_owned(), kernel.id.clone()),
        ("name".to_owned(), kernel.computer.clone()),
        ("version".to_owned(), crate::build::version().to_owned()),
        ("api".to_owned(), crate::api::API_VERSION.to_string()),
        ("scheme".to_owned(), "http".to_owned()),
    ];
    if let Some(host) = &kernel.host {
        said.push(("host".to_owned(), host.clone()));
    }
    said
}

impl Announce {
    pub fn new() -> Result<Self> {
        let system = cfg!(target_os = "macos") && std::path::Path::new(SYSTEM_TOOL).is_file();
        Ok(Self {
            own: if system { None } else { Some(voice()?) },
            up: tokio::sync::Mutex::default(),
        })
    }

    /// Announces the kernel on every network of this computer, at the addresses it has there
    /// as they change. Announced again, it replaces what was announced.
    pub async fn up(&self, kernel: &Kernel) -> Result<()> {
        self.down().await;
        let up = match &self.own {
            None => {
                let mut command = tokio::process::Command::new(SYSTEM_TOOL);
                command
                    .args(["-R", &kernel.computer, "_zerolux._tcp", "local."])
                    .arg(kernel.port.to_string())
                    .args(
                        said(kernel)
                            .into_iter()
                            .map(|(key, value)| format!("{key}={value}")),
                    )
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null());
                Up::System(
                    crate::owned::Owned::spawn(command)
                        .context("Announce the kernel through the system")?,
                )
            }
            Some(daemon) => {
                // A host of its own: this computer's own name is its system's to answer for.
                let host = format!("zerolux-{}.local.", &kernel.id[..kernel.id.len().min(8)]);
                let service = ServiceInfo::new(
                    SERVICE,
                    &kernel.computer,
                    &host,
                    "",
                    kernel.port,
                    said(kernel).into_iter().collect::<HashMap<_, _>>(),
                )
                .context("Describe the kernel for the local network")?
                .enable_addr_auto();
                let name = service.get_fullname().to_owned();
                daemon
                    .register(service)
                    .context("Announce the kernel on the local network")?;
                Up::Own(name)
            }
        };
        *self.up.lock().await = Some(up);
        Ok(())
    }

    /// Takes the announcement back: who was listening hears the kernel leave.
    pub async fn down(&self) {
        match self.up.lock().await.take() {
            Some(Up::System(mut tool)) => tool.stop(Duration::from_secs(2)).await,
            Some(Up::Own(name)) => {
                if let Some(left) = self
                    .own
                    .as_ref()
                    .and_then(|daemon| daemon.unregister(&name).ok())
                {
                    let _ = tokio::time::timeout(Duration::from_secs(2), left.recv_async()).await;
                }
            }
            None => {}
        }
    }

    /// The name this computer answers to on its networks, e.g. `studio.local`, while it has
    /// `addresses` there: the one its system answers for, or, with a voice of the kernel's
    /// own, the computer's name when the network resolves it to one of them. None when
    /// nothing answers for a name of this computer.
    pub async fn local_name(&self, computer: &str, addresses: &[IpAddr]) -> Option<String> {
        if addresses.is_empty() {
            return None;
        }
        let Some(daemon) = &self.own else {
            // The system says the name it answers for.
            let said = crate::platform::command("/usr/sbin/scutil")
                .args(["--get", "LocalHostName"])
                .stdin(std::process::Stdio::null())
                .output()
                .await
                .ok()
                .filter(|output| output.status.success())?;
            let label = label(String::from_utf8_lossy(&said.stdout).trim());
            return (!label.is_empty()).then(|| format!("{label}.local").to_ascii_lowercase());
        };
        let label = label(computer);
        if label.is_empty() {
            return None;
        }
        let name = format!("{label}.local").to_ascii_lowercase();
        let answers = daemon
            .resolve_hostname(&format!("{name}."), Some(1500))
            .ok()?;
        let search = async {
            while let Ok(event) = answers.recv_async().await {
                match event {
                    HostnameResolutionEvent::AddressesFound(_, resolved) => {
                        if resolved
                            .iter()
                            .any(|ip| addresses.contains(&ip.to_ip_addr()))
                        {
                            return true;
                        }
                    }
                    HostnameResolutionEvent::SearchTimeout(_)
                    | HostnameResolutionEvent::SearchStopped(_) => break,
                    _ => {}
                }
            }
            false
        };
        // Bounded here as well: a search asked again may never say it ended.
        let found = tokio::time::timeout(Duration::from_millis(2500), search)
            .await
            .unwrap_or(false);
        let _ = daemon.stop_resolve_hostname(&format!("{name}."));
        found.then_some(name)
    }
}

/// The kernels announced on this computer's networks by other computers, heard within
/// `wait`: for who looks for one to open or to join.
pub async fn find(wait: Duration) -> Result<Vec<Found>> {
    let daemon = voice()?;
    let heard = daemon
        .browse(SERVICE)
        .context("Look for kernels on the local network")?;
    let until = Instant::now() + wait;
    let mut found: HashMap<String, Found> = HashMap::new();
    while let Some(left) = until.checked_duration_since(Instant::now()) {
        match tokio::time::timeout(left, heard.recv_async()).await {
            Ok(Ok(ServiceEvent::ServiceResolved(service))) => {
                let Some(id) = service.get_property_val_str("id") else {
                    continue;
                };
                let mut addresses: Vec<IpAddr> = service
                    .get_addresses()
                    .iter()
                    .map(|ip| ip.to_ip_addr())
                    .filter(crate::network::reachable)
                    .collect();
                addresses.sort_by_key(|ip| (ip.is_ipv6(), *ip));
                let said = |key: &str| {
                    service
                        .get_property_val_str(key)
                        .unwrap_or_default()
                        .to_owned()
                };
                found.insert(
                    service.get_fullname().to_owned(),
                    Found {
                        id: id.to_owned(),
                        name: said("name"),
                        version: said("version"),
                        scheme: if said("scheme") == "https" {
                            "https"
                        } else {
                            "http"
                        }
                        .to_owned(),
                        host: Some(said("host")).filter(|host| !host.is_empty()),
                        addresses,
                        port: service.get_port(),
                    },
                );
            }
            Ok(Ok(ServiceEvent::ServiceRemoved(_, name))) => {
                found.remove(&name);
            }
            Ok(Ok(_)) => {}
            Ok(Err(_)) | Err(_) => break,
        }
    }
    let _ = daemon.stop_browse(SERVICE);
    if let Ok(ended) = daemon.shutdown() {
        let _ = tokio::time::timeout(Duration::from_secs(2), ended.recv_async()).await;
    }
    let mut found: Vec<Found> = found.into_values().collect();
    found.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
    Ok(found)
}

impl Drop for Announce {
    fn drop(&mut self) {
        // The system's tool ends with its owner; the kernel's own voice says goodbye.
        if let Some(daemon) = &self.own {
            if let Some(Up::Own(name)) = self.up.get_mut().take()
                && let Ok(left) = daemon.unregister(&name)
            {
                let _ = left.recv_timeout(Duration::from_secs(2));
            }
            if let Ok(ended) = daemon.shutdown() {
                let _ = ended.recv_timeout(Duration::from_secs(2));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_computers_name_becomes_one_label() {
        assert_eq!(label("MacBook-Pro.local"), "MacBook-Pro");
        assert_eq!(label("Ben's Studio"), "Ben-s-Studio");
        assert_eq!(label("studio.fritz.box"), "studio");
        assert_eq!(label("…"), "");
    }

    /// What the system's own tool for the local network prints in a few seconds.
    #[cfg(target_os = "macos")]
    async fn system_says(asked: &[&str]) -> String {
        // On a terminal of its own: the tool keeps what it prints otherwise.
        let mut tool = tokio::process::Command::new("/usr/bin/script")
            .args(["-q", "/dev/null", SYSTEM_TOOL])
            .args(asked)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut said = Vec::new();
        let mut out = tool.stdout.take().unwrap();
        let _ = tokio::time::timeout(
            Duration::from_secs(3),
            tokio::io::AsyncReadExt::read_to_end(&mut out, &mut said),
        )
        .await;
        let _ = tool.kill().await;
        String::from_utf8_lossy(&said).into_owned()
    }

    /// The kernel announced is heard on this computer's networks with what it says of itself,
    /// and no longer once it is taken back.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_announced_kernel_is_found_on_the_network_until_it_leaves() {
        if crate::network::list().is_ok_and(|interfaces| interfaces.is_empty()) {
            eprintln!("this computer is on no network: skipped");
            return;
        }
        let Ok(kernel) = Announce::new() else {
            eprintln!("this computer has no multicast: skipped");
            return;
        };
        let id = uuid::Uuid::new_v4().to_string();
        let computer = format!("Fixture {}", &id[..8]);
        kernel
            .up(&Kernel {
                id: id.clone(),
                computer: computer.clone(),
                host: Some("fixture.local".into()),
                port: 4399,
            })
            .await
            .unwrap();
        #[cfg(target_os = "macos")]
        {
            let browse = ["-B", "_zerolux._tcp", "local."];
            let mut heard = false;
            for _ in 0..5 {
                if system_says(&browse).await.contains(&computer) {
                    heard = true;
                    break;
                }
            }
            assert!(
                heard,
                "the system does not hear the kernel announced through it"
            );
            // With what it says of itself, where a phone reads it.
            let said = system_says(&["-L", &computer, "_zerolux._tcp", "local."]).await;
            assert!(
                said.contains(&format!("id={id}"))
                    && said.contains("host=fixture.local")
                    && said.contains(":4399"),
                "{said}"
            );
            kernel.down().await;
            let mut gone = false;
            for _ in 0..5 {
                if !system_says(&browse).await.contains(&computer) {
                    gone = true;
                    break;
                }
            }
            assert!(gone, "a kernel that left is still heard");
        }
        #[cfg(not(target_os = "macos"))]
        {
            let mut seen = None;
            for _ in 0..10 {
                let found = find(Duration::from_secs(2)).await.unwrap();
                if let Some(one) = found.into_iter().find(|one| one.id == id) {
                    seen = Some(one);
                    break;
                }
            }
            let Some(seen) = seen else {
                eprintln!("this network carries no multicast between two sockets: skipped");
                return;
            };
            assert_eq!(
                (seen.name.as_str(), seen.port, seen.scheme.as_str()),
                (computer.as_str(), 4399, "http")
            );
            assert_eq!(seen.host.as_deref(), Some("fixture.local"));
            assert!(!seen.addresses.is_empty());
            assert!(seen.addresses.iter().all(crate::network::reachable));
            kernel.down().await;
            let mut gone = false;
            for _ in 0..10 {
                if find(Duration::from_secs(1))
                    .await
                    .unwrap()
                    .iter()
                    .all(|one| one.id != id)
                {
                    gone = true;
                    break;
                }
            }
            assert!(gone, "a kernel that left is still found");
        }
    }
}
