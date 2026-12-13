//! ZeroLux's Mail, a kernel module: email and calendars for people and agents, live, as their
//! servers keep them. Each **account** is a mail server's mailbox and calendars (IMAP, SMTP and
//! CalDAV: Stalwart, Fastmail, iCloud…) or a Google account's (Gmail and Google Calendar), as
//! many as wanted. Nothing is copied: Mail keeps only its accounts, their secrets in the
//! kernel's vault, and where it last saw each inbox, to tell of new mail.
//!
//! Its actions are the same for people, agents and the API. An account is its owner's, who
//! says who else uses it and what agents may do with it: read, write drafts or send mail; read
//! or change calendars. An agent can be told of each new message in an inbox.

mod accounts;
mod caldav;
mod discover;
mod google;
mod ical;
mod imap;
mod message;
mod net;
mod smtp;
#[cfg(test)]
mod testing;
mod thread;

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::Mutex,
};

use accounts::{Account, Doing, GOOGLE, IMAP, Who};
use google::Google;
use jiff::{Timestamp, tz::TimeZone};
use message::{Mailbox, Outgoing};
use zerolux_extension::{Caller, Context, Extension, Value, json, serde_json};

/// Where a service sends a person back from signing in, on the kernel's address.
const OAUTH_CALLBACK: &str = "/api/extensions/oauth/callback";

#[derive(Default)]
pub struct Mail {
    /// Changes to the accounts go one at a time.
    held: Mutex<()>,
    /// Connections to mailboxes, kept a little while.
    pool: imap::Pool,
    /// Where each account's CalDAV calendars are, once found.
    homes: Mutex<HashMap<String, String>>,
    /// The people each account writes with, as its messages show them: to suggest addresses.
    contacts: Mutex<HashMap<String, HashMap<String, Contact>>>,
    /// Messages waiting their delay before they go, by the name the view gave them: whether
    /// they were called back.
    queued: Mutex<HashMap<String, bool>>,
}

/// Someone an account writes with: their name, how often they show, and when last.
#[derive(Debug, Clone, Default)]
struct Contact {
    name: String,
    count: u32,
    last: i64,
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": properties, "required": required})
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|since| since.as_millis() as i64)
        .unwrap_or(0)
}

fn text(input: &Value, key: &str) -> String {
    input[key].as_str().unwrap_or_default().trim().to_owned()
}

/// Strings given as a list, or as one string.
fn strings(value: &Value) -> Vec<String> {
    match value {
        Value::String(one) => vec![one.clone()],
        Value::Array(many) => many
            .iter()
            .filter_map(|item| item.as_str().map(str::to_owned))
            .collect(),
        _ => Vec::new(),
    }
}

/// Ids given as a list, or one id.
fn ids(input: &Value) -> Result<Vec<String>, String> {
    let mut ids = strings(&input["ids"]);
    if ids.is_empty() {
        ids = strings(&input["id"]);
    }
    if ids.is_empty() {
        return Err("Say which messages, by `ids`".into());
    }
    Ok(ids)
}

fn clean_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Give the account a name".into());
    }
    Ok(name.to_owned())
}

/// Where Google sends the person back: the kernel's address as their device reached it, when
/// Google takes it.
fn return_to(origin: Option<&str>) -> Result<Option<String>, String> {
    let Some(origin) = origin.filter(|origin| !origin.is_empty()) else {
        return Ok(None);
    };
    let authority = origin
        .split_once("://")
        .map(|(_, rest)| rest.split('/').next().unwrap_or_default())
        .unwrap_or_default();
    let host = match authority.strip_prefix('[') {
        Some(inner) => inner.split(']').next().unwrap_or_default(),
        None => authority.split(':').next().unwrap_or_default(),
    };
    let local = matches!(host, "localhost" | "127.0.0.1" | "::1");
    if origin.starts_with("https://") || local {
        Ok(Some(origin.to_owned()))
    } else {
        Err("Google signs in only on the computer ZeroLux runs on, or over HTTPS".into())
    }
}

/// Gmail's label for a role, or the folder as given.
fn google_folder(folder: &str) -> String {
    match folder.to_ascii_lowercase().as_str() {
        "" | "inbox" => "INBOX".into(),
        "drafts" | "draft" => "DRAFT".into(),
        "sent" => "SENT".into(),
        "junk" | "spam" => "SPAM".into(),
        "trash" => "TRASH".into(),
        "flagged" | "starred" => "STARRED".into(),
        "important" => "IMPORTANT".into(),
        "all" => google::ALL.into(),
        "archive" => "archive".into(),
        _ => folder.to_owned(),
    }
}

const ROLES: [&str; 9] = [
    "inbox",
    "drafts",
    "sent",
    "archive",
    "junk",
    "trash",
    "flagged",
    "important",
    "all",
];

/// A mailbox's folder for a role, or the folder as given.
fn imap_folder(session: &mut imap::Session, folder: &str) -> Result<String, String> {
    let role = folder.to_ascii_lowercase();
    if role.is_empty() || role == "inbox" {
        return Ok("INBOX".into());
    }
    if role == "archive" {
        return imap::archive(session);
    }
    if ROLES.contains(&role.as_str()) {
        return imap::folder_with(session, &role)?
            .ok_or_else(|| format!("This mailbox has no {role} folder"));
    }
    Ok(folder.to_owned())
}

fn when_text(ms: i64) -> String {
    Timestamp::from_millisecond(ms)
        .map(|at| {
            at.to_zoned(ical::local_zone())
                .strftime("%a, %-d %b %Y at %H:%M")
                .to_string()
        })
        .unwrap_or_default()
}

fn who_wrote(message: &Value) -> String {
    let from = &message["from"];
    match (from["name"].as_str(), from["email"].as_str()) {
        (Some(name), Some(email)) if !name.is_empty() => format!("{name} <{email}>"),
        (_, Some(email)) => email.to_owned(),
        _ => "someone".into(),
    }
}

fn addresses_of(value: &Value) -> Vec<Mailbox> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            Some(Mailbox {
                name: m["name"].as_str().unwrap_or_default().to_owned(),
                email: m["email"].as_str()?.to_owned(),
            })
        })
        .collect()
}

fn add_unique(list: &mut Vec<Mailbox>, more: Vec<Mailbox>, own: &str) {
    for mailbox in more {
        if !mailbox.email.eq_ignore_ascii_case(own)
            && !list
                .iter()
                .any(|m| m.email.eq_ignore_ascii_case(&mailbox.email))
        {
            list.push(mailbox);
        }
    }
}

impl Mail {
    // Accounts.

    fn all(&self, cx: &Context) -> Result<BTreeMap<String, Account>, String> {
        let stored = cx.get_value("accounts")?;
        if stored.is_null() {
            return Ok(BTreeMap::new());
        }
        serde_json::from_value(stored).map_err(|error| error.to_string())
    }

    /// Changes the accounts, one change at a time, and says so.
    fn change<T>(
        &self,
        cx: &Context,
        change: impl FnOnce(&mut BTreeMap<String, Account>) -> Result<T, String>,
    ) -> Result<T, String> {
        let result = {
            let _held = self.held.lock().map_err(|_| "Mail is unavailable")?;
            let mut all = self.all(cx)?;
            let result = change(&mut all)?;
            cx.set_value("accounts", json!(all))?;
            result
        };
        cx.publish("changed", json!({}))?;
        Ok(result)
    }

    /// The accounts the caller may use, for mail or calendars, oldest first.
    fn usable(
        &self,
        cx: &Context,
        who: &Who,
        use_for: Option<&str>,
    ) -> Result<Vec<Account>, String> {
        let mut found: Vec<Account> = self
            .all(cx)?
            .into_values()
            .filter(|account| account.usable_by(who))
            .filter(|account| match use_for {
                Some("mail") => account.mail,
                Some("calendar") => account.calendar,
                _ => true,
            })
            .collect();
        found.sort_by_key(|account| account.created_at);
        Ok(found)
    }

    /// An account the caller may use: by id, by name or address when only one has it, or the
    /// only one there is for that use.
    fn account(
        &self,
        cx: &Context,
        who: &Who,
        named: &str,
        use_for: &str,
    ) -> Result<Account, String> {
        let usable = self.usable(cx, who, None)?;
        if named.is_empty() {
            let mut fit = usable.into_iter().filter(|account| match use_for {
                "mail" => account.mail,
                "calendar" => account.calendar,
                _ => true,
            });
            return match (fit.next(), fit.next()) {
                (Some(one), None) => Ok(one),
                (None, _) => Err("Add an account first".into()),
                _ => Err("Say which account, by `account`".into()),
            };
        }
        if let Some(found) = usable.iter().find(|account| account.id == named) {
            return Ok(found.clone());
        }
        let mut matching = usable.iter().filter(|account| {
            account.name.eq_ignore_ascii_case(named) || account.address.eq_ignore_ascii_case(named)
        });
        match (matching.next(), matching.next()) {
            (Some(one), None) => Ok(one.clone()),
            (Some(_), Some(_)) => Err(format!("More than one account is `{named}`")),
            _ => Err(format!("No account `{named}`")),
        }
    }

    /// Keeps what went wrong with an account last, or that it works again.
    fn noted(&self, cx: &Context, account: &Account, error: Option<&str>) {
        if account.error.as_deref() == error {
            return;
        }
        let error = error.map(str::to_owned);
        let _ = self.change(cx, |all| {
            if let Some(kept) = all.get_mut(&account.id) {
                kept.error = error;
            }
            Ok(())
        });
    }

