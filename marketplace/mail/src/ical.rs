//! Events in iCalendar (RFC 5545), as CalDAV servers keep them: read into what the views show,
//! with their time zones, written for a new event, and changed in place for an event edited,
//! keeping all else they say. Repeating events are expanded here, for the rules people use
//! most: daily, weekly on given days, monthly on a day or a weekday, yearly.

use jiff::{
    Span, Timestamp, Zoned,
    civil::{Date, DateTime, Weekday},
    tz::TimeZone,
};
use zerolux_extension::{Value, json};

// Lines and properties.

/// A property: its name, parameters and value, as written.
#[derive(Debug, Clone, PartialEq)]
pub struct Property {
    pub name: String,
    pub params: Vec<(String, String)>,
    pub value: String,
}

impl Property {
    pub fn param(&self, name: &str) -> Option<&str> {
        self.params
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

/// The lines of a text, each folded line joined back.
fn unfold(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for line in text.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        match (line.chars().next(), lines.last_mut()) {
            (Some(' ' | '\t'), Some(last)) => last.push_str(&line[1..]),
            _ if line.is_empty() => {}
            _ => lines.push(line.to_owned()),
        }
    }
    lines
}

fn parse_line(line: &str) -> Property {
    // The value starts at the first colon outside quotes.
    let mut quoted = false;
    let mut split = line.len();
    for (at, c) in line.char_indices() {
        match c {
            '"' => quoted = !quoted,
            ':' if !quoted => {
                split = at;
                break;
            }
            _ => {}
        }
    }
    let (head, value) = (&line[..split], line.get(split + 1..).unwrap_or_default());
    let mut parts = Vec::new();
    let (mut part, mut quoted) = (String::new(), false);
    for c in head.chars() {
        match c {
            '"' => quoted = !quoted,
            ';' if !quoted => parts.push(std::mem::take(&mut part)),
            _ => part.push(c),
        }
    }
    parts.push(part);
    let name = parts.remove(0).to_ascii_uppercase();
    let params = parts
        .into_iter()
        .filter_map(|param| {
            let (key, value) = param.split_once('=')?;
            Some((key.to_ascii_uppercase(), value.to_owned()))
        })
        .collect();
    Property {
        name,
        params,
        value: value.to_owned(),
    }
}

/// A component and what it holds: a calendar, an event, a time zone…
#[derive(Debug, Clone, Default)]
pub struct Component {
    pub name: String,
    pub properties: Vec<Property>,
    pub children: Vec<Component>,
}

impl Component {
    pub fn get(&self, name: &str) -> Option<&Property> {
        self.properties.iter().find(|p| p.name == name)
    }

    fn text(&self, name: &str) -> String {
        self.get(name)
            .map(|p| unescape(&p.value))
            .unwrap_or_default()
    }

    fn all(&self, name: &str) -> impl Iterator<Item = &Property> {
        self.properties.iter().filter(move |p| p.name == name)
    }
}

/// The components a text holds.
pub fn parse(text: &str) -> Vec<Component> {
    let mut stack: Vec<Component> = Vec::new();
    let mut done = Vec::new();
    for line in unfold(text) {
        let property = parse_line(&line);
        match property.name.as_str() {
            "BEGIN" => stack.push(Component {
                name: property.value.to_ascii_uppercase(),
                ..Component::default()
            }),
            "END" => {
                if let Some(component) = stack.pop() {
                    match stack.last_mut() {
                        Some(parent) => parent.children.push(component),
                        None => done.push(component),
                    }
                }
            }
            _ => {
                if let Some(component) = stack.last_mut() {
                    component.properties.push(property);
                }
            }
        }
    }
    done
}

pub fn unescape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('n' | 'N') => out.push('\n'),
            Some(other) => out.push(other),
            None => {}
        }
    }
    out
}

fn escape(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace("\r\n", "\\n")
        .replace('\n', "\\n")
}

/// A line folded at 75 octets, as iCalendar writes them.
fn fold(line: &str) -> String {
    let mut out = String::new();
    let mut length = 0;
    for c in line.chars() {
        if length + c.len_utf8() > 75 {
            out.push_str("\r\n ");
            length = 1;
        }
        out.push(c);
        length += c.len_utf8();
    }
    out.push_str("\r\n");
    out
}

// Times.

/// When something is: a whole day, or a moment in a time zone.
#[derive(Debug, Clone, PartialEq)]
pub enum When {
    Day(Date),
    At(Zoned),
}

impl When {
    /// As the views take it: `2026-11-03`, or the instant in UTC.
    pub fn text(&self) -> String {
        match self {
            Self::Day(date) => date.to_string(),
            Self::At(zoned) => zoned.timestamp().to_string(),
        }
    }

    /// The instant it starts, a day's in the zone given.
    pub fn instant(&self, zone: &TimeZone) -> Timestamp {
        match self {
            Self::Day(date) => date
                .to_zoned(zone.clone())
                .map(|zoned| zoned.timestamp())
                .unwrap_or(Timestamp::UNIX_EPOCH),
            Self::At(zoned) => zoned.timestamp(),
        }
    }

    fn plus(&self, span: Span) -> Option<Self> {
        match self {
            Self::Day(date) => date.checked_add(span).ok().map(Self::Day),
            Self::At(zoned) => zoned.checked_add(span).ok().map(Self::At),
        }
    }
}

