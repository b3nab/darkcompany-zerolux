//! Messages as Mail shows them, read from the bytes servers keep (RFC 5322), and messages to
//! send, written as those bytes. Parsing is Stalwart's `mail-parser`: every charset, MIME
//! structure and encoded word a mailbox holds, with HTML read as text.

use mail_parser::{MessageParser, MimeHeaders};
use zerolux_extension::{Value, json};

/// A person's name and address.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mailbox {
    pub name: String,
    pub email: String,
}

impl Mailbox {
    pub fn json(&self) -> Value {
        json!({"name": self.name, "email": self.email})
    }
}

fn mailboxes(address: Option<&mail_parser::Address>) -> Vec<Mailbox> {
    address
        .into_iter()
        .flat_map(|address| address.iter())
        .filter_map(|addr| {
            let email = addr.address()?.trim().to_owned();
            Some(Mailbox {
                name: addr.name().unwrap_or_default().trim().to_owned(),
                email,
            })
        })
        .collect()
}

fn listed(address: Option<&mail_parser::Address>) -> Value {
    json!(
        mailboxes(address)
            .iter()
            .map(Mailbox::json)
            .collect::<Vec<_>>()
    )
}

/// Addresses as people write them, `Name <a@b.c>, d@e.f`, one by one; any that is no
/// address is refused.
pub fn parse_addresses(written: &[String]) -> Result<Vec<Mailbox>, String> {
    let mut found = Vec::new();
    for text in written {
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        let header = format!("To: {}\r\n\r\n", text.replace(['\r', '\n'], " "));
        let parsed = MessageParser::default()
            .parse(header.as_bytes())
            .ok_or_else(|| format!("`{text}` is not an address"))?;
        let these = mailboxes(parsed.to());
        if these.is_empty() || these.iter().any(|mailbox| !valid_email(&mailbox.email)) {
            return Err(format!("`{text}` is not an address"));
        }
        found.extend(these);
    }
    Ok(found)
}

fn valid_email(email: &str) -> bool {
    match email.rsplit_once('@') {
        Some((local, domain)) => {
            !local.is_empty()
                && !domain.is_empty()
                && !email
                    .chars()
                    .any(|c| c.is_whitespace() || c == '<' || c == '>')
        }
        None => false,
    }
}

/// What a list shows of a message, from its header or its whole bytes.
#[derive(Debug, Clone, Default)]
pub struct Header {
    pub from: Option<Mailbox>,
    pub to: Vec<Mailbox>,
    pub cc: Vec<Mailbox>,
    pub subject: String,
    /// In milliseconds; none when it says no date.
    pub date: Option<i64>,
    pub has_attachments: bool,
    pub message_id: Option<String>,
    /// The message it answers, and those before it, the first being where its thread began.
    pub in_reply_to: Option<String>,
    pub references: Vec<String>,
    /// The start of its text, where the bytes hold some.
    pub preview: String,
}

/// What a list shows of a message, from its header, or from its first bytes, which may hold
/// the start of its text too.
pub fn header(raw: &[u8]) -> Header {
    let Some(message) = MessageParser::default().parse_headers(raw) else {
        return Header::default();
    };
    let mixed = message.content_type().is_some_and(|kind| {
        kind.ctype().eq_ignore_ascii_case("multipart")
            && kind
                .subtype()
                .is_some_and(|sub| sub.eq_ignore_ascii_case("mixed"))
    });
    Header {
        from: mailboxes(message.from()).into_iter().next(),
        to: mailboxes(message.to()),
        cc: mailboxes(message.cc()),
        subject: message.subject().unwrap_or_default().trim().to_owned(),
        date: message.date().map(|date| date.to_timestamp() * 1000),
        has_attachments: mixed,
        message_id: message.message_id().map(str::to_owned),
        in_reply_to: message.in_reply_to().as_text().map(str::to_owned),
        references: message
            .references()
            .as_text_list()
            .map(|list| list.iter().map(|id| id.to_string()).collect())
            .unwrap_or_default(),
        preview: preview(raw),
    }
}

