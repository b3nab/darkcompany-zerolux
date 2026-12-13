//! What the module's tests run on besides the SDK's test kernel: folders of their own, and a mail
//! server speaking enough IMAP for the module.

use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    sync::Arc,
};

/// A folder of the test's own.
pub fn folder() -> std::path::PathBuf {
    let folder = std::env::temp_dir().join(format!("zerolux-mail-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&folder).unwrap();
    folder
}

/// A message as a fake mailbox holds it.
pub fn message(uid: u32, subject: &str, refers: &str) -> Vec<u8> {
    format!(
        "From: Dana <dana@example.com>\r\nTo: owner@example.com\r\nSubject: {subject}\r\n\
Date: Tue, 03 Nov 2026 09:30:00 +0000\r\nMessage-ID: <m{uid}@example.com>\r\n\
In-Reply-To: <{refers}>\r\nReferences: <{refers}>\r\n\r\nWords of message {uid}.\r\n"
    )
    .into_bytes()
}

/// A mail server on this computer speaking enough IMAP for the module: its folders, each with
/// its messages, the UID of each its place from 1, while the test runs. Its port.
pub fn imap_server(folders: Vec<(&'static str, Vec<Vec<u8>>)>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let folders = Arc::new(folders);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { break };
            let folders = folders.clone();
            std::thread::spawn(move || serve(stream, &folders));
        }
    });
    port
}

fn serve(stream: std::net::TcpStream, folders: &[(&str, Vec<Vec<u8>>)]) {
    let mut writer = stream.try_clone().unwrap();
    let mut reader = BufReader::new(stream);
    let mut selected: Option<usize> = None;
    let _ = writer.write_all(b"* OK fake IMAP\r\n");
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            return;
        }
        let line = line.trim_end();
        let mut words = line.splitn(3, ' ');
        let (tag, command) = (words.next().unwrap_or("*"), words.next().unwrap_or(""));
        let rest = words.next().unwrap_or("");
        let quoted = |text: &str| text.split('"').nth(1).unwrap_or(text).to_owned();
        let place = |name: &str| folders.iter().position(|(known, _)| *known == name);
        let mut out = Vec::<u8>::new();
        match command.to_ascii_uppercase().as_str() {
            "CAPABILITY" => out.extend(b"* CAPABILITY IMAP4rev1 UIDPLUS MOVE LITERAL+\r\n"),
            "LIST" => {
                for (name, _) in folders {
                    out.extend(format!("* LIST () \"/\" \"{name}\"\r\n").as_bytes());
                }
            }
            "STATUS" => {
                let name = quoted(rest);
                if let Some(at) = place(&name) {
                    let count = folders[at].1.len();
                    out.extend(
                        format!(
                            "* STATUS \"{name}\" (MESSAGES {count} UNSEEN 0 UIDVALIDITY 7 UIDNEXT {})\r\n",
                            count + 1
                        )
                        .as_bytes(),
                    );
                }
            }
            "SELECT" | "EXAMINE" => {
                selected = place(&quoted(rest));
                let count = selected.map_or(0, |at| folders[at].1.len());
                out.extend(
                    format!(
                        "* {count} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 7] UIDs\r\n\
* OK [UIDNEXT {}] next\r\n",
                        count + 1
                    )
                    .as_bytes(),
                );
            }
            "FETCH" => {
                let held = selected.map_or(&[][..], |at| &folders[at].1[..]);
                let set = rest.split(' ').next().unwrap_or("");
                for place in numbers(set, held.len() as u32) {
                    out.extend(format!("* {place} FETCH (UID {place})\r\n").as_bytes());
                }
            }
            "UID" => {
                let held = selected.map_or(&[][..], |at| &folders[at].1[..]);
                let mut parts = rest.splitn(3, ' ');
                let verb = parts.next().unwrap_or("").to_ascii_uppercase();
                let set = parts.next().unwrap_or("");
                let items = parts.next().unwrap_or("");
                match verb.as_str() {
                    "SEARCH" => {
                        let all: Vec<String> =
                            (1..=held.len()).map(|uid| uid.to_string()).collect();
                        out.extend(format!("* SEARCH {}\r\n", all.join(" ")).as_bytes());
                    }
                    "FETCH" => {
                        let part = items.contains("<0.");
                        for uid in numbers(set, held.len() as u32) {
                            let Some(bytes) = held.get(uid as usize - 1) else {
                                continue;
                            };
                            let shown = if part {
                                &bytes[..bytes.len().min(16384)]
                            } else {
                                &bytes[..]
                            };
                            out.extend(
                                format!(
                                    "* {uid} FETCH (UID {uid} FLAGS (\\Seen) \
INTERNALDATE \"03-Nov-2026 09:30:00 +0000\" RFC822.SIZE {} BODY[]{} {{{}}}\r\n",
                                    bytes.len(),
                                    if part { "<0>" } else { "" },
                                    shown.len()
                                )
                                .as_bytes(),
                            );
                            out.extend(shown);
                            out.extend(b")\r\n");
                        }
                    }
                    _ => {}
                }
            }
            "LOGOUT" => {
                let _ = writer.write_all(format!("* BYE\r\n{tag} OK bye\r\n").as_bytes());
                return;
            }
            _ => {}
        }
        out.extend(format!("{tag} OK done\r\n").as_bytes());
        if writer.write_all(&out).is_err() {
            return;
        }
    }
}

/// The numbers a set names (`3`, `1:5`, `7:*`, joined by commas), among `1..=last`.
fn numbers(set: &str, last: u32) -> Vec<u32> {
    let mut found = Vec::new();
    for member in set.split(',').filter(|member| !member.is_empty()) {
        let number = |text: &str| {
            if text == "*" {
                last
            } else {
                text.parse().unwrap_or(0)
            }
        };
        let (from, to) = match member.split_once(':') {
            Some((from, to)) => (number(from), number(to)),
            None => (number(member), number(member)),
        };
        found.extend(from.min(to)..=from.max(to));
    }
    found.retain(|n| (1..=last).contains(n));
    found
}