/// A zone by its name, as calendars write them: an IANA name, maybe behind a prefix.
pub fn zone_named(name: &str) -> Option<TimeZone> {
    let name = name.trim().trim_matches('"');
    if let Ok(zone) = TimeZone::get(name) {
        return Some(zone);
    }
    // `/mozilla.org/20050126_1/Europe/Rome` and the like.
    let parts: Vec<&str> = name.split('/').filter(|p| !p.is_empty()).collect();
    (1..parts.len()).find_map(|from| TimeZone::get(&parts[from..].join("/")).ok())
}

/// The kernel's zone, for times that name none.
pub fn local_zone() -> TimeZone {
    TimeZone::system()
}

fn digits(text: &str, range: std::ops::Range<usize>) -> Option<i16> {
    text.get(range)?.parse().ok()
}

fn civil_date(text: &str) -> Option<Date> {
    Date::new(
        digits(text, 0..4)?,
        digits(text, 4..6)? as i8,
        digits(text, 6..8)? as i8,
    )
    .ok()
}

fn civil_datetime(text: &str) -> Option<DateTime> {
    let date = civil_date(text)?;
    if text.as_bytes().get(8) != Some(&b'T') {
        return None;
    }
    DateTime::new(
        date.year(),
        date.month(),
        date.day(),
        digits(text, 9..11)? as i8,
        digits(text, 11..13)? as i8,
        digits(text, 13..15)? as i8,
        0,
    )
    .ok()
}

/// A DTSTART, DTEND, RECURRENCE-ID or EXDATE value, with its TZID.
fn when_of(value: &str, tzid: Option<&str>, date_only: bool) -> Option<When> {
    let value = value.trim();
    if date_only || value.len() == 8 {
        return civil_date(value).map(When::Day);
    }
    let civil = civil_datetime(value)?;
    let zone = if value.ends_with('Z') {
        TimeZone::UTC
    } else {
        tzid.and_then(zone_named).unwrap_or_else(local_zone)
    };
    civil.to_zoned(zone).ok().map(When::At)
}

fn property_when(property: &Property) -> Option<When> {
    let date_only = property
        .param("VALUE")
        .is_some_and(|v| v.eq_ignore_ascii_case("DATE"));
    when_of(&property.value, property.param("TZID"), date_only)
}

/// A time given to an action: a day (`2026-11-03`), an instant with its offset, or a time
/// without one, read in `zone`.
pub fn read_when(text: &str, all_day: bool, zone: &TimeZone) -> Result<When, String> {
    let text = text.trim();
    let refused = || format!("`{text}` is not a day or a time");
    if all_day || text.len() == 10 {
        let day = text.get(..10).unwrap_or(text);
        return day.parse::<Date>().map(When::Day).map_err(|_| refused());
    }
    if let Ok(instant) = text.parse::<Timestamp>() {
        return Ok(When::At(instant.to_zoned(zone.clone())));
    }
    let civil: DateTime = text.parse().map_err(|_| refused())?;
    civil
        .to_zoned(zone.clone())
        .map(When::At)
        .map_err(|_| refused())
}

fn utc_text(instant: Timestamp) -> String {
    instant.strftime("%Y%m%dT%H%M%SZ").to_string()
}

/// A time as a property line: a day, a time in its zone when it names one we keep, or UTC.
fn when_line(name: &str, when: &When, keep_zone: Option<&str>) -> String {
    match when {
        When::Day(date) => format!("{name};VALUE=DATE:{}", date.strftime("%Y%m%d")),
        When::At(zoned) => match keep_zone.and_then(|name| zone_named(name).map(|z| (name, z))) {
            Some((tzid, zone)) => format!(
                "{name};TZID={tzid}:{}",
                zoned
                    .with_time_zone(zone)
                    .datetime()
                    .strftime("%Y%m%dT%H%M%S")
            ),
            None => format!("{name}:{}", utc_text(zoned.timestamp())),
        },
    }
}

// Events.

/// An event, or one occurrence of a repeating one.
#[derive(Debug, Clone)]
pub struct Event {
    pub uid: String,
    /// For an occurrence: the start it has in its series, as written.
    pub recurrence_id: Option<String>,
    pub title: String,
    pub start: When,
    pub end: When,
    pub location: String,
    pub description: String,
    pub attendees: Vec<Value>,
    pub organizer: Option<Value>,
    pub rule: Option<String>,
    pub exceptions: Vec<When>,
    pub url: Option<String>,
    /// Where it is joined online: a meeting's link, found in what it says.
    pub link: Option<String>,
    /// Part of a series.
    pub recurring: bool,
}

impl Event {
    pub fn all_day(&self) -> bool {
        matches!(self.start, When::Day(_))
    }

    /// As `CalendarEvent` in the views' model.
    pub fn json(&self, id: &str, account: &str, calendar: &str) -> Value {
        json!({"id": id, "account": account, "calendar": calendar, "title": self.title,
            "start": self.start.text(), "end": self.end.text(), "all_day": self.all_day(),
            "location": self.location, "description": self.description,
            "attendees": self.attendees, "organizer": self.organizer,
            "recurring": self.recurring, "url": self.url, "link": self.link})
    }

