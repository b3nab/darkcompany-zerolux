//! Where an address's mail and calendars are, so that a person gives only their address and
//! password: a known provider's servers; else those its domain publishes for mail clients
//! (Mozilla's autoconfig, as Thunderbird reads it and Stalwart serves it) or Thunderbird's
//! database of providers knows; else the names mail servers usually have.

use std::time::Duration;

use zerolux_extension::{Value, json, serde_json};

use crate::net;

/// A provider whose servers are known.
struct Preset {
    id: &'static str,
    imap: (&'static str, u16, &'static str),
    smtp: (&'static str, u16, &'static str),
    caldav: &'static str,
    hint: &'static str,
    password_url: &'static str,
}

const PRESETS: [Preset; 4] = [
    Preset {
        id: "icloud",
        imap: ("imap.mail.me.com", 993, "tls"),
        smtp: ("smtp.mail.me.com", 587, "starttls"),
        caldav: "https://caldav.icloud.com",
        hint: "iCloud takes an app-specific password, made in your Apple Account's sign-in and security settings",
        password_url: "https://account.apple.com/account/manage",
    },
    Preset {
        id: "fastmail",
        imap: ("imap.fastmail.com", 993, "tls"),
        smtp: ("smtp.fastmail.com", 465, "tls"),
        caldav: "https://caldav.fastmail.com",
        hint: "Fastmail takes an app password, made in its settings under Privacy & Security",
        password_url: "https://app.fastmail.com/settings/security/apps",
    },
    Preset {
        id: "gmail",
        imap: ("imap.gmail.com", 993, "tls"),
        smtp: ("smtp.gmail.com", 465, "tls"),
        // Google's calendars take only Google's own sign-in.
        caldav: "",
        hint: "Gmail takes an app password, made once 2-Step Verification is on; calendars need the Google account instead",
        password_url: "https://myaccount.google.com/apppasswords",
    },
    Preset {
        id: "yahoo",
        imap: ("imap.mail.yahoo.com", 993, "tls"),
        smtp: ("smtp.mail.yahoo.com", 465, "tls"),
        caldav: "https://caldav.calendar.yahoo.com",
        hint: "Yahoo takes an app password, made in its account security settings",
        password_url: "https://login.yahoo.com/account/security",
    },
];

/// The provider an address's domain is, where it is a known one.
fn provider_of(domain: &str) -> Option<&'static str> {
    Some(match domain {
        "gmail.com" | "googlemail.com" => "google",
        "icloud.com" | "me.com" | "mac.com" => "icloud",
        "fastmail.com"
        | "fastmail.fm"
        | "fastmail.net"
        | "fastmail.org"
        | "fastmail.to"
        | "fastmail.us"
        | "sent.com"
        | "messagingengine.com" => "fastmail",
        "yahoo.com" | "ymail.com" | "rocketmail.com" | "yahoo.it" | "yahoo.co.uk" | "yahoo.fr"
        | "yahoo.de" | "yahoo.es" => "yahoo",
        "outlook.com" | "hotmail.com" | "live.com" | "msn.com" | "outlook.it" | "hotmail.it"
        | "live.it" => "microsoft",
        _ => return None,
    })
}

fn config(
    address: &str,
    imap: (&str, u16, &str),
    smtp: (&str, u16, &str),
    caldav: &str,
) -> serde_json::Map<String, Value> {
    let mut config = serde_json::Map::new();
    for (key, value) in [
        ("username", address.to_owned()),
        ("imap_host", imap.0.to_owned()),
        ("imap_port", imap.1.to_string()),
        ("imap_security", imap.2.to_owned()),
        ("smtp_host", smtp.0.to_owned()),
        ("smtp_port", smtp.1.to_string()),
        ("smtp_security", smtp.2.to_owned()),
        ("caldav_url", caldav.to_owned()),
    ] {
        config.insert(key.into(), json!(value));
    }
    config
}

fn found(kind: &str, preset: &Preset, address: &str) -> Value {
    json!({"kind": kind, "provider": preset.id,
        "config": config(address, preset.imap, preset.smtp, preset.caldav),
        "found": true, "calendar": !preset.caldav.is_empty(),
        "hint": preset.hint, "password_url": preset.password_url})
}

