//! A mailbox on a mail server, over IMAP: its folders, their messages, and the changes made to
//! them, as the server keeps them. Connections are kept a little while between calls, as
//! signing in again for each is slow.

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    sync::Mutex,
    time::{Duration, Instant},
};

use zerolux_extension::{Value, json};

use crate::{
    message,
    net::{self, Security, Server, Stream},
};

/// How long an unused connection is kept.
const IDLE: Duration = Duration::from_secs(240);
/// Unused connections kept for each account.
const KEPT: usize = 2;
/// The messages a page gives when not asked for more.
pub const PAGE: usize = 50;
/// UIDs named in one command: about 5,500 octets, within the 8,192 a client keeps its command
/// lines to (RFC 7162, section 4).
const UIDS_AT_ONCE: usize = 500;

pub type Session = imap::Session<Stream>;

/// How to sign in to a mailbox.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Login {
    pub server: Server,
    pub username: String,
    pub password: String,
}

/// A connection kept: how it signed in, and since when it waits.
type Kept = (Login, Session, Instant);

/// Connections kept, by account.
#[derive(Default)]
pub struct Pool {
    idle: Mutex<HashMap<String, Vec<Kept>>>,
}

fn said(error: imap::Error) -> String {
    match error {
        imap::Error::No(response) => format!("The server said: {}", response.information),
        imap::Error::Bad(response) => format!("The server said: {}", response.information),
        imap::Error::ConnectionLost => "The server closed the connection".into(),
        other => other.to_string(),
    }
}

/// A new connection, signed in.
fn connect(login: &Login) -> Result<Session, String> {
    let Server {
        host,
        port,
        security,
    } = &login.server;
    let tcp = net::tcp(host, *port)?;
    let client = match security {
        Security::Tls => {
            let mut client = imap::Client::new(net::tls(host, tcp)?);
            client.read_greeting().map_err(said)?;
            client
        }
        Security::None => {
            let mut client = imap::Client::new(Stream::Plain(tcp));
            client.read_greeting().map_err(said)?;
            client
        }
        Security::StartTls => {
            // The greeting and STARTTLS in plain text; then everything over TLS, without a
            // greeting again.
            let mut reader = BufReader::new(tcp.try_clone().map_err(|e| e.to_string())?);
            let mut line = String::new();
            reader.read_line(&mut line).map_err(|e| e.to_string())?;
            let mut tcp = tcp;
            tcp.write_all(b"z0 STARTTLS\r\n")
                .map_err(|e| e.to_string())?;
            loop {
                line.clear();
                if reader.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
                    return Err("The server closed the connection".into());
                }
                if let Some(status) = line.strip_prefix("z0 ") {
                    if !status.to_ascii_uppercase().starts_with("OK") {
                        return Err(format!("The server refused STARTTLS: {}", status.trim()));
                    }
                    break;
                }
            }
            imap::Client::new(net::tls(host, tcp)?)
        }
    };
    client
        .login(&login.username, &login.password)
        .map_err(|(error, _)| match error {
            imap::Error::No(response) => {
                format!("The server refused the sign-in: {}", response.information)
            }
            other => said(other),
        })
}

impl Pool {
    /// Runs some work on a connection to an account's mailbox: one kept, or a new one. A kept
    /// connection the server has closed meanwhile is replaced once.
    pub fn with<T>(
        &self,
        account: &str,
        login: &Login,
        mut work: impl FnMut(&mut Session) -> Result<T, String>,
    ) -> Result<T, String> {
        let kept = {
            let mut idle = self.idle.lock().map_err(|_| "Mail is unavailable")?;
            let sessions = idle.entry(account.to_owned()).or_default();
            sessions.retain(|(held, _, at)| held == login && at.elapsed() < IDLE);
            sessions.pop().map(|(_, session, _)| session)
        };
        let (mut session, reused) = match kept {
            Some(session) => (session, true),
            None => (connect(login)?, false),
        };
        let mut result = work(&mut session);
        if result.is_err() && reused && session.noop().is_err() {
            session = connect(login)?;
            result = work(&mut session);
        }
        if result.is_ok() || session.noop().is_ok() {
            let mut idle = self.idle.lock().map_err(|_| "Mail is unavailable")?;
            let sessions = idle.entry(account.to_owned()).or_default();
            if sessions.len() < KEPT {
                sessions.push((login.clone(), session, Instant::now()));
            }
        }
        result
    }

