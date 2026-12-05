//! Mail's accounts: a mail server's mailbox and calendars, or a Google account's. Each is its
//! owner's, the person who added it, who says who else uses it: everyone in the workspace, or
//! the people and agents chosen; and what agents may do with it. Secrets are kept apart, in the
//! kernel's vault.

use serde::{Deserialize, Serialize};
use zerolux_extension::{Caller, Value, json, serde_json};

use crate::{
    caldav,
    imap::Login as ImapLogin,
    net::{Security, Server},
    smtp::Login as SmtpLogin,
};

pub const IMAP: &str = "imap";
pub const GOOGLE: &str = "google";

/// What agents may do with an account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rights {
    /// `read`, `draft` or `send`.
    pub mail: String,
    /// `read` or `write`.
    pub calendar: String,
}

impl Default for Rights {
    fn default() -> Self {
        Self {
            mail: "draft".into(),
            calendar: "read".into(),
        }
    }
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub address: String,
    /// Its fields without secrets.
    #[serde(default)]
    pub config: serde_json::Map<String, Value>,
    #[serde(default = "yes")]
    pub mail: bool,
    #[serde(default = "yes")]
    pub calendar: bool,
    #[serde(default)]
    pub everyone: bool,
    #[serde(default)]
    pub members: Vec<String>,
    #[serde(default)]
    pub agents: Rights,
    #[serde(default)]
    pub notify: Option<String>,
    #[serde(default)]
    pub owner: String,
    #[serde(default)]
    pub signed_in: bool,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub created_at: i64,
}

/// Who runs an action.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Who {
    Person(String),
    /// An agent's session, with the agent where it has one.
    Agent(Option<String>),
    /// Another extension or a trigger: the workspace's own code, as its owner installed it.
    Code,
}

impl Who {
    pub fn of(caller: &Caller) -> Self {
        let actor = caller["actor_id"].as_str().map(str::to_owned);
        if caller["by"].is_string() {
            Self::Code
        } else if caller["session_id"].is_string() {
            Self::Agent(actor)
        } else {
            Self::Person(actor.unwrap_or_default())
        }
    }

    fn actor(&self) -> Option<&str> {
        match self {
            Self::Person(actor) => Some(actor),
            Self::Agent(actor) => actor.as_deref(),
            Self::Code => None,
        }
    }
}

/// What an agent does beyond reading, from the least to the most it may be let.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Doing {
    /// Drafts, flags, moves and deletions.
    Change,
    Send,
    WriteEvents,
}

impl Account {
    pub fn usable_by(&self, who: &Who) -> bool {
        match who {
            Who::Code => true,
            _ => who.actor().is_some_and(|actor| {
                actor == self.owner || self.everyone || self.members.iter().any(|m| m == actor)
            }),
        }
    }

    /// Whether the one using it may do this: an agent as far as the owner lets agents.
    pub fn allows(&self, who: &Who, doing: Doing) -> Result<(), String> {
        if !matches!(who, Who::Agent(_)) {
            return Ok(());
        }
        let let_do = match doing {
            Doing::Change => matches!(self.agents.mail.as_str(), "draft" | "send"),
            Doing::Send => self.agents.mail == "send",
            Doing::WriteEvents => self.agents.calendar == "write",
        };
        if let_do {
            return Ok(());
        }
        Err(match doing {
            Doing::Send if self.agents.mail == "draft" => format!(
                "Agents only write drafts with {}: save a draft with `save_draft` for a person to send",
                self.name
            ),
            Doing::WriteEvents => format!("Agents only read the calendars of {}", self.name),
            _ => format!("Agents only read the mail of {}", self.name),
        })
    }

