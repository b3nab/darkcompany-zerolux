//! Who speaks over a meeting's agents. A sound lowers the voice of the one who speaks; a
//! person's voice holds it where it is; words take the floor, and what was left is not said.
//! Anything else gives it back: the agent goes on.

use std::{
    collections::BTreeMap,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use tokio::{sync::watch, time::Instant};

/// How long a sound may be a voice before it is told one.
const UNTOLD: Duration = Duration::from_millis(800);

/// How a sound over an agent is taken so far.
#[derive(Clone, Copy, PartialEq)]
enum Over {
    /// A sound, perhaps nothing: the agent goes on, lower.
    Sound,
    /// A person's voice: the agent waits.
    Voice,
    /// It ended without being told a voice: the agent goes on while it is written.
    Ended,
}

#[derive(Clone, Default)]
pub struct State {
    over: BTreeMap<u64, Over>,
    /// Who makes each, and since when.
    by: BTreeMap<u64, (Arc<str>, Instant)>,
    next: u64,
    taken: u64,
}

impl State {
    pub fn lowered(&self) -> bool {
        self.over.values().any(|over| *over == Over::Sound)
    }

    pub fn held(&self) -> bool {
        self.over.values().any(|over| *over == Over::Voice)
    }

    /// Whether someone is speaking, or what they said is being written; a sound just begun may
    /// be their voice, one that goes on without being told one is not.
    pub fn hears(&self, actor: &str, now: Instant) -> bool {
        self.by.iter().any(|(id, (by, since))| {
            **by == *actor && (self.over.get(id) != Some(&Over::Sound) || now - *since < UNTOLD)
        })
    }

    /// How many times people took the floor with words.
    pub fn taken(&self) -> u64 {
        self.taken
    }
}

#[derive(Default)]
pub struct Floor {
    state: watch::Sender<State>,
    speaking: AtomicBool,
}

impl Floor {
    pub fn follow(&self) -> watch::Receiver<State> {
        self.state.subscribe()
    }

    /// An agent speaks, or has stopped.
    pub fn speaks(&self, speaks: bool) {
        self.speaking.store(speaks, Ordering::Relaxed);
    }

    pub fn spoken(&self) -> bool {
        self.speaking.load(Ordering::Relaxed)
    }

    /// Somebody's sound begins.
    pub fn sound(self: &Arc<Self>, by: &str) -> Sound {
        let mut id = 0;
        self.state.send_modify(|state| {
            id = state.next;
            state.next += 1;
            state.over.insert(id, Over::Sound);
            state.by.insert(id, (by.into(), Instant::now()));
        });
        Sound {
            floor: self.clone(),
            id,
            over_agent: self.spoken(),
        }
    }
}

/// A sound a person makes, until it is known what it was. Dropped, it was nothing.
pub struct Sound {
    floor: Arc<Floor>,
    id: u64,
    /// An agent was speaking as it began.
    pub over_agent: bool,
}

impl Sound {
    fn set(&self, over: Over) {
        self.floor.state.send_if_modified(|state| {
            state
                .over
                .insert(self.id, over)
                .is_none_or(|before| before != over)
        });
    }

    /// It is a person's voice.
    pub fn voice(&self) {
        self.set(Over::Voice);
    }

    pub fn is_voice(&self) -> bool {
        self.floor.state.borrow().over.get(&self.id) == Some(&Over::Voice)
    }

    /// It ended, and is being written.
    pub fn ended(&self) {
        if !self.is_voice() {
            self.set(Over::Ended);
        }
    }

    /// It was words: they take the floor.
    pub fn words(&self) {
        self.floor.state.send_modify(|state| {
            state.over.insert(self.id, Over::Ended);
            state.taken += 1;
        });
    }
}

impl Drop for Sound {
    fn drop(&mut self) {
        self.floor.state.send_if_modified(|state| {
            state.by.remove(&self.id);
            state.over.remove(&self.id).is_some()
        });
    }
}

/// Words that only say one is listening: said over an agent, it goes on.
const NODS: &str = "sì si ok okay mm mmm hm hmm mh mhm ah eh oh già certo esatto giusto capito bene va perfetto yes yeah yep right sure uh huh";

/// Whether a phrase only says that one is listening.
pub fn nods(text: &str) -> bool {
    let words: Vec<String> = text
        .split(|c: char| !c.is_alphabetic())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect();
    (1..=3).contains(&words.len())
        && words
            .iter()
            .all(|word| NODS.split(' ').any(|nod| nod == word))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sound_lowers_a_voice_holds_and_words_take_the_floor() {
        let floor = Arc::new(Floor::default());
        let state = floor.follow();
        let shown = || {
            let state = state.borrow();
            (state.lowered(), state.held(), state.taken())
        };
        // A noise: lower while it lasts, then as before.
        let noise = floor.sound("maple");
        assert_eq!(shown(), (true, false, 0));
        noise.ended();
        assert_eq!(shown(), (false, false, 0));
        drop(noise);
        assert_eq!(shown(), (false, false, 0));
        // A voice holds it until what it said is known, whoever else makes a noise meanwhile.
        floor.speaks(true);
        let (voice, other) = (floor.sound("maple"), floor.sound("maple"));
        assert!(voice.over_agent);
        voice.voice();
        drop(other);
        voice.ended();
        assert_eq!(shown(), (false, true, 0));
        voice.words();
        assert_eq!(shown(), (false, false, 1));
        assert!(state.borrow().hears("maple", Instant::now()));
        drop(voice);
        // Typing after one's words is not going on with them.
        let now = Instant::now();
        let typing = floor.sound("maple");
        assert!(state.borrow().hears("maple", now));
        assert!(!state.borrow().hears("aspen", now));
        assert!(!state.borrow().hears("maple", now + UNTOLD * 2));
        typing.voice();
        assert!(state.borrow().hears("maple", now + UNTOLD * 2));
        drop(typing);
        assert!(!state.borrow().hears("maple", now));
        // One whose microphone goes away in the middle holds nothing.
        let gone = floor.sound("maple");
        gone.voice();
        drop(gone);
        assert_eq!(shown(), (false, false, 1));
    }

    #[test]
    fn a_nod_is_no_interruption_and_an_answer_is() {
        for nod in ["Sì.", "Ok, va bene.", "Mm-hm", "Yes, right."] {
            assert!(nods(nod), "{nod}");
        }
        for words in [
            "No.",
            "Aspetta",
            "Sì, però fermati",
            "Ok ok ok ok",
            "",
            "...",
        ] {
            assert!(!nods(words), "{words}");
        }
    }
}
