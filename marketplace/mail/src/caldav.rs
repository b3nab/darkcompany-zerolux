//! Calendars on a CalDAV server (RFC 4791), as Stalwart, Fastmail, iCloud, Nextcloud and
//! Radicale keep them: found from the server's address, read for a range of time, and their
//! events added, changed and deleted.
//!
//! Calendars and events are known by their addresses, which never leave the server's origin:
//! an address elsewhere is refused, so the account's password goes nowhere else.

use base64::Engine;
use jiff::Timestamp;
use zerolux_extension::{Value, json};

use crate::{
    ical,
    net::{self, Answer},
};

const DAV: &str = "DAV:";
const CALDAV: &str = "urn:ietf:params:xml:ns:caldav";
const APPLE: &str = "http://apple.com/ns/ical/";

/// How to reach a CalDAV server: its address (any the discovery starts from) and the sign-in.
#[derive(Debug, Clone)]
pub struct Login {
    pub url: String,
    pub username: String,
    pub password: String,
}

/// `scheme://host:port` of an address.
fn origin(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let host = rest.split(['/', '?', '#']).next()?;
    (!host.is_empty()).then(|| {
        format!(
            "{}://{}",
            scheme.to_ascii_lowercase(),
            host.to_ascii_lowercase()
        )
    })
}

/// An address the server gave, whole: a path is on the origin of `base`.
fn absolute(base: &str, href: &str) -> String {
    let href = href.trim();
    if href.contains("://") {
        return href.to_owned();
    }
    let origin = origin(base).unwrap_or_default();
    if href.starts_with('/') {
        format!("{origin}{href}")
    } else {
        let folder = base
            .rsplit_once('/')
            .map(|(folder, _)| folder)
            .unwrap_or(base);
        format!("{folder}/{href}")
    }
}

/// Refuses an address outside the server's origin.
pub fn within(login: &Login, home: &str, url: &str) -> Result<(), String> {
    let at = origin(url);
    if at.is_some() && (at == origin(home) || at == origin(&login.url)) {
        Ok(())
    } else {
        Err(format!("`{url}` is not on this account's server"))
    }
}

fn authorization(login: &Login) -> String {
    let pair = format!("{}:{}", login.username, login.password);
    format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(pair)
    )
}

/// A request to the server, following its redirects with the same method, as WebDAV does.
fn dav(
    login: &Login,
    method: &str,
    url: &str,
    headers: &[(&str, &str)],
    body: Option<&str>,
) -> Result<(String, Answer), String> {
    let auth = authorization(login);
    let mut url = url.to_owned();
    for _ in 0..5 {
        let mut all = vec![("authorization", auth.as_str())];
        if body.is_some() && !headers.iter().any(|(name, _)| *name == "content-type") {
            all.push(("content-type", "application/xml; charset=utf-8"));
        }
        all.extend_from_slice(headers);
        let answer = net::request(method, &url, &all, body.map(str::as_bytes))?;
        match (answer.status, &answer.location) {
            (301 | 302 | 303 | 307 | 308, Some(location)) => url = absolute(&url, location),
            (401, _) => return Err("The calendar server refused the sign-in".into()),
            _ => return Ok((url, answer)),
        }
    }
    Err("The calendar server redirects without end".into())
}

/// A property a server gave, with what it holds.
#[derive(Debug, Default)]
struct Prop {
    name: String,
    text: String,
    hrefs: Vec<String>,
    /// The names of the elements it holds, at any depth.
    holds: Vec<String>,
    /// The components it names, as `supported-calendar-component-set` does.
    components: Vec<String>,
}

#[derive(Debug, Default)]
struct Response {
    href: String,
    props: Vec<Prop>,
}

impl Response {
    fn prop(&self, name: &str) -> Option<&Prop> {
        self.props.iter().find(|prop| prop.name == name)
    }
}

fn is(node: &roxmltree::Node, namespace: &str, name: &str) -> bool {
    node.is_element()
        && node.tag_name().name() == name
        && node.tag_name().namespace() == Some(namespace)
}

