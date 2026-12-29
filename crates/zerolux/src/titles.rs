//! What a session is called until someone names it: its harness's own name for it when it has
//! one, else the first words its person wrote. A session starts with its harness's name, which
//! says nothing of its work; what was named by hand is never changed here.

use std::path::Path;

use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};

use crate::{
    entity::sessions,
    native_events::{Event, project},
    native_output::{Record, locate, read, read_on},
    store::{Result, Store},
};

/// Where a session keeps who named it, beside its other native facts.
pub(crate) const NAMING: &str = "naming";
/// How much of the end of a record is looked through for its harness's name for it.
pub(crate) const TAIL: u64 = 256 * 1024;
/// About a line of a list.
const LONG: usize = 80;

/// Who named a session, the least first: a name gives way only to one from as far up or higher.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum By {
    /// Nobody: it has its harness's own name.
    Nobody,
    /// The first words written to it.
    Words,
    /// Its harness, by itself.
    Harness,
    /// Its person, in its harness.
    Given,
    /// Its person, in ZeroLux: that name stays.
    Person,
}

impl By {
    const ALL: [(Self, &str); 4] = [
        (Self::Words, "words"),
        (Self::Harness, "harness"),
        (Self::Given, "given"),
        (Self::Person, "person"),
    ];

    fn kept(self, title: &str) -> Value {
        let by = Self::ALL
            .iter()
            .find(|(by, _)| *by == self)
            .map(|(_, name)| *name);
        json!({"title": title, "by": by})
    }
}

/// Who named the session, as it keeps it; a name it keeps nothing of was given by someone,
/// unless it is what sessions start with, whichever harness: one may go on in another.
fn named_by(title: &str, locator: &str) -> By {
    let kept = serde_json::from_str::<Value>(locator)
        .map(|mut locator| locator[NAMING].take())
        .unwrap_or_default();
    if kept["title"] == title
        && let Some((by, _)) = By::ALL.iter().find(|(_, name)| kept["by"] == *name)
    {
        return *by;
    }
    let title = title.trim();
    let starts = [
        "Claude Code",
        "Codex",
        "pi",
        "Claude Code session",
        "Codex thread",
    ];
    if title.is_empty() || starts.contains(&title) {
        By::Nobody
    } else {
        By::Person
    }
}

fn of(session: &sessions::Model) -> By {
    named_by(&session.title, &session.native_locator_json)
}

/// Whether a better name than the session's may still come.
pub(crate) fn automatic(session: &sessions::Model) -> bool {
    of(session) < By::Person
}

/// A session's native facts once its person named it.
pub(crate) fn named_by_person(locator: &str, title: &str) -> String {
    let mut locator: Value = serde_json::from_str(locator).unwrap_or_else(|_| json!({}));
    locator[NAMING] = By::Person.kept(title);
    locator.to_string()
}

/// The first line someone wrote, as a name: whole words, about a line long. None for what is
/// not words: a harness's own notes, a command of its own.
fn from_words(text: &str) -> Option<String> {
    let line = text
        .lines()
        .map(str::trim)
        .find(|line| line.chars().any(char::is_alphanumeric) && !line.starts_with(['[', '<']))?
        .trim_start_matches(['#', '-', '*', '>', ' ']);
    if line.starts_with('/') && !line.contains(' ') {
        return None;
    }
    let line: String = line.chars().filter(|c| !c.is_control()).collect();
    if line.chars().count() <= LONG {
        return Some(line);
    }
    let cut: String = line.chars().take(LONG).collect();
    let whole = cut
        .rsplit_once(' ')
        .map_or(cut.as_str(), |(whole, _)| whole);
    Some(format!("{}…", whole.trim_end_matches([',', '.', ':', ';'])))
}

/// What its harness calls the session in these records, the last time it said: the name a
/// person gave it there before the one it chose itself.
fn said_by_harness(records: &[Record]) -> Option<(String, By)> {
    let last = |kind: &str, key: &str| {
        records
            .iter()
            .rev()
            .map(|record| &record.record)
            .find(|record| record["type"] == kind)
            .and_then(|record| record[key].as_str())
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(|name| name.chars().filter(|c| !c.is_control()).collect::<String>())
    };
    let given = last("custom-title", "customTitle").or_else(|| last("session_info", "name"));
    given
        .map(|name| (name, By::Given))
        .or_else(|| last("ai-title", "aiTitle").map(|name| (name, By::Harness)))
}

