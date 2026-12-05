//! A Google account: Gmail and Google Calendar through their APIs, with the account's OAuth
//! token. Gmail's labels are its folders; its messages are read as RFC 5322 bytes, as any
//! server's, and sent as such.

use base64::Engine;
use jiff::Timestamp;
use zerolux_extension::{Value, json};

use crate::{
    ical::{self, When},
    message,
    net::{self, Answer},
};

pub const AUTHORIZE: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const TOKEN: &str = "https://oauth2.googleapis.com/token";
/// All of Gmail (reading, sending, deleting for good) and the calendars.
pub const SCOPES: [&str; 2] = [
    "https://mail.google.com/",
    "https://www.googleapis.com/auth/calendar",
];
const GMAIL: &str = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR: &str = "https://www.googleapis.com/calendar/v3";
/// Gmail's own folder for every message but spam and trash.
pub const ALL: &str = "ALL";

/// Google's APIs, as one account reaches them.
pub struct Google {
    token: String,
    gmail: String,
    calendar: String,
}

/// Text as a URL's path segment or query value takes it.
pub fn encode(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn query(pairs: &[(&str, String)]) -> String {
    pairs
        .iter()
        .filter(|(_, value)| !value.is_empty())
        .map(|(key, value)| format!("{key}={}", encode(value)))
        .collect::<Vec<_>>()
        .join("&")
}

fn b64url() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
}