    fn password(cx: &Context, account: &Account) -> Result<String, String> {
        cx.secret(&format!("password:{}", account.id))?
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| format!("{} has no password: give it in its settings", account.name))
    }

    fn google(cx: &Context, account: &Account) -> Result<Google, String> {
        if !account.signed_in {
            return Err(format!(
                "Sign in to Google in the settings of {}",
                account.name
            ));
        }
        let token = cx.oauth_token(&format!("token:{}", account.id))?;
        let token = token["access_token"]
            .as_str()
            .ok_or("Google gave no token: sign in again")?;
        Ok(Google::new(token.to_owned()))
    }

    /// Runs some work on an account's mailbox over IMAP.
    fn mailbox<T>(
        &self,
        cx: &Context,
        account: &Account,
        work: impl FnMut(&mut imap::Session) -> Result<T, String>,
    ) -> Result<T, String> {
        let login = account.imap(&Self::password(cx, account)?)?;
        self.pool.with(&account.id, &login, work)
    }

    /// An account's CalDAV server, and where its calendars are.
    fn calendar_home(
        &self,
        cx: &Context,
        account: &Account,
    ) -> Result<(caldav::Login, String), String> {
        let login = account.caldav(&Self::password(cx, account)?);
        let known = self
            .homes
            .lock()
            .ok()
            .and_then(|homes| homes.get(&account.id).cloned());
        let home = match known {
            Some(home) => home,
            None => {
                let home = caldav::home(&login)?;
                if let Ok(mut homes) = self.homes.lock() {
                    homes.insert(account.id.clone(), home.clone());
                }
                home
            }
        };
        Ok((login, home))
    }

    fn forget(&self, id: &str) {
        self.pool.forget(id);
        if let Ok(mut homes) = self.homes.lock() {
            homes.remove(id);
        }
    }

    /// Whether a mail server's account works for what it is used for: each thing that does
    /// not, and why.
    fn verify(account: &Account, password: &str) -> (Option<String>, Option<String>) {
        std::thread::scope(|scope| {
            let mail = scope.spawn(|| -> Result<(), String> {
                if !account.mail {
                    return Ok(());
                }
                imap::check(&account.imap(password)?).map_err(|error| format!("IMAP: {error}"))?;
                smtp::check(&account.smtp(password)?).map_err(|error| format!("SMTP: {error}"))
            });
            let calendar = scope.spawn(|| -> Result<(), String> {
                if !account.calendar {
                    return Ok(());
                }
                caldav::home(&account.caldav(password))
                    .map(drop)
                    .map_err(|error| format!("CalDAV: {error}"))
            });
            let ended = |handle: std::thread::ScopedJoinHandle<Result<(), String>>| {
                handle
                    .join()
                    .unwrap_or(Err("The check failed".into()))
                    .err()
            };
            (ended(mail), ended(calendar))
        })
    }

    /// Starts signing in to Google: the address the person opens.
    fn google_sign_in(cx: &Context, caller: &Caller, account: &Account) -> Result<Value, String> {
        let secret = cx
            .secret(&format!("client:{}", account.id))?
            .as_str()
            .map(str::to_owned);
        let started = cx.oauth_start(json!({
            "secret": format!("token:{}", account.id),
            "authorize_url": google::AUTHORIZE, "token_url": google::TOKEN,
            "client_id": account.config.get("client_id").and_then(Value::as_str).unwrap_or_default(),
            "client_secret": secret, "scopes": google::SCOPES,
            // A refresh token every time, so the account keeps working.
            "params": {"access_type": "offline", "prompt": "consent", "include_granted_scopes": "true"},
            "origin": return_to(caller["origin"].as_str())?,
        }))?;
        Ok(json!({"url": started["url"]}))
    }

    /// Who uses an account and how, from what was given over what it was.
    fn share(account: &mut Account, input: &Value) -> Result<(), String> {
        if let Some(mail) = input["mail"].as_bool() {
            account.mail = mail;
        }
        if let Some(calendar) = input["calendar"].as_bool() {
            account.calendar = calendar;
        }
        if let Some(everyone) = input["everyone"].as_bool() {
            account.everyone = everyone;
        }
        if input["members"].is_array() {
            account.members = strings(&input["members"]);
            account.members.retain(|member| *member != account.owner);
            account.members.dedup();
        }
        if input["agents"].is_object() {
            account.agents = accounts::rights(&input["agents"], &account.agents)?;
        }
        if input.get("notify").is_some() {
            account.notify = input["notify"]
                .as_str()
                .filter(|agent| !agent.is_empty())
                .map(str::to_owned);
        }
        // The agent told of new mail reads it.
        if let Some(agent) = &account.notify
            && !account.everyone
            && !account.members.contains(agent)
        {
            account.members.push(agent.clone());
        }
        Ok(())
    }

    fn add_account(
        &self,
        cx: &Context,
        caller: &Caller,
        owner: &str,
        input: &Value,
    ) -> Result<Value, String> {
        let kind = text(input, "kind");
        let empty = serde_json::Map::new();
        let given = input["config"].as_object().unwrap_or(&empty);
        let (config, secret) = accounts::configure(&kind, given, &empty)?;
        let secret = secret.ok_or(if kind == IMAP {
            "Give the password"
        } else {
            "Give the OAuth client secret"
        })?;
        let mut account = Account {
            id: uuid::Uuid::new_v4().to_string(),
            name: clean_name(&text(input, "name"))?,
            address: config["address"].as_str().unwrap_or_default().to_owned(),
            kind: kind.clone(),
            config,
            mail: true,
            calendar: true,
            everyone: false,
            members: Vec::new(),
            agents: accounts::Rights::default(),
            notify: None,
            owner: owner.to_owned(),
            signed_in: kind == IMAP,
            error: None,
            created_at: now_ms(),
        };
        Self::share(&mut account, input)?;
        if kind == IMAP {
            if let (mail, calendar) = Self::verify(&account, &secret)
                && let Some(error) = mail.or(calendar)
            {
                return Err(error);
            }
            cx.set_secret(&format!("password:{}", account.id), json!(secret))?;
        } else {
            cx.set_secret(&format!("client:{}", account.id), json!(secret))?;
        }
        let sign_in = if kind == GOOGLE {
            Some(Self::google_sign_in(cx, caller, &account)?)
        } else {
            None
        };
        let kept = account.clone();
        self.change(cx, |all| {
            all.insert(kept.id.clone(), kept);
            Ok(())
        })?;
        Ok(json!({"account": account.shown(&Who::Person(owner.to_owned())), "sign_in": sign_in}))
    }

    fn change_account(
        &self,
        cx: &Context,
        caller: &Caller,
        who: &Who,
        input: &Value,
    ) -> Result<Value, String> {
        let mut account = self.account(cx, who, &text(input, "id"), "")?;
        let mut sign_in = None;
        if !text(input, "name").is_empty() {
            account.name = clean_name(&text(input, "name"))?;
        }
        let (had_mail, had_calendar) = (account.mail, account.calendar);
        Self::share(&mut account, input)?;
        let before = account.config.clone();
        let mut secret = None;
        if let Some(given) = input["config"].as_object() {
            let (config, given_secret) =
                accounts::configure(&account.kind, given, &account.config)?;
            account.config = config;
            secret = given_secret;
        }
        if account.kind == IMAP {
            account.address = account.config["address"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            // The servers are checked again when how they are reached changed, or when a use
            // is turned on: not for a new name.
            let reached = accounts::CONNECTION
                .iter()
                .any(|key| before.get(*key) != account.config.get(*key));
            let turned_on = (account.mail && !had_mail) || (account.calendar && !had_calendar);
            if secret.is_some() || reached || turned_on {
                let password = match &secret {
                    Some(new) => new.clone(),
                    None => Self::password(cx, &account)?,
                };
                if let (mail, calendar) = Self::verify(&account, &password)
                    && let Some(error) = mail.or(calendar)
                {
                    return Err(error);
                }
                if let Some(new) = secret {
                    cx.set_secret(&format!("password:{}", account.id), json!(new))?;
                }
                account.error = None;
            }
        } else if secret.is_some() || before.get("client_id") != account.config.get("client_id") {
            if let Some(new) = secret {
                cx.set_secret(&format!("client:{}", account.id), json!(new))?;
            }
            account.signed_in = false;
            sign_in = Some(Self::google_sign_in(cx, caller, &account)?);
        }
        self.forget(&account.id);
        let kept = account.clone();
        self.change(cx, |all| {
            all.insert(kept.id.clone(), kept);
            Ok(())
        })?;
        Ok(json!({"account": account.shown(who), "sign_in": sign_in}))
    }

    fn remove_account(&self, cx: &Context, who: &Who, id: &str) -> Result<Value, String> {
        let account = self.account(cx, who, id, "")?;
        self.forget(&account.id);
        for secret in ["password", "client", "token"] {
            let _ = cx.set_secret(&format!("{secret}:{}", account.id), Value::Null);
        }
        let _ = cx.set_value(&format!("inbox:{}", account.id), Value::Null);
        self.change(cx, |all| {
            all.remove(&account.id);
            Ok(())
        })?;
        Ok(json!({"removed": account.id}))
    }

    fn check_account(&self, cx: &Context, account: &Account) -> Value {
        let (mail, calendar) = if account.kind == GOOGLE {
            match Self::google(cx, account) {
                Ok(google) => (
                    account.mail.then(|| google.profile().err()).flatten(),
                    account
                        .calendar
                        .then(|| google.calendars(&account.id).err())
                        .flatten(),
                ),
                Err(error) => (Some(error.clone()), Some(error)),
            }
        } else {
            match Self::password(cx, account) {
                Ok(password) => Self::verify(account, &password),
                Err(error) => (Some(error.clone()), Some(error)),
            }
        };
        self.noted(cx, account, mail.as_deref().or(calendar.as_deref()));
        json!({"mail": mail, "calendar": calendar})
    }

    // Mail.

    fn folders(&self, cx: &Context, account: &Account) -> Result<Value, String> {
        let found = if account.kind == GOOGLE {
            Self::google(cx, account).and_then(|google| google.folders())
        } else {
            self.mailbox(cx, account, imap::folders)
                .map(|folders| folders.iter().map(imap::Folder::json).collect())
        };
        self.noted(cx, account, found.as_ref().err().map(String::as_str));
        Ok(json!({"folders": found?}))
    }

    fn messages(&self, cx: &Context, account: &Account, input: &Value) -> Result<Value, String> {
        let (folder, query, cursor) = (
            text(input, "folder"),
            text(input, "query"),
            text(input, "cursor"),
        );
        let unread = input["unread"] == true;
        let limit = input["limit"]
            .as_u64()
            .map(|l| l as usize)
            .unwrap_or(imap::PAGE);
        if account.kind == GOOGLE {
            let label = google_folder(&folder);
            let label = if label == "archive" {
                google::ALL.to_owned()
            } else {
                label
            };
            return Self::google(cx, account)?.messages(
                &account.id,
                &label,
                &query,
                unread,
                &cursor,
                limit,
            );
        }
        let skip: usize = if cursor.is_empty() {
            0
        } else {
            cursor
                .parse()
                .map_err(|_| format!("No cursor `{cursor}`"))?
        };
        self.mailbox(cx, account, |session| {
            let folder = imap_folder(session, &folder)?;
            imap::messages(session, &account.id, &folder, &query, unread, skip, limit)
        })
    }

    /// A message's bytes and what its server knows of it: its folder, flags and thread.
    fn raw(&self, cx: &Context, account: &Account, id: &str) -> Result<(Vec<u8>, Value), String> {
        if account.kind == GOOGLE {
            let (bytes, mut known) = Self::google(cx, account)?.raw(id)?;
            known["folder"] = json!(google::place_of(&strings(&known["labels"])));
            return Ok((bytes, known));
        }
        let (bytes, mut known) = self.mailbox(cx, account, |session| imap::raw(session, id))?;
        known["folder"] = json!(imap::parse_id(id)?.2);
        Ok((bytes, known))
    }

    fn message(&self, cx: &Context, account: &Account, id: &str) -> Result<Value, String> {
        let (bytes, known) = self.raw(cx, account, id)?;
        let mut message = message::full(&bytes).ok_or("The message cannot be read")?;
        message["id"] = json!(id);
        message["account"] = json!(account.id);
        for (key, value) in known.as_object().into_iter().flatten() {
            if key != "labels" && key != "received" {
                message[key] = value.clone();
            }
        }
        // A message that says no date has the one its server received it at.
        if message["date"].as_i64().unwrap_or(0) == 0 {
            message["date"] = json!(known["received"].as_i64().unwrap_or(0));
        }
        Ok(json!({"message": message}))
    }

    /// A page of a folder's conversations, the latest first: its messages, with those the
    /// account sent answering them, joined. Paged, searched and filtered as `messages` is.
    fn threads(&self, cx: &Context, account: &Account, input: &Value) -> Result<Value, String> {
        let mut page = self.messages(cx, account, input)?;
        let listed: Vec<Value> = page["messages"]
            .take()
            .as_array()
            .cloned()
            .unwrap_or_default();
        let shown: BTreeSet<String> = listed
            .iter()
            .filter_map(|m| m["id"].as_str().map(str::to_owned))
            .collect();
        // The account's own answers, as far back as the newest hundred sent; none where it has
        // no Sent folder.
        let mut sent_input = json!({"folder": "sent", "limit": 100});
        if !text(input, "query").is_empty() {
            sent_input["query"] = json!(text(input, "query"));
        }
        let sent = self
            .messages(cx, account, &sent_input)
            .map(|mut sent| sent["messages"].take())
            .ok()
            .and_then(|sent| sent.as_array().cloned())
            .unwrap_or_default();
        let mut all: Vec<Value> = listed.into_iter().chain(sent).collect();
        self.decorate(cx, account, &mut all);
        page["threads"] = json!(thread::conversations(all, &account.address, &shown));
        Ok(page)
    }

    /// The whole conversation a message is in, wherever its messages are: the inbox, Sent, the
    /// archive, drafts, and its own folder.
    fn thread(&self, cx: &Context, account: &Account, id: &str) -> Result<Value, String> {
        let (bytes, known) = self.raw(cx, account, id)?;
        let mut found = if account.kind == GOOGLE {
            let thread = known["thread"].as_str().ok_or("Gmail gave no thread")?;
            Self::google(cx, account)?.thread(&account.id, thread)?
        } else {
            let read = message::full(&bytes).ok_or("The message cannot be read")?;
            let mut named: Vec<String> = Vec::new();
            for key in ["message_id", "in_reply_to"] {
                if let Some(one) = read[key].as_str() {
                    named.push(one.to_owned());
                }
            }
            named.extend(strings(&read["references"]));
            named.dedup();
            // Its root and what is nearest it find the rest, as each answer refers to its root,
            // in a search that stays within the 8,192 octets a client keeps its command lines to
            // (RFC 7162, section 4): three criteria for each Message-ID.
            if named.len() > 8 {
                let root = named[named.len() - 1].clone();
                named.truncate(7);
                named.push(root);
            }
            let subject = thread::subject_key(read["subject"].as_str().unwrap_or_default());
            let own_folder = known["folder"].as_str().unwrap_or("INBOX").to_owned();
            self.mailbox(cx, account, |session| {
                let mut folders = vec![own_folder.clone(), "INBOX".to_owned()];
                for role in ["sent", "archive", "drafts"] {
                    if let Some(folder) = imap::folder_with(session, role)? {
                        folders.push(folder);
                    }
                }
                let mut seen = BTreeSet::new();
                folders.retain(|folder| seen.insert(folder.clone()));
                imap::related(session, &account.id, &folders, &named, &subject)
            })?
        };
        self.decorate(cx, account, &mut found);
        let conversation =
            thread::around(found, &account.address, id).ok_or("The message is no longer there")?;
        Ok(json!({"thread": conversation}))
    }

    /// What a message to write is, from what was given: an answer or a forward takes from the
    /// message it answers or forwards.
    fn compose(
        &self,
        cx: &Context,
        account: &Account,
        input: &Value,
    ) -> Result<(Outgoing, Option<String>), String> {
        let own = account.address.clone();
        let mut outgoing = Outgoing {
            from: Some(Mailbox {
                name: account.sender(),
                email: own.clone(),
            }),
            to: message::parse_addresses(&strings(&input["to"]))?,
            cc: message::parse_addresses(&strings(&input["cc"]))?,
            bcc: message::parse_addresses(&strings(&input["bcc"]))?,
            subject: text(input, "subject"),
            text: input["text"].as_str().unwrap_or_default().to_owned(),
            ..Outgoing::default()
        };
        let mut thread = None;
        let answered = text(input, "reply_to");
        if !answered.is_empty() {
            let (bytes, known) = self.raw(cx, account, &answered)?;
            let original = message::full(&bytes).ok_or("The message answered cannot be read")?;
            thread = known["thread"].as_str().map(str::to_owned);
            if let Some(id) = original["message_id"].as_str() {
                outgoing.references = strings(&original["references"]);
                outgoing.references.push(id.to_owned());
                outgoing.in_reply_to = Some(id.to_owned());
            }
            if outgoing.to.is_empty() {
                let mut to = addresses_of(&original["reply_to"]);
                if to.is_empty() {
                    to = addresses_of(&json!([original["from"]]));
                }
                add_unique(&mut outgoing.to, to, "");
                if input["reply_all"] == true {
                    add_unique(&mut outgoing.to, addresses_of(&original["to"]), &own);
                    let cc = addresses_of(&original["cc"]);
                    add_unique(&mut outgoing.cc, cc, &own);
                }
            }
            if outgoing.subject.is_empty() {
                outgoing.subject =
                    message::prefixed("Re:", original["subject"].as_str().unwrap_or_default());
            }
        }
        let forwarded = text(input, "forward");
        if !forwarded.is_empty() {
            let (bytes, _) = self.raw(cx, account, &forwarded)?;
            let original = message::full(&bytes).ok_or("The message forwarded cannot be read")?;
            if outgoing.subject.is_empty() {
                outgoing.subject =
                    message::prefixed("Fwd:", original["subject"].as_str().unwrap_or_default());
            }
            let to: Vec<String> = addresses_of(&original["to"])
                .iter()
                .map(|m| m.email.clone())
                .collect();
            outgoing.text = format!(
                "{}\n\n---------- Forwarded message ----------\nFrom: {}\nDate: {}\nSubject: {}\nTo: {}\n\n{}",
                outgoing.text.trim_end(),
                who_wrote(&original),
                when_text(original["date"].as_i64().unwrap_or(0)),
                original["subject"].as_str().unwrap_or_default(),
                to.join(", "),
                original["text"].as_str().unwrap_or_default()
            );
            outgoing.files.extend(message::attachments(&bytes));
        }
        // A draft opened again goes with what it held besides its words: its files, and the
        // conversation it answers.
        let replaced = text(input, "draft");
        if !replaced.is_empty() {
            let (bytes, known) = self.raw(cx, account, &replaced)?;
            let kept = message::full(&bytes).ok_or("The draft cannot be read")?;
            if outgoing.in_reply_to.is_none() {
                outgoing.in_reply_to = kept["in_reply_to"].as_str().map(str::to_owned);
                outgoing.references = strings(&kept["references"]);
            }
            if thread.is_none() {
                thread = known["thread"].as_str().map(str::to_owned);
            }
            outgoing.files.extend(message::attachments(&bytes));
        }
        for upload in strings(&input["uploads"]) {
            outgoing.files.push(self.uploaded(cx, &upload)?);
        }
        // How much a message may carry is its server's to say, as Gmail's, set for each account
        // (https://support.google.com/mail/answer/6584): a refusal comes back in its words.
        for file in input["files"].as_array().into_iter().flatten() {
            outgoing.files.push(self.stored(cx, file)?);
        }
        Ok((outgoing, thread))
    }

    /// Keeps that an agent wrote or sent a message, by its Message-ID, so that people see it.
    fn note_agent(&self, cx: &Context, who: &Who, account: &Account, message_id: &str, did: &str) {
        let Who::Agent(Some(agent)) = who else {
            return;
        };
        let Ok(_held) = self.held.lock() else { return };
        let key = format!("agents:{}", account.id);
        let mut marks = cx
            .get_value(&key)
            .ok()
            .and_then(|kept| kept.as_object().cloned())
            .unwrap_or_default();
        marks.insert(
            message_id.to_owned(),
            json!({"by": agent, "did": did, "at": now_ms()}),
        );
        let _ = cx.set_value(&key, Value::Object(marks));
    }

    /// Messages as lists show them, with the agent that wrote or sent each and what was noted
    /// on each, and their people kept to suggest addresses.
    fn decorate(&self, cx: &Context, account: &Account, messages: &mut [Value]) {
        self.learn(account, messages);
        let map = |key: String| {
            cx.get_value(&key)
                .ok()
                .and_then(|kept| kept.as_object().cloned())
                .unwrap_or_default()
        };
        let marks = map(format!("agents:{}", account.id));
        let notes = map(format!("notes:{}", account.id));
        if marks.is_empty() && notes.is_empty() {
            return;
        }
        for message in messages {
            let key = note_key(message);
            if let Some(mark) = marks.get(&key) {
                message["agent"] = json!({"id": mark["by"], "did": mark["did"]});
            }
            if let Some(note) = notes.get(&key) {
                message["note"] = stored_note(note);
            }
        }
    }

    /// Keeps a note on something an account holds, in one of its maps of notes; none lets it go.
    fn keep_note(
        &self,
        cx: &Context,
        map: &str,
        key: &str,
        note: Option<Value>,
    ) -> Result<(), String> {
        let _held = self.held.lock().map_err(|_| "Mail is unavailable")?;
        let mut notes = cx.get_value(map)?.as_object().cloned().unwrap_or_default();
        match note {
            Some(note) => {
                notes.insert(key.to_owned(), note);
            }
            None => {
                notes.remove(key);
            }
        }
        cx.set_value(map, Value::Object(notes))
    }

    fn learn(&self, account: &Account, messages: &[Value]) {
        let own = account.address.to_lowercase();
        let Ok(mut all) = self.contacts.lock() else {
            return;
        };
        let known = all.entry(account.id.clone()).or_default();
        for message in messages {
            let date = message["date"].as_i64().unwrap_or(0);
            let people = std::iter::once(&message["from"])
                .chain(message["to"].as_array().into_iter().flatten())
                .chain(message["cc"].as_array().into_iter().flatten());
            for person in people {
                let Some(email) = person["email"].as_str().map(str::to_lowercase) else {
                    continue;
                };
                if email.is_empty() || email == own || !email.contains('@') {
                    continue;
                }
                let contact = known.entry(email).or_default();
                if let Some(name) = person["name"].as_str().filter(|name| !name.is_empty()) {
                    contact.name = name.to_owned();
                }
                contact.count += 1;
                contact.last = contact.last.max(date);
            }
        }
    }

    /// The people the caller's accounts write with whose name or address holds `query`, the
    /// most frequent first; an account not looked at yet is read from its Sent folder.
    fn contacts(
        &self,
        cx: &Context,
        who: &Who,
        query: &str,
        limit: usize,
    ) -> Result<Value, String> {
        let accounts = self.usable(cx, who, Some("mail"))?;
        for account in &accounts {
            let empty = self
                .contacts
                .lock()
                .map(|all| all.get(&account.id).is_none_or(HashMap::is_empty))
                .unwrap_or(false);
            if empty
                && let Ok(mut page) =
                    self.messages(cx, account, &json!({"folder": "sent", "limit": 100}))
            {
                self.learn(
                    account,
                    page["messages"].as_array_mut().map_or(&[][..], |m| m),
                );
            }
        }
        let query = query.trim().to_lowercase();
        let all = self.contacts.lock().map_err(|_| "Mail is unavailable")?;
        let mut found: HashMap<String, Contact> = HashMap::new();
        for account in &accounts {
            for (email, contact) in all.get(&account.id).into_iter().flatten() {
                if !query.is_empty()
                    && !email.contains(&query)
                    && !contact.name.to_lowercase().contains(&query)
                {
                    continue;
                }
                let merged = found.entry(email.clone()).or_default();
                if merged.name.is_empty() {
                    merged.name = contact.name.clone();
                }
                merged.count += contact.count;
                merged.last = merged.last.max(contact.last);
            }
        }
        let mut found: Vec<(String, Contact)> = found.into_iter().collect();
        found.sort_by(|a, b| b.1.count.cmp(&a.1.count).then(b.1.last.cmp(&a.1.last)));
        Ok(json!({"contacts": found
            .into_iter()
            .take(limit)
            .map(|(email, contact)| json!({"email": email, "name": contact.name}))
            .collect::<Vec<_>>()}))
    }

    fn uploads(cx: &Context) -> PathBuf {
        Path::new(&cx.folder()).join("uploads")
    }

    /// A file uploaded to go with a message.
    fn uploaded(&self, cx: &Context, id: &str) -> Result<message::File, String> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
            return Err(format!("No upload `{id}`"));
        }
        let folder = Self::uploads(cx).join(id);
        let entry = std::fs::read_dir(&folder)
            .ok()
            .and_then(|mut entries| entries.next())
            .and_then(Result::ok)
            .ok_or_else(|| format!("No upload `{id}`: upload it again"))?;
        // Its name as it was given, beside it; an upload kept by an earlier version is named
        // by its file.
        let name = std::fs::read_to_string(folder.with_extension("name"))
            .unwrap_or_else(|_| entry.file_name().to_string_lossy().into_owned());
        let bytes = std::fs::read(entry.path()).map_err(|error| error.to_string())?;
        let kind = std::fs::read_to_string(folder.with_extension("type"))
            .unwrap_or_else(|_| "application/octet-stream".into());
        Ok(message::File {
            name,
            content_type: kind,
            bytes,
        })
    }

    /// A file of Storage's, by its location and path.
    fn stored(&self, cx: &Context, file: &Value) -> Result<message::File, String> {
        let got = cx.run(
            "zerolux.storage",
            "download",
            json!({"location": file["location"], "path": file["path"]}),
        )?;
        let got = &got["$file"];
        let path = got["path"].as_str().ok_or("Storage gave no file")?;
        let bytes = std::fs::read(path).map_err(|error| error.to_string());
        if got["temporary"] == true {
            let _ = std::fs::remove_file(path);
        }
        Ok(message::File {
            name: got["name"].as_str().unwrap_or("file").to_owned(),
            content_type: got["content_type"]
                .as_str()
                .unwrap_or("application/octet-stream")
                .to_owned(),
            bytes: bytes?,
        })
    }

    fn upload(&self, cx: &Context, input: &Value) -> Result<Value, String> {
        let file = &input["file"];
        let from = file["path"]
            .as_str()
            .ok_or("Send the file with the action")?;
        let size = std::fs::metadata(from)
            .map_err(|error| error.to_string())?
            .len();
        let name = [
            text(input, "name"),
            file["name"].as_str().unwrap_or_default().to_owned(),
        ]
        .into_iter()
        .find(|name| !name.is_empty())
        .unwrap_or_else(|| "file".into())
        .replace(['/', '\\', '\0'], "_");
        let root = Self::uploads(cx);
        // What was uploaded a day ago and never sent goes.
        for entry in std::fs::read_dir(&root).into_iter().flatten().flatten() {
            let old = entry
                .metadata()
                .and_then(|meta| meta.modified())
                .is_ok_and(|at| at.elapsed().unwrap_or_default().as_secs() > 86_400);
            if old {
                let _ = std::fs::remove_dir_all(entry.path());
                let _ = std::fs::remove_file(entry.path());
            }
        }
        let id = uuid::Uuid::new_v4().to_string();
        let folder = root.join(&id);
        std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
        // Its bytes under a name any file system takes; its own name, however long, beside it.
        let to = folder.join("file");
        if std::fs::rename(from, &to).is_err() {
            std::fs::copy(from, &to).map_err(|error| error.to_string())?;
        }
        let kind = file["content_type"]
            .as_str()
            .unwrap_or("application/octet-stream")
            .to_owned();
        std::fs::write(folder.with_extension("name"), &name).map_err(|error| error.to_string())?;
        std::fs::write(folder.with_extension("type"), &kind).map_err(|error| error.to_string())?;
        Ok(json!({"upload": {"id": id, "name": name, "size": size, "content_type": kind}}))
    }

    fn drop_uploads(cx: &Context, input: &Value) {
        for upload in strings(&input["uploads"]) {
            if !upload.is_empty() && upload.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
                let folder = Self::uploads(cx).join(&upload);
                let _ = std::fs::remove_file(folder.with_extension("name"));
                let _ = std::fs::remove_file(folder.with_extension("type"));
                let _ = std::fs::remove_dir_all(folder);
            }
        }
    }

    fn send(
        &self,
        cx: &Context,
        who: &Who,
        account: &Account,
        input: &Value,
    ) -> Result<Value, String> {
        account.allows(who, Doing::Send)?;
        let (outgoing, thread) = self.compose(cx, account, input)?;
        let recipients = outgoing.recipients();
        if recipients.is_empty() {
            return Err("Say whom the message goes to".into());
        }
        // A person's message may wait a few seconds, in which it can be called back.
        let delay = input["delay"].as_u64().unwrap_or(0).min(30);
        if delay > 0 && matches!(who, Who::Person(_)) {
            let queue = match text(input, "queue") {
                queue if queue.is_empty() => uuid::Uuid::new_v4().to_string(),
                queue => queue,
            };
            self.queued
                .lock()
                .map_err(|_| "Mail is unavailable")?
                .insert(queue.clone(), false);
            let until = std::time::Instant::now() + std::time::Duration::from_secs(delay);
            let called_back = loop {
                let called_back = self
                    .queued
                    .lock()
                    .map(|queued| queued.get(&queue).copied().unwrap_or(true))
                    .unwrap_or(true);
                if called_back || std::time::Instant::now() >= until {
                    break called_back;
                }
                std::thread::sleep(std::time::Duration::from_millis(200));
            };
            if let Ok(mut queued) = self.queued.lock() {
                queued.remove(&queue);
            }
            if called_back {
                return Ok(json!({"cancelled": true}));
            }
        }
        let id = message::new_message_id(&account.address);
        let draft = text(input, "draft");
        if account.kind == GOOGLE {
            let google = Self::google(cx, account)?;
            // Gmail reads Bcc from the message and leaves it out of what goes.
            google.send(&outgoing.write(true, &id)?, thread.as_deref())?;
            if !draft.is_empty() {
                let _ = google.drop_draft(&draft);
            }
        } else {
            let password = Self::password(cx, account)?;
            smtp::send(
                &account.smtp(&password)?,
                &account.address,
                &recipients,
                &outgoing.write(false, &id)?,
            )?;
            // Sent: a copy for the sender, and the draft it was goes.
            let kept = outgoing.write(true, &id)?;
            let _ = self.mailbox(cx, account, |session| {
                if let Some(sent) = imap::folder_with(session, "sent")? {
                    imap::append(session, &sent, &kept, false)?;
                }
                if !draft.is_empty() {
                    imap::discard(session, &draft)?;
                }
                Ok(())
            });
        }
        Self::drop_uploads(cx, input);
        self.note_agent(cx, who, account, &id, "sent");
        cx.publish("changed", json!({"account": account.id}))?;
        Ok(json!({"sent": true, "message_id": id}))
    }

    fn save_draft(
        &self,
        cx: &Context,
        who: &Who,
        account: &Account,
        input: &Value,
    ) -> Result<Value, String> {
        account.allows(who, Doing::Change)?;
        let (outgoing, thread) = self.compose(cx, account, input)?;
        let id = message::new_message_id(&account.address);
        let bytes = outgoing.write(true, &id)?;
        let replaces = text(input, "draft");
        let saved = if account.kind == GOOGLE {
            Self::google(cx, account)?.save_draft(
                &bytes,
                thread.as_deref(),
                Some(replaces.as_str()).filter(|r| !r.is_empty()),
            )?
        } else {
            self.mailbox(cx, account, |session| {
                let drafts = imap::folder_with(session, "drafts")?
                    .ok_or("This mailbox has no drafts folder")?;
                let kept = imap::append(session, &drafts, &bytes, true)?;
                if !replaces.is_empty() {
                    imap::discard(session, &replaces)?;
                }
                match kept {
                    Some(kept) => Ok(kept),
                    None => Ok(imap::find(session, &drafts, &id)?.unwrap_or_default()),
                }
            })?
        };
        self.note_agent(cx, who, account, &id, "drafted");
        cx.publish("changed", json!({"account": account.id}))?;
        Ok(json!({"draft": saved}))
    }

    fn attachment(
        &self,
        cx: &Context,
        account: &Account,
        input: &Value,
    ) -> Result<(message::File, PathBuf), String> {
        let index = input["index"]
            .as_u64()
            .ok_or("Say which attachment, by `index`")? as usize;
        let (bytes, _) = self.raw(cx, account, &text(input, "id"))?;
        let file = message::attachment(&bytes, index)?;
        let out = Path::new(&cx.folder()).join(format!(".out-{}", uuid::Uuid::new_v4().simple()));
        std::fs::write(&out, &file.bytes).map_err(|error| error.to_string())?;
        Ok((file, out))
    }

    fn unread(&self, cx: &Context, who: &Who) -> Result<Value, String> {
        let accounts = self.usable(cx, who, Some("mail"))?;
        let count: u64 = std::thread::scope(|scope| {
            let counting: Vec<_> = accounts
                .iter()
                .map(|account| {
                    scope.spawn(move || -> Result<u64, String> {
                        if account.kind == GOOGLE {
                            Self::google(cx, account)?.unread()
                        } else {
                            self.mailbox(cx, account, |session| {
                                imap::inbox_state(session).map(|state| state.2 as u64)
                            })
                        }
                    })
                })
                .collect();
            counting
                .into_iter()
                .filter_map(|counted| counted.join().ok().and_then(Result::ok))
                .sum()
        });
        Ok(json!({"count": count}))
    }

    /// What came to an inbox since it was last seen; nothing the first time.
    fn arrived(&self, cx: &Context, account: &Account) -> Result<Vec<Value>, String> {
        let key = format!("inbox:{}", account.id);
        let seen = cx.get_value(&key)?;
        if account.kind == GOOGLE {
            let google = Self::google(cx, account)?;
            let since = seen["history"].as_str().unwrap_or_default().to_owned();
            if !since.is_empty()
                && let Some((found, now)) = google.arrived(&account.id, &since)?
            {
                cx.set_value(&key, json!({"history": now}))?;
                return Ok(found);
            }
            let (_, now) = google.profile()?;
            cx.set_value(&key, json!({"history": now}))?;
            return Ok(Vec::new());
        }
        self.mailbox(cx, account, |session| {
            let (validity, next, _) = imap::inbox_state(session)?;
            let was = (seen["validity"].as_u64(), seen["next"].as_u64());
            let found = match was {
                (Some(v), Some(n)) if v == validity as u64 && (next as u64) > n => {
                    imap::arrived(session, &account.id, n as u32)?
                }
                _ => Vec::new(),
            };
            if was != (Some(validity as u64), Some(next as u64)) {
                cx.set_value(&key, json!({"validity": validity, "next": next}))?;
            }
            Ok(found)
        })
    }

    /// Looks at every inbox for new mail: each new message is published, and told to the
    /// agent the account names.
    fn sync(&self, cx: &Context, who: &Who) -> Result<Value, String> {
        let accounts = self.usable(cx, who, Some("mail"))?;
        let mut told = 0;
        for account in accounts.iter().filter(|a| a.signed_in) {
            let found = self.arrived(cx, account);
            self.noted(cx, account, found.as_ref().err().map(String::as_str));
            for summary in found.unwrap_or_default() {
                told += 1;
                let _ = cx.publish(
                    "received",
                    json!({"account": account.id, "message": summary}),
                );
                if let Some(agent) = &account.notify {
                    let said = format!(
                        "New email for {} ({}) from {}: “{}”. Read it with Mail's `message` action, \
input {{\"account\": \"{}\", \"id\": \"{}\"}}.",
                        account.name,
                        account.address,
                        who_wrote(&summary),
                        summary["subject"].as_str().unwrap_or_default(),
                        account.id,
                        summary["id"].as_str().unwrap_or_default()
                    );
                    if let Err(error) = cx.tell_agent(agent, &said) {
                        cx.log(&format!("{} was not told of new mail: {error}", agent));
                    }
                }
            }
        }
        if told > 0 {
            cx.publish("changed", json!({}))?;
        }
        Ok(json!({"new": told}))
    }

    // Calendars.

    fn calendars_of(&self, cx: &Context, account: &Account) -> Result<Vec<Value>, String> {
        if account.kind == GOOGLE {
            return Self::google(cx, account)?.calendars(&account.id);
        }
        let (login, home) = self.calendar_home(cx, account)?;
        caldav::calendars(&login, &home, &account.id).inspect_err(|_| {
            // The home may have moved: found again next time.
            if let Ok(mut homes) = self.homes.lock() {
                homes.remove(&account.id);
            }
        })
    }

    /// Each account's, read side by side: what it gave, or why it could not.
    fn each<T: Send>(
        accounts: &[Account],
        work: impl Fn(&Account) -> Result<T, String> + Sync,
    ) -> Vec<(String, Result<T, String>)> {
        std::thread::scope(|scope| {
            let work = &work;
            let running: Vec<_> = accounts
                .iter()
                .map(|account| (account.id.clone(), scope.spawn(move || work(account))))
                .collect();
            running
                .into_iter()
                .map(|(id, handle)| (id, handle.join().unwrap_or(Err("The read failed".into()))))
                .collect()
        })
    }

    fn calendar_accounts(
        &self,
        cx: &Context,
        who: &Who,
        input: &Value,
    ) -> Result<Vec<Account>, String> {
        let named = text(input, "account");
        if named.is_empty() {
            self.usable(cx, who, Some("calendar"))
        } else {
            Ok(vec![self.account(cx, who, &named, "calendar")?])
        }
    }

    fn calendars(&self, cx: &Context, who: &Who, input: &Value) -> Result<Value, String> {
        let accounts = self.calendar_accounts(cx, who, input)?;
        let (mut calendars, mut errors) = (Vec::new(), Vec::new());
        for (account, read) in Self::each(&accounts, |account| self.calendars_of(cx, account)) {
            match read {
                Ok(found) => calendars.extend(found),
                Err(error) => errors.push(json!({"account": account, "error": error})),
            }
        }
        Ok(json!({"calendars": calendars, "errors": errors}))
    }

    fn events(&self, cx: &Context, who: &Who, input: &Value) -> Result<Value, String> {
        let zone = zone_of(input);
        let from = match text(input, "from") {
            from if from.is_empty() => jiff::Zoned::now()
                .with_time_zone(zone.clone())
                .start_of_day()
                .map_err(|error| error.to_string())?
                .timestamp(),
            from => ical::read_when(&from, false, &zone)?.instant(&zone),
        };
        let to = match text(input, "to") {
            to if to.is_empty() => from
                .checked_add(jiff::SignedDuration::from_hours(24 * 7))
                .map_err(|error| error.to_string())?,
            to => ical::read_when(&to, false, &zone)?.instant(&zone),
        };
        if to <= from {
            return Err("`to` comes after `from`".into());
        }
        let accounts = self.calendar_accounts(cx, who, input)?;
        let (wanted, words) = (text(input, "calendar"), text(input, "query").to_lowercase());
        let mut events = Vec::new();
        let mut errors = Vec::new();
        let read = Self::each(&accounts, |account| -> Result<Vec<Value>, String> {
            let calendars: Vec<String> = if wanted.is_empty() {
                self.calendars_of(cx, account)?
                    .iter()
                    .filter_map(|c| c["id"].as_str().map(str::to_owned))
                    .collect()
            } else {
                vec![wanted.clone()]
            };
            let mut found = Vec::new();
            if account.kind == GOOGLE {
                let google = Self::google(cx, account)?;
                for calendar in calendars {
                    found.extend(google.events(&account.id, &calendar, from, to, &words)?);
                }
            } else {
                let (login, home) = self.calendar_home(cx, account)?;
                for calendar in calendars {
                    caldav::within(&login, &home, &calendar)?;
                    found.extend(caldav::events(&login, &calendar, &account.id, from, to)?);
                }
            }
            // The account's own answer to each invitation, and whether it organises it.
            let own = account.address.to_lowercase();
            for event in &mut found {
                let answer = event["attendees"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|person| {
                        person["email"].as_str().map(str::to_lowercase).as_deref()
                            == Some(own.as_str())
                    })
                    .map(|person| person["status"].clone());
                let organizer = event["organizer"]["email"].as_str().map(str::to_lowercase);
                event["answer"] = answer.unwrap_or(Value::Null);
                event["mine"] = json!(organizer.is_none_or(|organizer| organizer == own));
            }
            let notes = cx
                .get_value(&format!("event-notes:{}", account.id))
                .ok()
                .and_then(|kept| kept.as_object().cloned())
                .unwrap_or_default();
            for event in &mut found {
                if let Some(note) = event["id"].as_str().and_then(|id| notes.get(id)) {
                    event["note"] = stored_note(note);
                }
            }
            Ok(found)
        });
        for (account, read) in read {
            match read {
                Ok(found) => events.extend(found),
                Err(error) => errors.push(json!({"account": account, "error": error})),
            }
        }
        if !words.is_empty() {
            events.retain(|event| {
                ["title", "description", "location"].iter().any(|key| {
                    event[key]
                        .as_str()
                        .unwrap_or_default()
                        .to_lowercase()
                        .contains(&words)
                })
            });
        }
        events.sort_by_key(|event| {
            ical::read_when(event["start"].as_str().unwrap_or_default(), false, &zone)
                .map(|when| when.instant(&zone))
                .unwrap_or(Timestamp::UNIX_EPOCH)
        });
        Ok(json!({"events": events, "errors": errors}))
    }

    /// The calendar an event goes to: the one named, or the account's first it can write.
    fn calendar_for(&self, cx: &Context, account: &Account, named: &str) -> Result<String, String> {
        if !named.is_empty() {
            return Ok(named.to_owned());
        }
        let calendars = self.calendars_of(cx, account)?;
        calendars
            .iter()
            .filter(|c| c["writable"] == true)
            .max_by_key(|c| c["primary"] == true)
            .and_then(|c| c["id"].as_str().map(str::to_owned))
            .ok_or_else(|| format!("{} has no calendar to write in", account.name))
    }

    fn write_event(
        &self,
        cx: &Context,
        who: &Who,
        account: &Account,
        input: &Value,
        action: &str,
    ) -> Result<Value, String> {
        account.allows(who, Doing::WriteEvents)?;
        let zone = zone_of(input);
        let mut changes = event_changes(input, &zone, action == "create_event")?;
        if changes.attendees.as_ref().is_some_and(|a| !a.is_empty()) {
            changes.organizer = Some((account.sender(), account.address.clone()));
        }
        let calendar = self.calendar_for(cx, account, &text(input, "calendar"))?;
        let id = text(input, "id");
        let event = if account.kind == GOOGLE {
            let google = Self::google(cx, account)?;
            match action {
                "create_event" => google.create_event(&account.id, &calendar, &changes)?,
                "update_event" => google.update_event(&account.id, &calendar, &id, &changes)?,
                _ => {
                    google.delete_event(&calendar, &id)?;
                    Value::Null
                }
            }
        } else {
            let (login, home) = self.calendar_home(cx, account)?;
            caldav::within(&login, &home, &calendar)?;
            if action != "create_event" {
                caldav::within(&login, &home, &id)?;
            }
            match action {
                "create_event" => {
                    let url = caldav::create(&login, &calendar, &changes)?;
                    caldav::read(&login, &url, &account.id, &calendar)?
                }
                "update_event" => {
                    let url = caldav::update(&login, &id, &changes)?;
                    caldav::read(&login, &url, &account.id, &calendar)?
                }
                _ => {
                    caldav::delete(&login, &id)?;
                    Value::Null
                }
            }
        };
        cx.publish("changed", json!({"account": account.id}))?;
        Ok(if event.is_null() {
            json!({})
        } else {
            json!({"event": event})
        })
    }
}