/// The first words of a session's record, past whatever its harness wrote before them.
async fn first_words(harness: &str, path: &Path) -> Option<String> {
    let mut at = 0;
    loop {
        let (records, next, end) = read(path, at).await.ok()?;
        let found = project(harness, &records)
            .into_iter()
            .find_map(|item| match item.event {
                Event::Input { text, .. } => from_words(&text),
                _ => None,
            });
        if found.is_some() || next <= at || next >= end {
            return found;
        }
        at = next;
    }
}

impl Store {
    /// Names a session after what was just written to it, if nothing names it yet. What was
    /// written is there whatever comes of its name.
    pub(crate) async fn name_from(&self, id: &str, words: &str) {
        let Some(name) = from_words(words) else {
            return;
        };
        if let Err(error) = self.name_session(id, &name, By::Words).await {
            tracing::warn!(
                session_id = id,
                error = format!("{error:#}"),
                "A session kept its harness's name"
            );
        }
    }

    async fn name_session(&self, id: &str, name: &str, by: By) -> Result<()> {
        let tx = self.write().await?;
        let Some(session) = sessions::Entity::find_by_id(self.key(id)).one(&tx).await? else {
            return Ok(());
        };
        let now = of(&session);
        // The first words name it once: later ones are not what it is about.
        if now > by || (now == by && (by == By::Words || session.title == name)) {
            return Ok(());
        }
        let mut locator: Value =
            serde_json::from_str(&session.native_locator_json).unwrap_or_else(|_| json!({}));
        locator[NAMING] = by.kept(name);
        sessions::ActiveModel {
            workspace_id: Set(session.workspace_id),
            id: Set(session.id),
            title: Set(name.to_owned()),
            native_locator_json: Set(locator.to_string()),
            ..Default::default()
        }
        .update(&tx)
        .await?;
        self.personal_event(&tx, "session.changed", id, json!({"session_id": id}))
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// As a session's record grows by `records`: its harness's name for it from now on, or its
    /// first words while it has none.
    pub(crate) async fn follow_title(
        &self,
        session: &sessions::Model,
        path: &Path,
        records: &[Record],
    ) -> Result<()> {
        if !automatic(session) {
            return Ok(());
        }
        if let Some((name, by)) = said_by_harness(records) {
            return self.name_session(&session.id, &name, by).await;
        }
        if of(session) == By::Nobody
            && let Some(name) = first_words(&session.harness, path).await
        {
            return self.name_session(&session.id, &name, By::Words).await;
        }
        Ok(())
    }

    /// As a kernel starts: the sessions of this computer that nothing names yet, those at rest
    /// too, by their records.
    pub(crate) async fn name_unnamed(&self) -> Result<()> {
        let sessions = sessions::Entity::find()
            .filter(sessions::Column::WorkspaceId.eq(self.workspace_id()))
            .filter(sessions::Column::ArchivedAt.is_null())
            .all(self.db())
            .await?;
        for session in sessions.into_iter().filter(|session| {
            session.host_id.as_deref() == self.host() && of(session) == By::Nobody
        }) {
            let found = tokio::task::spawn_blocking({
                let session = session.clone();
                move || locate(&session)
            })
            .await
            .ok()
            .flatten();
            let Some(path) = found else {
                continue;
            };
            let size = crate::native_output::size(&path).await.unwrap_or(0);
            let (records, _) = read_on(&path, size.saturating_sub(TAIL)).await;
            self.follow_title(&session, &path, &records).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_name_survives_partial_records_and_an_already_started_relink() -> anyhow::Result<()> {
        use crate::{
            db::Location,
            harness::Harness,
            model::{HireChatSession, SessionChange},
            store::Instance,
        };
        use std::io::Write;
        let dir = tempfile::tempdir()?;
        let instance = Instance::open(&Location::Sqlite(dir.path().join("titles.db"))).await?;
        let workspace = instance
            .create_workspace("subject", "Ada", "Work", None)
            .await?;
        let store = instance.store(&workspace.id);
        let owner = store.chat_identity(None).await?;
        let link = |resume, native_locator| HireChatSession {
            name: String::new(),
            actor_id: None,
            harness: Harness::ClaudeCode,
            native_session_id: "native".into(),
            title: "Claude Code".into(),
            workspace: dir.path().to_string_lossy().into_owned(),
            native_locator,
            resume,
        };
        let id = store
            .hire_chat_session(&owner, link(false, json!({})))
            .await?
            .session
            .id;
        let row = || async {
            sessions::Entity::find_by_id(store.key(&id))
                .one(store.db())
                .await
                .unwrap()
                .unwrap()
        };
        let path = dir.path().join("native.jsonl");
        let mut file = std::fs::File::create(&path)?;
        let setup = "x".repeat(crate::native_output::PAGE_BYTES as usize);
        writeln!(file, "{}", json!({"type":"setup","data": setup}))?;
        writeln!(
            file,
            "{}",
            json!({"type":"user","message":{"content":"First words"}})
        )?;
        write!(file, r#"{{"type":"custom-title","customTitle":"Rel"#)?;
        let (first, at) = read_on(&path, 0).await;
        assert_eq!(first.len(), 2);
        store.follow_title(&row().await, &path, &first).await?;
        assert_eq!(row().await.title, "First words");
        writeln!(file, "ease\"}}")?;
        let (next, at) = read_on(&path, at).await;
        store.follow_title(&row().await, &path, &next).await?;
        assert_eq!(row().await.title, "Release");
        store
            .keep_harness_choice(&id, &json!({"way":"fast","value":false}))
            .await?;
        let pending = store.chat_session_locator(&owner, &id).await?;
        writeln!(
            file,
            "{}",
            json!({"type":"ai-title", "aiTitle":"Automatic"})
        )?;
        let (auto, _) = read_on(&path, at).await;
        store.follow_title(&row().await, &path, &auto).await?;
        assert_eq!(row().await.title, "Release");
        store
            .change_session(
                &owner,
                &id,
                SessionChange {
                    title: Some("Codex".into()),
                    ..Default::default()
                },
            )
            .await?;
        store
            .keep_harness_choice(&id, &json!({"way":"fast","value":true}))
            .await?;
        store.hire_chat_session(&owner, link(true, pending)).await?;
        store.follow_title(&row().await, &path, &auto).await?;
        assert_eq!(row().await.title, "Codex");
        assert_eq!(
            store.chat_session_locator(&owner, &id).await?["harness"]["ways"]["fast"],
            true
        );
        Ok(())
    }

    #[test]
    fn a_name_is_the_first_words_someone_wrote_in_a_line() {
        for (text, name) in [
            ("Fix the icon", Some("Fix the icon")),
            ("\n\n# Plan\nthen more", Some("Plan")),
            (
                "[ZeroLux] From Ada\nLook at the build",
                Some("Look at the build"),
            ),
            ("/compact", None),
            ("/review the last commit", Some("/review the last commit")),
            ("<command-name>x</command-name>", None),
            ("…", None),
        ] {
            assert_eq!(from_words(text).as_deref(), name, "{text}");
        }
        let long = from_words(&"word ".repeat(40)).unwrap();
        assert!(long.chars().count() <= LONG + 1 && long.ends_with("word…"));
        // Cut between characters, whatever they are.
        assert!(from_words(&"顧客".repeat(100)).unwrap().ends_with('…'));
    }

    #[test]
    fn a_harness_names_its_session_by_the_last_name_given_there_before_its_own() {
        let records: Vec<Record> = [
            json!({"type": "ai-title", "aiTitle": "First"}),
            json!({"type": "custom-title", "customTitle": "Release"}),
            json!({"type": "ai-title", "aiTitle": "Later"}),
        ]
        .into_iter()
        .map(|record| Record { at: 0, record })
        .collect();
        assert_eq!(
            said_by_harness(&records),
            Some(("Release".into(), By::Given))
        );
        assert_eq!(
            said_by_harness(&records[..1]),
            Some(("First".into(), By::Harness))
        );
        assert_eq!(said_by_harness(&[]), None);
    }

    #[test]
    fn a_name_a_person_gave_here_stays_whatever_it_says() {
        assert_eq!(named_by("Codex", "{}"), By::Nobody);
        assert_eq!(named_by("Release", "{}"), By::Person);
        assert_eq!(
            named_by("Codex", &named_by_person("{}", "Codex")),
            By::Person
        );
        let kept = json!({NAMING: By::Words.kept("Fix the login")}).to_string();
        assert_eq!(named_by("Fix the login", &kept), By::Words);
        // Renamed since by something that kept nothing of it: someone's own.
        assert_eq!(named_by("Login", &kept), By::Person);
    }
}