/// Gmail's snippets come with HTML's entities.
fn unentity(text: &str) -> String {
    text.replace("&#39;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

impl Google {
    pub fn new(token: String) -> Self {
        Self::at(token, GMAIL, CALENDAR)
    }

    /// Google's APIs at other addresses, as a test serves them.
    pub fn at(token: String, gmail: &str, calendar: &str) -> Self {
        Self {
            token,
            gmail: gmail.to_owned(),
            calendar: calendar.to_owned(),
        }
    }

    fn call(&self, method: &str, url: &str, body: Option<&Value>) -> Result<Value, String> {
        let auth = format!("Bearer {}", self.token);
        let mut headers = vec![("authorization", auth.as_str())];
        let text = body.map(Value::to_string);
        if text.is_some() {
            headers.push(("content-type", "application/json"));
        }
        let answer: Answer =
            net::request(method, url, &headers, text.as_deref().map(str::as_bytes))?;
        if answer.ok() {
            return answer.json();
        }
        let said = answer.json().ok().and_then(|json| {
            json["error"]["message"]
                .as_str()
                .or(json["error"].as_str())
                .map(str::to_owned)
        });
        Err(match answer.status {
            401 => "Google refused the sign-in: sign in again".into(),
            404 | 410 => "Google has no such thing any more".into(),
            status => format!(
                "Google said: {}",
                said.unwrap_or_else(|| format!("error {status}"))
            ),
        })
    }

    fn get(&self, url: &str) -> Result<Value, String> {
        self.call("GET", url, None)
    }

    // Gmail.

    /// The account's address, and where its history is.
    pub fn profile(&self) -> Result<(String, String), String> {
        let profile = self.get(&format!("{}/profile", self.gmail))?;
        Ok((
            profile["emailAddress"]
                .as_str()
                .unwrap_or_default()
                .to_owned(),
            profile["historyId"].as_str().unwrap_or_default().to_owned(),
        ))
    }

    fn label(&self, id: &str) -> Result<Value, String> {
        self.get(&format!("{}/labels/{}", self.gmail, encode(id)))
    }

    /// Unread in the inbox.
    pub fn unread(&self) -> Result<u64, String> {
        Ok(self.label("INBOX")?["messagesUnread"].as_u64().unwrap_or(0))
    }

    /// The labels people read as folders: Gmail's own, then theirs, with their counts.
    pub fn folders(&self) -> Result<Vec<Value>, String> {
        const OWN: [(&str, &str, &str); 7] = [
            ("INBOX", "Inbox", "inbox"),
            ("STARRED", "Starred", "flagged"),
            ("IMPORTANT", "Important", "important"),
            ("DRAFT", "Drafts", "drafts"),
            ("SENT", "Sent", "sent"),
            ("SPAM", "Spam", "junk"),
            ("TRASH", "Trash", "trash"),
        ];
        let labels = self.get(&format!("{}/labels", self.gmail))?;
        let mut theirs: Vec<(String, String)> = labels["labels"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|label| label["type"] == "user")
            .filter_map(|label| {
                Some((
                    label["id"].as_str()?.to_owned(),
                    label["name"].as_str()?.replace('/', " / "),
                ))
            })
            .collect();
        theirs.sort_by_key(|(_, name)| name.to_lowercase());
        let mut folders: Vec<Value> = OWN
            .iter()
            .map(|(id, name, role)| json!({"id": id, "name": name, "role": role}))
            .chain(std::iter::once(
                json!({"id": ALL, "name": "All mail", "role": "all"}),
            ))
            .chain(
                theirs
                    .into_iter()
                    .map(|(id, name)| json!({"id": id, "name": name, "role": null})),
            )
            .collect();
        // Their counts, a few at a time.
        std::thread::scope(|scope| {
            for chunk in folders.chunks_mut(8) {
                let read: Vec<_> = chunk
                    .iter()
                    .map(|folder| {
                        let id = folder["id"].as_str().unwrap_or_default().to_owned();
                        scope.spawn(move || (id != ALL).then(|| self.label(&id).ok()).flatten())
                    })
                    .collect();
                for (folder, read) in chunk.iter_mut().zip(read) {
                    let label = read.join().ok().flatten();
                    folder["unread"] =
                        json!(label.as_ref().and_then(|l| l["messagesUnread"].as_u64()));
                    folder["total"] =
                        json!(label.as_ref().and_then(|l| l["messagesTotal"].as_u64()));
                }
            }
        });
        Ok(folders)
    }

    /// A conversation's messages as lists show them, each where its labels put it.
    pub fn thread(&self, account: &str, thread: &str) -> Result<Vec<Value>, String> {
        let read = self.get(&format!(
            "{}/threads/{}?format=metadata{LISTED}",
            self.gmail,
            encode(thread)
        ))?;
        Ok(read["messages"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|message| summary_of(message, account, place_of(&labels_of(message))))
            .collect())
    }

    /// What a list shows of messages, read a few at a time.
    fn summaries(&self, ids: &[String], account: &str, folder: &str) -> Vec<Value> {
        let mut found = Vec::new();
        std::thread::scope(|scope| {
            for chunk in ids.chunks(10) {
                let read: Vec<_> = chunk
                    .iter()
                    .map(|id| {
                        scope.spawn(move || {
                            self.get(&format!(
                                "{}/messages/{}?format=metadata{LISTED}",
                                self.gmail,
                                encode(id)
                            ))
                        })
                    })
                    .collect();
                for read in read {
                    if let Ok(Ok(message)) = read.join() {
                        found.push(summary_of(&message, account, folder));
                    }
                }
            }
        });
        found
    }

    /// A page of a label's messages, the newest first.
    #[allow(clippy::too_many_arguments)]
    pub fn messages(
        &self,
        account: &str,
        folder: &str,
        words: &str,
        unread: bool,
        cursor: &str,
        limit: usize,
    ) -> Result<Value, String> {
        let mut q = words.trim().to_owned();
        if unread {
            q.push_str(" is:unread");
        }
        let label = if folder == ALL {
            String::new()
        } else {
            folder.to_owned()
        };
        let inside = matches!(folder, "SPAM" | "TRASH");
        let listed = self.get(&format!(
            "{}/messages?{}",
            self.gmail,
            query(&[
                ("maxResults", limit.clamp(1, 100).to_string()),
                ("pageToken", cursor.to_owned()),
                ("labelIds", label),
                ("q", q.trim().to_owned()),
                (
                    "includeSpamTrash",
                    if inside { "true".into() } else { String::new() }
                ),
            ])
        ))?;
        let ids: Vec<String> = listed["messages"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| m["id"].as_str().map(str::to_owned))
            .collect();
        let mut messages = self.summaries(&ids, account, folder);
        messages.sort_by_key(|m| std::cmp::Reverse(m["date"].as_i64()));
        Ok(
            json!({"messages": messages, "next": listed["nextPageToken"],
            "total": listed["resultSizeEstimate"]}),
        )
    }

    /// A message's bytes, and what Gmail knows of it.
    pub fn raw(&self, id: &str) -> Result<(Vec<u8>, Value), String> {
        let message = self.get(&format!(
            "{}/messages/{}?format=raw",
            self.gmail,
            encode(id)
        ))?;
        let raw = message["raw"].as_str().ok_or("Gmail gave no message")?;
        let bytes = b64url()
            .decode(raw.trim_end_matches('='))
            .map_err(|error| error.to_string())?;
        let labels = labels_of(&message);
        let has = |label: &str| labels.iter().any(|l| l == label);
        Ok((
            bytes,
            json!({"unread": has("UNREAD"), "flagged": has("STARRED"), "draft": has("DRAFT"),
                "thread": message["threadId"], "labels": labels,
                "received": message["internalDate"].as_str().and_then(|d| d.parse::<i64>().ok())}),
        ))
    }

    fn modify(&self, ids: &[String], add: &[&str], remove: &[&str]) -> Result<(), String> {
        if ids.is_empty() || (add.is_empty() && remove.is_empty()) {
            return Ok(());
        }
        self.call(
            "POST",
            &format!("{}/messages/batchModify", self.gmail),
            Some(&json!({"ids": ids, "addLabelIds": add, "removeLabelIds": remove})),
        )
        .map(drop)
    }

    pub fn mark(
        &self,
        ids: &[String],
        read: Option<bool>,
        flagged: Option<bool>,
    ) -> Result<(), String> {
        let (mut add, mut remove) = (Vec::new(), Vec::new());
        match read {
            Some(true) => remove.push("UNREAD"),
            Some(false) => add.push("UNREAD"),
            None => {}
        }
        match flagged {
            Some(true) => add.push("STARRED"),
            Some(false) => remove.push("STARRED"),
            None => {}
        }
        self.modify(ids, &add, &remove)
    }

    /// Moves messages from one label to another: to `archive` out of the inbox, to the trash,
    /// or out of it.
    pub fn move_to(&self, ids: &[String], to: &str, from: &str) -> Result<(), String> {
        if to == "TRASH" {
            for id in ids {
                self.call(
                    "POST",
                    &format!("{}/messages/{}/trash", self.gmail, encode(id)),
                    None,
                )?;
            }
            return Ok(());
        }
        if from == "TRASH" {
            for id in ids {
                self.call(
                    "POST",
                    &format!("{}/messages/{}/untrash", self.gmail, encode(id)),
                    None,
                )?;
            }
        }
        let add: Vec<&str> = match to {
            "archive" | ALL => vec![],
            label => vec![label],
        };
        let remove: Vec<&str> = match from {
            "" | ALL | "TRASH" | "STARRED" | "IMPORTANT" | "SENT" | "DRAFT" => {
                if to == "archive" {
                    vec!["INBOX"]
                } else {
                    vec![]
                }
            }
            label if label == to => vec![],
            label => vec![label],
        };
        self.modify(ids, &add, &remove)
    }

    /// Deletes messages: to the trash, or for good from it.
    pub fn delete(&self, ids: &[String]) -> Result<(), String> {
        for id in ids {
            let labels = self.get(&format!(
                "{}/messages/{}?format=minimal",
                self.gmail,
                encode(id)
            ))?;
            if labels_of(&labels).iter().any(|label| label == "TRASH") {
                self.call(
                    "DELETE",
                    &format!("{}/messages/{}", self.gmail, encode(id)),
                    None,
                )?;
            } else {
                self.call(
                    "POST",
                    &format!("{}/messages/{}/trash", self.gmail, encode(id)),
                    None,
                )?;
            }
        }
        Ok(())
    }

    /// Sends a message, in the thread of the one it answers.
    pub fn send(&self, bytes: &[u8], thread: Option<&str>) -> Result<String, String> {
        let mut body = json!({"raw": b64url().encode(bytes)});
        if let Some(thread) = thread {
            body["threadId"] = json!(thread);
        }
        let sent = self.call(
            "POST",
            &format!("{}/messages/send", self.gmail),
            Some(&body),
        )?;
        Ok(sent["id"].as_str().unwrap_or_default().to_owned())
    }

    /// A draft's own id, from its message's.
    fn draft_of(&self, message: &str) -> Result<Option<String>, String> {
        let mut page = String::new();
        for _ in 0..10 {
            let listed = self.get(&format!(
                "{}/drafts?{}",
                self.gmail,
                query(&[("maxResults", "100".into()), ("pageToken", page.clone())])
            ))?;
            for draft in listed["drafts"].as_array().into_iter().flatten() {
                if draft["message"]["id"] == message {
                    return Ok(draft["id"].as_str().map(str::to_owned));
                }
            }
            match listed["nextPageToken"].as_str() {
                Some(next) => page = next.to_owned(),
                None => break,
            }
        }
        Ok(None)
    }

    /// Keeps a draft, in place of an earlier one: its message's id.
    pub fn save_draft(
        &self,
        bytes: &[u8],
        thread: Option<&str>,
        replaces: Option<&str>,
    ) -> Result<String, String> {
        let mut message = json!({"raw": b64url().encode(bytes)});
        if let Some(thread) = thread {
            message["threadId"] = json!(thread);
        }
        let body = json!({"message": message});
        let earlier = match replaces {
            Some(id) => self.draft_of(id)?,
            None => None,
        };
        let saved = match earlier {
            Some(draft) => self.call(
                "PUT",
                &format!("{}/drafts/{}", self.gmail, encode(&draft)),
                Some(&body),
            )?,
            None => self.call("POST", &format!("{}/drafts", self.gmail), Some(&body))?,
        };
        Ok(saved["message"]["id"]
            .as_str()
            .unwrap_or_default()
            .to_owned())
    }

    /// Lets a draft go, by its message's id.
    pub fn drop_draft(&self, message: &str) -> Result<(), String> {
        if let Some(draft) = self.draft_of(message)? {
            self.call(
                "DELETE",
                &format!("{}/drafts/{}", self.gmail, encode(&draft)),
                None,
            )?;
        }
        Ok(())
    }

    /// What came to the inbox since a point of the history, and the point now. None when the
    /// point is too old and the history must start again.
    pub fn arrived(
        &self,
        account: &str,
        since: &str,
        limit: usize,
    ) -> Result<Option<(Vec<Value>, String)>, String> {
        let mut ids: Vec<String> = Vec::new();
        let mut page = String::new();
        let mut now = since.to_owned();
        for _ in 0..10 {
            let read = self.get(&format!(
                "{}/history?{}",
                self.gmail,
                query(&[
                    ("startHistoryId", since.to_owned()),
                    ("historyTypes", "messageAdded".into()),
                    ("labelId", "INBOX".into()),
                    ("pageToken", page.clone()),
                ])
            ));
            let history = match read {
                Ok(history) => history,
                Err(error) if error.contains("no such thing") => return Ok(None),
                Err(error) => return Err(error),
            };
            for record in history["history"].as_array().into_iter().flatten() {
                for added in record["messagesAdded"].as_array().into_iter().flatten() {
                    let labels = labels_of(&added["message"]);
                    if let Some(id) = added["message"]["id"].as_str()
                        && labels.iter().any(|l| l == "INBOX")
                        && !ids.iter().any(|known| known == id)
                    {
                        ids.push(id.to_owned());
                    }
                }
            }
            if let Some(id) = history["historyId"].as_str() {
                now = id.to_owned();
            }
            match history["nextPageToken"].as_str() {
                Some(next) => page = next.to_owned(),
                None => break,
            }
        }
        let skip = ids.len().saturating_sub(limit);
        let mut found = self.summaries(&ids[skip..], account, "INBOX");
        found.sort_by_key(|m| m["date"].as_i64());
        Ok(Some((found, now)))
    }

    // Calendar.

    pub fn calendars(&self, account: &str) -> Result<Vec<Value>, String> {
        let listed = self.get(&format!("{}/users/me/calendarList", self.calendar))?;
        Ok(listed["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| item["deleted"] != true)
            .map(|item| {
                let role = item["accessRole"].as_str().unwrap_or_default();
                json!({"id": item["id"], "account": account,
                    "name": item["summaryOverride"].as_str().or(item["summary"].as_str()).unwrap_or_default(),
                    "color": item["backgroundColor"], "writable": role == "owner" || role == "writer",
                    "primary": item["primary"] == true})
            })
            .collect())
    }

    pub fn events(
        &self,
        account: &str,
        calendar: &str,
        from: Timestamp,
        to: Timestamp,
        words: &str,
    ) -> Result<Vec<Value>, String> {
        let mut found = Vec::new();
        let mut page = String::new();
        for _ in 0..5 {
            let listed = self.get(&format!(
                "{}/calendars/{}/events?{}",
                self.calendar,
                encode(calendar),
                query(&[
                    ("timeMin", from.to_string()),
                    ("timeMax", to.to_string()),
                    ("singleEvents", "true".into()),
                    ("orderBy", "startTime".into()),
                    ("maxResults", "2500".into()),
                    ("q", words.trim().to_owned()),
                    ("pageToken", page.clone()),
                ])
            ))?;
            found.extend(
                listed["items"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|item| item["status"] != "cancelled")
                    .filter_map(|item| event_of(item, account, calendar)),
            );
            match listed["nextPageToken"].as_str() {
                Some(next) => page = next.to_owned(),
                None => break,
            }
        }
        Ok(found)
    }

    /// An event's series, for one of its occurrences; else the event itself.
    fn series(id: &str) -> &str {
        id.split_once('#').map(|(series, _)| series).unwrap_or(id)
    }

    fn event_url(&self, calendar: &str, id: &str) -> String {
        format!(
            "{}/calendars/{}/events/{}?sendUpdates=all",
            self.calendar,
            encode(calendar),
            encode(Self::series(id))
        )
    }

    pub fn create_event(
        &self,
        account: &str,
        calendar: &str,
        changes: &ical::Changes,
    ) -> Result<Value, String> {
        let made = self.call(
            "POST",
            &format!(
                "{}/calendars/{}/events?sendUpdates=all",
                self.calendar,
                encode(calendar)
            ),
            Some(&event_body(changes)),
        )?;
        event_of(&made, account, calendar).ok_or_else(|| "Google gave no event".into())
    }

    pub fn update_event(
        &self,
        account: &str,
        calendar: &str,
        id: &str,
        changes: &ical::Changes,
    ) -> Result<Value, String> {
        let url = self.event_url(calendar, id);
        let mut changes = changes.clone();
        if changes.start.is_some() && changes.end.is_none() {
            // A new start keeps the event as long as it was.
            let current = self.get(&url)?;
            let zone = ical::local_zone();
            let (start, end) = (when_of(&current["start"]), when_of(&current["end"]));
            if let (Some(start), Some(end), Some(new)) = (start, end, &changes.start) {
                let span = start.instant(&zone).duration_until(end.instant(&zone));
                changes.end = match new {
                    When::At(zoned) => zoned.checked_add(span).ok().map(When::At),
                    When::Day(day) => {
                        let days = (span.as_secs() / 86_400).max(1);
                        day.checked_add(jiff::Span::new().days(days))
                            .ok()
                            .map(When::Day)
                    }
                };
            }
        }
        let changed = self.call("PATCH", &url, Some(&event_body(&changes)))?;
        event_of(&changed, account, calendar).ok_or_else(|| "Google gave no event".into())
    }

    /// Answers an event's invitation as the account's own attendee, for its whole series.
    pub fn respond(
        &self,
        account: &str,
        calendar: &str,
        id: &str,
        email: &str,
        answer: &str,
    ) -> Result<Value, String> {
        if !matches!(answer, "accepted" | "tentative" | "declined") {
            return Err(format!(
                "Answer `accepted`, `tentative` or `declined`, not `{answer}`"
            ));
        }
        let url = self.event_url(calendar, id);
        let mut current = self.get(&url)?;
        let mut found = false;
        for attendee in current["attendees"].as_array_mut().into_iter().flatten() {
            let me = attendee["self"] == true
                || attendee["email"]
                    .as_str()
                    .is_some_and(|known| known.eq_ignore_ascii_case(email));
            if me {
                attendee["responseStatus"] = json!(answer);
                found = true;
            }
        }
        if !found {
            return Err("This invitation is not to this account".into());
        }
        let answered = self.call(
            "PATCH",
            &url,
            Some(&json!({"attendees": current["attendees"]})),
        )?;
        event_of(&answered, account, calendar).ok_or_else(|| "Google gave no event".into())
    }

    pub fn delete_event(&self, calendar: &str, id: &str) -> Result<(), String> {
        match self.call("DELETE", &self.event_url(calendar, id), None) {
            Err(error) if error.contains("no such thing") => Ok(()),
            other => other.map(drop),
        }
    }
}

fn labels_of(message: &Value) -> Vec<String> {
    message["labelIds"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|label| label.as_str().map(str::to_owned))
        .collect()
}

/// The headers a list reads of a message.
const LISTED: &str = "&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc\
&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID\
&metadataHeaders=In-Reply-To&metadataHeaders=References";

/// Where a message is, by its labels, as folders name places.
pub fn place_of(labels: &[String]) -> &'static str {
    ["INBOX", "DRAFT", "SENT", "SPAM", "TRASH"]
        .into_iter()
        .find(|label| labels.iter().any(|l| l == label))
        .unwrap_or(ALL)
}

/// A message's metadata as a list shows it.
fn summary_of(message: &Value, account: &str, folder: &str) -> Value {
    let mut header = String::new();
    for pair in message["payload"]["headers"]
        .as_array()
        .into_iter()
        .flatten()
    {
        header.push_str(&format!(
            "{}: {}\r\n",
            pair["name"].as_str().unwrap_or_default(),
            pair["value"]
                .as_str()
                .unwrap_or_default()
                .replace(['\r', '\n'], " ")
        ));
    }
    header.push_str("\r\n");
    let labels = labels_of(message);
    let has = |label: &str| labels.iter().any(|l| l == label);
    let mixed = message["payload"]["mimeType"] == "multipart/mixed";
    let mut summary = message::header(header.as_bytes()).summary(
        message["id"].as_str().unwrap_or_default(),
        account,
        folder,
        json!({"unread": has("UNREAD"), "flagged": has("STARRED"), "draft": has("DRAFT"),
            "preview": unentity(message["snippet"].as_str().unwrap_or_default()),
            "size": message["sizeEstimate"].as_u64().unwrap_or(0),
            "has_attachments": mixed, "thread": message["threadId"]}),
    );
    if let Some(at) = message["internalDate"]
        .as_str()
        .and_then(|d| d.parse::<i64>().ok())
    {
        summary["date"] = json!(at);
    }
    summary
}

fn when_of(time: &Value) -> Option<When> {
    if let Some(at) = time["dateTime"].as_str() {
        let instant: Timestamp = at.parse().ok()?;
        return Some(When::At(instant.to_zoned(jiff::tz::TimeZone::UTC)));
    }
    time["date"].as_str()?.parse().ok().map(When::Day)
}

fn time_of(when: &When) -> Value {
    match when {
        When::Day(day) => json!({"date": day.to_string()}),
        When::At(zoned) => json!({"dateTime": zoned.timestamp().to_string()}),
    }
}

fn event_body(changes: &ical::Changes) -> Value {
    let mut body = json!({});
    if let Some(title) = &changes.title {
        body["summary"] = json!(title);
    }
    if let Some(location) = &changes.location {
        body["location"] = json!(location);
    }
    if let Some(description) = &changes.description {
        body["description"] = json!(description);
    }
    if let Some(start) = &changes.start {
        body["start"] = time_of(start);
    }
    if let Some(end) = &changes.end {
        body["end"] = time_of(end);
    }
    if let Some(attendees) = &changes.attendees {
        body["attendees"] = json!(
            attendees
                .iter()
                .map(|email| json!({"email": email}))
                .collect::<Vec<_>>()
        );
    }
    body
}

/// A Google event as the views' `CalendarEvent`; an occurrence's id names its series first.
fn event_of(item: &Value, account: &str, calendar: &str) -> Option<Value> {
    let start = when_of(&item["start"])?;
    let end = when_of(&item["end"]).unwrap_or_else(|| start.clone());
    let id = item["id"].as_str()?;
    let series = item["recurringEventId"].as_str();
    let person = |who: &Value| json!({"email": who["email"], "name": who["displayName"].as_str().unwrap_or_default()});
    Some(json!({
        "id": match series { Some(series) => format!("{series}#{id}"), None => id.to_owned() },
        "account": account, "calendar": calendar,
        "title": item["summary"].as_str().unwrap_or_default(),
        "start": start.text(), "end": end.text(), "all_day": matches!(start, When::Day(_)),
        "location": item["location"].as_str().unwrap_or_default(),
        "description": item["description"].as_str().unwrap_or_default(),
        "attendees": item["attendees"].as_array().into_iter().flatten().map(|a| {
            let mut attendee = person(a);
            attendee["status"] = json!(match a["responseStatus"].as_str() {
                Some("needsAction") | None => "needs-action",
                Some(other) => other,
            });
            attendee
        }).collect::<Vec<_>>(),
        "organizer": item.get("organizer").map(person),
        "recurring": series.is_some() || item["recurrence"].is_array(),
        "url": item["htmlLink"],
        "link": item["hangoutLink"].as_str().map(str::to_owned).or_else(|| {
            item["conferenceData"]["entryPoints"].as_array().into_iter().flatten()
                .find(|entry| entry["entryPointType"] == "video")
                .and_then(|entry| entry["uri"].as_str().map(str::to_owned))
        }).or_else(|| crate::ical::meeting_link(&[
            "",
            item["location"].as_str().unwrap_or_default(),
            item["description"].as_str().unwrap_or_default(),
        ])),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::caldav::tests::fake_server;

    #[test]
    fn gmail_lists_a_label_with_what_its_metadata_says() {
        let (base, heard) = fake_server(vec![
            ("GET", "/gmail/messages?maxResults=50&labelIds=INBOX&q=plan%20is%3Aunread", 200,
                r#"{"messages":[{"id":"m1"}],"nextPageToken":"p2","resultSizeEstimate":3}"#.into()),
            ("GET", "/gmail/messages/m1?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=In-Reply-To&metadataHeaders=References", 200,
                r#"{"id":"m1","threadId":"t1","labelIds":["INBOX","UNREAD","STARRED"],"snippet":"Ada&#39;s plan","internalDate":"1793694600000","sizeEstimate":1200,
                "payload":{"mimeType":"multipart/mixed","headers":[{"name":"From","value":"Ada <ada@example.com>"},{"name":"Subject","value":"Plan"}]}}"#.into()),
        ]);
        let google = Google::at(
            "t0k".into(),
            &format!("{base}/gmail"),
            &format!("{base}/cal"),
        );
        let page = google
            .messages("acc", "INBOX", "plan", true, "", 50)
            .unwrap();
        let first = &page["messages"][0];
        assert_eq!(first["id"], "m1");
        assert_eq!(first["from"]["email"], "ada@example.com");
        assert_eq!(first["preview"], "Ada's plan");
        assert_eq!(first["unread"], true);
        assert_eq!(first["flagged"], true);
        assert_eq!(first["has_attachments"], true);
        assert_eq!(first["date"], 1_793_694_600_000i64);
        assert_eq!(page["next"], "p2");
        assert!(
            heard
                .lock()
                .unwrap()
                .iter()
                .all(|(method, _, _)| method == "GET")
        );
    }

    #[test]
    fn google_events_read_their_series_and_write_only_what_changes() {
        let (base, heard) = fake_server(vec![
            ("GET", "/cal/calendars/ada%40example.com/events?timeMin=2026-11-01T00%3A00%3A00Z&timeMax=2026-12-01T00%3A00%3A00Z&singleEvents=true&orderBy=startTime&maxResults=2500", 200,
                r#"{"items":[{"id":"e1_20261103","recurringEventId":"e1","summary":"Standup","start":{"dateTime":"2026-11-03T10:00:00+01:00"},"end":{"dateTime":"2026-11-03T10:15:00+01:00"},
                "attendees":[{"email":"bob@example.com","responseStatus":"needsAction"}]},{"id":"gone","status":"cancelled","start":{"date":"2026-11-04"}},
                {"id":"d1","summary":"Holiday","start":{"date":"2026-11-05"},"end":{"date":"2026-11-06"}}]}"#.into()),
            ("PATCH", "/cal/calendars/ada%40example.com/events/e1?sendUpdates=all", 200,
                r#"{"id":"e1","summary":"Standup B","start":{"dateTime":"2026-11-03T09:00:00Z"},"end":{"dateTime":"2026-11-03T09:15:00Z"}}"#.into()),
        ]);
        let google = Google::at(
            "t0k".into(),
            &format!("{base}/gmail"),
            &format!("{base}/cal"),
        );
        let events = google
            .events(
                "acc",
                "ada@example.com",
                "2026-11-01T00:00:00Z".parse().unwrap(),
                "2026-12-01T00:00:00Z".parse().unwrap(),
                "",
            )
            .unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["id"], "e1#e1_20261103");
        assert_eq!(events[0]["start"], "2026-11-03T09:00:00Z");
        assert_eq!(events[0]["recurring"], true);
        assert_eq!(events[0]["attendees"][0]["status"], "needs-action");
        assert_eq!(events[1]["all_day"], true);
        assert_eq!(events[1]["end"], "2026-11-06");
        let changed = google
            .update_event(
                "acc",
                "ada@example.com",
                "e1#e1_20261103",
                &ical::Changes {
                    title: Some("Standup B".into()),
                    ..ical::Changes::default()
                },
            )
            .unwrap();
        assert_eq!(changed["title"], "Standup B");
        let heard = heard.lock().unwrap();
        let patch = heard
            .iter()
            .find(|(method, _, _)| method == "PATCH")
            .unwrap();
        assert_eq!(patch.2, r#"{"summary":"Standup B"}"#);
    }
}