    fn overlaps(&self, from: Timestamp, to: Timestamp, zone: &TimeZone) -> bool {
        let (start, end) = (self.start.instant(zone), self.end.instant(zone));
        start < to && (end > from || (end == start && start >= from))
    }
}

fn mailbox(property: &Property) -> Value {
    let email = property
        .value
        .trim()
        .trim_start_matches("mailto:")
        .trim_start_matches("MAILTO:")
        .to_owned();
    json!({"email": email, "name": property.param("CN").unwrap_or_default().trim_matches('"')})
}

fn event_of(component: &Component) -> Option<Event> {
    let start = property_when(component.get("DTSTART")?)?;
    let end = match component.get("DTEND").and_then(property_when) {
        Some(end) => end,
        None => match component
            .get("DURATION")
            .and_then(|p| p.value.parse::<Span>().ok())
        {
            Some(span) => start.plus(span).unwrap_or(start.clone()),
            None if matches!(start, When::Day(_)) => {
                start.plus(Span::new().days(1)).unwrap_or(start.clone())
            }
            None => start.clone(),
        },
    };
    let rule = component.get("RRULE").map(|p| p.value.clone());
    let recurrence_id = component.get("RECURRENCE-ID").map(|p| p.value.clone());
    Some(Event {
        uid: component.text("UID"),
        recurring: rule.is_some() || recurrence_id.is_some(),
        recurrence_id,
        title: component.text("SUMMARY"),
        start,
        end,
        location: component.text("LOCATION"),
        description: component.text("DESCRIPTION"),
        attendees: component
            .all("ATTENDEE")
            .map(|p| {
                let mut attendee = mailbox(p);
                attendee["status"] = json!(
                    p.param("PARTSTAT")
                        .unwrap_or("NEEDS-ACTION")
                        .to_ascii_lowercase()
                );
                attendee
            })
            .collect(),
        organizer: component.get("ORGANIZER").map(mailbox),
        rule,
        exceptions: component
            .all("EXDATE")
            .flat_map(|p| {
                let date_only = p
                    .param("VALUE")
                    .is_some_and(|v| v.eq_ignore_ascii_case("DATE"));
                p.value
                    .split(',')
                    .filter_map(|value| when_of(value, p.param("TZID"), date_only))
                    .collect::<Vec<_>>()
            })
            .collect(),
        url: component.get("URL").map(|p| p.value.clone()),
        link: meeting_link(&[
            &component.text("X-GOOGLE-CONFERENCE"),
            &component.text("LOCATION"),
            &component.text("DESCRIPTION"),
        ]),
    })
}

/// The services meetings are joined at.
const MEETINGS: [&str; 9] = [
    "meet.google.com",
    "zoom.us",
    "teams.microsoft.com",
    "teams.live.com",
    "whereby.com",
    "meet.jit.si",
    "webex.com",
    "around.co",
    "facetime.apple.com",
];

/// The first link to a meeting in some texts; else a place that is itself a link.
pub fn meeting_link(texts: &[&str]) -> Option<String> {
    let links = || {
        texts.iter().flat_map(|text| {
            text.split(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | '"' | '(' | ')'))
                .filter(|word| word.starts_with("https://") || word.starts_with("http://"))
                .map(|word| word.trim_end_matches(['.', ',', ';', ':']).to_owned())
        })
    };
    links()
        .find(|link| MEETINGS.iter().any(|host| link.contains(host)))
        .or_else(|| {
            let place = texts.get(1)?.trim();
            (place.starts_with("https://") && !place.contains(' ')).then(|| place.to_owned())
        })
}

/// A property written back as a line, its parameters quoted where they must be.
fn line_of(property: &Property) -> String {
    let mut line = property.name.clone();
    for (key, value) in &property.params {
        let quoted = value.contains([':', ';', ',']) && !value.starts_with('"');
        if quoted {
            line.push_str(&format!(";{key}=\"{value}\""));
        } else {
            line.push_str(&format!(";{key}={value}"));
        }
    }
    line.push(':');
    line.push_str(&property.value);
    line
}

/// A calendar object with someone's answer to its invitation: `accepted`, `tentative` or
/// `declined`, on each of their ATTENDEE lines.
pub fn respond(text: &str, email: &str, answer: &str) -> Result<String, String> {
    let status = match answer {
        "accepted" => "ACCEPTED",
        "tentative" => "TENTATIVE",
        "declined" => "DECLINED",
        other => {
            return Err(format!(
                "Answer `accepted`, `tentative` or `declined`, not `{other}`"
            ));
        }
    };
    let mut found = false;
    let lines: Vec<String> = unfold(text)
        .into_iter()
        .map(|line| {
            let mut property = parse_line(&line);
            let invited = property.name == "ATTENDEE"
                && property
                    .value
                    .trim()
                    .trim_start_matches("mailto:")
                    .trim_start_matches("MAILTO:")
                    .eq_ignore_ascii_case(email);
            if !invited {
                return line;
            }
            found = true;
            property
                .params
                .retain(|(key, _)| key != "PARTSTAT" && key != "RSVP");
            property.params.push(("PARTSTAT".into(), status.into()));
            line_of(&property)
        })
        .collect();
    if !found {
        return Err("This invitation is not to this account".into());
    }
    Ok(lines.iter().map(|line| fold(line)).collect())
}

