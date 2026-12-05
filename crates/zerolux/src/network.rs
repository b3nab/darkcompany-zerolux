//! This computer on its networks: its interfaces and their addresses, followed as the system
//! changes them. What the kernel does with them (serving them, announcing itself) is the
//! server's; nothing here listens or sends.

use std::{collections::HashMap, net::IpAddr};

use anyhow::{Context, Result};
use serde::Serialize;
use tokio::sync::watch;

/// Who started the kernel and keeps how it is on its networks, as a desktop app does in its
/// settings. Neither call waits: what it asks is done after it returns.
pub trait Keeper: Send + Sync {
    /// Network access was turned on or off, and the kernel serves accordingly already.
    fn keep(&self, access: bool);
    /// The kernel is to start again at this port, with these public addresses.
    fn restart(&self, port: u16, public_origin: Option<String>, public_livekit_url: Option<String>);
}

/// How the kernel is on this computer's networks as it starts, and who keeps it.
#[derive(Clone, Default)]
pub struct Start {
    /// Served on every network of this computer.
    pub access: bool,
    /// Without one the network stays as the kernel was started.
    pub keeper: Option<std::sync::Arc<dyn Keeper>>,
}

/// What a client reads of the kernel on its computer's networks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Shown {
    pub access: bool,
    /// Every interface with an address to reach, also while they are not served.
    pub interfaces: Vec<Interface>,
    /// The name this computer answers to there, e.g. `studio.local`.
    pub name: Option<String>,
    pub port: u16,
    pub public_origin: Option<String>,
    pub public_livekit_url: Option<String>,
    /// Whether whoever started the kernel takes changes.
    pub changeable: bool,
}

/// The kernel on its computer's networks, as the API shows and changes it.
pub trait Control: Send + Sync {
    fn shown(&self) -> Shown;
    /// Told when what `shown` gives changed.
    fn changes(&self) -> watch::Receiver<u64>;
    /// Turns network access on or off, at once. False when nobody keeps the kernel's network.
    fn set_access(&self, on: bool) -> bool;
    /// Asks who started the kernel to start it again at another port or public addresses.
    fn restart(
        &self,
        port: u16,
        public_origin: Option<String>,
        public_livekit_url: Option<String>,
    ) -> bool;
}

/// One interface of this computer that is up, with the addresses others reach it at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Interface {
    pub name: String,
    pub addresses: Vec<IpAddr>,
}

/// Whether another device can reach this computer at `ip`: any address of its networks,
/// private or public. Not the computer's own loopback, nor an address of many (multicast,
/// broadcast); and not a link-local IPv6 address, which needs its interface named with it,
/// and a web address cannot carry that.
pub fn reachable(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            !(ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() || ip.is_broadcast())
        }
        IpAddr::V6(ip) => {
            !(ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_multicast()
                || ip.is_unicast_link_local())
        }
    }
}

/// The interfaces with an address to reach, by name, each with its IPv4 addresses first.
fn interfaces(all: &HashMap<u32, netwatcher::Interface>) -> Vec<Interface> {
    let mut found: Vec<Interface> = all
        .values()
        .filter_map(|interface| {
            let mut addresses: Vec<IpAddr> = interface
                .ips
                .iter()
                .map(|record| record.ip)
                .filter(reachable)
                .collect();
            addresses.sort_by_key(|ip| (ip.is_ipv6(), *ip));
            addresses.dedup();
            (!addresses.is_empty()).then(|| Interface {
                name: interface.name.clone(),
                addresses,
            })
        })
        .collect();
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

/// This computer's interfaces now.
pub fn list() -> Result<Vec<Interface>> {
    Ok(interfaces(
        &netwatcher::list_interfaces().context("List this computer's network interfaces")?,
    ))
}

/// Every address of `interfaces`, once.
pub fn addresses(interfaces: &[Interface]) -> Vec<IpAddr> {
    let mut all: Vec<IpAddr> = interfaces
        .iter()
        .flat_map(|interface| interface.addresses.iter().copied())
        .collect();
    all.sort_by_key(|ip| (ip.is_ipv6(), *ip));
    all.dedup();
    all
}

/// This computer's interfaces, kept current: the system says when they change, nothing asks.
/// Dropped, it follows them no more.
pub struct Watch {
    pub interfaces: watch::Receiver<Vec<Interface>>,
    following: tokio::task::JoinHandle<()>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.following.abort();
    }
}