    /// As the views' `Account`.
    pub fn shown(&self, who: &Who) -> Value {
        json!({"id": self.id, "name": self.name, "kind": self.kind, "address": self.address,
            "config": self.config, "mail": self.mail, "calendar": self.calendar,
            "everyone": self.everyone, "members": self.members, "agents": self.agents,
            "notify": self.notify, "owner": self.owner,
            "mine": matches!(who, Who::Person(actor) if *actor == self.owner),
            "signed_in": self.signed_in, "error": self.error, "created_at": self.created_at})
    }

    fn field(&self, key: &str) -> String {
        self.config
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_owned()
    }

    /// The name people see beside its address.
    pub fn sender(&self) -> String {
        Some(self.field("sender"))
            .filter(|sender| !sender.is_empty())
            .unwrap_or_else(|| self.name.clone())
    }

    fn username(&self) -> String {
        Some(self.field("username"))
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| self.address.clone())
    }

    fn server(&self, prefix: &str, tls_port: u16, plain_port: u16) -> Result<Server, String> {
        let security = Security::parse(&self.field(&format!("{prefix}_security")))?;
        let host = match self.field(&format!("{prefix}_host")) {
            host if host.is_empty() => self.field("imap_host"),
            host => host,
        };
        let port = match self.field(&format!("{prefix}_port")) {
            port if port.is_empty() => match security {
                Security::Tls => tls_port,
                _ => plain_port,
            },
            port => port
                .parse()
                .map_err(|_| format!("`{port}` is not a port"))?,
        };
        Ok(Server {
            host,
            port,
            security,
        })
    }

    pub fn imap(&self, password: &str) -> Result<ImapLogin, String> {
        Ok(ImapLogin {
            server: self.server("imap", 993, 143)?,
            username: self.username(),
            password: password.to_owned(),
        })
    }

    pub fn smtp(&self, password: &str) -> Result<SmtpLogin, String> {
        Ok(SmtpLogin {
            server: self.server("smtp", 465, 587)?,
            username: self.username(),
            password: password.to_owned(),
        })
    }

    /// Its CalDAV server: the address given, or else its IMAP server's.
    pub fn caldav(&self, password: &str) -> caldav::Login {
        let url = match self.field("caldav_url") {
            url if url.is_empty() => format!("https://{}", self.field("imap_host")),
            url if !url.contains("://") => format!("https://{url}"),
            url => url,
        };
        caldav::Login {
            url,
            username: self.username(),
            password: password.to_owned(),
        }
    }
}

fn field(key: &str, label: &str, kind: &str, extra: Value) -> Value {
    let mut field = json!({"key": key, "label": label, "type": kind});
    for (name, value) in extra.as_object().into_iter().flatten() {
        field[name] = value.clone();
    }
    field
}

fn security(key: &str, label: &str) -> Value {
    field(
        key,
        label,
        "choice",
        json!({"options": [{"value": "tls", "label": "TLS"},
            {"value": "starttls", "label": "STARTTLS"}, {"value": "none", "label": "None"}]}),
    )
}

/// What accounts can be, with the fields each asks for.
pub fn kinds() -> Value {
    json!([
        {"kind": IMAP, "title": "Mail server",
            "description": "Any server with IMAP and SMTP, and CalDAV for calendars: Stalwart, Fastmail, iCloud, Nextcloud, or Gmail with an app password",
            "sign_in": false,
            "fields": [
                field("address", "Email address", "text", json!({"required": true, "placeholder": "me@example.com"})),
                field("sender", "Your name", "text", json!({"description": "Shown to those you write to"})),
                field("username", "User name", "text", json!({"description": "The email address when empty"})),
                field("password", "Password", "secret", json!({"required": true, "description": "An app password where the service asks for one"})),
                field("imap_host", "IMAP server", "text", json!({"required": true, "placeholder": "mail.example.com"})),
                field("imap_port", "IMAP port", "text", json!({"placeholder": "993"})),
                security("imap_security", "IMAP security"),
                field("smtp_host", "SMTP server", "text", json!({"description": "The IMAP server when empty"})),
                field("smtp_port", "SMTP port", "text", json!({"placeholder": "465"})),
                security("smtp_security", "SMTP security"),
                field("caldav_url", "CalDAV address", "text", json!({"description": "For calendars; the IMAP server's address when empty", "placeholder": "https://mail.example.com/dav/cal"})),
            ]},
        {"kind": GOOGLE, "title": "Google",
            "description": "Gmail and Google Calendar, signed in with your own Google app: create an OAuth client in Google Cloud and enable the Gmail and Google Calendar APIs",
            "sign_in": true,
            "fields": [
                field("sender", "Your name", "text", json!({"description": "Shown to those you write to"})),
                field("client_id", "OAuth client ID", "text", json!({"required": true})),
                field("client_secret", "OAuth client secret", "secret", json!({"required": true})),
            ]},
    ])
}