/// What a 207 Multi-Status says: each resource with the properties it has.
fn multistatus(xml: &str) -> Result<Vec<Response>, String> {
    let document = roxmltree::Document::parse(xml)
        .map_err(|error| format!("The calendar server answered what is not XML: {error}"))?;
    let mut found = Vec::new();
    for response in document.descendants().filter(|n| is(n, DAV, "response")) {
        let href = response
            .children()
            .find(|n| is(n, DAV, "href"))
            .and_then(|n| n.text())
            .unwrap_or_default()
            .trim()
            .to_owned();
        let mut props = Vec::new();
        for propstat in response.children().filter(|n| is(n, DAV, "propstat")) {
            let fine = propstat
                .children()
                .find(|n| is(n, DAV, "status"))
                .and_then(|n| n.text())
                .is_none_or(|status| status.contains(" 200"));
            if !fine {
                continue;
            }
            for prop in propstat.children().filter(|n| is(n, DAV, "prop")) {
                for element in prop.children().filter(roxmltree::Node::is_element) {
                    props.push(Prop {
                        name: element.tag_name().name().to_owned(),
                        text: element
                            .descendants()
                            .filter(roxmltree::Node::is_text)
                            .filter_map(|n| n.text())
                            .collect::<String>()
                            .trim()
                            .to_owned(),
                        hrefs: element
                            .descendants()
                            .filter(|n| is(n, DAV, "href"))
                            .filter_map(|n| n.text().map(|t| t.trim().to_owned()))
                            .collect(),
                        holds: element
                            .descendants()
                            .skip(1)
                            .filter(roxmltree::Node::is_element)
                            .map(|n| n.tag_name().name().to_owned())
                            .collect(),
                        components: element
                            .descendants()
                            .filter(|n| is(n, CALDAV, "comp"))
                            .filter_map(|n| n.attribute("name").map(str::to_ascii_uppercase))
                            .collect(),
                    });
                }
            }
        }
        found.push(Response { href, props });
    }
    Ok(found)
}

fn propfind(
    login: &Login,
    url: &str,
    depth: &str,
    props: &str,
) -> Result<(String, Vec<Response>), String> {
    let body = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\
<d:propfind xmlns:d=\"DAV:\" xmlns:c=\"{CALDAV}\" xmlns:a=\"{APPLE}\"><d:prop>{props}</d:prop></d:propfind>"
    );
    let (url, answer) = dav(login, "PROPFIND", url, &[("depth", depth)], Some(&body))?;
    if answer.status != 207 {
        return Err(format!(
            "The calendar server answered {} at {url}",
            answer.status
        ));
    }
    Ok((url.clone(), multistatus(&answer.body)?))
}

/// Where the account's calendars are: its calendar home, found from the address given, its
/// principal, or the server's `/.well-known/caldav`.
pub fn home(login: &Login) -> Result<String, String> {
    let url = login.url.trim().trim_end_matches('/').to_owned();
    if origin(&url).is_none() {
        return Err(format!("`{}` is not an address", login.url));
    }
    let mut starts = vec![url.clone()];
    if let Some(origin) = origin(&url) {
        starts.push(format!("{origin}/.well-known/caldav"));
    }
    let mut failed = String::new();
    for start in starts {
        let found = propfind(
            login,
            &start,
            "0",
            "<d:current-user-principal/><c:calendar-home-set/><d:resourcetype/>",
        );
        let (at, responses) = match found {
            Ok(found) => found,
            Err(error) if error.contains("refused the sign-in") => return Err(error),
            Err(error) => {
                failed = error;
                continue;
            }
        };
        let first = |name: &str| {
            responses
                .iter()
                .find_map(|r| r.prop(name).and_then(|p| p.hrefs.first().cloned()))
        };
        if let Some(home) = first("calendar-home-set") {
            return Ok(absolute(&at, &home));
        }
        if responses.iter().any(|r| {
            r.prop("resourcetype")
                .is_some_and(|p| p.holds.iter().any(|h| h == "calendar"))
        }) {
            // The address of one calendar: it stands for the account's.
            return Ok(at);
        }
        if let Some(principal) = first("current-user-principal") {
            let principal = absolute(&at, &principal);
            let (at, responses) = propfind(login, &principal, "0", "<c:calendar-home-set/>")?;
            if let Some(home) = responses.iter().find_map(|r| {
                r.prop("calendar-home-set")
                    .and_then(|p| p.hrefs.first().cloned())
            }) {
                return Ok(absolute(&at, &home));
            }
        }
    }
    Err(if failed.is_empty() {
        format!("No calendars were found at {url}")
    } else {
        failed
    })
}