    /// Lets an account's connections go, as its settings changed or it was removed.
    pub fn forget(&self, account: &str) {
        let gone = self
            .idle
            .lock()
            .map(|mut idle| idle.remove(account))
            .ok()
            .flatten();
        for (_, mut session, _) in gone.into_iter().flatten() {
            let _ = session.logout();
        }
    }
}

/// Signs in, to say whether it works.
pub fn check(login: &Login) -> Result<(), String> {
    let mut session = connect(login)?;
    let _ = session.logout();
    Ok(())
}

// Folders.

/// IMAP's modified UTF-7, as folder names are written, read as text.
pub fn decode_name(name: &str) -> String {
    use base64::Engine;
    let mut out = String::new();
    let mut rest = name;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('-') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let encoded = &after[..end];
        if encoded.is_empty() {
            out.push('&');
        } else {
            let bytes = base64::engine::general_purpose::STANDARD_NO_PAD
                .decode(encoded.replace(',', "/"))
                .unwrap_or_default();
            let units: Vec<u16> = bytes
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| u16::from_be_bytes(*pair))
                .collect();
            out.push_str(&String::from_utf16_lossy(&units));
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

/// A folder's role, from what the server says of it, or else its name.
fn role_of(name: &str, attributes: &[imap_proto::NameAttribute]) -> Option<&'static str> {
    use imap_proto::NameAttribute as A;
    for attribute in attributes {
        let role = match attribute {
            A::All => "all",
            A::Archive => "archive",
            A::Drafts => "drafts",
            A::Flagged => "flagged",
            A::Junk => "junk",
            A::Sent => "sent",
            A::Trash => "trash",
            A::Extension(other) if other.eq_ignore_ascii_case("\\Important") => "important",
            _ => continue,
        };
        return Some(role);
    }
    let leaf = name
        .rsplit(['/', '.'])
        .next()
        .unwrap_or(name)
        .to_lowercase();
    if name.eq_ignore_ascii_case("INBOX") {
        return Some("inbox");
    }
    Some(match leaf.as_str() {
        "sent" | "sent items" | "sent messages" | "sent mail" | "inviati" | "posta inviata" => {
            "sent"
        }
        "drafts" | "draft" | "bozze" => "drafts",
        "trash" | "deleted" | "deleted items" | "deleted messages" | "bin" | "cestino" => "trash",
        "junk" | "spam" | "junk e-mail" | "junk email" | "posta indesiderata" => "junk",
        "archive" | "archives" | "archivio" => "archive",
        _ => return None,
    })
}

/// The order folders show in: the inbox, the other roles, then the rest by name.
fn rank(role: Option<&str>) -> usize {
    [
        "inbox",
        "flagged",
        "drafts",
        "sent",
        "archive",
        "all",
        "important",
        "junk",
        "trash",
    ]
    .iter()
    .position(|known| Some(*known) == role)
    .unwrap_or(9)
}

/// A folder as the views' `Folder`.
#[derive(Debug, Clone)]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub role: Option<&'static str>,
    pub unread: Option<u32>,
    pub total: Option<u32>,
}

impl Folder {
    pub fn json(&self) -> Value {
        json!({"id": self.id, "name": self.name, "role": self.role,
            "unread": self.unread, "total": self.total})
    }
}

/// The folders, with how many messages each holds and how many are unread.
pub fn folders(session: &mut Session) -> Result<Vec<Folder>, String> {
    let mut found = names(session)?;
    for folder in &mut found {
        if let Ok(status) = session.status(&folder.id, "(MESSAGES UNSEEN)") {
            folder.total = Some(status.exists);
            folder.unread = status.unseen;
        }
    }
    Ok(found)
}