/// How notes and marks know a message: its Message-ID, else its id.
fn note_key(message: &Value) -> String {
    message["message_id"]
        .as_str()
        .map(|id| id.trim_matches(['<', '>']).to_owned())
        .filter(|id| !id.is_empty())
        .unwrap_or_else(|| text(message, "id"))
}

/// Reads the fields shared by message and event notes, including notes written by older versions.
fn stored_note(note: &Value) -> Value {
    json!({"summary": note["summary"], "chips": note["chips"], "by": note["by"], "at": note["at"]})
}

/// A note as given to `annotate`, with its summary and chips checked.
fn note_of(input: &Value, by: Option<&str>) -> Result<Value, String> {
    const TONES: [&str; 7] = [
        "agent",
        "human",
        "attention",
        "warning",
        "success",
        "accent",
        "muted",
    ];
    let summary = input["summary"]
        .as_str()
        .map(str::trim)
        .filter(|summary| !summary.is_empty());
    let mut chips = Vec::new();
    for chip in input["chips"].as_array().into_iter().flatten() {
        let words = chip["text"]
            .as_str()
            .or(chip.as_str())
            .unwrap_or_default()
            .trim();
        if words.is_empty() {
            continue;
        }
        let tone = chip["tone"].as_str().unwrap_or("muted");
        if !TONES.contains(&tone) {
            return Err(format!(
                "A chip's tone is one of {}, not `{tone}`",
                TONES.join(", ")
            ));
        }
        chips.push(json!({"text": words, "tone": tone}));
    }
    Ok(json!({"summary": summary, "chips": chips, "by": by, "at": now_ms()}))
}

