//! What a person says in a meeting, cut into phrases. The cut follows each track's own
//! background, never a fixed volume: a phrase starts well above it, ends a while after it
//! falls back near it, and a sound that stays flat is noise, not speech.

use std::{collections::VecDeque, time::Duration};

/// The rate and channels the kernel hears people at.
pub const RATE: u32 = 16_000;
/// 10 ms.
const FRAME: usize = RATE as usize / 100;

/// Above the background by this much a frame may start a phrase; under the end level it is
/// quiet again. In dB.
const START: f32 = 12.0;
const END: f32 = 6.0;
/// Frames above the start level in a row that start a phrase, and quiet frames that end it.
const START_FRAMES: usize = 10;
const END_FRAMES: usize = 50;
/// What is kept before a phrase starts, so its first sound is in it.
const BEFORE: usize = 20;
/// A phrase is at least this long. Past a long one a shorter quiet ends it, and past the
/// longest it is cut into another where it was quietest lately, never in the middle of a word.
const SHORTEST: usize = 30;
const LONG: usize = 1000;
const LONG_END_FRAMES: usize = 15;
const LONGEST: usize = 2500;
const LATELY: usize = 200;
/// How often a sound going on is looked at for being flat: a fan is no phrase, however long.
const STEADY: usize = 300;
/// Speech rises and falls; a sound whose level spreads less than this is noise.
const SPREAD: f32 = 6.0;
/// How fast the background rises toward a louder sound while nobody speaks, per frame; it
/// falls at once to a quieter one.
const RISE: f32 = 0.005;
/// Quieter than this is silence, whatever the background.
const SILENCE: f32 = -70.0;

/// What the cut hears.
#[derive(Debug, PartialEq)]
pub enum Heard {
    /// A sound started, perhaps someone who speaks.
    Started,
    /// It was no phrase: too short, or flat.
    Nothing,
    /// A phrase they said, at `RATE`, mono, and how long they have been quiet since.
    Phrase(Vec<i16>, Duration),
}

/// Cuts one track's audio into phrases.
#[derive(Default)]
pub struct Cutter {
    /// Samples short of a frame.
    rest: Vec<i16>,
    /// The background, in dB; none before the first frame.
    floor: Option<f32>,
    /// The last frames while nobody speaks, with their levels.
    recent: VecDeque<(Vec<i16>, f32)>,
    /// Loud frames in a row, while nobody speaks.
    loud: usize,
    /// The phrase being said.
    phrase: Option<Phrase>,
}

#[derive(Default)]
struct Phrase {
    samples: Vec<i16>,
    /// Each frame's level, those kept from before it started first.
    levels: Vec<f32>,
    /// How many frames were kept from before it started.
    before: usize,
    /// Quiet frames since its last loud one.
    quiet: usize,
}

impl Phrase {
    /// Leaves what came before its quietest moment lately, and gives the rest.
    fn split(&mut self) -> Phrase {
        let from = self.levels.len() - LATELY;
        let at = self.levels[from..]
            .iter()
            .enumerate()
            .min_by(|a, b| a.1.total_cmp(b.1))
            .map_or(self.levels.len(), |(at, _)| from + at);
        self.quiet = 0;
        Phrase {
            samples: self.samples.split_off(at * FRAME),
            levels: self.levels.split_off(at),
            before: 0,
            quiet: 0,
        }
    }
}

impl Cutter {
    pub fn feed(&mut self, samples: &[i16]) -> Vec<Heard> {
        self.rest.extend_from_slice(samples);
        let mut heard = Vec::new();
        let frames = self.rest.len() / FRAME;
        let rest = self.rest.split_off(frames * FRAME);
        let full = std::mem::replace(&mut self.rest, rest);
        for frame in full.chunks(FRAME) {
            self.frame(frame, &mut heard);
        }
        heard
    }

    /// The track ends: what was being said is a phrase too, as if quiet followed it.
    pub fn finish(mut self) -> Vec<Heard> {
        let mut heard = Vec::new();
        if let Some(phrase) = self.phrase.take() {
            self.said(phrase, &mut heard);
        }
        heard
    }