/// The folders, in the order they show, without their counts.
fn names(session: &mut Session) -> Result<Vec<Folder>, String> {
    let names = session.list(Some(""), Some("*")).map_err(said)?;
    let mut found = Vec::new();
    for name in names.iter() {
        use imap_proto::NameAttribute;
        if name.attributes().contains(&NameAttribute::NoSelect) {
            continue;
        }
        let id = name.name().to_owned();
        let delimiter = name.delimiter().unwrap_or("/").to_owned();
        let shown = decode_name(&id)
            .split(delimiter.as_str())
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" / ");
        let role = role_of(&id, name.attributes());
        found.push(Folder {
            name: if role == Some("inbox") {
                "Inbox".into()
            } else {
                shown
            },
            id,
            role,
            unread: None,
            total: None,
        });
    }
    // A role says which folder; a second folder with it is an ordinary one.
    let mut seen = Vec::new();
    for folder in &mut found {
        if let Some(role) = folder.role {
            if seen.contains(&role) {
                folder.role = None;
            } else {
                seen.push(role);
            }
        }
    }
    found.sort_by(|a, b| {
        rank(a.role)
            .cmp(&rank(b.role))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(found)
}

/// The archive folder, made where the mailbox has none, as mail clients do.
pub fn archive(session: &mut Session) -> Result<String, String> {
    if let Some(found) = folder_with(session, "archive")? {
        return Ok(found);
    }
    session.create("Archive").map_err(said)?;
    let _ = session.subscribe("Archive");
    Ok("Archive".into())
}

/// The folder with a role, if the mailbox has one.
pub fn folder_with(session: &mut Session, role: &str) -> Result<Option<String>, String> {
    Ok(names(session)?
        .into_iter()
        .find(|folder| folder.role == Some(role))
        .map(|folder| folder.id))
}

// Messages.

/// A message's id: the folder's UIDVALIDITY, its UID, then the folder, which may hold any
/// character.
pub fn message_id(validity: u32, uid: u32, folder: &str) -> String {
    format!("{validity}.{uid}.{folder}")
}

/// A message's id as its parts.
pub fn parse_id(id: &str) -> Result<(u32, u32, String), String> {
    let mut parts = id.splitn(3, '.');
    let validity = parts.next().and_then(|part| part.parse().ok());
    let uid = parts.next().and_then(|part| part.parse().ok());
    match (validity, uid, parts.next()) {
        (Some(validity), Some(uid), Some(folder)) if !folder.is_empty() => {
            Ok((validity, uid, folder.to_owned()))
        }
        _ => Err(format!("No message `{id}`")),
    }
}

/// Selects a folder, and makes sure ids made for it still mean the same messages.
fn select(
    session: &mut Session,
    folder: &str,
    validity: Option<u32>,
) -> Result<imap::types::Mailbox, String> {
    let mailbox = session.select(folder).map_err(said)?;
    if let (Some(expected), Some(now)) = (validity, mailbox.uid_validity)
        && expected != now
    {
        return Err("The folder changed on the server; read it again".into());
    }
    Ok(mailbox)
}

/// A folder's name as a command takes it, quoted as the crate quotes it.
fn quoted(name: &str) -> String {
    format!(
        "\"{}\"",
        name.replace(['\r', '\n'], "")
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
    )
}

/// Words searched for, as IMAP takes them: quoted, or as a literal where they are not ASCII.
fn search_text(words: &str, literal: bool) -> String {
    let words = words.replace(['\r', '\n'], " ");
    if words.is_ascii() || !literal {
        format!("\"{}\"", words.replace('\\', "\\\\").replace('"', "\\\""))
    } else {
        format!("{{{}+}}\r\n{words}", words.len())
    }
}

/// What a list asks the server of each message: its first bytes, which hold its header and
/// most often the start of its text.
const LISTED: &str = "(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[]<0.16384>)";

fn summary_of(
    fetch: &imap::types::Fetch,
    validity: u32,
    account: &str,
    folder: &str,
) -> Option<Value> {
    use imap::types::Flag;
    let uid = fetch.uid?;
    let header = message::header(fetch.body().or(fetch.header()).unwrap_or_default());
    let flags = fetch.flags();
    let date = header
        .date
        .or_else(|| fetch.internal_date().map(|date| date.timestamp_millis()));
    let mut summary = header.summary(
        &message_id(validity, uid, folder),
        account,
        folder,
        json!({"unread": !flags.contains(&Flag::Seen),
            "flagged": flags.contains(&Flag::Flagged),
            "draft": flags.contains(&Flag::Draft),
            "size": fetch.size.unwrap_or(0)}),
    );
    summary["date"] = json!(date.unwrap_or(0));
    Some(summary)
}

/// What a list shows of messages, by their UIDs in the folder selected, however many: asked a
/// few hundred at a time.
fn listed(
    session: &mut Session,
    uids: &[u32],
    validity: u32,
    account: &str,
    folder: &str,
) -> Result<Vec<Value>, String> {
    let mut found = Vec::new();
    for some in uids.chunks(UIDS_AT_ONCE) {
        let set = some
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let fetched = session.uid_fetch(&set, LISTED).map_err(said)?;
        found.extend(
            fetched
                .iter()
                .filter_map(|fetch| summary_of(fetch, validity, account, folder)),
        );
    }
    Ok(found)
}

/// A page of a folder's messages, the newest first: all of them, those unread, or those that
/// hold some words. `cursor` is how many came before.
pub fn messages(
    session: &mut Session,
    account: &str,
    folder: &str,
    query: &str,
    unread: bool,
    cursor: usize,
    limit: usize,
) -> Result<Value, String> {
    let mailbox = select(session, folder, None)?;
    let validity = mailbox.uid_validity.unwrap_or(0);
    let limit = limit.max(1);
    let (uids, total) = if query.trim().is_empty() && !unread {
        // The newest by their place in the folder, with no search.
        let exists = mailbox.exists as usize;
        if cursor >= exists {
            return Ok(json!({"messages": [], "next": null, "total": exists}));
        }
        let last = exists - cursor;
        let first = last.saturating_sub(limit) + 1;
        let fetched = session
            .fetch(format!("{first}:{last}"), "(UID)")
            .map_err(said)?;
        let mut uids: Vec<u32> = fetched.iter().filter_map(|fetch| fetch.uid).collect();
        uids.sort_unstable_by(|a, b| b.cmp(a));
        (uids, exists)
    } else {
        let literal = session
            .capabilities()
            .map(|caps| caps.has_str("LITERAL+"))
            .unwrap_or(false);
        let mut criteria = Vec::new();
        if unread {
            criteria.push("UNSEEN".to_owned());
        }
        if !query.trim().is_empty() {
            criteria.push(format!("TEXT {}", search_text(query.trim(), literal)));
        }
        let charset = if query.is_ascii() {
            ""
        } else {
            "CHARSET UTF-8 "
        };
        let mut found: Vec<u32> = session
            .uid_search(format!("{charset}{}", criteria.join(" ")))
            .map_err(said)?
            .into_iter()
            .collect();
        found.sort_unstable_by(|a, b| b.cmp(a));
        let total = found.len();
        (found.into_iter().skip(cursor).take(limit).collect(), total)
    };
    let mut listed = listed(session, &uids, validity, account, folder)?;
    listed.sort_by_key(|summary| {
        std::cmp::Reverse(
            parse_id(summary["id"].as_str().unwrap_or_default())
                .map(|id| id.1)
                .unwrap_or(0),
        )
    });
    let next = cursor + uids.len();
    Ok(json!({"messages": listed,
        "next": (next < total && !uids.is_empty()).then(|| next.to_string()),
        "total": total}))
}

/// A message's bytes, with its flags, unchanged: reading it marks nothing read.
pub fn raw(session: &mut Session, id: &str) -> Result<(Vec<u8>, Value), String> {
    use imap::types::Flag;
    let (validity, uid, folder) = parse_id(id)?;
    select(session, &folder, Some(validity))?;
    let fetched = session
        .uid_fetch(
            uid.to_string(),
            "(UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[])",
        )
        .map_err(said)?;
    let fetch = fetched
        .iter()
        .find(|fetch| fetch.uid == Some(uid))
        .ok_or("The message is no longer there")?;
    let flags = fetch.flags();
    Ok((
        fetch.body().unwrap_or_default().to_vec(),
        json!({"unread": !flags.contains(&Flag::Seen),
            "flagged": flags.contains(&Flag::Flagged),
            "draft": flags.contains(&Flag::Draft),
            "received": fetch.internal_date().map(|date| date.timestamp_millis())}),
    ))
}

/// Messages' ids by the folder they are in, as UID sets.
fn by_folder(ids: &[String]) -> Result<Vec<(String, u32, String)>, String> {
    let mut folders: Vec<(String, u32, Vec<u32>)> = Vec::new();
    for id in ids {
        let (validity, uid, folder) = parse_id(id)?;
        match folders.iter_mut().find(|(known, _, _)| *known == folder) {
            Some((_, _, uids)) => uids.push(uid),
            None => folders.push((folder, validity, vec![uid])),
        }
    }
    Ok(folders
        .into_iter()
        .map(|(folder, validity, uids)| {
            let set = uids
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(",");
            (folder, validity, set)
        })
        .collect())
}

/// Marks messages read or not, flagged or not.
pub fn mark(
    session: &mut Session,
    ids: &[String],
    read: Option<bool>,
    flagged: Option<bool>,
) -> Result<(), String> {
    for (folder, validity, set) in by_folder(ids)? {
        select(session, &folder, Some(validity))?;
        for (flag, on) in [("\\Seen", read), ("\\Flagged", flagged)] {
            if let Some(on) = on {
                let sign = if on { '+' } else { '-' };
                session
                    .uid_store(&set, format!("{sign}FLAGS.SILENT ({flag})"))
                    .map_err(said)?;
            }
        }
    }
    Ok(())
}

/// Messages moved: each id with its new one.
pub type Moved = Vec<(String, String)>;

/// UIDs as a set names them, ranges spelled out.
fn uids_of(set: &[imap_proto::UidSetMember]) -> Vec<u32> {
    use imap_proto::UidSetMember;
    set.iter()
        .flat_map(|member| match member {
            UidSetMember::Uid(uid) => *uid..=*uid,
            UidSetMember::UidRange(range) => range.clone(),
        })
        .collect()
}

/// What a server said a copy or a move became, as UIDPLUS says it (`COPYUID`): the new
/// folder's UIDVALIDITY, and each UID moved with its new one.
fn copied(said: &[u8]) -> Option<(u32, Vec<(u32, u32)>)> {
    use imap_proto::{Response, ResponseCode};
    let mut rest = said;
    while !rest.is_empty() {
        let Ok((next, response)) = imap_proto::parser::parse_response(rest) else {
            // A line it cannot read is skipped.
            let end = rest.iter().position(|&b| b == b'\n')?;
            rest = &rest[end + 1..];
            continue;
        };
        let code = match &response {
            Response::Data { code, .. } | Response::Done { code, .. } => code.as_ref(),
            _ => None,
        };
        if let Some(ResponseCode::CopyUid(validity, from, to)) = code {
            let pairs = uids_of(from).into_iter().zip(uids_of(to)).collect();
            return Some((*validity, pairs));
        }
        rest = next;
    }
    None
}

/// Moves messages to a folder: each moved id with its new one, where the server says it.
pub fn move_to(session: &mut Session, ids: &[String], to: &str) -> Result<Moved, String> {
    let movable = session
        .capabilities()
        .map(|caps| caps.has_str("MOVE"))
        .unwrap_or(false);
    let mut moved = Vec::new();
    for (folder, validity, set) in by_folder(ids)? {
        if folder == to {
            continue;
        }
        select(session, &folder, Some(validity))?;
        let verb = if movable { "MOVE" } else { "COPY" };
        let (said_back, _) = session
            .run(format!("UID {verb} {set} {}", quoted(to)))
            .map_err(said)?;
        if !movable {
            expunge(session, &set)?;
        }
        if let Some((new_validity, pairs)) = copied(&said_back) {
            moved.extend(pairs.into_iter().map(|(old, new)| {
                (
                    message_id(validity, old, &folder),
                    message_id(new_validity, new, to),
                )
            }));
        }
    }
    Ok(moved)
}

/// Removes messages of the folder selected for good.
fn expunge(session: &mut Session, set: &str) -> Result<(), String> {
    session
        .uid_store(set, "+FLAGS.SILENT (\\Deleted)")
        .map_err(said)?;
    let uidplus = session
        .capabilities()
        .map(|caps| caps.has_str("UIDPLUS"))
        .unwrap_or(false);
    if uidplus {
        session.uid_expunge(set).map_err(said)?;
    } else {
        session.expunge().map_err(said)?;
    }
    Ok(())
}

/// Deletes messages: to the trash, or for good when they are in it or there is none. What
/// went to the trash, with its new id, and the trash's name.
pub fn delete(session: &mut Session, ids: &[String]) -> Result<(Moved, Option<String>), String> {
    let trash = folder_with(session, "trash")?;
    let mut moved = Vec::new();
    for (folder, validity, set) in by_folder(ids)? {
        match &trash {
            Some(trash) if *trash != folder => {
                let ids: Vec<String> = set
                    .split(',')
                    .map(|uid| format!("{validity}.{uid}.{folder}"))
                    .collect();
                moved.extend(move_to(session, &ids, trash)?);
            }
            _ => {
                select(session, &folder, Some(validity))?;
                expunge(session, &set)?;
            }
        }
    }
    Ok((moved, trash))
}

/// A search's criteria, any of which may match: IMAP's `OR`, nested two at a time.
fn any_of(criteria: &[String]) -> String {
    let mut all = criteria.iter().rev();
    let Some(last) = all.next() else {
        return "ALL".into();
    };
    all.fold(last.clone(), |rest, one| format!("OR {one} {rest}"))
}

/// The messages of some folders that may share a conversation with a message: those naming
/// one of `ids` (its own Message-ID, what it answers and refers to) or any naming them, and
/// those with its subject. Which of them truly do is the thread module's to say.
pub fn related(
    session: &mut Session,
    account: &str,
    folders: &[String],
    ids: &[String],
    subject: &str,
) -> Result<Vec<Value>, String> {
    let mut criteria: Vec<String> = Vec::new();
    for id in ids {
        let id = search_text(id, false);
        for header in ["Message-ID", "References", "In-Reply-To"] {
            criteria.push(format!("HEADER {header} {id}"));
        }
    }
    if !subject.trim().is_empty() && subject.is_ascii() {
        criteria.push(format!("SUBJECT {}", search_text(subject.trim(), false)));
    }
    let mut found = Vec::new();
    for folder in folders {
        let mailbox = select(session, folder, None)?;
        let validity = mailbox.uid_validity.unwrap_or(0);
        let mut uids: Vec<u32> = session
            .uid_search(any_of(&criteria))
            .map_err(said)?
            .into_iter()
            .collect();
        uids.sort_unstable_by(|a, b| b.cmp(a));
        found.extend(listed(session, &uids, validity, account, folder)?);
    }
    Ok(found)
}

/// Removes a message for good, as a draft sent or replaced goes.
pub fn discard(session: &mut Session, id: &str) -> Result<(), String> {
    for (folder, validity, set) in by_folder(&[id.to_owned()])? {
        select(session, &folder, Some(validity))?;
        expunge(session, &set)?;
    }
    Ok(())
}

/// Keeps a message in a folder, as Sent or Drafts do: its id, where the server says it.
pub fn append(
    session: &mut Session,
    folder: &str,
    bytes: &[u8],
    draft: bool,
) -> Result<Option<String>, String> {
    use imap::types::Flag;
    use imap_proto::UidSetMember;
    let mut command = session.append(folder, bytes);
    command.flag(Flag::Seen);
    if draft {
        command.flag(Flag::Draft);
    }
    let appended = command.finish().map_err(said)?;
    let uid = appended
        .uids
        .iter()
        .flatten()
        .next()
        .map(|member| match member {
            UidSetMember::Uid(uid) => *uid,
            UidSetMember::UidRange(range) => *range.end(),
        });
    Ok(appended
        .uid_validity
        .zip(uid)
        .map(|(validity, uid)| message_id(validity, uid, folder)))
}

/// A draft's id, found by its Message-ID in the drafts folder.
pub fn find(session: &mut Session, folder: &str, wanted: &str) -> Result<Option<String>, String> {
    let mailbox = select(session, folder, None)?;
    let found = session
        .uid_search(format!("HEADER Message-ID {}", search_text(wanted, false)))
        .map_err(said)?;
    Ok(found
        .into_iter()
        .max()
        .map(|uid| message_id(mailbox.uid_validity.unwrap_or(0), uid, folder)))
}

/// The inbox as `sync` follows it: its UIDVALIDITY, the next UID, and how many are unread.
pub fn inbox_state(session: &mut Session) -> Result<(u32, u32, u32), String> {
    let status = session
        .status("INBOX", "(UIDVALIDITY UIDNEXT UNSEEN)")
        .map_err(said)?;
    Ok((
        status.uid_validity.unwrap_or(0),
        status.uid_next.unwrap_or(0),
        status.unseen.unwrap_or(0),
    ))
}

/// The messages that came to the inbox from a UID on, all of them, the newest last.
pub fn arrived(session: &mut Session, account: &str, from_uid: u32) -> Result<Vec<Value>, String> {
    let mailbox = select(session, "INBOX", None)?;
    let validity = mailbox.uid_validity.unwrap_or(0);
    let fetched = session
        .uid_fetch(format!("{from_uid}:*"), LISTED)
        .map_err(said)?;
    let mut found: Vec<Value> = fetched
        .iter()
        // `n:*` gives the last message even when it is older.
        .filter(|fetch| fetch.uid.is_some_and(|uid| uid >= from_uid))
        .filter_map(|fetch| summary_of(fetch, validity, account, "INBOX"))
        .collect();
    found.sort_by_key(|summary| summary["date"].as_i64());
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_names_read_from_modified_utf7() {
        assert_eq!(decode_name("INBOX"), "INBOX");
        assert_eq!(decode_name("Entw&APw-rfe"), "Entwürfe");
        assert_eq!(decode_name("Tom &- Jerry"), "Tom & Jerry");
        assert_eq!(decode_name("&ZeVnLIqe-"), "日本語");
    }

    #[test]
    fn ids_keep_any_folder_and_refuse_what_is_not_one() {
        let id = message_id(7, 42, "Work.Clients 2026");
        assert_eq!(parse_id(&id).unwrap(), (7, 42, "Work.Clients 2026".into()));
        assert!(parse_id("42").is_err());
        assert!(parse_id("a.b.INBOX").is_err());
    }

    #[test]
    fn roles_come_from_the_server_or_the_name() {
        use imap_proto::NameAttribute;
        assert_eq!(role_of("Whatever", &[NameAttribute::Sent]), Some("sent"));
        assert_eq!(role_of("INBOX", &[]), Some("inbox"));
        assert_eq!(role_of("INBOX.Trash", &[]), Some("trash"));
        assert_eq!(role_of("Projects", &[]), None);
    }

    #[test]
    fn a_move_says_what_each_message_became() {
        let said = b"* OK [COPYUID 77 3:4,9 101:103] Moved\r\n* 3 EXPUNGE\r\nA4 OK Done\r\n";
        assert_eq!(copied(said), Some((77, vec![(3, 101), (4, 102), (9, 103)])));
        let copy = b"A5 OK [COPYUID 5 12 40] Copied\r\n";
        assert_eq!(copied(copy), Some((5, vec![(12, 40)])));
        assert_eq!(copied(b"A6 OK Moved\r\n"), None);
    }

    #[test]
    fn any_of_several_criteria_nests_ors() {
        let criteria = ["A".to_owned(), "B".to_owned(), "C".to_owned()];
        assert_eq!(any_of(&criteria), "OR A OR B C");
        assert_eq!(any_of(&criteria[..1]), "A");
        assert_eq!(any_of(&[]), "ALL");
    }

    #[test]
    fn words_searched_are_quoted_or_sent_as_literals() {
        assert_eq!(search_text("say \"hi\"", true), "\"say \\\"hi\\\"\"");
        assert_eq!(search_text("città", true), "{6+}\r\ncittà");
        assert_eq!(search_text("città", false), "\"città\"");
    }
}