/// The calendars in a home, as the views' `Calendar`, events only.
pub fn calendars(login: &Login, home: &str, account: &str) -> Result<Vec<Value>, String> {
    let (at, responses) = propfind(
        login,
        home,
        "1",
        "<d:resourcetype/><d:displayname/><a:calendar-color/>\
<c:supported-calendar-component-set/><d:current-user-privilege-set/>",
    )?;
    let mut found = Vec::new();
    for response in &responses {
        let calendar = response
            .prop("resourcetype")
            .is_some_and(|p| p.holds.iter().any(|h| h == "calendar"));
        let events = response
            .prop("supported-calendar-component-set")
            .is_none_or(|p| p.components.is_empty() || p.components.iter().any(|c| c == "VEVENT"));
        if !calendar || !events {
            continue;
        }
        let url = absolute(&at, &response.href);
        let writable = response.prop("current-user-privilege-set").is_none_or(|p| {
            p.holds
                .iter()
                .any(|h| matches!(h.as_str(), "write" | "write-content" | "all" | "bind"))
        });
        let name = response
            .prop("displayname")
            .map(|p| p.text.clone())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| {
                url.trim_end_matches('/')
                    .rsplit('/')
                    .next()
                    .unwrap_or("Calendar")
                    .to_owned()
            });
        // Apple writes `#rrggbbaa`.
        let color = response
            .prop("calendar-color")
            .map(|p| p.text.chars().take(7).collect::<String>())
            .filter(|color| color.len() == 7 && color.starts_with('#'));
        found.push(
            json!({"id": url, "account": account, "name": name, "color": color,
            "writable": writable, "primary": false}),
        );
    }
    if let Some(first) = found.first_mut() {
        first["primary"] = json!(true);
    }
    Ok(found)
}

fn utc(instant: Timestamp) -> String {
    instant.strftime("%Y%m%dT%H%M%SZ").to_string()
}

/// A calendar's events between two instants, each occurrence of a series apart. An
/// occurrence's id is its object's address and its start in the series. Series are expanded
/// here, not by the server: expanding, servers write all-day events as times in UTC.
pub fn events(
    login: &Login,
    calendar: &str,
    account: &str,
    from: Timestamp,
    to: Timestamp,
) -> Result<Vec<Value>, String> {
    let (start, end) = (utc(from), utc(to));
    let body = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\
<c:calendar-query xmlns:d=\"DAV:\" xmlns:c=\"{CALDAV}\"><d:prop><d:getetag/>\
<c:calendar-data/></d:prop>\
<c:filter><c:comp-filter name=\"VCALENDAR\"><c:comp-filter name=\"VEVENT\">\
<c:time-range start=\"{start}\" end=\"{end}\"/></c:comp-filter></c:comp-filter></c:filter>\
</c:calendar-query>"
    );
    let (at, answer) = dav(login, "REPORT", calendar, &[("depth", "1")], Some(&body))?;
    if answer.status != 207 {
        return Err(format!(
            "The calendar server answered {} for its events",
            answer.status
        ));
    }
    let mut found = Vec::new();
    for response in multistatus(&answer.body)? {
        let Some(data) = response.prop("calendar-data") else {
            continue;
        };
        let href = absolute(&at, &response.href);
        for event in ical::events(&data.text, from, to) {
            let id = match &event.recurrence_id {
                Some(recurrence) => format!("{href}#{recurrence}"),
                None => href.clone(),
            };
            found.push(event.json(&id, account, calendar));
        }
    }
    Ok(found)
}

/// An event's object, without the occurrence its id may name.
fn object_of(id: &str) -> &str {
    id.split_once('#').map(|(object, _)| object).unwrap_or(id)
}

/// Adds an event to a calendar: a new object named by its UID.
pub fn create(login: &Login, calendar: &str, changes: &ical::Changes) -> Result<String, String> {
    let uid = uuid::Uuid::new_v4().to_string();
    let url = format!("{}/{uid}.ics", calendar.trim_end_matches('/'));
    let text = ical::write(&uid, changes);
    let (_, answer) = dav(
        login,
        "PUT",
        &url,
        &[
            ("content-type", "text/calendar; charset=utf-8"),
            ("if-none-match", "*"),
        ],
        Some(&text),
    )?;
    if !answer.ok() {
        return Err(format!(
            "The calendar server refused the event: {}",
            answer.status
        ));
    }
    Ok(url)
}