/// The events of a calendar object, between two instants: each occurrence of a series, with
/// the occurrences changed on their own in their place.
pub fn events(text: &str, from: Timestamp, to: Timestamp) -> Vec<Event> {
    let zone = local_zone();
    let all: Vec<Event> = parse(text)
        .iter()
        .flat_map(|calendar| calendar.children.iter())
        .filter(|component| component.name == "VEVENT")
        .filter_map(event_of)
        .collect();
    let changed: Vec<&Event> = all.iter().filter(|e| e.recurrence_id.is_some()).collect();
    let mut found = Vec::new();
    for event in &all {
        match (&event.rule, &event.recurrence_id) {
            (Some(rule), None) => {
                for start in occurrences(event, rule, to) {
                    let written = recurrence_text(&start);
                    if changed
                        .iter()
                        .any(|c| c.uid == event.uid && same_start(c, &written, &start))
                    {
                        continue;
                    }
                    let span = event
                        .start
                        .instant(&zone)
                        .duration_until(event.end.instant(&zone));
                    let end = match (&start, &event.end) {
                        (When::Day(day), When::Day(_)) => {
                            let days = match (&event.start, &event.end) {
                                (When::Day(a), When::Day(b)) => {
                                    a.until(*b).map(|s| s.get_days()).unwrap_or(1)
                                }
                                _ => 1,
                            };
                            When::Day(day.checked_add(Span::new().days(days)).unwrap_or(*day))
                        }
                        (When::At(zoned), _) => {
                            When::At(zoned.checked_add(span).unwrap_or_else(|_| zoned.clone()))
                        }
                        (When::Day(day), When::At(_)) => When::Day(*day),
                    };
                    let occurrence = Event {
                        recurrence_id: Some(written),
                        start,
                        end,
                        ..event.clone()
                    };
                    if occurrence.overlaps(from, to, &zone) {
                        found.push(occurrence);
                    }
                }
            }
            _ => {
                if event.overlaps(from, to, &zone) {
                    found.push(event.clone());
                }
            }
        }
    }
    found.sort_by_key(|e| e.start.instant(&zone));
    found
}

/// The event a calendar object holds: the series itself where it repeats.
pub fn first(text: &str) -> Option<Event> {
    parse(text)
        .iter()
        .flat_map(|calendar| calendar.children.iter())
        .filter(|component| component.name == "VEVENT")
        .filter_map(event_of)
        .find(|event| event.recurrence_id.is_none())
}

fn recurrence_text(start: &When) -> String {
    match start {
        When::Day(date) => date.strftime("%Y%m%d").to_string(),
        When::At(zoned) => utc_text(zoned.timestamp()),
    }
}

/// Whether an occurrence changed on its own is the one starting at `start`.
fn same_start(changed: &Event, written: &str, start: &When) -> bool {
    let Some(id) = &changed.recurrence_id else {
        return false;
    };
    id == written
        || when_of(id, None, false)
            .zip(Some(start))
            .is_some_and(|(a, b)| a.instant(&TimeZone::UTC) == b.instant(&TimeZone::UTC))
        || matches!(start, When::At(zoned) if civil_datetime(id) == Some(zoned.datetime()))
}

/// A rule's parts, `FREQ=WEEKLY;BYDAY=MO,WE`.
fn rule_part<'a>(rule: &'a str, name: &str) -> Option<&'a str> {
    rule.split(';').find_map(|part| {
        let (key, value) = part.split_once('=')?;
        key.eq_ignore_ascii_case(name).then_some(value)
    })
}

fn weekday(code: &str) -> Option<Weekday> {
    Some(match code.to_ascii_uppercase().as_str() {
        "MO" => Weekday::Monday,
        "TU" => Weekday::Tuesday,
        "WE" => Weekday::Wednesday,
        "TH" => Weekday::Thursday,
        "FR" => Weekday::Friday,
        "SA" => Weekday::Saturday,
        "SU" => Weekday::Sunday,
        _ => return None,
    })
}

/// The days of a period a rule picks, in order: `(nth, weekday)` from BYDAY, or the days of
/// the month from BYMONTHDAY, or the start's own day.
fn days_in_period(rule: &str, frequency: &str, first: Date, start: Date) -> Vec<Date> {
    let by_day: Vec<(Option<i8>, Weekday)> = rule_part(rule, "BYDAY")
        .map(|list| {
            list.split(',')
                .filter_map(|item| {
                    let (nth, code) = item.split_at(item.len().saturating_sub(2));
                    Some((nth.parse().ok(), weekday(code)?))
                })
                .collect()
        })
        .unwrap_or_default();
    let by_month_day: Vec<i8> = rule_part(rule, "BYMONTHDAY")
        .map(|list| list.split(',').filter_map(|d| d.parse().ok()).collect())
        .unwrap_or_default();
    let mut days = Vec::new();
    match frequency {
        "WEEKLY" => {
            let weekdays: Vec<Weekday> = if by_day.is_empty() {
                vec![start.weekday()]
            } else {
                by_day.iter().map(|(_, day)| *day).collect()
            };
            for offset in 0..7 {
                let Ok(day) = first.checked_add(Span::new().days(offset)) else {
                    continue;
                };
                if weekdays.contains(&day.weekday()) {
                    days.push(day);
                }
            }
        }
        "MONTHLY" | "YEARLY" => {
            let month = if frequency == "YEARLY" {
                first
                    .with()
                    .month(start.month())
                    .day(1)
                    .build()
                    .unwrap_or(first)
            } else {
                first
            };
            if !by_day.is_empty() {
                for (nth, day) in &by_day {
                    match nth {
                        Some(nth) => days.extend(month.nth_weekday_of_month(*nth, *day).ok()),
                        None => {
                            for n in 1..=5 {
                                days.extend(month.nth_weekday_of_month(n, *day).ok());
                            }
                        }
                    }
                }
            } else if !by_month_day.is_empty() {
                let length = month.days_in_month();
                for day in &by_month_day {
                    let day = if *day < 0 { length + day + 1 } else { *day };
                    days.extend(month.with().day(day).build().ok());
                }
            } else {
                days.extend(month.with().day(start.day()).build().ok());
            }
        }
        _ => days.push(first),
    }
    days.sort();
    days.dedup();
    days
}

