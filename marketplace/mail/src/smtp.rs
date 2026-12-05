//! Sending a message through a mail server, as a mail client submits one (RFC 6409): TLS from
//! the start or STARTTLS, signing in with PLAIN or LOGIN, then the envelope and the message.

use std::io::{BufRead, BufReader, Read, Write};

use base64::Engine;

use crate::net::{self, Security, Server, Stream};

/// How to sign in to the server.
#[derive(Debug, Clone)]
pub struct Login {
    pub server: Server,
    pub username: String,
    pub password: String,
}

struct Connection {
    reader: BufReader<Stream>,
}

/// A server's reply: its code, and the text of its lines.
struct Reply {
    code: u16,
    lines: Vec<String>,
}

impl Reply {
    fn text(&self) -> String {
        self.lines.join(" ")
    }
}

impl Connection {
    fn read(&mut self) -> Result<Reply, String> {
        let mut lines = Vec::new();
        loop {
            let mut line = String::new();
            if self
                .reader
                .read_line(&mut line)
                .map_err(|error| error.to_string())?
                == 0
            {
                return Err("The server closed the connection".into());
            }
            let line = line.trim_end();
            let code = line
                .get(..3)
                .and_then(|code| code.parse().ok())
                .ok_or_else(|| format!("The server answered `{line}`"))?;
            let more = line.as_bytes().get(3) == Some(&b'-');
            lines.push(line.get(4..).unwrap_or_default().to_owned());
            if !more {
                return Ok(Reply { code, lines });
            }
        }
    }

    fn send(&mut self, line: &str) -> Result<(), String> {
        let stream = self.reader.get_mut();
        stream
            .write_all(format!("{line}\r\n").as_bytes())
            .and_then(|()| stream.flush())
            .map_err(|error| error.to_string())
    }

    /// Sends a command and expects a reply of one of `codes`; `what` names it when it fails.
    fn command(&mut self, line: &str, codes: &[u16], what: &str) -> Result<Reply, String> {
        self.send(line)?;
        let reply = self.read()?;
        if codes.contains(&reply.code) {
            Ok(reply)
        } else {
            Err(format!(
                "The server refused {what}: {} {}",
                reply.code,
                reply.text()
            ))
        }
    }
}

/// The name this computer says hello with: its address on the connection, as SMTP writes one.
fn hello_name(stream: &Stream) -> String {
    let local = match stream {
        Stream::Plain(tcp) => tcp.local_addr(),
        Stream::Tls(tls) => tls.sock.local_addr(),
    };
    match local.map(|address| address.ip()) {
        Ok(std::net::IpAddr::V4(ip)) => format!("[{ip}]"),
        Ok(std::net::IpAddr::V6(ip)) => format!("[IPv6:{ip}]"),
        Err(_) => "[127.0.0.1]".into(),
    }
}

fn hello(connection: &mut Connection) -> Result<Vec<String>, String> {
    let name = hello_name(connection.reader.get_ref());
    let reply = connection.command(&format!("EHLO {name}"), &[250], "the greeting")?;
    Ok(reply
        .lines
        .iter()
        .map(|line| line.to_ascii_uppercase())
        .collect())
}

fn open(login: &Login) -> Result<(Connection, Vec<String>), String> {
    let Server {
        host,
        port,
        security,
    } = &login.server;
    let tcp = net::tcp(host, *port)?;
    let stream = match security {
        Security::Tls => net::tls(host, tcp)?,
        Security::StartTls | Security::None => Stream::Plain(tcp),
    };
    let mut connection = Connection {
        reader: BufReader::new(stream),
    };
    let greeting = connection.read()?;
    if greeting.code != 220 {
        return Err(format!("The server is not ready: {}", greeting.text()));
    }
    let mut extensions = hello(&mut connection)?;
    if *security == Security::StartTls {
        connection.command("STARTTLS", &[220], "STARTTLS")?;
        let Stream::Plain(tcp) = connection.reader.into_inner() else {
            return Err("STARTTLS over TLS".into());
        };
        connection = Connection {
            reader: BufReader::new(net::tls(host, tcp)?),
        };
        extensions = hello(&mut connection)?;
    }
    Ok((connection, extensions))
}

fn sign_in(
    connection: &mut Connection,
    extensions: &[String],
    login: &Login,
) -> Result<(), String> {
    if login.username.is_empty() {
        return Ok(());
    }
    let mechanisms: Vec<&str> = extensions
        .iter()
        .find_map(|line| {
            line.strip_prefix("AUTH ")
                .or_else(|| line.strip_prefix("AUTH="))
        })
        .map(|list| list.split_whitespace().collect())
        .unwrap_or_default();
    let b64 = |text: &[u8]| base64::engine::general_purpose::STANDARD.encode(text);
    if mechanisms.contains(&"PLAIN") || !mechanisms.contains(&"LOGIN") {
        let token = b64(format!("\0{}\0{}", login.username, login.password).as_bytes());
        connection.command(&format!("AUTH PLAIN {token}"), &[235], "the sign-in")?;
    } else {
        connection.command("AUTH LOGIN", &[334], "the sign-in")?;
        connection.command(&b64(login.username.as_bytes()), &[334], "the sign-in")?;
        connection.command(&b64(login.password.as_bytes()), &[235], "the sign-in")?;
    }
    Ok(())
}