/// The start of a message's text, in one line, from its bytes, whole or cut.
pub fn preview(raw: &[u8]) -> String {
    let Some(message) = MessageParser::default().parse(raw) else {
        return String::new();
    };
    message
        .body_preview(200)
        .map(|preview| preview.split_whitespace().collect::<Vec<_>>().join(" "))
        .unwrap_or_default()
}

impl Header {
    /// Where its thread began, as far as it says: the first message it refers to, the one it
    /// answers, or itself.
    pub fn thread(&self) -> Option<&str> {
        self.references
            .first()
            .or(self.in_reply_to.as_ref())
            .or(self.message_id.as_ref())
            .map(String::as_str)
    }

    /// As `Summary` in the views' model, with what only the server knows given.
    pub fn summary(&self, id: &str, account: &str, folder: &str, rest: Value) -> Value {
        let mut summary = json!({"id": id, "account": account, "folder": folder,
            "from": self.from.as_ref().map(Mailbox::json),
            "to": self.to.iter().map(Mailbox::json).collect::<Vec<_>>(),
            "cc": self.cc.iter().map(Mailbox::json).collect::<Vec<_>>(),
            "subject": self.subject, "date": self.date.unwrap_or(0), "preview": self.preview,
            "message_id": self.message_id, "in_reply_to": self.in_reply_to,
            "references": self.references, "thread": self.thread(),
            "unread": false, "flagged": false, "draft": false,
            "has_attachments": self.has_attachments, "size": 0});
        for (key, value) in rest.as_object().into_iter().flatten() {
            summary[key] = value.clone();
        }
        summary
    }
}