/// The fields that say how a mail server is reached: a change to one is checked.
pub const CONNECTION: [&str; 9] = [
    "address",
    "username",
    "imap_host",
    "imap_port",
    "imap_security",
    "smtp_host",
    "smtp_port",
    "smtp_security",
    "caldav_url",
];

/// The fields kept for a kind, without its secrets.
const KEPT: [(&str, &[&str]); 2] = [
    (
        IMAP,
        &[
            "address",
            "sender",
            "username",
            "imap_host",
            "imap_port",
            "imap_security",
            "smtp_host",
            "smtp_port",
            "smtp_security",
            "caldav_url",
        ],
    ),
    (GOOGLE, &["sender", "client_id"]),
];

/// A kind's configuration from what was given over what it was: its fields without secrets,
/// and the secret given, if one was.
pub fn configure(
    kind: &str,
    given: &serde_json::Map<String, Value>,
    previous: &serde_json::Map<String, Value>,
) -> Result<(serde_json::Map<String, Value>, Option<String>), String> {
    let keys = KEPT
        .iter()
        .find(|(known, _)| *known == kind)
        .map(|(_, keys)| *keys)
        .ok_or_else(|| format!("No kind of account `{kind}`: imap or google"))?;
    let mut config = serde_json::Map::new();
    for key in keys {
        let value = given.get(*key).or_else(|| previous.get(*key));
        let text = value
            .map(|v| match v {
                Value::String(text) => text.trim().to_owned(),
                Value::Null => String::new(),
                other => other.to_string(),
            })
            .unwrap_or_default();
        config.insert((*key).to_owned(), json!(text));
    }
    let text = |key: &str| config[key].as_str().unwrap_or_default().to_owned();
    let secret_key = if kind == IMAP {
        "password"
    } else {
        "client_secret"
    };
    let secret = given
        .get(secret_key)
        .and_then(Value::as_str)
        .filter(|secret| !secret.is_empty())
        .map(str::to_owned);
    if kind == IMAP {
        let address = text("address");
        if crate::message::parse_addresses(std::slice::from_ref(&address)).is_err()
            || !address.contains('@')
        {
            return Err("Give the account's email address".into());
        }
        if text("imap_host").is_empty() {
            return Err("Give the IMAP server".into());
        }
        for prefix in ["imap", "smtp"] {
            Security::parse(&text(&format!("{prefix}_security")))?;
            let port = text(&format!("{prefix}_port"));
            if !port.is_empty() && port.parse::<u16>().is_err() {
                return Err(format!("`{port}` is not a port"));
            }
        }
    } else if text("client_id").is_empty() {
        return Err("Give the OAuth client ID".into());
    }
    Ok((config, secret))
}