/// The zone of the times given without an offset: the one named, or the kernel's.
fn zone_of(input: &Value) -> TimeZone {
    input["time_zone"]
        .as_str()
        .and_then(ical::zone_named)
        .unwrap_or_else(ical::local_zone)
}

/// What an event is given; a new one needs its title and start, and lasts an hour or a day
/// unless it says when it ends.
fn event_changes(input: &Value, zone: &TimeZone, new: bool) -> Result<ical::Changes, String> {
    let all_day = input["all_day"] == true;
    let when = |key: &str| -> Result<Option<ical::When>, String> {
        match text(input, key) {
            given if given.is_empty() => Ok(None),
            given => ical::read_when(&given, all_day, zone).map(Some),
        }
    };
    let optional = |key: &str| input[key].as_str().map(|v| v.trim().to_owned());
    let mut changes = ical::Changes {
        title: optional("title"),
        start: when("start")?,
        end: when("end")?,
        location: optional("location"),
        description: input["description"].as_str().map(str::to_owned),
        ..ical::Changes::default()
    };
    if input.get("attendees").is_some_and(|a| !a.is_null()) {
        let found = message::parse_addresses(&strings(&input["attendees"]))?;
        changes.attendees = Some(found.into_iter().map(|m| m.email).collect());
    }
    if new {
        if changes.title.as_deref().is_none_or(str::is_empty) {
            return Err("Give the event a title".into());
        }
        let start = changes.start.clone().ok_or("Say when the event starts")?;
        if changes.end.is_none() {
            changes.end = Some(match &start {
                ical::When::Day(day) => ical::When::Day(day.tomorrow().map_err(|e| e.to_string())?),
                ical::When::At(at) => ical::When::At(
                    at.checked_add(jiff::Span::new().hours(1))
                        .map_err(|e| e.to_string())?,
                ),
            });
        }
    }
    if let (Some(start), Some(end)) = (&changes.start, &changes.end)
        && end.instant(zone) <= start.instant(zone)
    {
        return Err("An event ends after it starts".into());
    }
    Ok(changes)
}

