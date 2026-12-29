//! What a session is called until someone names it: its harness's own name for it when it has
//! one, else the first words its person wrote. A session starts with its harness's name, which
//! says nothing of its work; what was named by hand is never changed here.

use std::path::Path;

use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};

use crate::{
    entity::sessions,
    native_events::{Event, project},
    native_output::{Record, locate, read},
    store::{Result, Store},
};

/// Where a session keeps the name given here, to know it from one given by hand.
const KEPT: &str = "auto_title";
/// How much of the end of a record is looked through for its harness's name for it.
pub(crate) const TAIL: u64 = 256 * 1024;
/// About a line of a list.
const LONG: usize = 80;

/// Whether the session's name is only its harness's, or one given here.
pub(crate) fn automatic(session: &sessions::Model) -> bool {
    let kept = || {
        serde_json::from_str::<Value>(&session.native_locator_json)
            .is_ok_and(|locator| locator[KEPT] == session.title.as_str())
    };
    unnamed(session) || kept()
}

/// The names sessions start with, whichever harness: a session may go on in another one.
fn unnamed(session: &sessions::Model) -> bool {
    let title = session.title.trim();
    title.is_empty()
        || [
            "Claude Code",
            "Codex",
            "pi",
            "Claude Code session",
            "Codex thread",
        ]
        .contains(&title)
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
fn said_by_harness(records: &[Record]) -> Option<String> {
    let last = |kind: &str, key: &str| {
        records
            .iter()
            .rev()
            .map(|record| &record.record)
            .find(|record| record["type"] == kind)
            .and_then(|record| record[key].as_str())
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(|name| name.chars().filter(|c| !c.is_control()).collect())
    };
    last("custom-title", "customTitle")
        .or_else(|| last("ai-title", "aiTitle"))
        .or_else(|| last("session_info", "name"))
}

/// The first words of a session's record.
async fn first_words(harness: &str, path: &Path) -> Option<String> {
    let (records, ..) = read(path, 0).await.ok()?;
    project(harness, &records)
        .into_iter()
        .find_map(|item| match item.event {
            Event::Input { text, .. } => from_words(&text),
            _ => None,
        })
}

impl Store {
    /// Names a session after what was just written to it, if nothing names it yet.
    pub(crate) async fn name_from(&self, id: &str, words: &str) -> Result<()> {
        let Some(name) = from_words(words) else {
            return Ok(());
        };
        self.name_session(id, &name, unnamed).await
    }

    async fn name_session(
        &self,
        id: &str,
        name: &str,
        may: impl Fn(&sessions::Model) -> bool,
    ) -> Result<()> {
        let tx = self.write().await?;
        let Some(session) = sessions::Entity::find_by_id(self.key(id)).one(&tx).await? else {
            return Ok(());
        };
        if !may(&session) || session.title == name {
            return Ok(());
        }
        let mut locator: Value =
            serde_json::from_str(&session.native_locator_json).unwrap_or_else(|_| json!({}));
        locator[KEPT] = json!(name);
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
        let name = match said_by_harness(records) {
            Some(name) => Some(name),
            None if unnamed(session) => first_words(&session.harness, path).await,
            None => None,
        };
        match name {
            Some(name) => self.name_session(&session.id, &name, automatic).await,
            None => Ok(()),
        }
    }

    /// As a kernel starts: the sessions of this computer that nothing names yet, those at rest
    /// too, by their records.
    pub(crate) async fn name_unnamed(&self) -> Result<()> {
        let sessions = sessions::Entity::find()
            .filter(sessions::Column::WorkspaceId.eq(self.workspace_id()))
            .filter(sessions::Column::ArchivedAt.is_null())
            .all(self.db())
            .await?;
        for session in sessions
            .into_iter()
            .filter(|session| session.host_id.as_deref() == self.host() && unnamed(session))
        {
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
            let mut records = vec![];
            if let Ok(size) = crate::native_output::size(&path).await
                && let Ok((end, ..)) = read(&path, size.saturating_sub(TAIL)).await
            {
                records = end;
            }
            self.follow_title(&session, &path, &records).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(said_by_harness(&records).as_deref(), Some("Release"));
        assert_eq!(said_by_harness(&records[..1]).as_deref(), Some("First"));
        assert_eq!(said_by_harness(&[]), None);
    }
}