/// Changes an event's series, unless someone changed it meanwhile.
pub fn update(login: &Login, id: &str, changes: &ical::Changes) -> Result<String, String> {
    let url = object_of(id);
    let (_, current) = dav(login, "GET", url, &[], None)?;
    if !current.ok() {
        return Err(format!("The event cannot be read: {}", current.status));
    }
    let text = ical::change(&current.body, changes)?;
    let mut headers = vec![("content-type", "text/calendar; charset=utf-8")];
    if let Some(etag) = &current.etag {
        headers.push(("if-match", etag.as_str()));
    }
    let (_, answer) = dav(login, "PUT", url, &headers, Some(&text))?;
    match answer.status {
        412 => Err("The event changed meanwhile; read it again".into()),
        _ if answer.ok() => Ok(url.to_owned()),
        status => Err(format!("The calendar server refused the change: {status}")),
    }
}

/// Answers an event's invitation as the attendee `email`, for its whole series.
pub fn respond(login: &Login, id: &str, email: &str, answer: &str) -> Result<String, String> {
    let url = object_of(id);
    let (_, current) = dav(login, "GET", url, &[], None)?;
    if !current.ok() {
        return Err(format!("The event cannot be read: {}", current.status));
    }
    let text = ical::respond(&current.body, email, answer)?;
    let mut headers = vec![("content-type", "text/calendar; charset=utf-8")];
    if let Some(etag) = &current.etag {
        headers.push(("if-match", etag.as_str()));
    }
    let (_, answered) = dav(login, "PUT", url, &headers, Some(&text))?;
    match answered.status {
        412 => Err("The event changed meanwhile; read it again".into()),
        _ if answered.ok() => Ok(url.to_owned()),
        status => Err(format!("The calendar server refused the answer: {status}")),
    }
}

/// Deletes an event, with its whole series.
pub fn delete(login: &Login, id: &str) -> Result<(), String> {
    let (_, answer) = dav(login, "DELETE", object_of(id), &[], None)?;
    if answer.ok() || answer.status == 404 {
        Ok(())
    } else {
        Err(format!(
            "The calendar server refused to delete it: {}",
            answer.status
        ))
    }
}

/// One event's object, read for the range around it, as the views show it.
pub fn read(login: &Login, url: &str, account: &str, calendar: &str) -> Result<Value, String> {
    let (_, answer) = dav(login, "GET", url, &[], None)?;
    if !answer.ok() {
        return Err(format!("The event cannot be read: {}", answer.status));
    }
    let event = ical::first(&answer.body).ok_or("The object holds no event")?;
    Ok(event.json(url, account, calendar))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        sync::{Arc, Mutex},
    };

    /// What a fake server heard: each request's method, path and body.
    pub type Heard = Arc<Mutex<Vec<(String, String, String)>>>;

    /// A CalDAV server on plain HTTP: what it answers by method and path, and what it heard.
    pub fn fake_server(answers: Vec<(&'static str, &'static str, u16, String)>) -> (String, Heard) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let heard = Arc::new(Mutex::new(Vec::new()));
        let kept = heard.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { break };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line.trim().is_empty() {
                        break;
                    }
                    if let Some((name, value)) = line.split_once(':')
                        && name.eq_ignore_ascii_case("content-length")
                    {
                        length = value.trim().parse().unwrap();
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let mut parts = first.split_whitespace();
                let (method, path) = (
                    parts.next().unwrap().to_owned(),
                    parts.next().unwrap().to_owned(),
                );
                kept.lock().unwrap().push((
                    method.clone(),
                    path.clone(),
                    String::from_utf8_lossy(&body).into(),
                ));
                let (status, text) = answers
                    .iter()
                    .find(|(m, p, _, _)| *m == method && *p == path)
                    .map(|(_, _, status, text)| (*status, text.clone()))
                    .unwrap_or((404, String::new()));
                let mut stream = stream;
                write!(
                    stream,
                    "HTTP/1.1 {status} X\r\ncontent-length: {}\r\netag: \"e1\"\r\nconnection: close\r\n\r\n{text}",
                    text.len()
                )
                .unwrap();
            }
        });
        (base, heard)
    }

    fn login(base: &str) -> Login {
        Login {
            url: base.to_owned(),
            username: "ada".into(),
            password: "secret".into(),
        }
    }

    const EVENT: &str = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:one\r\nSUMMARY:Plan\r\n\
