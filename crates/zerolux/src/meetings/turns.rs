//! What a person says in a meeting, until they are done: the phrases between which they only
//! drew breath are one message. And the language they say it in.

use std::{collections::HashMap, time::Duration};

use tokio::time::Instant;

/// How long a person is quiet when they are done, and when their words ask for more.
const QUIET: Duration = Duration::from_millis(900);
const MORE: Duration = Duration::from_millis(2500);

/// Words hardly anybody ends with: what follows them is still to come.
const OPEN: &str = "a ad al alla allo ai agli alle allora anche che chi col come con cui da dal dalla dai dalle dei del della dello delle di e ed gli i il la le lo ma mi ne nel nella nei nelle o oppure per perché però quando quindi se sul sulla sui sulle un una uno and because but for from my of or the we when which with your";

/// Whether somebody may be done with these words.
pub fn whole(text: &str) -> bool {
    let text = text.trim_end();
    if text.ends_with(['?', '!']) {
        return true;
    }
    if text.ends_with("...") || text.ends_with(['…', ',', ':', ';', '-', '–']) {
        return false;
    }
    let last = text
        .rsplit(|c: char| !c.is_alphanumeric())
        .find(|word| !word.is_empty());
    !last.is_some_and(|last| {
        let last = last.to_lowercase();
        OPEN.split(' ').any(|open| open == last)
    })
}

/// A phrase after another: one that goes on in the middle of a sentence takes away the stop
/// its first half was written with.
fn joined(before: &str, after: &str) -> String {
    let goes_on = after.chars().next().is_some_and(char::is_lowercase);
    let before = if goes_on {
        before.trim_end_matches(['.', '…', ' '])
    } else {
        before
    };
    format!("{before} {after}")
}

struct Turn {
    text: String,
    ended: Instant,
}

/// What each person is saying.
#[derive(Default)]
pub struct Turns(HashMap<String, Turn>);

impl Turns {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// A phrase of `actor`'s was written, whose last sound was at `ended`.
    pub fn heard(&mut self, actor: &str, text: &str, ended: Instant) {
        let text = match self.0.remove(actor) {
            Some(turn) => joined(&turn.text, text),
            None => text.to_owned(),
        };
        self.0.insert(actor.to_owned(), Turn { text, ended });
    }

    /// When the first of those who are not `speaking` is done, if they say nothing more.
    pub fn due(&self, speaking: impl Fn(&str) -> bool) -> Option<Instant> {
        self.0
            .iter()
            .filter(|(actor, _)| !speaking(actor))
            .map(|(_, turn)| turn.due())
            .min()
    }

    /// Who is done by `now`, and what they said.
    pub fn done(&mut self, now: Instant, speaking: impl Fn(&str) -> bool) -> Vec<(String, String)> {
        let done: Vec<String> = self
            .0
            .iter()
            .filter(|(actor, turn)| turn.due() <= now && !speaking(actor))
            .map(|(actor, _)| actor.clone())
            .collect();
        done.into_iter()
            .filter_map(|actor| Some((self.0.remove(&actor)?.text, actor)))
            .map(|(text, actor)| (actor, text))
            .collect()
    }

    /// What everyone was still saying.
    pub fn rest(&mut self) -> Vec<(String, String)> {
        self.0
            .drain()
            .map(|(actor, turn)| (actor, turn.text))
            .collect()
    }
}

impl Turn {
    fn due(&self) -> Instant {
        self.ended + if whole(&self.text) { QUIET } else { MORE }
    }
}

/// How much is said, in seconds, for the language it is heard in to be sure.
const SURE: f64 = 3.0;

/// The language a person speaks. In a word or two a model only guesses one, and writes them in
/// it: it is told the one they speak.
#[derive(Default)]
pub struct Language {
    code: Option<String>,
    /// Another one heard the last time they spoke at length.
    other: Option<String>,
}

impl Language {
    /// As far as their own words tell.
    pub fn of(code: Option<&str>) -> Self {
        Self {
            code: code.map(str::to_owned),
            other: None,
        }
    }

    /// The language to write what they say in; none, to hear which it is.
    pub fn told(&self) -> Option<&str> {
        self.code.as_deref()
    }

    /// What they said in `seconds` was heard in a language. Another one than theirs, twice in a
    /// row, is the one they speak now: once, it was a voice heard badly.
    pub fn heard(&mut self, code: &str, seconds: f64) {
        if seconds < SURE {
            return;
        }
        let known = self.code.as_deref();
        if known == Some(code) {
            self.other = None;
        } else if known.is_none() || self.other.as_deref() == Some(code) {
            self.code = Some(code.to_owned());
            self.other = None;
        } else {
            self.other = Some(code.to_owned());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: fn(u64) -> Duration = Duration::from_millis;

    #[test]
    fn words_that_ask_for_more_are_not_the_end() {
        for text in [
            "Tu quali dicevi di...",
            "per ora sulle",
            "Allora, io direi che",
            "It is in the",
            "Uno, due,",
        ] {
            assert!(!whole(text), "{text}");
        }
        for text in [
            "Sì, sì",
            "Mi dici tutta la lista?",
            "Va bene così.",
            "Ci sono.",
            "E perché?",
            "No",
        ] {
            assert!(whole(text), "{text}");
        }
    }

    #[test]
    fn phrases_with_a_breath_between_are_one_message_and_each_person_has_their_own() {
        let start = Instant::now();
        let quiet = |_: &str| false;
        let mut turns = Turns::default();
        turns.heard("maple", "Una domanda.", start);
        turns.heard("aspen", "Ci sono.", start + MS(100));
        // Maple speaks again before the time is up: their turn is not over, aspen's is.
        let maple = |actor: &str| actor == "maple";
        let now = start + MS(1100);
        assert_eq!(turns.due(maple), Some(start + MS(1000)));
        assert_eq!(
            turns.done(now, maple),
            [("aspen".to_owned(), "Ci sono.".to_owned())]
        );
        turns.heard("maple", "stiamo aspettando la", start + MS(2000));
        assert!(turns.done(start + MS(3000), quiet).is_empty());
        turns.heard("maple", "Release?", start + MS(3500));
        assert_eq!(turns.due(quiet), Some(start + MS(4400)));
        assert_eq!(
            turns.done(start + MS(4400), quiet),
            [(
                "maple".to_owned(),
                "Una domanda stiamo aspettando la Release?".to_owned()
            )]
        );
        assert_eq!(turns.due(quiet), None);
        // Whoever leaves in the middle leaves their words.
        turns.heard("aspen", "Poi ti dico che", start);
        assert_eq!(turns.rest().len(), 1);
        assert!(turns.rest().is_empty());
    }

    #[test]
    fn a_word_is_written_in_the_language_one_speaks_and_only_speaking_another_changes_it() {
        // The first thing said at length tells it; a word's guess does not.
        let mut language = Language::of(None);
        language.heard("he", 0.8);
        assert_eq!(language.told(), None);
        language.heard("it", 4.0);
        assert_eq!(language.told(), Some("it"));
        // Heard badly once, they still speak theirs.
        language.heard("pt", 5.0);
        language.heard("it", 5.0);
        language.heard("pt", 5.0);
        assert_eq!(language.told(), Some("it"));
        language.heard("en", 5.0);
        language.heard("en", 0.5);
        assert_eq!(language.told(), Some("it"));
        language.heard("en", 5.0);
        assert_eq!(language.told(), Some("en"));
    }
}