    fn frame(&mut self, frame: &[i16], heard: &mut Vec<Heard>) {
        let level = level(frame);
        let floor = *self.floor.get_or_insert(level);
        if let Some(phrase) = &mut self.phrase {
            phrase.samples.extend_from_slice(frame);
            phrase.levels.push(level);
            phrase.quiet = if level > floor + END {
                0
            } else {
                phrase.quiet + 1
            };
            let end = if phrase.levels.len() > LONG {
                LONG_END_FRAMES
            } else {
                END_FRAMES
            };
            let flat = phrase.levels.len() % STEADY == 0
                && spread(&phrase.levels[phrase.before..]) < SPREAD;
            if phrase.quiet >= end || flat {
                let phrase = self.phrase.take().expect("phrase");
                self.said(phrase, heard);
            } else if phrase.levels.len() >= LONGEST {
                let mut phrase = self.phrase.take().expect("phrase");
                // Still speaking past the longest: the rest is a phrase of its own.
                let rest = phrase.split();
                if self.said(phrase, heard) {
                    self.phrase = Some(rest);
                }
            }
            return;
        }
        self.recent.push_back((frame.to_vec(), level));
        if self.recent.len() > BEFORE + START_FRAMES {
            self.recent.pop_front();
        }
        if level > floor + START {
            self.loud += 1;
        } else {
            self.loud = 0;
            self.floor = Some(if level < floor {
                level
            } else {
                floor + (level - floor) * RISE
            });
        }
        if self.loud >= START_FRAMES {
            self.loud = 0;
            let before = self.recent.len() - START_FRAMES;
            let (frames, levels): (Vec<_>, Vec<_>) = self.recent.drain(..).unzip();
            self.phrase = Some(Phrase {
                samples: frames.concat(),
                levels,
                before,
                quiet: 0,
            });
            heard.push(Heard::Started);
        }
    }

    /// A phrase ends: kept when long enough and not flat, with a little of the quiet after.
    /// A flat sound is the background now: false.
    fn said(&mut self, mut phrase: Phrase, heard: &mut Vec<Heard>) -> bool {
        let tail = phrase.quiet.saturating_sub(BEFORE);
        phrase.samples.truncate(phrase.samples.len() - tail * FRAME);
        let voiced = &phrase.levels[phrase.before..phrase.levels.len() - phrase.quiet];
        if voiced.is_empty() {
            heard.push(Heard::Nothing);
            return true;
        }
        if spread(voiced) < SPREAD {
            self.floor = Some(percentile(voiced, 0.1));
            heard.push(Heard::Nothing);
            return false;
        }
        heard.push(if voiced.len() >= SHORTEST {
            Heard::Phrase(
                phrase.samples,
                Duration::from_millis(10 * phrase.quiet as u64),
            )
        } else {
            Heard::Nothing
        });
        true
    }

    /// The sound going on, a little of what came before it first; none while it is quiet.
    pub fn going(&self) -> Option<&[i16]> {
        self.phrase.as_ref().map(|phrase| &phrase.samples[..])
    }
}

/// A frame's level in dB of full scale, never below silence.
fn level(frame: &[i16]) -> f32 {
    let power = frame.iter().map(|&s| f64::from(s).powi(2)).sum::<f64>() / frame.len() as f64;
    let db = 10.0 * (power / f64::from(i16::MAX).powi(2)).log10();
    (db as f32).max(SILENCE)
}

/// How far apart a phrase's loud and quiet frames are: the 90th less the 10th percentile.
fn spread(levels: &[f32]) -> f32 {
    percentile(levels, 0.9) - percentile(levels, 0.1)
}

fn percentile(levels: &[f32], share: f32) -> f32 {
    let mut sorted = levels.to_vec();
    sorted.sort_by(f32::total_cmp);
    sorted[((sorted.len() - 1) as f32 * share) as usize]
}