/// When a series' occurrences start, up to `to`, without those it excepts.
fn occurrences(event: &Event, rule: &str, to: Timestamp) -> Vec<When> {
    let frequency = rule_part(rule, "FREQ").unwrap_or("").to_ascii_uppercase();
    let interval: i64 = rule_part(rule, "INTERVAL")
        .and_then(|i| i.parse().ok())
        .filter(|i| *i > 0)
        .unwrap_or(1);
    let count: Option<usize> = rule_part(rule, "COUNT").and_then(|c| c.parse().ok());
    let until = rule_part(rule, "UNTIL").and_then(|u| when_of(u, None, u.len() == 8));
    let zone = match &event.start {
        When::At(zoned) => zoned.time_zone().clone(),
        When::Day(_) => local_zone(),
    };
    let (start_day, time) = match &event.start {
        When::Day(day) => (*day, None),
        When::At(zoned) => (zoned.date(), Some(zoned.time())),
    };
    let at = |day: Date| -> Option<When> {
        match time {
            None => Some(When::Day(day)),
            Some(time) => day
                .to_datetime(time)
                .to_zoned(zone.clone())
                .ok()
                .map(When::At),
        }
    };
    let mut found = Vec::new();
    let mut counted = 0usize;
    // Period after period from the series' start, until one begins after `to`: each period's
    // days come on or after its first.
    for period in 0.. {
        let step = period * interval;
        let first = match frequency.as_str() {
            "DAILY" => start_day.checked_add(Span::new().days(step)),
            "WEEKLY" => {
                let monday = start_day
                    .checked_sub(
                        Span::new().days(start_day.weekday().to_monday_zero_offset() as i64),
                    )
                    .unwrap_or(start_day);
                monday.checked_add(Span::new().weeks(step))
            }
            "MONTHLY" => start_day
                .first_of_month()
                .checked_add(Span::new().months(step)),
            "YEARLY" => start_day
                .first_of_month()
                .checked_add(Span::new().years(step)),
            _ => return vec![event.start.clone()],
        };
        let Ok(first) = first else { break };
        if at(first).is_some_and(|when| when.instant(&zone) >= to) {
            break;
        }
        for day in days_in_period(rule, &frequency, first, start_day) {
            if day < start_day {
                continue;
            }
            let Some(when) = at(day) else { continue };
            let instant = when.instant(&zone);
            if until
                .as_ref()
                .is_some_and(|until| instant > until.instant(&zone))
                || count.is_some_and(|count| counted >= count)
                || instant >= to
            {
                return found;
            }
            counted += 1;
            if !event
                .exceptions
                .iter()
                .any(|except| except.instant(&zone) == instant)
            {
                found.push(when);
            }
        }
    }
    found
}

// Writing.

/// What an event is given, new or changed.
#[derive(Debug, Clone, Default)]
pub struct Changes {
    pub title: Option<String>,
    pub start: Option<When>,
    pub end: Option<When>,
    pub location: Option<String>,
    pub description: Option<String>,
    /// Email addresses, with the organizer who invites them.
    pub attendees: Option<Vec<String>>,
    pub organizer: Option<(String, String)>,
}

fn event_lines(changes: &Changes, keep_zone: Option<&str>) -> Vec<String> {
    let mut lines = Vec::new();
    if let Some(title) = &changes.title {
        lines.push(format!("SUMMARY:{}", escape(title)));
    }
    if let Some(start) = &changes.start {
        lines.push(when_line("DTSTART", start, keep_zone));
    }
    if let Some(end) = &changes.end {
        lines.push(when_line("DTEND", end, keep_zone));
    }
    if let Some(location) = changes.location.as_ref().filter(|l| !l.is_empty()) {
        lines.push(format!("LOCATION:{}", escape(location)));
    }
    if let Some(description) = changes.description.as_ref().filter(|d| !d.is_empty()) {
        lines.push(format!("DESCRIPTION:{}", escape(description)));
    }
    if let Some(attendees) = &changes.attendees {
        lines.extend(guest_lines(&[], attendees, changes.organizer.as_ref()));
    }
    lines
}