/// A message's bytes as DATA carries them: lines ending in CRLF, a dot doubled where one
/// starts a line, and the dot alone at the end.
fn stuffed(message: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(message.len() + 64);
    let mut start = true;
    let mut previous = 0u8;
    for &byte in message {
        if byte == b'\n' && previous != b'\r' {
            out.push(b'\r');
        }
        if start && byte == b'.' {
            out.push(b'.');
        }
        out.push(byte);
        start = byte == b'\n';
        previous = byte;
    }
    if !out.ends_with(b"\r\n") {
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(b".\r\n");
    out
}

/// Sends a message from `from` to `recipients`.
pub fn send(
    login: &Login,
    from: &str,
    recipients: &[String],
    message: &[u8],
) -> Result<(), String> {
    if recipients.is_empty() {
        return Err("Say whom the message goes to".into());
    }
    let (mut connection, extensions) = open(login)?;
    sign_in(&mut connection, &extensions, login)?;
    connection.command(&format!("MAIL FROM:<{from}>"), &[250], "the sender")?;
    for recipient in recipients {
        connection.command(&format!("RCPT TO:<{recipient}>"), &[250, 251], recipient)?;
    }
    connection.command("DATA", &[354], "the message")?;
    {
        let stream = connection.reader.get_mut();
        stream
            .write_all(&stuffed(message))
            .and_then(|()| stream.flush())
            .map_err(|error| error.to_string())?;
    }
    let reply = connection.read()?;
    if reply.code != 250 {
        return Err(format!("The server refused the message: {}", reply.text()));
    }
    let _ = connection.send("QUIT");
    let _ = connection.reader.get_mut().read(&mut [0; 64]);
    Ok(())
}

/// Signs in, to say whether it works.
pub fn check(login: &Login) -> Result<(), String> {
    let (mut connection, extensions) = open(login)?;
    sign_in(&mut connection, &extensions, login)?;
    let _ = connection.send("QUIT");
    Ok(())
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A mail server that takes one message, over plain TCP, and says what it heard.
    pub fn fake_server() -> (u16, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut writer = stream.try_clone().unwrap();
            let mut reader = BufReader::new(stream);
            let mut heard = Vec::new();
            writer.write_all(b"220 fake ESMTP\r\n").unwrap();
            let mut data = false;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 {
                    break;
                }
                let line = line.trim_end_matches("\r\n").to_owned();
                if data {
                    if line == "." {
                        data = false;
                        writer.write_all(b"250 queued\r\n").unwrap();
                    }
                    heard.push(line);
                    continue;
                }
                heard.push(line.clone());
                let reply: &[u8] = match line.split(' ').next().unwrap() {
                    "EHLO" => b"250-fake\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n",
                    "AUTH" => b"235 ok\r\n",
                    "MAIL" | "RCPT" => b"250 ok\r\n",
                    "DATA" => {
                        data = true;
                        b"354 go on\r\n"
                    }
                    "QUIT" => {
                        writer.write_all(b"221 bye\r\n").unwrap();
                        break;
                    }
                    _ => b"500 what\r\n",
                };
                writer.write_all(reply).unwrap();
            }
            heard
        });
        (port, server)
    }

    #[test]
    fn a_message_is_submitted_signed_in_with_its_envelope_and_dots_doubled() {
        let (port, server) = fake_server();
        let login = Login {
            server: Server {
                host: "127.0.0.1".into(),
                port,
                security: Security::None,
            },
            username: "ada".into(),
            password: "secret".into(),
        };
        send(
            &login,
            "ada@example.com",
            &["bob@example.com".into(), "carl@example.com".into()],
            b"Subject: Hi\r\n\r\nOne\n.two\r\n",
        )
        .unwrap();
        let heard = server.join().unwrap();
        assert!(heard[0].starts_with("EHLO ["));
        let plain = base64::engine::general_purpose::STANDARD.encode("\0ada\0secret");
        assert_eq!(heard[1], format!("AUTH PLAIN {plain}"));
        assert_eq!(
            heard[2..6],
            [
                "MAIL FROM:<ada@example.com>",
                "RCPT TO:<bob@example.com>",
                "RCPT TO:<carl@example.com>",
                "DATA"
            ]
        );
        assert_eq!(heard[6..11], ["Subject: Hi", "", "One", "..two", "."]);
        assert_eq!(heard.last().unwrap(), "QUIT");
    }

    #[test]
    fn dot_stuffing_ends_every_line_in_crlf() {
        assert_eq!(stuffed(b".a\nb"), b"..a\r\nb\r\n.\r\n");
        assert_eq!(stuffed(b"a\r\n"), b"a\r\n.\r\n");
    }
}