/// A phrase as a WAV file, 16-bit mono at `RATE`.
pub fn wav(samples: &[i16]) -> Vec<u8> {
    let data = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&RATE.to_le_bytes());
    out.extend_from_slice(&(RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data.to_le_bytes());
    for sample in samples {
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `seconds` of a tone at `db` of full scale, its loudness rising and falling as
    /// syllables do when `syllables`, over a constant hiss at `hiss` dB.
    fn sound(seconds: f32, db: Option<f32>, hiss: Option<f32>, syllables: bool) -> Vec<i16> {
        let mut noise = 0x2545_f491_u32;
        (0..(seconds * RATE as f32) as usize)
            .map(|i| {
                let t = i as f32 / RATE as f32;
                let mut value = 0.0;
                if let Some(db) = db {
                    let shape = if syllables {
                        (std::f32::consts::PI * t * 4.0).sin().abs()
                    } else {
                        1.0
                    };
                    value +=
                        10f32.powf(db / 20.0) * shape * (std::f32::consts::TAU * 220.0 * t).sin();
                }
                if let Some(hiss) = hiss {
                    noise ^= noise << 13;
                    noise ^= noise >> 17;
                    noise ^= noise << 5;
                    let white = noise as f32 / u32::MAX as f32 * 2.0 - 1.0;
                    value += 10f32.powf(hiss / 20.0) * 1.7 * white;
                }
                (value * f32::from(i16::MAX)).clamp(-32768.0, 32767.0) as i16
            })
            .collect()
    }

    fn heard(chunks: &[Vec<i16>]) -> Vec<Heard> {
        let mut cutter = Cutter::default();
        // Frames come as the network gives them, not always 10 ms.
        chunks
            .concat()
            .chunks(237)
            .flat_map(|piece| cutter.feed(piece))
            .collect()
    }

    fn phrases(heard: &[Heard]) -> Vec<f32> {
        heard
            .iter()
            .filter_map(|h| match h {
                Heard::Phrase(samples, _) => Some(samples.len() as f32 / RATE as f32),
                Heard::Started | Heard::Nothing => None,
            })
            .collect()
    }

    #[test]
    fn two_phrases_at_any_volume_over_any_background() {
        for (voice, hiss) in [
            (-30.0, None),
            (-10.0, Some(-50.0)),
            (-35.0, Some(-60.0)),
            (-6.0, Some(-25.0)),
        ] {
            let heard = heard(&[
                sound(1.0, None, hiss, false),
                sound(1.5, Some(voice), hiss, true),
                sound(1.0, None, hiss, false),
                sound(2.0, Some(voice), hiss, true),
                sound(1.0, None, hiss, false),
            ]);
            let said = phrases(&heard);
            assert_eq!(said.len(), 2, "{voice} over {hiss:?}: {said:?}");
            assert!((1.4..2.2).contains(&said[0]), "{said:?}");
            assert!((1.9..2.7).contains(&said[1]), "{said:?}");
            assert_eq!(heard.iter().filter(|h| **h == Heard::Started).count(), 2);
        }
    }

    #[test]
    fn silence_and_a_constant_sound_say_nothing() {
        for hiss in [None, Some(-60.0), Some(-30.0), Some(-10.0)] {
            let heard = heard(&[sound(6.0, None, hiss, false)]);
            assert!(phrases(&heard).is_empty(), "{hiss:?}: {heard:?}");
        }
        // A hum that starts after silence and stays is not a phrase either.
        let heard = heard(&[
            sound(1.0, None, None, false),
            sound(20.0, Some(-20.0), None, false),
        ]);
        assert!(phrases(&heard).is_empty(), "{heard:?}");
    }

    #[test]
    fn a_long_speech_is_cut_into_phrases() {
        let said = phrases(&heard(&[
            sound(1.0, None, None, false),
            sound(60.0, Some(-20.0), None, true),
            sound(1.0, None, None, false),
        ]));
        assert_eq!(said.len(), 3, "{said:?}");
        assert!(said.iter().all(|seconds| *seconds <= 25.5), "{said:?}");
        // Nothing of it is lost between one and the next.
        assert!((59.5..61.5).contains(&said.iter().sum::<f32>()), "{said:?}");
    }

    #[test]
    fn a_phrase_cut_short_by_its_track_ending_is_still_a_phrase() {
        let speech = [
            sound(1.0, None, None, false),
            sound(2.0, Some(-20.0), None, true),
        ]
        .concat();
        let mut cutter = Cutter::default();
        let mut heard: Vec<Heard> = speech
            .chunks(237)
            .flat_map(|piece| cutter.feed(piece))
            .collect();
        assert_eq!(heard, [Heard::Started], "no quiet came after it");
        heard.extend(cutter.finish());
        let said = phrases(&heard);
        assert_eq!(said.len(), 1, "{said:?}");
        assert!((1.9..2.5).contains(&said[0]), "{said:?}");
        // A flat sound cut short is still no phrase; nor is a phrase said twice.
        let mut cutter = Cutter::default();
        let hum = [
            sound(1.0, None, None, false),
            sound(3.0, Some(-20.0), None, false),
        ]
        .concat();
        let _ = cutter.feed(&hum);
        assert!(phrases(&cutter.finish()).is_empty());
        let mut cutter = Cutter::default();
        let ended = [speech, sound(1.0, None, None, false)].concat();
        assert_eq!(phrases(&cutter.feed(&ended)).len(), 1);
        assert!(cutter.finish().is_empty());
    }

    #[test]
    fn a_click_is_no_phrase() {
        let heard = heard(&[
            sound(1.0, None, None, false),
            sound(0.12, Some(-10.0), None, false),
            sound(1.0, None, None, false),
        ]);
        assert!(phrases(&heard).is_empty(), "{heard:?}");
    }

    #[test]
    fn a_phrase_is_a_wav_of_its_samples() {
        let file = wav(&[1, -2]);
        assert_eq!(&file[..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(file[24..28].try_into().unwrap()), RATE);
        assert_eq!(&file[44..], &[1, 0, 0xfe, 0xff]);
    }
}