/// The guests of an event, its own lines given, once they are `attendees`: each who stays keeps
/// their line, with their answer and name; a new one is asked; the organizer stays who it was,
/// or is `organizer` where there was none. No guests, no organizer.
fn guest_lines(
    event: &[String],
    attendees: &[String],
    organizer: Option<&(String, String)>,
) -> Vec<String> {
    if attendees.is_empty() {
        return Vec::new();
    }
    // The event's own, not its alarms'.
    let mut depth = 0usize;
    let mut own: Vec<(Property, &String)> = Vec::new();
    for line in event {
        let property = parse_line(line);
        match property.name.as_str() {
            "BEGIN" => depth += 1,
            "END" => depth = depth.saturating_sub(1),
            "ATTENDEE" | "ORGANIZER" if depth == 0 => own.push((property, line)),
            _ => {}
        }
    }
    let address = |property: &Property| {
        mailbox(property)["email"]
            .as_str()
            .unwrap_or_default()
            .to_lowercase()
    };
    let mut lines = Vec::new();
    match own
        .iter()
        .find(|(property, _)| property.name == "ORGANIZER")
    {
        Some((_, line)) => lines.push((*line).clone()),
        None => {
            if let Some((name, email)) = organizer {
                lines.push(format!(
                    "ORGANIZER;CN=\"{}\":mailto:{email}",
                    name.replace('"', "")
                ));
            }
        }
    }
    for email in attendees {
        let kept = own.iter().find(|(property, _)| {
            property.name == "ATTENDEE" && address(property) == email.to_lowercase()
        });
        lines.push(match kept {
            Some((_, line)) => (*line).clone(),
            None => format!(
                "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:{email}"
            ),
        });
    }
    lines
}

/// A new calendar object holding one event.
pub fn write(uid: &str, changes: &Changes) -> String {
    let now = utc_text(Timestamp::now());
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_owned(),
        "VERSION:2.0".to_owned(),
        "PRODID:-//ZeroLux//Mail//EN".to_owned(),
        "BEGIN:VEVENT".to_owned(),
        format!("UID:{uid}"),
        format!("DTSTAMP:{now}"),
        format!("CREATED:{now}"),
    ];
    lines.extend(event_lines(changes, None));
    lines.extend(["END:VEVENT".to_owned(), "END:VCALENDAR".to_owned()]);
    lines.iter().map(|line| fold(line)).collect()
}