DTSTART:20261103T090000Z\r\nDTEND:20261103T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    #[test]
    fn calendars_are_found_through_the_well_known_address_and_the_principal() {
        let (base, heard) = fake_server(vec![
            ("PROPFIND", "/.well-known/caldav", 207, "<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>/.well-known/caldav</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/dav/principals/ada/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>".into()),
            ("PROPFIND", "/dav/principals/ada/", 207, "<d:multistatus xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\"><d:response><d:href>/dav/principals/ada/</d:href><d:propstat><d:prop><c:calendar-home-set><d:href>/dav/cal/ada/</d:href></c:calendar-home-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>".into()),
            ("PROPFIND", "/dav/cal/ada/", 207, "<d:multistatus xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\" xmlns:a=\"http://apple.com/ns/ical/\">\
<d:response><d:href>/dav/cal/ada/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>\
<d:response><d:href>/dav/cal/ada/work/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Work</d:displayname><a:calendar-color>#3366ffff</a:calendar-color><c:supported-calendar-component-set><c:comp name=\"VEVENT\"/></c:supported-calendar-component-set><d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>\
<d:response><d:href>/dav/cal/ada/tasks/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><c:supported-calendar-component-set><c:comp name=\"VTODO\"/></c:supported-calendar-component-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>\
</d:multistatus>".into()),
            ("REPORT", "/dav/cal/ada/work/", 207, format!("<d:multistatus xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\"><d:response><d:href>/dav/cal/ada/work/one.ics</d:href><d:propstat><d:prop><d:getetag>\"e1\"</d:getetag><c:calendar-data><![CDATA[{EVENT}]]></c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>")),
        ]);
        let login = login(&base);
        let home = home(&login).unwrap();
        assert_eq!(home, format!("{base}/dav/cal/ada/"));
        let calendars = calendars(&login, &home, "acc").unwrap();
        assert_eq!(calendars.len(), 1);
        assert_eq!(calendars[0]["name"], "Work");
        assert_eq!(calendars[0]["color"], "#3366ff");
        assert_eq!(calendars[0]["writable"], false);
        let id = calendars[0]["id"].as_str().unwrap();
        let found = events(
            &login,
            id,
            "acc",
            "2026-11-01T00:00:00Z".parse().unwrap(),
            "2026-12-01T00:00:00Z".parse().unwrap(),
        )
        .unwrap();
        assert_eq!(found[0]["title"], "Plan");
        assert_eq!(found[0]["id"], format!("{base}/dav/cal/ada/work/one.ics"));
        let heard = heard.lock().unwrap();
        let report = heard
            .iter()
            .find(|(method, _, _)| method == "REPORT")
            .unwrap();
        assert!(
            report
                .2
                .contains("<c:time-range start=\"20261101T000000Z\"")
        );
    }

    #[test]
    fn events_are_put_new_changed_with_their_etag_and_deleted() {
        let (base, heard) = fake_server(vec![
            ("GET", "/cal/one.ics", 200, EVENT.into()),
            ("PUT", "/cal/one.ics", 204, String::new()),
            ("DELETE", "/cal/one.ics", 204, String::new()),
        ]);
        let login = login(&base);
        let changes = ical::Changes {
            title: Some("Plan B".into()),
            ..ical::Changes::default()
        };
        update(
            &login,
            &format!("{base}/cal/one.ics#20261103T090000Z"),
            &changes,
        )
        .unwrap();
        delete(&login, &format!("{base}/cal/one.ics")).unwrap();
        let heard = heard.lock().unwrap();
        let put = heard.iter().find(|(method, _, _)| method == "PUT").unwrap();
        assert!(put.2.contains("SUMMARY:Plan B"));
        assert!(
            heard
                .iter()
                .any(|(method, path, _)| method == "DELETE" && path == "/cal/one.ics")
        );
    }

    #[test]
    fn addresses_off_the_server_are_refused() {
        let login = login("https://mail.example.com/dav");
        let home = "https://mail.example.com/dav/cal/ada/";
        assert!(within(&login, home, "https://mail.example.com/dav/cal/ada/work/").is_ok());
        assert!(within(&login, home, "https://evil.example.net/steal").is_err());
        assert!(within(&login, home, "/relative").is_err());
    }
}