/// What agents may do, as given.
pub fn rights(given: &Value, previous: &Rights) -> Result<Rights, String> {
    let mail = given["mail"].as_str().unwrap_or(&previous.mail).to_owned();
    let calendar = given["calendar"]
        .as_str()
        .unwrap_or(&previous.calendar)
        .to_owned();
    if !matches!(mail.as_str(), "read" | "draft" | "send") {
        return Err(format!(
            "Agents may `read`, `draft` or `send` mail, not `{mail}`"
        ));
    }
    if !matches!(calendar.as_str(), "read" | "write") {
        return Err(format!(
            "Agents may `read` or `write` calendars, not `{calendar}`"
        ));
    }
    Ok(Rights { mail, calendar })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account() -> Account {
        serde_json::from_value(json!({"id": "a", "name": "Work", "kind": "imap",
            "address": "ada@example.com", "owner": "p1", "members": ["agent1"],
            "config": {"address": "ada@example.com", "imap_host": "mail.example.com",
                "imap_security": "starttls", "smtp_port": "2525"}}))
        .unwrap()
    }

    #[test]
    fn an_account_is_its_owners_and_its_members_and_agents_do_what_they_are_let() {
        let account = account();
        let person = Who::Person("p1".into());
        let agent = Who::Agent(Some("agent1".into()));
        assert!(account.usable_by(&person));
        assert!(account.usable_by(&agent));
        assert!(!account.usable_by(&Who::Person("p2".into())));
        assert!(!account.usable_by(&Who::Agent(None)));
        assert!(account.usable_by(&Who::Code));
        assert!(account.allows(&agent, Doing::Change).is_ok());
        assert!(account.allows(&agent, Doing::Send).is_err());
        assert!(account.allows(&agent, Doing::WriteEvents).is_err());
        assert!(account.allows(&person, Doing::Send).is_ok());
        assert_eq!(account.shown(&person)["mine"], true);
        assert_eq!(account.shown(&agent)["mine"], false);
    }

    #[test]
    fn callers_are_people_agents_or_code() {
        assert_eq!(
            Who::of(&json!({"actor_id": "p1"})),
            Who::Person("p1".into())
        );
        assert_eq!(
            Who::of(&json!({"actor_id": "a1", "session_id": "s1"})),
            Who::Agent(Some("a1".into()))
        );
        assert_eq!(
            Who::of(&json!({"by": "trigger:schedule:* * * * *"})),
            Who::Code
        );
    }

    #[test]
    fn servers_default_to_the_imap_host_and_the_ports_of_their_security() {
        let account = account();
        let imap = account.imap("pw").unwrap();
        assert_eq!(
            (imap.server.port, imap.username.as_str()),
            (143, "ada@example.com")
        );
        let smtp = account.smtp("pw").unwrap();
        assert_eq!(
            (smtp.server.host.as_str(), smtp.server.port),
            ("mail.example.com", 2525)
        );
        assert_eq!(account.caldav("pw").url, "https://mail.example.com");
    }

    #[test]
    fn a_configuration_keeps_its_fields_apart_from_its_secret_and_refuses_what_is_missing() {
        let given = json!({"address": "ada@example.com", "imap_host": " mail.example.com ",
            "password": "pw", "imap_port": 993});
        let (config, secret) =
            configure(IMAP, given.as_object().unwrap(), &serde_json::Map::new()).unwrap();
        assert_eq!(config["imap_host"], "mail.example.com");
        assert_eq!(config["imap_port"], "993");
        assert!(!config.contains_key("password"));
        assert_eq!(secret.as_deref(), Some("pw"));
        // Changing it keeps what was not given, and the secret unless a new one is.
        let (changed, secret) =
            configure(IMAP, json!({"sender": "Ada"}).as_object().unwrap(), &config).unwrap();
        assert_eq!(changed["imap_host"], "mail.example.com");
        assert!(secret.is_none());
        assert!(
            configure(
                IMAP,
                json!({"imap_host": "x"}).as_object().unwrap(),
                &serde_json::Map::new()
            )
            .is_err()
        );
        assert!(configure("pop3", &serde_json::Map::new(), &serde_json::Map::new()).is_err());
        assert!(rights(&json!({"mail": "everything"}), &Rights::default()).is_err());
    }
}