/// A message's text, whole: its plain parts, or its HTML ones as text.
fn text_of(message: &mail_parser::Message) -> String {
    (0..message.text_body_count())
        .filter_map(|at| message.body_text(at))
        .map(|part| part.replace("\r\n", "\n").trim_end().to_owned())
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// A message whole, as `Message` in the views' model (without what only the server knows:
/// its id, folder and flags), or none when the bytes are no message.
pub fn full(raw: &[u8]) -> Option<Value> {
    let message = MessageParser::default().parse(raw)?;
    let attachments: Vec<Value> = message
        .attachments()
        .enumerate()
        .map(|(index, part)| {
            json!({"index": index, "name": attachment_name(part, index),
                "content_type": content_type(part), "size": part.contents().len()})
        })
        .collect();
    let references: Vec<String> = message
        .references()
        .as_text_list()
        .map(|list| list.iter().map(|id| id.to_string()).collect())
        .unwrap_or_default();
    Some(json!({
        "from": mailboxes(message.from()).first().map(Mailbox::json),
        "to": listed(message.to()),
        "cc": listed(message.cc()),
        "bcc": listed(message.bcc()),
        "reply_to": listed(message.reply_to()),
        "subject": message.subject().unwrap_or_default().trim(),
        "date": message.date().map(|date| date.to_timestamp() * 1000).unwrap_or(0),
        "text": text_of(&message),
        "html": html_of(&message),
        "preview": message
            .body_preview(160)
            .map(|preview| preview.split_whitespace().collect::<Vec<_>>().join(" "))
            .unwrap_or_default(),
        "attachments": attachments.clone(),
        "has_attachments": !attachments.is_empty(),
        "message_id": message.message_id(),
        "in_reply_to": message.in_reply_to().as_text(),
        "references": references,
        "size": raw.len(),
    }))
}

/// A message's HTML, when it has some of its own: all its inline images (`cid:`) carried in it,
/// as nothing loads from elsewhere where it is shown.
fn html_of(message: &mail_parser::Message) -> Option<String> {
    use base64::Engine;
    let part = message.html_bodies().next()?;
    let mail_parser::PartType::Html(html) = &part.body else {
        return None;
    };
    let mut html = html.to_string();
    // An HTML part with nothing to see, as some programs send beside the words in plain
    // text: the message is its text.
    if shows_nothing(&html) {
        return None;
    }
    for part in message.attachments() {
        let Some(id) = part.content_id() else {
            continue;
        };
        let id = id.trim_matches(['<', '>']);
        let reference = format!("cid:{id}");
        let bytes = part.contents();
        if !html.contains(&reference) {
            continue;
        }
        let data = format!(
            "data:{};base64,{}",
            content_type(part),
            base64::engine::general_purpose::STANDARD.encode(bytes)
        );
        html = html.replace(&reference, &data);
    }
    Some(html)
}

/// Whether an HTML body holds neither words nor pictures.
fn shows_nothing(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    !["<img", "<svg", "<video", "<picture", "background"]
        .iter()
        .any(|shown| lower.contains(shown))
        && mail_parser::decoders::html::html_to_text(html)
            .trim()
            .is_empty()
}

/// The remote images an HTML body shows, each as its `src` is written and as its address.
pub fn remote_images(html: &str) -> Vec<(String, String)> {
    let lower = html.to_ascii_lowercase();
    let mut found: Vec<(String, String)> = Vec::new();
    let mut from = 0;
    while let Some(at) = lower[from..].find("<img") {
        let start = from + at;
        let end = lower[start..]
            .find('>')
            .map_or(lower.len(), |end| start + end);
        from = end;
        let tag = &lower[start..end];
        let Some(src) = tag.find("src=") else {
            continue;
        };
        let value_at = start + src + 4;
        let quote = html[value_at..].chars().next().unwrap_or(' ');
        let (value_start, stop): (usize, &[char]) = match quote {
            '"' => (value_at + 1, &['"']),
            '\'' => (value_at + 1, &['\'']),
            _ => (value_at, &[' ', '>', '\t', '\n']),
        };
        let value_end = html[value_start..]
            .find(stop)
            .map_or(html.len(), |end| value_start + end);
        let written = html[value_start..value_end].to_owned();
        let address = written.replace("&amp;", "&");
        let remote = address.starts_with("https://") || address.starts_with("http://");
        if remote && !found.iter().any(|(known, _)| *known == written) {
            found.push((written, address));
        }
    }
    found
}

/// An HTML body with all its remote images carried in it as `data:`, fetched with `fetch` (their
/// type and bytes), a few at a time; one that cannot be fetched stays as it was.
pub fn inline_remote(
    html: &str,
    fetch: impl Fn(&str) -> Option<(String, Vec<u8>)> + Sync,
) -> String {
    use base64::Engine;
    let wanted = remote_images(html);
    let fetched: Vec<Option<(String, Vec<u8>)>> = std::thread::scope(|scope| {
        wanted
            .chunks(6)
            .flat_map(|chunk| {
                let running: Vec<_> = chunk
                    .iter()
                    .map(|(_, address)| scope.spawn(|| fetch(address)))
                    .collect();
                running
                    .into_iter()
                    .map(|handle| handle.join().ok().flatten())
                    .collect::<Vec<_>>()
            })
            .collect()
    });
    let mut html = html.to_owned();
    for ((written, _), got) in wanted.iter().zip(fetched) {
        let Some((kind, bytes)) = got else { continue };
        if !kind.starts_with("image/") {
            continue;
        }
        let data = format!(
            "data:{kind};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&bytes)
        );
        html = html.replace(written.as_str(), &data);
    }
    html
}

fn content_type(part: &mail_parser::MessagePart) -> String {
    part.content_type()
        .map(|kind| match kind.subtype() {
            Some(sub) => format!("{}/{}", kind.ctype(), sub),
            None => kind.ctype().to_owned(),
        })
        .unwrap_or_else(|| "application/octet-stream".into())
        .to_ascii_lowercase()
}

fn attachment_name(part: &mail_parser::MessagePart, index: usize) -> String {
    part.attachment_name()
        .map(|name| name.replace(['/', '\\'], "_").trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| {
            let kind = content_type(part);
            let extension = match kind.as_str() {
                "message/rfc822" => "eml",
                "text/calendar" => "ics",
                "application/pdf" => "pdf",
                "image/png" => "png",
                "image/jpeg" => "jpg",
                _ => "bin",
            };
            format!("attachment-{}.{extension}", index + 1)
        })
}

/// A file that goes with a message.
#[derive(Debug, Clone)]
pub struct File {
    pub name: String,
    pub content_type: String,
    pub bytes: Vec<u8>,
}

/// One of a message's attachments, by its place among them.
pub fn attachment(raw: &[u8], index: usize) -> Result<File, String> {
    let message = MessageParser::default()
        .parse(raw)
        .ok_or("The message cannot be read")?;
    let part = message
        .attachments()
        .nth(index)
        .ok_or_else(|| format!("The message has no attachment {index}"))?;
    let bytes = match part.message() {
        // A message attached is given as it was.
        Some(inner) => inner.raw_message().to_vec(),
        None => part.contents().to_vec(),
    };
    Ok(File {
        name: attachment_name(part, index),
        content_type: content_type(part),
        bytes,
    })
}

/// Every attachment of a message, to forward it.
pub fn attachments(raw: &[u8]) -> Vec<File> {
    let count = MessageParser::default()
        .parse(raw)
        .map(|message| message.attachment_count())
        .unwrap_or(0);
    (0..count)
        .filter_map(|index| attachment(raw, index).ok())
        .collect()
}

/// A message to write.
#[derive(Debug, Clone, Default)]
pub struct Outgoing {
    pub from: Option<Mailbox>,
    pub to: Vec<Mailbox>,
    pub cc: Vec<Mailbox>,
    pub bcc: Vec<Mailbox>,
    pub subject: String,
    pub text: String,
    pub in_reply_to: Option<String>,
    pub references: Vec<String>,
    pub files: Vec<File>,
}

impl Outgoing {
    /// Everyone it goes to.
    pub fn recipients(&self) -> Vec<String> {
        let mut all: Vec<String> = Vec::new();
        for mailbox in self.to.iter().chain(&self.cc).chain(&self.bcc) {
            if !all
                .iter()
                .any(|known| known.eq_ignore_ascii_case(&mailbox.email))
            {
                all.push(mailbox.email.clone());
            }
        }
        all
    }

    /// Its bytes and its Message-ID. `bcc` says whether those in Bcc are written in it: in a
    /// copy kept for the sender, never in what goes out.
    pub fn write(&self, bcc: bool, message_id: &str) -> Result<Vec<u8>, String> {
        let address = |mailboxes: &[Mailbox]| {
            mail_builder::headers::address::Address::new_list(
                mailboxes
                    .iter()
                    .map(|mailbox| {
                        mail_builder::headers::address::Address::new_address(
                            Some(mailbox.name.clone()).filter(|name| !name.is_empty()),
                            mailbox.email.clone(),
                        )
                    })
                    .collect(),
            )
        };
        let from = self.from.as_ref().ok_or("A message needs its sender")?;
        let mut builder = mail_builder::MessageBuilder::new()
            .from(address(std::slice::from_ref(from)))
            .subject(self.subject.clone())
            .message_id(message_id.to_owned())
            .text_body(self.text.replace("\r\n", "\n").replace('\n', "\r\n"));
        if !self.to.is_empty() {
            builder = builder.to(address(&self.to));
        }
        if !self.cc.is_empty() {
            builder = builder.cc(address(&self.cc));
        }
        if bcc && !self.bcc.is_empty() {
            builder = builder.bcc(address(&self.bcc));
        }
        if let Some(answered) = &self.in_reply_to {
            builder = builder.in_reply_to(answered.clone());
        }
        if !self.references.is_empty() {
            builder = builder.references(self.references.clone());
        }
        for file in &self.files {
            builder = builder.attachment(
                file.content_type.clone(),
                file.name.clone(),
                file.bytes.clone(),
            );
        }
        builder.write_to_vec().map_err(|error| error.to_string())
    }
}

/// A new Message-ID, in the sender's domain.
pub fn new_message_id(email: &str) -> String {
    let domain = email
        .rsplit_once('@')
        .map(|(_, domain)| domain)
        .filter(|domain| !domain.is_empty())
        .unwrap_or("zerolux.local");
    format!("{}@{domain}", uuid::Uuid::new_v4().simple())
}

/// A subject answered or forwarded, its prefix written once.
pub fn prefixed(prefix: &str, subject: &str) -> String {
    let subject = subject.trim();
    let lower = subject.to_lowercase();
    let short = prefix.trim_end_matches(':').to_lowercase();
    if lower.starts_with(&format!("{short}:")) {
        subject.to_owned()
    } else {
        format!("{prefix} {subject}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIXED: &[u8] = b"From: =?UTF-8?Q?Ren=C3=A9e?= <renee@example.com>\r\n\
To: Ada <ada@example.com>, bob@example.com\r\n\
Cc: carl@example.com\r\n\
Subject: =?ISO-8859-1?Q?R=E9sum=E9?=\r\n\
Date: Tue, 03 Nov 2026 09:30:00 +0100\r\n\
Message-ID: <one@example.com>\r\n\
References: <zero@example.com>\r\n\
In-Reply-To: <zero@example.com>\r\n\
MIME-Version: 1.0\r\n\
Content-Type: multipart/mixed; boundary=\"b\"\r\n\
\r\n\
--b\r\n\
Content-Type: text/html; charset=utf-8\r\n\
\r\n\
<p>Hello <b>Ada</b></p><p>See the file.</p>\r\n\
--b\r\n\
Content-Type: application/pdf; name=\"plan.pdf\"\r\n\
Content-Disposition: attachment; filename=\"plan.pdf\"\r\n\
Content-Transfer-Encoding: base64\r\n\
\r\n\
JVBERi0xLjQK\r\n\
--b--\r\n";

    #[test]
    fn a_message_reads_with_its_charsets_html_as_text_and_attachments() {
        let message = full(MIXED).unwrap();
        assert_eq!(
            message["from"],
            json!({"name": "Renée", "email": "renee@example.com"})
        );
        assert_eq!(message["subject"], "Résumé");
        assert_eq!(message["to"].as_array().unwrap().len(), 2);
        assert_eq!(message["cc"][0]["email"], "carl@example.com");
        assert_eq!(message["date"], json!(1_793_694_600_000i64));
        let text = message["text"].as_str().unwrap();
        assert!(text.contains("Hello Ada") && !text.contains("<p>"));
        assert!(message["html"].as_str().unwrap().contains("<b>Ada</b>"));
        assert_eq!(message["attachments"][0]["name"], "plan.pdf");
        assert_eq!(message["attachments"][0]["content_type"], "application/pdf");
        assert_eq!(message["message_id"], "one@example.com");
        assert_eq!(message["references"], json!(["zero@example.com"]));
        let file = attachment(MIXED, 0).unwrap();
        assert_eq!(file.bytes, b"%PDF-1.4\n");
        assert!(attachment(MIXED, 1).is_err());
    }

    #[test]
    fn an_html_part_with_nothing_to_see_leaves_the_message_to_its_text() {
        let raw = |html: &str| {
            format!(
                "From: a@example.test\r\nSubject: s\r\nMIME-Version: 1.0\r\n\
Content-Type: multipart/alternative; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\n\
The words are here.\r\n--b\r\nContent-Type: text/html\r\n\r\n{html}\r\n--b--\r\n"
            )
        };
        let empty = full(
            raw("<html><head><style>p{margin:0}</style></head><body bgcolor=\"#ffffff\"> <div></div>&nbsp;</body></html>")
                .as_bytes(),
        )
        .unwrap();
        assert!(empty["html"].is_null());
        assert_eq!(empty["text"], "The words are here.");
        // Words, or a picture alone, are something to see.
        for html in ["<p>Hello</p>", "<img src=\"cid:logo\">"] {
            let shown = full(raw(html).as_bytes()).unwrap();
            assert!(shown["html"].is_string(), "{html}");
        }
    }

    #[test]
    fn inline_images_travel_in_the_html_and_a_cut_message_still_previews() {
        let raw = b"From: a@example.com\r\nSubject: Logo\r\nMIME-Version: 1.0\r\n\
Content-Type: multipart/related; boundary=\"r\"\r\n\r\n--r\r\nContent-Type: text/html\r\n\r\n\
<p>Hi <img src=\"cid:logo@x\"></p>\r\n--r\r\nContent-Type: image/png\r\nContent-ID: <logo@x>\r\n\
Content-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n--r--\r\n";
        let message = full(raw).unwrap();
        let html = message["html"].as_str().unwrap();
        assert!(html.contains("src=\"data:image/png;base64,iVBORw0KGgo"));
        assert!(!html.contains("cid:"));
        // A plain message has no HTML of its own.
        let plain = full(b"From: a@example.com\r\nSubject: Hi\r\n\r\nJust text\r\n").unwrap();
        assert!(plain["html"].is_null());
        // The first bytes of a message, cut anywhere, still say how it starts.
        let cut = &MIXED[..MIXED.len() * 3 / 4];
        assert!(header(cut).preview.starts_with("Hello Ada"));
    }

    #[test]
    fn remote_images_are_carried_in_when_asked_and_others_stay() {
        let html = "<p><img src=\"https://cdn.example/a.png?x=1&amp;y=2\" alt=a>\
<IMG SRC='http://cdn.example/b.gif'><img src=data:image/png;base64,AA><img src=\"https://cdn.example/gone.png\"></p>";
        let found = remote_images(html);
        assert_eq!(found.len(), 3);
        assert_eq!(found[0].1, "https://cdn.example/a.png?x=1&y=2");
        let inlined = inline_remote(html, |address| match address {
            "https://cdn.example/a.png?x=1&y=2" => Some(("image/png".into(), vec![1, 2])),
            "http://cdn.example/b.gif" => Some(("text/html".into(), b"<html>".to_vec())),
            _ => None,
        });
        assert!(inlined.contains("src=\"data:image/png;base64,AQI=\""));
        // What is not an image, or cannot be reached, stays where it was.
        assert!(inlined.contains("http://cdn.example/b.gif"));
        assert!(inlined.contains("https://cdn.example/gone.png"));
    }

    #[test]
    fn a_long_message_is_read_whole() {
        let words = "word ".repeat(80_000);
        let raw = format!("From: a@example.com\r\nSubject: Long\r\n\r\n{words}the end\r\n");
        let text = full(raw.as_bytes()).unwrap()["text"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(text.len() > 400_000);
        assert!(text.ends_with("the end"));
    }

    #[test]
    fn every_inline_image_travels_in_the_html_whatever_they_weigh() {
        use base64::Engine;
        let picture = base64::engine::general_purpose::STANDARD.encode(vec![7u8; 3 * 1024 * 1024]);
        let raw = format!(
            "From: a@example.com\r\nSubject: Photos\r\nMIME-Version: 1.0\r\n\
Content-Type: multipart/related; boundary=\"r\"\r\n\r\n--r\r\nContent-Type: text/html\r\n\r\n\
<p><img src=\"cid:one@x\"><img src=\"cid:two@x\"></p>\r\n\
--r\r\nContent-Type: image/png\r\nContent-ID: <one@x>\r\nContent-Transfer-Encoding: base64\r\n\r\n{picture}\r\n\
--r\r\nContent-Type: image/png\r\nContent-ID: <two@x>\r\nContent-Transfer-Encoding: base64\r\n\r\n{picture}\r\n--r--\r\n"
        );
        let message = full(raw.as_bytes()).unwrap();
        let html = message["html"].as_str().unwrap();
        assert!(!html.contains("cid:"));
        assert_eq!(html.matches("data:image/png;base64,").count(), 2);
    }

    #[test]
    fn every_remote_image_is_carried_in_whatever_their_number_and_weight() {
        let html: String = (0..40)
            .map(|at| format!("<img src=\"https://cdn.example/{at}.png\">"))
            .collect();
        let inlined = inline_remote(&html, |_| Some(("image/png".into(), vec![1u8; 512 * 1024])));
        assert!(!inlined.contains("https://cdn.example/"));
        assert_eq!(inlined.matches("data:image/png;base64,").count(), 40);
    }

    #[test]
    fn a_header_alone_says_what_a_list_shows() {
        let end = MIXED.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
        let header = header(&MIXED[..end]);
        assert_eq!(header.from.unwrap().email, "renee@example.com");
        assert_eq!(header.subject, "Résumé");
        assert!(header.has_attachments);
        assert_eq!(header.date, Some(1_793_694_600_000));
    }

    #[test]
    fn addresses_are_read_as_written_and_refused_when_not_addresses() {
        let found = parse_addresses(&[
            "Ada Lovelace <ada@example.com>, bob@example.com".into(),
            "\"Smith, Carl\" <carl@example.com>".into(),
            " ".into(),
        ])
        .unwrap();
        let emails: Vec<_> = found.iter().map(|m| m.email.as_str()).collect();
        assert_eq!(
            emails,
            ["ada@example.com", "bob@example.com", "carl@example.com"]
        );
        assert_eq!(found[2].name, "Smith, Carl");
        assert!(parse_addresses(&["not an address".into()]).is_err());
    }

    #[test]
    fn a_message_written_reads_back_without_bcc_unless_kept() {
        let outgoing = Outgoing {
            from: Some(Mailbox {
                name: "Ada".into(),
                email: "ada@example.com".into(),
            }),
            to: vec![Mailbox {
                name: String::new(),
                email: "bob@example.com".into(),
            }],
            bcc: vec![Mailbox {
                name: String::new(),
                email: "eve@example.com".into(),
            }],
            subject: "Città".into(),
            text: "Line one\nLine two".into(),
            in_reply_to: Some("zero@example.com".into()),
            references: vec!["zero@example.com".into()],
            files: vec![File {
                name: "notes.txt".into(),
                content_type: "text/plain".into(),
                bytes: b"notes".to_vec(),
            }],
            ..Outgoing::default()
        };
        assert_eq!(
            outgoing.recipients(),
            ["bob@example.com", "eve@example.com"]
        );
        let sent = outgoing.write(false, "new@example.com").unwrap();
        let read = full(&sent).unwrap();
        assert_eq!(read["subject"], "Città");
        assert_eq!(read["bcc"], json!([]));
        assert_eq!(read["in_reply_to"], "zero@example.com");
        assert_eq!(read["message_id"], "new@example.com");
        assert!(
            read["text"]
                .as_str()
                .unwrap()
                .contains("Line one\nLine two")
        );
        assert_eq!(attachment(&sent, 0).unwrap().bytes, b"notes");
        let kept = full(&outgoing.write(true, "new@example.com").unwrap()).unwrap();
        assert_eq!(kept["bcc"][0]["email"], "eve@example.com");
    }

    #[test]
    fn answers_and_forwards_are_prefixed_once() {
        assert_eq!(prefixed("Re:", "Plan"), "Re: Plan");
        assert_eq!(prefixed("Re:", "RE: Plan"), "RE: Plan");
        assert_eq!(prefixed("Fwd:", "Re: Plan"), "Fwd: Re: Plan");
    }
}