impl Extension for Mail {
    fn initialize(&self, _cx: &Context) -> Result<Value, String> {
        let string = json!({"type": "string"});
        let boolean = json!({"type": "boolean"});
        let list = json!({"type": "array", "items": {"type": "string"}});
        let addresses = json!({"description": "Addresses, `Name <a@b.c>` or `a@b.c`: a list, or one string with commas",
            "anyOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}}]});
        let account = json!({"type": "string",
            "description": "The account's id, name or address; may be left out when there is only one"});
        let sharing = json!({"name": string, "config": {"type": "object"},
            "mail": boolean, "calendar": boolean, "everyone": boolean, "members": list,
            "agents": {"type": "object", "properties": {
                "mail": {"enum": ["read", "draft", "send"]}, "calendar": {"enum": ["read", "write"]}}},
            "notify": {"type": ["string", "null"]}});
        let mut adding = sharing.clone();
        adding["kind"] = json!({"enum": [IMAP, GOOGLE]});
        let mut changing = sharing;
        changing["id"] = string.clone();
        let compose = json!({"account": account, "to": addresses, "cc": addresses, "bcc": addresses,
            "subject": string, "text": {"type": "string", "description": "The message, as plain text"},
            "reply_to": {"type": "string", "description": "The id of the message answered: its sender, subject and thread are taken when not given"},
            "reply_all": {"type": "boolean", "description": "With `reply_to`: its other recipients too"},
            "forward": {"type": "string", "description": "The id of a message forwarded, with its text and attachments"},
            "uploads": {"type": "array", "items": string, "description": "Files uploaded with `upload`, by id"},
            "files": {"type": "array", "description": "Files in Storage, `{location, path}`",
                "items": {"type": "object", "properties": {"location": string, "path": string}}},
            "draft": {"type": "string", "description": "The id of the draft this replaces, which goes"},
            "delay": {"type": "integer", "description": "Seconds to wait before it goes (a person's, up to 30), in which `cancel_send` calls it back"},
            "queue": {"type": "string", "description": "The name `cancel_send` calls it back by"}});
        let event = json!({"account": account, "calendar": string,
            "title": string, "start": {"type": "string", "description": "`2026-11-03T10:00:00+01:00`, or a day for an all-day event"},
            "end": {"type": "string", "description": "As `start`; an hour or a day after it when left out"},
            "all_day": boolean, "location": string, "description": string,
            "attendees": {"type": "array", "items": string, "description": "Email addresses invited"},
            "time_zone": {"type": "string", "description": "An IANA zone for times without an offset; the kernel's by default"}});
        let mut changed_event = event.clone();
        changed_event["id"] = string.clone();
        let ids = json!({"type": "array", "items": string});
        let chips = json!({"type": "array", "description": "Each `text`, and a `tone` among agent, human, attention, warning, success, accent, muted",
            "items": {"anyOf": [string, {"type": "object", "properties": {"text": string, "tone": string}}]}});
        Ok(json!({
            "actions": [
                {"name": "kinds", "title": "Kinds of accounts",
                    "description": "What accounts can be, a mail server or Google, with the fields each asks for"},
                {"name": "discover", "title": "Find servers",
                    "description": "Where an address's mail and calendar servers are: a known provider's (`provider` names one: icloud, fastmail, gmail, yahoo), those its domain publishes for mail clients, or the usual names. Google's addresses are best added as Google accounts",
                    "seconds": 60,
                    "input": object(json!({"address": string, "provider": string}), &["address"])},
                {"name": "accounts", "title": "Accounts",
                    "description": "The email and calendar accounts the caller may use, with what agents may do with each"},
                {"name": "add_account", "title": "Add account",
                    "description": "Adds an account with its configuration, checked first; Google asks the person to sign in at the address given",
                    "effects": "write", "seconds": 120,
                    "input": object(adding, &["name", "kind", "config"])},
                {"name": "change_account", "title": "Change account",
                    "description": "Renames an account, changes its configuration, or who uses it and how; only its owner does",
                    "effects": "write", "seconds": 120, "input": object(changing, &["id"])},
                {"name": "sign_in", "title": "Sign in again",
                    "description": "The address where the account's owner signs in to Google again",
                    "effects": "write", "input": object(json!({"id": string}), &["id"])},
                {"name": "check_account", "title": "Check account",
                    "description": "Whether an account's mail and calendars can be reached, and what is wrong if not",
                    "seconds": 120, "input": object(json!({"id": string}), &["id"])},
                {"name": "remove_account", "title": "Remove account",
                    "description": "Removes an account from ZeroLux, with its secrets; nothing changes on its server. Only its owner does",
                    "effects": "destructive", "input": object(json!({"id": string}), &["id"])},
                {"name": "folders", "title": "Folders",
                    "description": "An account's folders (Gmail's labels), each with its role (inbox, drafts, sent, archive, junk, trash…) and how many messages are unread",
                    "seconds": 120, "input": object(json!({"account": account}), &[])},
                {"name": "messages", "title": "Messages",
                    "description": "A page of a folder's messages, the newest first: the inbox unless a folder (its id or a role such as `sent`) is given; `query` searches them, `unread` keeps those unread; `next` is the `cursor` of the next page",
                    "seconds": 120,
                    "input": object(json!({"account": account, "folder": string, "query": string,
                        "unread": boolean, "cursor": string, "limit": {"type": "integer"}}), &[])},
                {"name": "threads", "title": "Conversations",
                    "description": "A page of a folder's conversations, the latest first, as `messages` pages it: each with its messages oldest first (the account's sent answers among them), its latest message, who wrote in it, how many there are, and whether its latest is unread",
                    "seconds": 180,
                    "input": object(json!({"account": account, "folder": string, "query": string,
                        "unread": boolean, "cursor": string, "limit": {"type": "integer"}}), &[])},
                {"name": "thread", "title": "Read a conversation",
                    "description": "The whole conversation a message is in, from the inbox, Sent, the archive and drafts: its messages oldest first, as lists show them; read each with `message`",
                    "seconds": 180, "input": object(json!({"account": account, "id": string}), &["id"])},
                {"name": "message", "title": "Read a message",
                    "description": "A message whole: its people, date, text (HTML read as text), its own HTML and attachments, with the notes kept on it. Reading it marks nothing read; `images` carries its remote images in its HTML",
                    "seconds": 180, "input": object(json!({"account": account, "id": string, "images": boolean}), &["id"])},
                {"name": "mark", "title": "Mark messages",
                    "description": "Marks messages read or unread, flagged or not",
                    "effects": "write", "seconds": 120,
                    "input": object(json!({"account": account, "ids": ids, "read": boolean, "flagged": boolean}), &["ids"])},
                {"name": "move", "title": "Move messages",
                    "description": "Moves messages to a folder, by its id or role: `archive` takes them out of the inbox. `moved` gives each id its new one where the server says it, and `folder` where they went: moving those back undoes it",
                    "effects": "write", "seconds": 300,
                    "input": object(json!({"account": account, "ids": ids, "folder": string,
                        "from": {"type": "string", "description": "The folder they are in, for Gmail's labels"}}), &["ids", "folder"])},
                {"name": "delete", "title": "Delete messages",
                    "description": "Moves messages to the trash, or deletes them for good when they are in it. As `move`, `moved` and `folder` say what went to the trash",
                    "effects": "destructive", "seconds": 300,
                    "input": object(json!({"account": account, "ids": ids}), &["ids"])},
                {"name": "send", "title": "Send a message",
                    "description": "Sends a message, a reply (`reply_to`) or a forward (`forward`), with files; a copy is kept in Sent",
                    "effects": "write", "seconds": 300, "input": object(compose.clone(), &["text"])},
                {"name": "save_draft", "title": "Save a draft",
                    "description": "Keeps a message as a draft for a person to read and send; it may replace an earlier draft",
                    "effects": "write", "seconds": 300, "input": object(compose, &[])},
                {"name": "upload", "title": "Upload a file",
                    "description": "Keeps the file sent with it to go with a message: its upload id",
                    "effects": "write", "seconds": 600,
                    "input": object(json!({"file": {"type": "object"}, "name": string}), &["file"])},
                {"name": "attachment", "title": "Download an attachment",
                    "description": "One of a message's attachments, by its index", "seconds": 300,
                    "input": object(json!({"account": account, "id": string, "index": {"type": "integer"}}), &["id", "index"])},
                {"name": "save_attachment", "title": "Save an attachment to Files",
                    "description": "Keeps one of a message's attachments in Storage: in a location's folder, or where chat attachments go",
                    "effects": "write", "seconds": 600,
                    "input": object(json!({"account": account, "id": string, "index": {"type": "integer"},
                        "location": string, "path": {"type": "string", "description": "The folder in the location"}}), &["id", "index"])},
                {"name": "annotate", "title": "Note on a message",
                    "description": "Keeps a note on a message in ZeroLux, for people and agents to see beside it: a summary and chips (`text` and `tone`: agent, human, attention, warning, success, accent, muted); `clear` removes it. Nothing changes on the mail server",
                    "effects": "write", "seconds": 120,
                    "input": object(json!({"account": account, "id": string, "summary": string,
                        "chips": chips, "clear": boolean}), &["id"])},
                {"name": "cancel_send", "title": "Call a message back",
                    "description": "Stops a message sent with a `delay` while it waits, by the `queue` it was sent with",
                    "effects": "write", "input": object(json!({"queued": string}), &["queued"])},
                {"name": "contacts", "title": "Contacts",
                    "description": "People the caller's accounts write with whose name or address holds `query`, the most frequent first: to suggest addresses",
                    "seconds": 120,
                    "input": object(json!({"query": string, "limit": {"type": "integer"}}), &[])},
                {"name": "unread", "title": "Unread", "seconds": 120,
                    "description": "How many messages are unread in the inboxes the caller may use"},
                {"name": "sync", "title": "Look for new mail", "effects": "write", "seconds": 600,
                    "description": "Looks at the inboxes for new messages: each is published as `received`, and told to the agent its account names"},
                {"name": "calendars", "title": "Calendars",
                    "description": "The calendars of one account or of all the caller may use, with whether each can be written",
                    "seconds": 120, "input": object(json!({"account": account}), &[])},
                {"name": "events", "title": "Events",
                    "description": "Events between two times (the next seven days by default), each occurrence of a repeating one apart, of one calendar, one account or all; `query` keeps those that mention it. Times are instants in UTC or days",
                    "seconds": 300,
                    "input": object(json!({"from": string, "to": string, "account": account,
                        "calendar": string, "query": string, "time_zone": string}), &[])},
                {"name": "create_event", "title": "Add an event",
                    "description": "Adds an event to a calendar (the account's main one by default), inviting its attendees where the server does",
                    "effects": "write", "seconds": 120, "input": object(event, &["title", "start"])},
                {"name": "update_event", "title": "Change an event",
                    "description": "Changes what is given of an event; for a repeating one, of the whole series",
                    "effects": "write", "seconds": 120, "input": object(changed_event, &["calendar", "id"])},
                {"name": "respond", "title": "Answer an invitation",
                    "description": "Answers an event's invitation as the account: `accepted`, `tentative` or `declined`; for a repeating one, the whole series",
                    "effects": "write", "seconds": 120,
                    "input": object(json!({"account": account, "calendar": string, "id": string,
                        "answer": {"enum": ["accepted", "tentative", "declined"]}}), &["calendar", "id", "answer"])},
                {"name": "annotate_event", "title": "Note on an event",
                    "description": "Keeps a note on an event in ZeroLux: a summary to prepare for it and chips; `clear` removes it. Nothing changes on the calendar server",
                    "effects": "write", "seconds": 120,
                    "input": object(json!({"account": account, "calendar": string, "id": string, "summary": string,
                        "chips": chips,
                        "clear": boolean}), &["id"])},
                {"name": "delete_event", "title": "Delete an event",
                    "description": "Deletes an event; for a repeating one, the whole series",
                    "effects": "destructive", "seconds": 120,
                    "input": object(json!({"account": account, "calendar": string, "id": string}), &["calendar", "id"])},
            ],
            "events": [
                {"name": "changed", "description": "Accounts, folders, messages or events changed"},
                {"name": "received", "description": "A new message in an inbox: `{account, message}`, the message as a list shows it"},
            ],
            "triggers": [{"on": "schedule:*/2 * * * *", "action": "sync"}],
            "ui": [
                {"space": "page", "name": "mail", "title": "Mail", "icon": "mail",
                    "view": {"kind": "native", "entry": "ui/native/mail.js"}},
                {"space": "page", "name": "calendar", "title": "Calendar", "icon": "calendar-days",
                    "view": {"kind": "native", "entry": "ui/native/calendar.js"}},
            ],
        }))
    }

    fn action(
        &self,
        cx: &Context,
        name: &str,
        input: Value,
        caller: Caller,
    ) -> Result<Value, String> {
        let who = Who::of(&caller);
        let person = match &who {
            Who::Person(actor) if !actor.is_empty() => Some(actor.clone()),
            _ => None,
        };
        let mail_account = || self.account(cx, &who, &text(&input, "account"), "mail");
        let calendar_account = || self.account(cx, &who, &text(&input, "account"), "calendar");
        match name {
            "kinds" => {
                // The address Google sends people back to: their own Google app must allow it.
                let redirect = return_to(caller["origin"].as_str())
                    .ok()
                    .flatten()
                    .map(|origin| format!("{}{OAUTH_CALLBACK}", origin.trim_end_matches('/')));
                let mut kinds = accounts::kinds();
                for kind in kinds.as_array_mut().into_iter().flatten() {
                    if kind["kind"] == GOOGLE {
                        kind["redirect_uri"] = json!(redirect);
                    }
                }
                Ok(json!({"kinds": kinds}))
            }
            "discover" => discover::discover(&text(&input, "address"), input["provider"].as_str()),
            "accounts" => Ok(json!({"accounts": self
                .usable(cx, &who, None)?
                .iter()
                .map(|account| account.shown(&who))
                .collect::<Vec<_>>()})),
            "add_account" => {
                let owner = person.ok_or("Only a person adds accounts")?;
                self.add_account(cx, &caller, &owner, &input)
            }
            "change_account" | "sign_in" | "remove_account" => {
                let account = self.account(cx, &who, &text(&input, "id"), "")?;
                if person.as_deref() != Some(account.owner.as_str()) {
                    return Err(format!("Only the owner of {} changes it", account.name));
                }
                match name {
                    "change_account" => self.change_account(cx, &caller, &who, &input),
                    "sign_in" if account.kind == GOOGLE => {
                        Ok(json!({"sign_in": Self::google_sign_in(cx, &caller, &account)?}))
                    }
                    "sign_in" => Err("Only Google accounts sign in".into()),
                    _ => self.remove_account(cx, &who, &account.id),
                }
            }
            "check_account" => {
                let account = self.account(cx, &who, &text(&input, "id"), "")?;
                Ok(self.check_account(cx, &account))
            }
            "folders" => self.folders(cx, &mail_account()?),
            "threads" => self.threads(cx, &mail_account()?, &input),
            "thread" => self.thread(cx, &mail_account()?, &text(&input, "id")),
            "messages" => {
                let account = mail_account()?;
                let mut page = self.messages(cx, &account, &input)?;
                if let Some(messages) = page["messages"].as_array_mut() {
                    self.decorate(cx, &account, messages);
                }
                Ok(page)
            }
            "message" => {
                let account = mail_account()?;
                let mut read = self.message(cx, &account, &text(&input, "id"))?;
                // Its remote images, carried in when asked: nothing loads from elsewhere.
                if input["images"] == true
                    && let Some(html) = read["message"]["html"].as_str()
                {
                    let html =
                        message::inline_remote(html, |address| net::fetch_bytes(address).ok());
                    read["message"]["html"] = json!(html);
                }
                self.decorate(cx, &account, std::slice::from_mut(&mut read["message"]));
                Ok(read)
            }
            "annotate" => {
                let account = mail_account()?;
                let id = text(&input, "id");
                let (bytes, _) = self.raw(cx, &account, &id)?;
                let header = message::header(&bytes);
                let key = note_key(&json!({"message_id": header.message_id, "id": id}));
                let by = match &who {
                    Who::Person(actor) => Some(actor.as_str()),
                    Who::Agent(actor) => actor.as_deref(),
                    Who::Code => None,
                };
                let note = (input["clear"] != true)
                    .then(|| note_of(&input, by))
                    .transpose()?;
                self.keep_note(cx, &format!("notes:{}", account.id), &key, note)?;
                cx.publish("changed", json!({"account": account.id}))?;
                Ok(json!({}))
            }
            "annotate_event" => {
                let account = calendar_account()?;
                let id = text(&input, "id");
                if id.is_empty() {
                    return Err("Say which event, by `id`".into());
                }
                let by = match &who {
                    Who::Person(actor) => Some(actor.as_str()),
                    Who::Agent(actor) => actor.as_deref(),
                    Who::Code => None,
                };
                let note = (input["clear"] != true)
                    .then(|| note_of(&input, by))
                    .transpose()?;
                self.keep_note(cx, &format!("event-notes:{}", account.id), &id, note)?;
                cx.publish("changed", json!({"account": account.id}))?;
                Ok(json!({}))
            }
            "cancel_send" => {
                let queued = text(&input, "queued");
                let mut all = self.queued.lock().map_err(|_| "Mail is unavailable")?;
                let waiting = all.get(&queued).is_some();
                if waiting {
                    all.insert(queued, true);
                }
                Ok(json!({"cancelled": waiting}))
            }
            "contacts" => self.contacts(
                cx,
                &who,
                &text(&input, "query"),
                input["limit"].as_u64().unwrap_or(8) as usize,
            ),
            "mark" | "move" | "delete" => {
                let account = mail_account()?;
                account.allows(&who, Doing::Change)?;
                let ids = ids(&input)?;
                // What moved, each id with its new one, and where to: to move them back.
                let (moved, to): (imap::Moved, Option<String>) = if account.kind == GOOGLE {
                    let google = Self::google(cx, &account)?;
                    let to = google_folder(&text(&input, "folder"));
                    let same = || ids.iter().map(|id| (id.clone(), id.clone())).collect();
                    match name {
                        "mark" => {
                            google.mark(
                                &ids,
                                input["read"].as_bool(),
                                input["flagged"].as_bool(),
                            )?;
                            (Vec::new(), None)
                        }
                        "move" => {
                            google.move_to(&ids, &to, &google_folder(&text(&input, "from")))?;
                            (same(), Some(to))
                        }
                        _ => {
                            google.delete(&ids)?;
                            (same(), Some("TRASH".to_owned()))
                        }
                    }
                } else {
                    let to = text(&input, "folder");
                    self.mailbox(cx, &account, |session| match name {
                        "mark" => imap::mark(
                            session,
                            &ids,
                            input["read"].as_bool(),
                            input["flagged"].as_bool(),
                        )
                        .map(|()| (Vec::new(), None)),
                        "move" => {
                            let to = imap_folder(session, &to)?;
                            Ok((imap::move_to(session, &ids, &to)?, Some(to)))
                        }
                        _ => imap::delete(session, &ids),
                    })?
                };
                cx.publish("changed", json!({"account": account.id}))?;
                if name == "mark" {
                    return Ok(json!({}));
                }
                let moved: zerolux_extension::serde_json::Map<String, Value> = moved
                    .into_iter()
                    .map(|(old, new)| (old, json!(new)))
                    .collect();
                Ok(json!({"moved": moved, "folder": if moved.is_empty() { None } else { to }}))
            }
            "send" => self.send(cx, &who, &mail_account()?, &input),
            "save_draft" => self.save_draft(cx, &who, &mail_account()?, &input),
            "upload" => self.upload(cx, &input),
            "attachment" => {
                let (file, out) = self.attachment(cx, &mail_account()?, &input)?;
                Ok(json!({"$file": {"path": out, "name": file.name,
                    "content_type": file.content_type, "temporary": true}}))
            }
            "save_attachment" => {
                let (file, out) = self.attachment(cx, &mail_account()?, &input)?;
                let mut upload = json!({"file": {"path": out, "name": file.name,
                    "content_type": file.content_type}, "name": file.name});
                for key in ["location", "path"] {
                    if !text(&input, key).is_empty() {
                        upload[key] = json!(text(&input, key));
                    }
                }
                let kept = cx.run("zerolux.storage", "upload", upload);
                let _ = std::fs::remove_file(&out);
                kept.map_err(|error| format!("Files could not keep it: {error}"))
            }
            "unread" => self.unread(cx, &who),
            "sync" => self.sync(cx, &who),
            "calendars" => self.calendars(cx, &who, &input),
            "events" => self.events(cx, &who, &input),
            "respond" => {
                let account = calendar_account()?;
                account.allows(&who, Doing::WriteEvents)?;
                let (id, answer) = (text(&input, "id"), text(&input, "answer"));
                let calendar = text(&input, "calendar");
                let event = if account.kind == GOOGLE {
                    Self::google(cx, &account)?.respond(
                        &account.id,
                        &calendar,
                        &id,
                        &account.address,
                        &answer,
                    )?
                } else {
                    let (login, home) = self.calendar_home(cx, &account)?;
                    caldav::within(&login, &home, &id)?;
                    let url = caldav::respond(&login, &id, &account.address, &answer)?;
                    caldav::read(&login, &url, &account.id, &calendar)?
                };
                cx.publish("changed", json!({"account": account.id}))?;
                Ok(json!({"event": event}))
            }
            "create_event" | "update_event" | "delete_event" => {
                let account = calendar_account()?;
                if name != "create_event" && text(&input, "id").is_empty() {
                    return Err("Say which event, by `id`".into());
                }
                self.write_event(cx, &who, &account, &input, name)
            }
            other => Err(format!("No action `{other}`")),
        }
    }

    /// A Google account's sign-in ended: the account works with the address signed in, or
    /// says why not.
    fn event(&self, cx: &Context, name: &str, payload: Value) {
        if name != "zerolux/signed_in" {
            return;
        }
        let Some(id) = payload["secret"]
            .as_str()
            .and_then(|s| s.strip_prefix("token:"))
        else {
            return;
        };
        let ok = payload["ok"] == true;
        let mut error = payload["error"].as_str().map(str::to_owned);
        let mut address = None;
        if ok {
            match cx.oauth_token(&format!("token:{id}")).and_then(|token| {
                let token = token["access_token"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned();
                Google::new(token).profile()
            }) {
                Ok((found, _)) => address = Some(found),
                Err(failed) => error = Some(failed),
            }
        }
        let _ = cx.set_value(&format!("inbox:{id}"), Value::Null);
        self.forget(id);
        let _ = self.change(cx, |all| {
            if let Some(account) = all.get_mut(id) {
                account.signed_in = ok && error.is_none();
                account.error = error;
                if let Some(address) = address {
                    account.address = address;
                }
            }
            Ok(())
        });
    }
}

zerolux_extension::export!(Mail::default);

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use testing::{folder, imap_server, message};
    use zerolux_extension::testing::{Kernel, with_context};

    const OWNER: &str = "owner";

    fn who() -> Who {
        Who::Person(OWNER.into())
    }

    /// A mailbox on a fake server, kept by `kernel` as the module keeps its accounts.
    fn imap_account(kernel: &Kernel, port: u16) -> Account {
        let account: Account = serde_json::from_value(json!({"id": "acc", "name": "Work",
            "kind": IMAP, "address": "owner@example.com", "owner": OWNER, "signed_in": true,
            "notify": "agent-1", "created_at": 1,
            "config": {"imap_host": "127.0.0.1", "imap_port": port.to_string(),
                "imap_security": "none", "username": "owner"}}))
        .unwrap();
        kernel
            .values
            .lock()
            .unwrap()
            .insert("accounts".into(), json!({"acc": account}));
        kernel
            .secrets
            .lock()
            .unwrap()
            .insert("password:acc".into(), json!("pw"));
        account
    }

    #[test]
    fn an_account_keeps_its_whole_name() {
        let name = "Work ".repeat(40);
        assert_eq!(clean_name(&name).unwrap(), name.trim());
    }

    #[test]
    fn every_note_is_kept_however_many_there_are() {
        let kernel = Kernel::new();
        let notes: serde_json::Map<String, Value> = (0..1000)
            .map(|n| (format!("m{n}"), json!({"summary": "seen", "at": n})))
            .collect();
        kernel
            .values
            .lock()
            .unwrap()
            .insert("notes:acc".into(), Value::Object(notes));
        let mail = Arc::new(Mail::default());
        with_context(kernel, &folder(), move |cx| {
            mail.keep_note(
                cx,
                "notes:acc",
                "newest",
                Some(json!({"summary": "new", "at": 5000})),
            )?;
            Ok(json!({}))
        })
        .unwrap();
        let kept = kernel.values.lock().unwrap()["notes:acc"].clone();
        assert_eq!(kept.as_object().unwrap().len(), 1001);
        assert_eq!(kept["m0"]["summary"], "seen");
    }

    #[test]
    fn every_mark_of_an_agent_is_kept_however_many_there_are() {
        let kernel = Kernel::new();
        let account = imap_account(kernel, 9);
        let mail = Arc::new(Mail::default());
        with_context(kernel, &folder(), move |cx| {
            for n in 0..501 {
                mail.note_agent(
                    cx,
                    &Who::Agent(Some("agent-1".into())),
                    &account,
                    &format!("m{n}@example.com"),
                    "sent",
                );
            }
            Ok(json!({}))
        })
        .unwrap();
        let marks = kernel.values.lock().unwrap()["agents:acc"].clone();
        assert_eq!(marks.as_object().unwrap().len(), 501);
    }

    #[test]
    fn contacts_give_as_many_as_asked() {
        let kernel = Kernel::new();
        let account = imap_account(kernel, 9);
        let mail = Arc::new(Mail::default());
        let known: HashMap<String, Contact> = (0..60)
            .map(|n| (format!("p{n}@example.com"), Contact::default()))
            .collect();
        mail.contacts
            .lock()
            .unwrap()
            .insert(account.id.clone(), known);
        let found = with_context(kernel, &folder(), move |cx| {
            mail.contacts(cx, &who(), "", 100)
        })
        .unwrap();
        assert_eq!(found["contacts"].as_array().unwrap().len(), 60);
    }

    #[test]
    fn events_are_read_for_any_range_of_time() {
        let kernel = Kernel::new();
        let mail = Arc::new(Mail::default());
        let read = with_context(kernel, &folder(), move |cx| {
            mail.events(
                cx,
                &who(),
                &json!({"from": "2026-01-01T00:00:00Z", "to": "2028-06-01T00:00:00Z"}),
            )
        })
        .unwrap();
        assert_eq!(read["events"], json!([]));
    }

    #[test]
    fn a_file_of_any_size_and_name_goes_with_a_message_to_a_mail_server() {
        let kernel = Kernel::new();
        let account = imap_account(kernel, 9);
        let mail = Arc::new(Mail::default());
        let place = folder();
        let names = ["report ".repeat(43) + ".pdf", "報告".repeat(60) + ".pdf"];
        let big = place.join("big.bin");
        std::fs::write(&big, vec![1u8; 26 * 1024 * 1024]).unwrap();
        let sent = with_context(kernel, &place, move |cx| {
            let mut uploads = Vec::new();
            for (at, name) in names.iter().enumerate() {
                let from = cx.folder() + &format!("/file-{at}");
                std::fs::copy(&big, &from).map_err(|error| error.to_string())?;
                let kept = mail.upload(cx, &json!({"file": {"path": from}, "name": name}))?;
                uploads.push(kept["upload"]["id"].clone());
            }
            let (outgoing, _) = mail.compose(
                cx,
                &account,
                &json!({"to": "bob@example.com", "text": "Both", "uploads": uploads}),
            )?;
            Ok(json!(
                outgoing
                    .files
                    .iter()
                    .map(|file| json!({"name": file.name, "size": file.bytes.len()}))
                    .collect::<Vec<_>>()
            ))
        })
        .unwrap();
        assert_eq!(sent[0]["name"], "report ".repeat(43) + ".pdf");
        assert_eq!(sent[1]["name"], "報告".repeat(60) + ".pdf");
        assert_eq!(sent[1]["size"], 26 * 1024 * 1024);
    }

    #[test]
    fn a_draft_opened_again_goes_with_its_files_and_its_conversation() {
        let draft = b"From: owner@example.com\r\nTo: bob@example.com\r\nSubject: Re: Plan\r\n\
Message-ID: <d1@example.com>\r\nIn-Reply-To: <plan@example.com>\r\nReferences: <root@example.com> <plan@example.com>\r\n\
MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\n\
Here it is.\r\n--b\r\nContent-Type: application/pdf; name=\"plan.pdf\"\r\n\
Content-Disposition: attachment; filename=\"plan.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjQK\r\n--b--\r\n"
            .to_vec();
        let port = imap_server(vec![("INBOX", vec![]), ("Drafts", vec![draft])]);
        let kernel = Kernel::new();
        let account = imap_account(kernel, port);
        let mail = Arc::new(Mail::default());
        let composed = with_context(kernel, &folder(), move |cx| {
            let (outgoing, _) = mail.compose(
                cx,
                &account,
                &json!({"to": "bob@example.com", "text": "Here it is, again.", "draft": "7.1.Drafts"}),
            )?;
            Ok(json!({"files": outgoing.files.iter().map(|f| f.name.clone()).collect::<Vec<_>>(),
                "in_reply_to": outgoing.in_reply_to, "references": outgoing.references}))
        })
        .unwrap();
        assert_eq!(composed["files"], json!(["plan.pdf"]));
        assert_eq!(composed["in_reply_to"], "plan@example.com");
        assert_eq!(
            composed["references"],
            json!(["root@example.com", "plan@example.com"])
        );
    }

    #[test]
    fn every_folder_has_its_counts() {
        let names: Vec<&'static str> = std::iter::once("INBOX")
            .chain((0..120).map(|n| &*Box::leak(format!("Folder{n:03}").into_boxed_str())))
            .collect();
        let port = imap_server(
            names
                .iter()
                .map(|name| (*name, vec![message(1, "One", "root@example.com")]))
                .collect(),
        );
        let kernel = Kernel::new();
        let account = imap_account(kernel, port);
        let mail = Arc::new(Mail::default());
        let read = with_context(kernel, &folder(), move |cx| mail.folders(cx, &account)).unwrap();
        let folders = read["folders"].as_array().unwrap();
        assert_eq!(folders.len(), 121);
        assert!(folders.iter().all(|folder| folder["total"] == 1));
    }

    #[test]
    fn a_page_of_mail_holds_as_many_as_asked() {
        let held: Vec<Vec<u8>> = (1..=300)
            .map(|uid| message(uid, &format!("Note {uid}"), &format!("r{uid}@example.com")))
            .collect();
        let port = imap_server(vec![("INBOX", held)]);
        let kernel = Kernel::new();
        let account = imap_account(kernel, port);
        let mail = Arc::new(Mail::default());
        let page = with_context(kernel, &folder(), move |cx| {
            mail.messages(cx, &account, &json!({"limit": 300}))
        })
        .unwrap();
        assert_eq!(page["messages"].as_array().unwrap().len(), 300);
        assert!(page["next"].is_null());
    }

    #[test]
    fn a_conversation_is_read_whole_however_long() {
        let held: Vec<Vec<u8>> = (1..=150)
            .map(|uid| message(uid, "Re: Plan", "root@example.com"))
            .collect();
        let port = imap_server(vec![("INBOX", held)]);
        let kernel = Kernel::new();
        let account = imap_account(kernel, port);
        let mail = Arc::new(Mail::default());
        let read = with_context(kernel, &folder(), move |cx| {
            mail.thread(cx, &account, "7.150.INBOX")
        })
        .unwrap();
        assert_eq!(read["thread"]["messages"].as_array().unwrap().len(), 150);
    }

    #[test]
    fn every_new_message_is_told_to_the_agent() {
        let held: Vec<Vec<u8>> = (1..=25)
            .map(|uid| message(uid, &format!("Order {uid}"), &format!("r{uid}@example.com")))
            .collect();
        let port = imap_server(vec![("INBOX", held)]);
        let kernel = Kernel::new();
        imap_account(kernel, port);
        kernel
            .values
            .lock()
            .unwrap()
            .insert("inbox:acc".into(), json!({"validity": 7, "next": 1}));
        let mail = Arc::new(Mail::default());
        let synced = with_context(kernel, &folder(), move |cx| mail.sync(cx, &who())).unwrap();
        assert_eq!(synced["new"], 25);
        assert_eq!(kernel.told.lock().unwrap().len(), 25);
    }

    #[test]
    fn a_note_keeps_its_summary_and_chips_whole_and_who_wrote_it() {
        let long = "Dana wants a call about the renewal. ".repeat(200);
        let chip = "Reply before Thursday, with the new prices for every seat".repeat(2);
        let note = note_of(
            &json!({"summary": format!("  {long}  "), "extra": true,
                "chips": [{"text": chip, "tone": "attention"}, "Pricing",
                    {"text": " "}, {"text": "a"}, {"text": "b"}, {"text": "c"}]}),
            Some("maya"),
        )
        .unwrap();
        assert_eq!(note["summary"], long.trim());
        assert!(note.get("extra").is_none());
        assert_eq!(note["by"], "maya");
        let chips = note["chips"].as_array().unwrap();
        assert_eq!(chips.len(), 5);
        assert_eq!(chips[0]["text"], chip.as_str());
        assert_eq!(chips[1], json!({"text": "Pricing", "tone": "muted"}));
        assert!(note_of(&json!({"chips": [{"text": "x", "tone": "neon"}]}), None).is_err());
        let mut stored = note.clone();
        stored["extra"] = json!(true);
        assert_eq!(stored_note(&stored), note);
        // Notes know a message by its Message-ID, else by its id.
        assert_eq!(
            note_key(&json!({"message_id": "<a@b>", "id": "1.2.INBOX"})),
            "a@b"
        );
        assert_eq!(
            note_key(&json!({"message_id": null, "id": "1.2.INBOX"})),
            "1.2.INBOX"
        );
    }
}