/// Follows this computer's interfaces from now on, on the runtime this is called in. No
/// thread or pipe of its own: what the kernel starts afterwards inherits nothing that would
/// keep the watch from ending.
pub fn watch() -> Result<Watch> {
    let mut changes = netwatcher::watch_interfaces_async::<netwatcher::async_adapter::Tokio>()
        .context("Follow this computer's network interfaces")?;
    let (send, interfaces) = watch::channel(list()?);
    let following = tokio::spawn(async move {
        loop {
            // The first is what there is now; then one for each change.
            let update = changes.changed().await;
            send.send_if_modified(|current| {
                let now = self::interfaces(&update.interfaces);
                let changed = *current != now;
                *current = now;
                changed
            });
        }
    });
    Ok(Watch {
        interfaces,
        following,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn interface(index: u32, name: &str, ips: &[&str]) -> (u32, netwatcher::Interface) {
        (
            index,
            netwatcher::Interface {
                index,
                name: name.into(),
                hw_addr: String::new(),
                ips: ips
                    .iter()
                    .map(|ip| netwatcher::IpRecord {
                        ip: ip.parse().unwrap(),
                        prefix_len: 24,
                    })
                    .collect(),
            },
        )
    }

    #[test]
    fn only_addresses_another_device_can_reach_are_listed() {
        let all = HashMap::from([
            interface(1, "lo0", &["127.0.0.1", "::1"]),
            // Public addresses are the computer's too, beside its networks' own.
            interface(
                2,
                "en0",
                &["fe80::1", "fd00::7", "2001:db8::7", "192.168.0.7"],
            ),
            interface(3, "awdl0", &["fe80::2"]),
            interface(4, "bridge100", &["192.168.64.1"]),
            interface(5, "utun4", &["100.101.102.103"]),
            interface(6, "ppp0", &["203.0.113.9"]),
        ]);
        let found = interfaces(&all);
        let named: Vec<(&str, Vec<String>)> = found
            .iter()
            .map(|interface| {
                (
                    interface.name.as_str(),
                    interface.addresses.iter().map(IpAddr::to_string).collect(),
                )
            })
            .collect();
        assert_eq!(
            named,
            [
                ("bridge100", vec!["192.168.64.1".to_owned()]),
                (
                    "en0",
                    vec![
                        "192.168.0.7".to_owned(),
                        "2001:db8::7".to_owned(),
                        "fd00::7".to_owned()
                    ]
                ),
                ("ppp0", vec!["203.0.113.9".to_owned()]),
                ("utun4", vec!["100.101.102.103".to_owned()]),
            ]
        );
        assert_eq!(
            addresses(&found),
            [
                "100.101.102.103",
                "192.168.0.7",
                "192.168.64.1",
                "203.0.113.9",
                "2001:db8::7",
                "fd00::7"
            ]
            .map(|ip| ip.parse::<IpAddr>().unwrap())
        );
    }

    #[tokio::test]
    async fn the_watch_starts_with_the_interfaces_there_are_and_ends_when_dropped() {
        let watch = watch().unwrap();
        assert_eq!(*watch.interfaces.borrow(), list().unwrap());
        let mut interfaces = watch.interfaces.clone();
        drop(watch);
        // Nothing follows them anymore: who was told of changes is told there are none.
        assert!(
            tokio::time::timeout(std::time::Duration::from_secs(5), async {
                while interfaces.changed().await.is_ok() {}
            })
            .await
            .is_ok()
        );
    }
}