/// A mail client's configuration as Mozilla's autoconfig writes it: the first IMAP and SMTP
/// servers, and the CalDAV one where it names one.
pub fn parse_autoconfig(xml: &str, address: &str) -> Option<serde_json::Map<String, Value>> {
    let document = roxmltree::Document::parse(xml).ok()?;
    let (local, domain) = address.split_once('@')?;
    let filled = |text: &str| {
        text.trim()
            .replace("%EMAILADDRESS%", address)
            .replace("%EMAILLOCALPART%", local)
            .replace("%EMAILDOMAIN%", domain)
    };
    let child = |node: roxmltree::Node, name: &str| {
        node.children()
            .find(|n| n.has_tag_name(name))
            .and_then(|n| n.text())
            .map(filled)
            .unwrap_or_default()
    };
    let server = |tag: &str, kind: &str| {
        let node = document
            .descendants()
            .find(|n| n.has_tag_name(tag) && n.attribute("type") == Some(kind))?;
        let security = match child(node, "socketType").to_ascii_uppercase().as_str() {
            "SSL" | "TLS" => "tls",
            "STARTTLS" => "starttls",
            _ => "none",
        };
        let port: u16 = child(node, "port").parse().ok()?;
        let host = child(node, "hostname");
        (!host.is_empty()).then(|| (host, port, security, child(node, "username")))
    };
    let (imap_host, imap_port, imap_security, username) = server("incomingServer", "imap")?;
    let (smtp_host, smtp_port, smtp_security, _) = server("outgoingServer", "smtp")
        .unwrap_or_else(|| (imap_host.clone(), 465, "tls", String::new()));
    let caldav = document
        .descendants()
        .find(|n| n.has_tag_name("calendar") && n.attribute("type") == Some("caldav"))
        .map(|n| child(n, "url"))
        .unwrap_or_default();
    let mut found = config(
        address,
        (&imap_host, imap_port, imap_security),
        (&smtp_host, smtp_port, smtp_security),
        &caldav,
    );
    if !username.is_empty() {
        found.insert("username".into(), json!(username));
    }
    Some(found)
}

/// What a domain or Thunderbird publishes, asked side by side; the domain's own first.
fn autoconfig(domain: &str, address: &str) -> Option<serde_json::Map<String, Value>> {
    let asked = crate::google::encode(address);
    let places = [
        format!("https://autoconfig.{domain}/mail/config-v1.1.xml?emailaddress={asked}"),
        format!(
            "https://{domain}/.well-known/autoconfig/mail/config-v1.1.xml?emailaddress={asked}"
        ),
        format!("https://autoconfig.thunderbird.net/v1.1/{domain}"),
    ];
    std::thread::scope(|scope| {
        let asking: Vec<_> = places
            .iter()
            .map(|url| {
                scope.spawn(move || {
                    let answer = net::fetch_quick(url).ok()?;
                    answer.ok().then_some(answer.body)
                })
            })
            .collect();
        asking
            .into_iter()
            .filter_map(|asked| asked.join().ok().flatten())
            .find_map(|xml| parse_autoconfig(&xml, address))
    })
}

/// The names mail servers usually have, tried side by side: the first that answers.
fn guess(domain: &str, address: &str) -> Option<serde_json::Map<String, Value>> {
    let wait = Duration::from_secs(4);
    let first = |candidates: Vec<(String, u16, &'static str)>| {
        std::thread::scope(|scope| {
            let trying: Vec<_> = candidates
                .into_iter()
                .map(|(host, port, security)| {
                    scope.spawn(move || {
                        net::reachable(&host, port, wait).then_some((host, port, security))
                    })
                })
                .collect();
            trying
                .into_iter()
                .filter_map(|tried| tried.join().ok().flatten())
                .next()
        })
    };
    let names = [
        format!("imap.{domain}"),
        format!("mail.{domain}"),
        domain.to_owned(),
    ];
    let imap = first(
        names
            .iter()
            .map(|host| (host.clone(), 993, "tls"))
            .collect(),
    )?;
    let outgoing = if imap.0.starts_with("imap.") {
        format!("smtp.{domain}")
    } else {
        imap.0.clone()
    };
    let smtp = first(vec![
        (outgoing.clone(), 465, "tls"),
        (outgoing.clone(), 587, "starttls"),
    ])
    .unwrap_or((outgoing, 465, "tls"));
    Some(config(
        address,
        (&imap.0, imap.1, imap.2),
        (&smtp.0, smtp.1, smtp.2),
        "",
    ))
}

