//! This computer on its networks: its interfaces and their addresses, followed as the system
//! changes them. What the kernel does with them (serving them, announcing itself) is the
//! server's; nothing here listens or sends.

use std::{collections::HashMap, net::IpAddr};

use anyhow::{Context, Result};
use serde::Serialize;
use tokio::sync::watch;

/// One interface of this computer that is up, with the addresses others reach it at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Interface {
    pub name: String,
    pub addresses: Vec<IpAddr>,
}

/// Whether another device can reach this computer at `ip`. A link-local IPv6 address needs
/// its interface named with it, which a web address cannot carry.
pub fn reachable(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => !(ip.is_loopback() || ip.is_unspecified() || ip.is_multicast()),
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
pub struct Watch {
    pub interfaces: watch::Receiver<Vec<Interface>>,
    /// Dropping it ends the watch.
    _handle: netwatcher::WatchHandle,
}

/// Follows this computer's interfaces from now on.
pub fn watch() -> Result<Watch> {
    let (send, interfaces) = watch::channel(Vec::new());
    // Called once before this returns, with what there is now, then on every change, on a
    // thread of the watcher's.
    let handle = netwatcher::watch_interfaces_with_callback(move |update| {
        send.send_if_modified(|current| {
            let now = self::interfaces(&update.interfaces);
            let changed = *current != now;
            *current = now;
            changed
        });
    })
    .context("Follow this computer's network interfaces")?;
    Ok(Watch {
        interfaces,
        _handle: handle,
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
            interface(2, "en0", &["fe80::1", "2001:db8::7", "192.0.2.7"]),
            interface(3, "awdl0", &["fe80::2"]),
            interface(4, "bridge100", &["192.0.2.65"]),
        ]);
        let found = interfaces(&all);
        assert_eq!(
            found,
            [
                Interface {
                    name: "bridge100".into(),
                    addresses: vec!["192.0.2.65".parse().unwrap()],
                },
                Interface {
                    name: "en0".into(),
                    addresses: vec!["192.0.2.7".parse().unwrap(), "2001:db8::7".parse().unwrap()],
                },
            ]
        );
        assert_eq!(
            addresses(&found),
            ["192.0.2.7", "192.0.2.65", "2001:db8::7"].map(|ip| ip.parse::<IpAddr>().unwrap())
        );
    }

    #[test]
    fn the_watch_starts_with_the_interfaces_there_are() {
        let watch = watch().unwrap();
        assert_eq!(*watch.interfaces.borrow(), list().unwrap());
    }
}