/// A calendar object with its event changed: the series itself, not an occurrence changed on
/// its own; all it says besides stays.
pub fn change(text: &str, changes: &Changes) -> Result<String, String> {
    let mut replaced: Vec<&str> = vec!["DTSTAMP", "LAST-MODIFIED", "SEQUENCE"];
    if changes.title.is_some() {
        replaced.push("SUMMARY");
    }
    if changes.start.is_some() {
        replaced.push("DTSTART");
    }
    if changes.end.is_some() || changes.start.is_some() {
        replaced.extend(["DTEND", "DURATION"]);
    }
    if changes.location.is_some() {
        replaced.push("LOCATION");
    }
    if changes.description.is_some() {
        replaced.push("DESCRIPTION");
    }
    if changes.attendees.is_some() {
        replaced.extend(["ATTENDEE", "ORGANIZER"]);
    }
    let lines = unfold(text);
    // Where the series is: the first event without a RECURRENCE-ID.
    let mut depth_event = None;
    let mut target: Option<(usize, usize)> = None;
    for (at, line) in lines.iter().enumerate() {
        let property = parse_line(line);
        match (
            property.name.as_str(),
            property.value.to_ascii_uppercase().as_str(),
        ) {
            ("BEGIN", "VEVENT") if target.is_none() => depth_event = Some(at),
            ("RECURRENCE-ID", _) => depth_event = None,
            ("END", "VEVENT") => {
                if let (Some(begin), None) = (depth_event, target) {
                    target = Some((begin, at));
                }
                depth_event = None;
            }
            _ => {}
        }
    }
    let (begin, end) = target.ok_or("The calendar object holds no event")?;
    let event: Vec<Property> = lines[begin + 1..end]
        .iter()
        .map(|l| parse_line(l))
        .collect();
    let sequence = event
        .iter()
        .find(|p| p.name == "SEQUENCE")
        .and_then(|p| p.value.trim().parse::<u32>().ok())
        .unwrap_or(0);
    // A start in a zone stays in that zone.
    let zone = event
        .iter()
        .find(|p| p.name == "DTSTART")
        .and_then(|p| p.param("TZID").map(str::to_owned));
    let mut changes = changes.clone();
    if changes.start.is_some() && changes.end.is_none() {
        // A new start keeps the event as long as it was.
        let start = event
            .iter()
            .find(|p| p.name == "DTSTART")
            .and_then(property_when);
        let old_end = event
            .iter()
            .find(|p| p.name == "DTEND")
            .and_then(property_when);
        if let (Some(old_start), Some(old_end), Some(new_start)) = (start, old_end, &changes.start)
        {
            let zone = local_zone();
            let span = old_start
                .instant(&zone)
                .duration_until(old_end.instant(&zone));
            changes.end = match new_start {
                When::Day(day) => match (&old_start, &old_end) {
                    (When::Day(a), When::Day(b)) => a
                        .until(*b)
                        .ok()
                        .and_then(|s| day.checked_add(s).ok())
                        .map(When::Day),
                    _ => day.checked_add(Span::new().days(1)).ok().map(When::Day),
                },
                When::At(zoned) => zoned.checked_add(span).ok().map(When::At),
            };
        }
    }
    let guests = changes.attendees.take().map(|attendees| {
        guest_lines(
            &lines[begin + 1..end],
            &attendees,
            changes.organizer.as_ref(),
        )
    });
    let now = utc_text(Timestamp::now());
    let mut added = vec![
        format!("DTSTAMP:{now}"),
        format!("LAST-MODIFIED:{now}"),
        format!("SEQUENCE:{}", sequence + 1),
    ];
    added.extend(event_lines(&changes, zone.as_deref()));
    added.extend(guests.unwrap_or_default());
    // The event's own properties change, not its alarms'; the new ones go before its alarms.
    let mut out: Vec<String> = lines[..=begin].to_vec();
    let mut depth = 0usize;
    for line in &lines[begin + 1..end] {
        let property = parse_line(line);
        if property.name == "BEGIN" {
            if depth == 0 {
                out.append(&mut added);
            }
            depth += 1;
        } else if property.name == "END" {
            depth = depth.saturating_sub(1);
        } else if depth == 0 && replaced.contains(&property.name.as_str()) {
            continue;
        }
        out.push(line.clone());
    }
    out.append(&mut added);
    out.extend(lines[end..].iter().cloned());
    Ok(out.iter().map(|line| fold(line)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> Timestamp {
        text.parse().unwrap()
    }

    const ROME: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:one\r\n\
DTSTART;TZID=Europe/Rome:20261103T100000\r\nDTEND;TZID=Europe/Rome:20261103T113000\r\n\
SUMMARY:Plan\\, with Ada\r\nLOCATION:Room 1\r\nDESCRIPTION:Line one\\nLine two that is lo\r\n ng\r\n\
ORGANIZER;CN=\"Ada L\":mailto:ada@example.com\r\n\
ATTENDEE;CN=Bob;PARTSTAT=ACCEPTED:mailto:bob@example.com\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    #[test]
    fn an_event_reads_in_its_zone_with_its_people() {
        let found = events(ROME, at("2026-11-01T00:00:00Z"), at("2026-12-01T00:00:00Z"));
        let event = &found[0];
        assert_eq!(event.title, "Plan, with Ada");
        assert_eq!(event.description, "Line one\nLine two that is long");
        assert_eq!(event.start.text(), "2026-11-03T09:00:00Z");
        assert_eq!(event.end.text(), "2026-11-03T10:30:00Z");
        assert_eq!(event.organizer.as_ref().unwrap()["name"], "Ada L");
        assert_eq!(event.attendees[0]["status"], "accepted");
        assert!(!event.recurring);
        assert!(events(ROME, at("2026-11-04T00:00:00Z"), at("2026-11-05T00:00:00Z")).is_empty());
    }

    #[test]
    fn a_series_repeats_within_the_range_without_its_exceptions_and_with_its_changes() {
        let text = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:s\r\nSUMMARY:Standup\r\n\
DTSTART;TZID=Europe/Rome:20261102T090000\r\nDTEND;TZID=Europe/Rome:20261102T091500\r\n\
RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6\r\nEXDATE;TZID=Europe/Rome:20261104T090000\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:s\r\nRECURRENCE-ID;TZID=Europe/Rome:20261109T090000\r\nSUMMARY:Standup moved\r\n\
DTSTART;TZID=Europe/Rome:20261109T110000\r\nDTEND;TZID=Europe/Rome:20261109T111500\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let found = events(text, at("2026-11-01T00:00:00Z"), at("2026-12-31T00:00:00Z"));
        let shown: Vec<(String, String)> = found
            .iter()
            .map(|e| (e.start.text(), e.title.clone()))
            .collect();
        assert_eq!(
            shown,
            [
                ("2026-11-02T08:00:00Z".into(), "Standup".into()),
                ("2026-11-09T10:00:00Z".into(), "Standup moved".into()),
                ("2026-11-11T08:00:00Z".into(), "Standup".into()),
                ("2026-11-16T08:00:00Z".into(), "Standup".into()),
                ("2026-11-18T08:00:00Z".into(), "Standup".into()),
            ]
        );
        assert!(found.iter().all(|e| e.recurring));
        assert_eq!(found[0].end.text(), "2026-11-02T08:15:00Z");
    }

    #[test]
    fn a_series_begun_long_ago_still_repeats_today() {
        let text = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Standup\r\n\
DTSTART:20000103T080000Z\r\nDTEND:20000103T081500Z\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let found = events(text, at("2026-11-02T00:00:00Z"), at("2026-11-05T00:00:00Z"));
        let starts: Vec<String> = found.iter().map(|e| e.start.text()).collect();
        assert_eq!(
            starts,
            [
                "2026-11-02T08:00:00Z",
                "2026-11-03T08:00:00Z",
                "2026-11-04T08:00:00Z"
            ]
        );
    }

    #[test]
    fn monthly_series_pick_their_weekday_and_all_day_events_end_the_day_after() {
        let text = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:m\r\nSUMMARY:Review\r\n\
DTSTART;VALUE=DATE:20261127\r\nRRULE:FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20270201\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let found = events(text, at("2026-11-01T00:00:00Z"), at("2027-06-01T00:00:00Z"));
        let days: Vec<(String, String)> = found
            .iter()
            .map(|e| (e.start.text(), e.end.text()))
            .collect();
        assert_eq!(
            days,
            [
                ("2026-11-27".into(), "2026-11-28".into()),
                ("2026-12-25".into(), "2026-12-26".into()),
                ("2027-01-29".into(), "2027-01-30".into()),
            ]
        );
    }

    #[test]
    fn a_new_event_reads_back_as_written() {
        let changes = Changes {
            title: Some("Lunch; with, Bob".into()),
            start: Some(read_when("2026-11-03T12:00:00+01:00", false, &TimeZone::UTC).unwrap()),
            end: Some(read_when("2026-11-03T13:00:00Z", false, &TimeZone::UTC).unwrap()),
            description: Some("A".repeat(100)),
            attendees: Some(vec!["bob@example.com".into()]),
            organizer: Some(("Ada".into(), "ada@example.com".into())),
            ..Changes::default()
        };
        let text = write("u1", &changes);
        assert!(text.lines().all(|line| line.len() <= 76));
        let event = &events(
            &text,
            at("2026-11-03T00:00:00Z"),
            at("2026-11-04T00:00:00Z"),
        )[0];
        assert_eq!(event.uid, "u1");
        assert_eq!(event.title, "Lunch; with, Bob");
        assert_eq!(event.start.text(), "2026-11-03T11:00:00Z");
        assert_eq!(event.description.len(), 100);
        assert_eq!(event.attendees[0]["email"], "bob@example.com");
    }

    #[test]
    fn a_change_keeps_what_it_does_not_touch_and_the_zone_of_the_start() {
        let changed = change(
            ROME,
            &Changes {
                title: Some("Plan B".into()),
                start: Some(read_when("2026-11-04T09:00:00Z", false, &TimeZone::UTC).unwrap()),
                ..Changes::default()
            },
        )
        .unwrap();
        assert!(changed.contains("DTSTART;TZID=Europe/Rome:20261104T100000"));
        assert!(changed.contains("SEQUENCE:1"));
        let event = &events(
            &changed,
            at("2026-11-01T00:00:00Z"),
            at("2026-12-01T00:00:00Z"),
        )[0];
        assert_eq!(event.title, "Plan B");
        assert_eq!(event.location, "Room 1");
        assert_eq!(event.attendees.len(), 1);
        // As long as it was: an hour and a half.
        assert_eq!(event.end.text(), "2026-11-04T10:30:00Z");
    }

    #[test]
    fn guests_who_stay_keep_their_answer_and_the_organizer_stays_who_it_was() {
        let changed = change(
            ROME,
            &Changes {
                attendees: Some(vec!["bob@example.com".into(), "carl@example.com".into()]),
                organizer: Some(("Me".into(), "me@example.com".into())),
                ..Changes::default()
            },
        )
        .unwrap();
        let event = &events(
            &changed,
            at("2026-11-01T00:00:00Z"),
            at("2026-12-01T00:00:00Z"),
        )[0];
        assert_eq!(
            event.organizer.as_ref().unwrap()["email"],
            "ada@example.com"
        );
        let guests: Vec<(String, String)> = event
            .attendees
            .iter()
            .map(|guest| {
                (
                    guest["email"].as_str().unwrap().to_owned(),
                    guest["status"].as_str().unwrap().to_owned(),
                )
            })
            .collect();
        assert_eq!(
            guests,
            [
                ("bob@example.com".into(), "accepted".into()),
                ("carl@example.com".into(), "needs-action".into())
            ]
        );
        assert_eq!(event.attendees[0]["name"], "Bob");
    }

    #[test]
    fn meetings_are_joined_at_the_link_they_mention_and_answered_on_their_attendee_line() {
        assert_eq!(
            meeting_link(&["", "Room 1", "Join: https://meet.google.com/abc-defg-hij."]).as_deref(),
            Some("https://meet.google.com/abc-defg-hij")
        );
        assert_eq!(
            meeting_link(&["", "https://example.com/room", ""]).as_deref(),
            Some("https://example.com/room")
        );
        assert!(meeting_link(&["", "Room 1", "no link"]).is_none());
        let answered = respond(ROME, "BOB@example.com", "declined").unwrap();
        let event = &events(
            &answered,
            at("2026-11-01T00:00:00Z"),
            at("2026-12-01T00:00:00Z"),
        )[0];
        assert_eq!(event.attendees[0]["status"], "declined");
        assert_eq!(event.attendees[0]["name"], "Bob");
        assert!(respond(ROME, "eve@example.com", "accepted").is_err());
        assert!(respond(ROME, "bob@example.com", "maybe").is_err());
    }

    #[test]
    fn times_given_to_actions_are_days_instants_or_local_times() {
        let rome = TimeZone::get("Europe/Rome").unwrap();
        assert_eq!(
            read_when("2026-11-03", false, &rome).unwrap().text(),
            "2026-11-03"
        );
        assert_eq!(
            read_when("2026-11-03T10:00:00", false, &rome)
                .unwrap()
                .text(),
            "2026-11-03T09:00:00Z"
        );
        assert_eq!(
            read_when("2026-11-03T10:00:00-05:00", false, &rome)
                .unwrap()
                .text(),
            "2026-11-03T15:00:00Z"
        );
        assert!(read_when("soon", false, &rome).is_err());
        assert!(zone_named("/mozilla.org/20050126_1/Europe/Rome").is_some());
    }
}