/// Where an address's servers are: `provider` names a known one whatever the domain.
pub fn discover(address: &str, provider: Option<&str>) -> Result<Value, String> {
    let address = address.trim().to_lowercase();
    let domain = match address.split_once('@') {
        Some((local, domain)) if !local.is_empty() && domain.contains('.') => domain.to_owned(),
        _ => return Err("Give an email address".into()),
    };
    let preset = |id: &str| PRESETS.iter().find(|preset| preset.id == id);
    if let Some(id) = provider.filter(|id| !id.is_empty()) {
        let preset = preset(id).ok_or_else(|| format!("No provider `{id}`"))?;
        return Ok(found("imap", preset, &address));
    }
    match provider_of(&domain) {
        Some("google") => return Ok(found("google", preset("gmail").expect("gmail"), &address)),
        Some("microsoft") => {
            return Err("Microsoft accounts sign in only with Microsoft's own sign-in, which Mail does not offer yet".into());
        }
        Some(id) => return Ok(found("imap", preset(id).expect("preset"), &address)),
        None => {}
    }
    let config = autoconfig(&domain, &address).or_else(|| guess(&domain, &address));
    Ok(
        json!({"kind": "imap", "provider": null, "found": config.is_some(),
        // Calendars are looked for once the account is added, at the server's address.
        "calendar": true, "config": config.unwrap_or_default(),
        "hint": null, "password_url": null}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_providers_are_known_by_domain_or_by_name() {
        let icloud = discover("Ada@Me.com", None).unwrap();
        assert_eq!(icloud["provider"], "icloud");
        assert_eq!(icloud["config"]["imap_host"], "imap.mail.me.com");
        assert_eq!(icloud["config"]["smtp_security"], "starttls");
        assert_eq!(icloud["config"]["username"], "ada@me.com");
        assert!(icloud["password_url"].is_string());
        // Google's address is best signed in with Google; its preset has no calendars.
        let gmail = discover("ada@gmail.com", None).unwrap();
        assert_eq!(
            (gmail["kind"].as_str(), gmail["calendar"].as_bool()),
            (Some("google"), Some(false))
        );
        // A custom domain on Fastmail, named.
        let custom = discover("ada@ada.dev", Some("fastmail")).unwrap();
        assert_eq!(
            custom["config"]["caldav_url"],
            "https://caldav.fastmail.com"
        );
        assert!(discover("ada@outlook.com", None).is_err());
        assert!(discover("not an address", None).is_err());
        assert!(discover("ada@ada.dev", Some("aol")).is_err());
    }

    #[test]
    fn an_autoconfig_gives_its_first_imap_and_smtp_servers_filled_in() {
        let xml = r#"<?xml version="1.0"?>
<clientConfig version="1.1"><emailProvider id="example.org">
  <incomingServer type="pop3"><hostname>pop.example.org</hostname><port>995</port><socketType>SSL</socketType></incomingServer>
  <incomingServer type="imap"><hostname>mail.%EMAILDOMAIN%</hostname><port>143</port>
    <socketType>STARTTLS</socketType><username>%EMAILLOCALPART%</username></incomingServer>
  <outgoingServer type="smtp"><hostname>mail.example.org</hostname><port>465</port><socketType>SSL</socketType></outgoingServer>
</emailProvider><calendar type="caldav"><url>https://mail.example.org/dav/cal</url></calendar></clientConfig>"#;
        let found = parse_autoconfig(xml, "ada@example.org").unwrap();
        assert_eq!(found["imap_host"], "mail.example.org");
        assert_eq!(found["imap_port"], "143");
        assert_eq!(found["imap_security"], "starttls");
        assert_eq!(found["username"], "ada");
        assert_eq!(found["smtp_security"], "tls");
        assert_eq!(found["caldav_url"], "https://mail.example.org/dav/cal");
        assert!(parse_autoconfig("<html>not here</html>", "ada@example.org").is_none());
    }
}
