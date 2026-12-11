//! The invited agents speak in a meeting: what each writes in its conversation is said, a
//! sentence at a time, by Voice, from a connection of the agent's own in the room. They speak
//! one after another, as their messages were written; a person who starts speaking stops them.

use std::{
    collections::{HashMap, VecDeque},
    future::Future,
    pin::Pin,
    sync::{Arc, Mutex as Shared},
};

use anyhow::{Context, bail};
use livekit::{
    StreamTextOptions,
    options::TrackPublishOptions,
    prelude::{LocalAudioTrack, LocalTrack, Room, RoomEvent, RoomOptions, TrackSid, TrackSource},
    webrtc::{
        audio_frame::AudioFrame,
        audio_source::{AudioSourceOptions, RtcAudioSource, native::NativeAudioSource},
    },
};
use serde_json::{Value, json};
use tokio::{
    sync::{Mutex, broadcast, watch},
    task::JoinHandle,
};

use super::{CONNECT_TIMEOUT, Meetings, RETRY};
use crate::extensions::Caller;

/// The extension that hears and speaks.
pub(super) const VOICE: &str = "zerolux.voice";
/// Where subtitles travel in a room.
const TRANSCRIPTION: &str = "lk.transcription";
/// What an agent's voice keeps ready to play, in ms: a person is heard over it at once.
const QUEUE_MS: u32 = 100;
/// How long before a voice whose publication failed is published again.
const PUBLISH_AGAIN: std::time::Duration = std::time::Duration::from_secs(1);

/// A phrase said in a room, final, tied to the track it was said on: from a person's
/// microphone, sent by the kernel's listener; from an agent's, by its own connection.
pub(super) async fn subtitle(room: &Room, text: &str, track: &str) -> anyhow::Result<()> {
    let options = StreamTextOptions::new_with_topic(TRANSCRIPTION)
        .with_attribute("lk.transcribed_track_id", track)
        .with_attribute("lk.segment_id", uuid::Uuid::new_v4().to_string())
        .with_attribute("lk.transcription_final", "true");
    room.local_participant()
        .send_text(text, options)
        .await
        .context("Send a subtitle")?;
    Ok(())
}

/// What one meeting's agents need to speak.
pub(super) struct Meeting {
    pub id: String,
    pub chat: String,
    pub room: String,
    /// The language its people were last heard in.
    pub heard: Arc<Shared<Option<String>>>,
}

/// An agent's connection to the room while it has one, and the voice it publishes there
/// once it first speaks.
struct Line {
    room: watch::Sender<Option<Arc<Room>>>,
    voice: Mutex<Option<Voice>>,
}

impl Default for Line {
    fn default() -> Self {
        Self {
            room: watch::channel(None).0,
            voice: Mutex::default(),
        }
    }
}

#[derive(Clone)]
struct Voice {
    source: NativeAudioSource,
    track: TrackSid,
    rate: u32,
    channels: u32,
}

type Saying = Pin<Box<dyn Future<Output = ()> + Send>>;

impl Meetings {
    /// Gives the meeting's invited agents their voices, until it ends or the kernel stops.
    pub(super) async fn speak(
        self,
        meeting: Arc<Meeting>,
        mut woken: broadcast::Receiver<()>,
        mut interrupted: watch::Receiver<u64>,
        mut stop: watch::Receiver<bool>,
    ) {
        let mut lines: HashMap<String, (Arc<Line>, JoinHandle<()>)> = HashMap::new();
        let mut last = match self.0.store.last_seq(&meeting.chat).await {
            Ok(seq) => seq,
            Err(error) => {
                tracing::warn!(
                    error = format!("{error:#}"),
                    "A meeting's conversation not read"
                );
                0
            }
        };
        let mut queue: VecDeque<(String, String)> = VecDeque::new();
        let mut saying: Option<Saying> = None;
        let mut refresh = true;
        loop {
            if refresh {
                refresh = false;
                last = self
                    .heard_from(&meeting, &mut lines, &stop, last, &mut queue)
                    .await;
            }
            if saying.is_none()
                && let Some((agent, text)) = queue.pop_front()
            {
                if let Some((line, _)) = lines.get(&agent) {
                    saying = Some(Box::pin(self.clone().say(
                        meeting.clone(),
                        agent,
                        line.clone(),
                        text,
                    )));
                }
                continue;
            }
            // Whether a person started speaking.
            let spoken_over = tokio::select! {
                () = async { saying.as_mut().expect("saying").await }, if saying.is_some() => {
                    saying = None;
                    false
                }
                received = woken.recv() => match received {
                    Ok(()) | Err(broadcast::error::RecvError::Lagged(_)) => {
                        refresh = true;
                        false
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                },
                changed = interrupted.changed() => match changed {
                    Ok(()) => true,
                    Err(_) => break,
                },
                _ = stop.wait_for(|stopped| *stopped) => break,
            };
            if spoken_over {
                // A person speaks: what the agents were saying stops, and what waited.
                saying = None;
                queue.clear();
                for (line, _) in lines.values() {
                    if let Some(voice) = line.voice.lock().await.as_ref() {
                        voice.source.clear_buffer();
                    }
                }
            }
        }
        drop(saying);
        for (_, task) in lines.into_values() {
            let _ = task.await;
        }
    }

    /// The agents invited by now each enter the room; the messages they wrote since `last`
    /// wait their turn to be said. The last message read.
    async fn heard_from(
        &self,
        meeting: &Meeting,
        lines: &mut HashMap<String, (Arc<Line>, JoinHandle<()>)>,
        stop: &watch::Receiver<bool>,
        last: i64,
        queue: &mut VecDeque<(String, String)>,
    ) -> i64 {
        let invited = match self.0.store.invited(&meeting.id).await {
            Ok(invited) => invited,
            Err(error) => {
                tracing::warn!(error = format!("{error:#}"), "A meeting's agents not read");
                return last;
            }
        };
        for agent in &invited {
            if !lines.contains_key(agent) {
                let line = Arc::new(Line::default());
                let task = tokio::spawn(self.clone().attend_as(
                    agent.clone(),
                    meeting.room.clone(),
                    line.clone(),
                    stop.clone(),
                ));
                lines.insert(agent.clone(), (line, task));
            }
        }
        let said = match self.0.store.said_since(&meeting.chat, last).await {
            Ok(said) => said,
            Err(error) => {
                tracing::warn!(
                    error = format!("{error:#}"),
                    "A meeting's messages not read"
                );
                return last;
            }
        };
        let mut last = last;
        for message in said {
            last = last.max(message.seq);
            if invited.contains(&message.author_id) {
                queue.push_back((message.author_id, message.text));
            }
        }
        last
    }

    /// An agent's own connection to the room, which only publishes its voice, entered again
    /// when lost, closed as the meeting ends.
    async fn attend_as(
        self,
        agent: String,
        room: String,
        line: Arc<Line>,
        mut stop: watch::Receiver<bool>,
    ) {
        while !*stop.borrow() {
            let joined = async {
                let ticket = self.0.livekit.voice_token(&agent, &room)?;
                let mut options = RoomOptions::default();
                options.auto_subscribe = false;
                options.join_retries = 0;
                options.connect_timeout = CONNECT_TIMEOUT;
                Room::connect(&ticket.url, &ticket.token, options)
                    .await
                    .context("Join a meeting's room as an agent")
            };
            match joined.await {
                Ok((inside, mut events)) => {
                    let inside = Arc::new(inside);
                    line.voice.lock().await.take();
                    line.room.send_replace(Some(inside.clone()));
                    let stopped = loop {
                        tokio::select! {
                            event = events.recv() => match event {
                                Some(RoomEvent::Disconnected { .. }) | None => break false,
                                Some(_) => {}
                            },
                            _ = stop.wait_for(|stopped| *stopped) => break true,
                        }
                    };
                    line.room.send_replace(None);
                    line.voice.lock().await.take();
                    // Dropping a `Room` leaves its connection open.
                    let _ = inside.close().await;
                    if stopped {
                        return;
                    }
                }
                Err(error) => tracing::warn!(
                    error = format!("{error:#}"),
                    "An agent did not join a meeting's room; retrying"
                ),
            }
            tokio::select! {
                _ = tokio::time::sleep(RETRY) => {}
                _ = stop.wait_for(|stopped| *stopped) => return,
            }
        }
    }

    /// Says an agent's message, a sentence at a time, the next one prepared while one plays.
    async fn say(self, meeting: Arc<Meeting>, agent: String, line: Arc<Line>, text: String) {
        let Some(runtime) = self.runtime() else {
            return;
        };
        let extensions = runtime.extensions.clone();
        let caller = Caller {
            actor_id: Some(agent.clone()),
            by: Some(format!("meeting:{}", meeting.id)),
            ..Caller::default()
        };
        let run = |action: &'static str, input: Value| {
            let (extensions, caller) = (extensions.clone(), caller.clone());
            async move { extensions.run(caller, VOICE, action, input).await }
        };
        let prepared = async {
            let sentences = run("sentences", json!({ "text": text })).await?;
            let known = run("voices", json!({})).await?;
            anyhow::Ok((sentences, known))
        };
        let (sentences, known) = match prepared.await {
            Ok(prepared) => prepared,
            Err(error) => {
                tracing::warn!(
                    error = format!("{error:#}"),
                    "Voice did not prepare an agent's words in a meeting"
                );
                return;
            }
        };
        let sentences: Vec<String> = sentences["sentences"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|sentence| sentence.as_str().map(str::to_owned))
            .collect();
        // Its own voice if it has one, else the standard voice in the language it wrote in.
        let written = text_language(&text);
        let mut tiers = Vec::new();
        if known["voices"].as_array().is_some_and(|voices| {
            voices
                .iter()
                .any(|voice| voice["actor_id"] == agent.as_str())
        }) {
            let mut input = json!({ "actor_id": agent });
            if let Some(language) = written {
                input["language"] = json!(language);
            }
            tiers.push(("speak", input));
        }
        let ready = |language: &str| known["defaults"][language] == true;
        let heard = meeting.heard.lock().expect("heard").clone();
        let standard = written
            .map(str::to_owned)
            .or(heard)
            .filter(|language| ready(language))
            .or_else(|| {
                known["defaults"]
                    .as_object()
                    .and_then(|defaults| defaults.iter().find(|(_, ready)| **ready == true))
                    .map(|(language, _)| language.clone())
            });
        if let Some(language) = standard {
            tiers.push(("speak_default", json!({ "language": language })));
        }
        if tiers.is_empty() {
            tracing::warn!("Voice has no voice for an agent in a meeting");
            return;
        }
        let speech = |sentence: String| {
            let (tiers, run) = (tiers.clone(), &run);
            async move {
                for (action, mut input) in tiers {
                    input["text"] = json!(sentence);
                    match run(action, input).await {
                        Ok(said) => return Some((sentence, said)),
                        Err(error) => tracing::warn!(
                            action,
                            error = format!("{error:#}"),
                            "Voice did not say an agent's sentence"
                        ),
                    }
                }
                None
            }
        };
        let mut next = match sentences.first() {
            Some(first) => speech(first.clone()).await,
            None => return,
        };
        for index in 0..sentences.len() {
            let current = next.take();
            let play = async {
                if let Some((sentence, said)) = current
                    && let Err(error) = play(&line, &sentence, &said).await
                {
                    tracing::warn!(
                        error = format!("{error:#}"),
                        "An agent's sentence not played"
                    );
                }
            };
            match sentences.get(index + 1) {
                Some(sentence) => next = tokio::join!(play, speech(sentence.clone())).1,
                None => play.await,
            }
        }
    }
}

/// Publishes one sentence Voice said, with its subtitle, as fast as it plays.
async fn play(line: &Line, sentence: &str, said: &Value) -> anyhow::Result<()> {
    use base64::Engine;
    let audio = base64::engine::general_purpose::STANDARD
        .decode(said["audio"].as_str().context("Voice said no audio")?)
        .context("Voice's audio is not base64")?;
    let (rate, channels, samples) = read_wav(&audio)?;
    // Written before its connection was in the room, it waits for it.
    let room = line
        .room
        .subscribe()
        .wait_for(Option::is_some)
        .await
        .context("The meeting ended")?
        .clone()
        .context("The agent is not in the room")?;
    let voice = {
        let mut voice = line.voice.lock().await;
        match &*voice {
            Some(voice) if voice.rate == rate && voice.channels == channels => voice.clone(),
            _ => {
                let me = room.local_participant();
                if let Some(old) = voice.take() {
                    let _ = me.unpublish_track(&old.track).await;
                }
                let (source, published) = loop {
                    let source = NativeAudioSource::new(
                        AudioSourceOptions::default(),
                        rate,
                        channels,
                        QUEUE_MS,
                    );
                    let track = LocalAudioTrack::create_audio_track(
                        "voice",
                        RtcAudioSource::Native(source.clone()),
                    );
                    let options = TrackPublishOptions {
                        source: TrackSource::Microphone,
                        ..Default::default()
                    };
                    let error = match me.publish_track(LocalTrack::Audio(track), options).await {
                        Ok(published) => break (source, published),
                        Err(error) => error,
                    };
                    // A busy server lets a publication time out: it is tried again while the
                    // agent is in the same room.
                    let same = line
                        .room
                        .borrow()
                        .as_ref()
                        .is_some_and(|now| Arc::ptr_eq(now, &room));
                    if !same {
                        return Err(error).context("Publish an agent's voice");
                    }
                    tracing::warn!(
                        error = format!("{error:#}"),
                        "An agent's voice not published; retrying"
                    );
                    tokio::time::sleep(PUBLISH_AGAIN).await;
                };
                voice
                    .insert(Voice {
                        source,
                        track: published.sid(),
                        rate,
                        channels,
                    })
                    .clone()
            }
        }
    };
    subtitle(&room, sentence, &voice.track.to_string()).await?;
    voice
        .source
        .capture_frame(&AudioFrame {
            samples_per_channel: samples.len() as u32 / channels,
            data: samples.into(),
            sample_rate: rate,
            num_channels: channels,
        })
        .await
        .context("Play an agent's voice")?;
    Ok(())
}

/// A WAV file's rate, channels and 16-bit samples, read from its header.
fn read_wav(file: &[u8]) -> anyhow::Result<(u32, u32, Vec<i16>)> {
    if file.len() < 12 || &file[..4] != b"RIFF" || &file[8..12] != b"WAVE" {
        bail!("Not a WAV file");
    }
    let (mut format, mut at) = (None, 12);
    while at + 8 <= file.len() {
        let size = u32::from_le_bytes(file[at + 4..at + 8].try_into()?) as usize;
        let body = &file[at + 8..(at + 8 + size).min(file.len())];
        match &file[at..at + 4] {
            b"fmt " if body.len() >= 16 => {
                let word = |i: usize| u16::from_le_bytes([body[i], body[i + 1]]);
                let rate = u32::from_le_bytes(body[4..8].try_into()?);
                format = Some((word(0), word(2), rate, word(14)));
            }
            b"data" => {
                let Some((kind, channels, rate, bits)) = format else {
                    bail!("A WAV file without its format");
                };
                // PCM, plain or extensible.
                if !matches!(kind, 1 | 0xfffe) || bits != 16 || channels == 0 || rate == 0 {
                    bail!("Only 16-bit PCM is played");
                }
                let samples = body
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|pair| i16::from_le_bytes(*pair))
                    .collect();
                return Ok((rate, u32::from(channels), samples));
            }
            _ => {}
        }
        at += 8 + size + size % 2;
    }
    bail!("A WAV file without audio")
}

/// Words that say a text is Italian or English, the languages Voice speaks; words both use
/// say nothing. As clients read: `packages/chat/src/voice-reader.ts`.
const ITALIAN: &str = "il lo la gli le un uno una di da con su per tra fra che non è e ed ma o se sono sei siamo del dello della dei degli delle al allo alla ai agli alle dal dalla nel nella nei negli nelle sul sulla questo questa questi queste quello quella anche più ho hai ha abbiamo avete hanno perché quando dove cosa già ora poi ancora molto tutto tutti tutte sì fatto fatta adesso qui così senza dopo prima sempre solo stato stata essere fare va può";
const ENGLISH: &str = "the an of to on for with and or but is are was were be been being it its this that these those not yes you he she we they have has had does did will would can could should from by at as if what when where which who there here all more now then also just only than into about your our their done";

/// The language a text is written in, from the words it uses; none when it cannot tell.
/// Code and addresses are not the language a text is written in.
pub(super) fn text_language(text: &str) -> Option<&'static str> {
    let prose = without_code(text);
    let (mut italian, mut english) = (0, 0);
    for word in prose
        .split(|c: char| !c.is_alphabetic())
        .filter(|word| !word.is_empty())
    {
        let word = word.to_lowercase();
        if ITALIAN.split(' ').any(|known| known == word)
            || word.contains(['à', 'è', 'é', 'ì', 'ò', 'ù'])
        {
            italian += 1;
        } else if ENGLISH.split(' ').any(|known| known == word) {
            english += 1;
        }
    }
    match italian.cmp(&english) {
        std::cmp::Ordering::Greater => Some("it"),
        std::cmp::Ordering::Less => Some("en"),
        std::cmp::Ordering::Equal => None,
    }
}

/// The text without fenced code, inline code and web addresses.
fn without_code(text: &str) -> String {
    let mut prose = String::new();
    let mut rest = text;
    // Fenced blocks: three or more backticks or tildes, to the same fence or the end.
    while let Some(at) = rest.find("```").into_iter().chain(rest.find("~~~")).min() {
        prose.push_str(&rest[..at]);
        let mark = rest[at..].chars().next().expect("mark");
        let fence = &rest[at..at + rest[at..].find(|c| c != mark).unwrap_or(rest.len() - at)];
        let after = &rest[at + fence.len()..];
        rest = after
            .find(fence)
            .map_or("", |end| &after[end + fence.len()..]);
        prose.push(' ');
    }
    prose.push_str(rest);
    // Inline code: a backtick to the next one on the same line.
    let mut text = String::new();
    let mut rest = prose.as_str();
    while let Some(at) = rest.find('`') {
        text.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        match after.find(['`', '\n']) {
            Some(end) if after[end..].starts_with('`') => {
                text.push(' ');
                rest = &after[end + 1..];
            }
            _ => {
                text.push('`');
                rest = after;
            }
        }
    }
    text.push_str(rest);
    // Web addresses, to the next space.
    let mut out = String::new();
    let mut rest = text.as_str();
    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(at) = ["http://", "https://"]
            .iter()
            .filter_map(|scheme| lower.find(scheme))
            .min()
        else {
            break;
        };
        out.push_str(&rest[..at]);
        out.push(' ');
        rest = &rest[at..];
        rest = &rest[rest.find(char::is_whitespace).unwrap_or(rest.len())..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_is_read_in_the_language_it_is_written_in() {
        assert_eq!(
            text_language(
                "Ho tolto la voce del dispositivo: ora si legge solo con quella dell'agente."
            ),
            Some("it")
        );
        assert_eq!(
            text_language("The release is published and it was installed on the Mac."),
            Some("en")
        );
        assert_eq!(
            text_language(
                "Fatto, è in main.\n```ts\nif (this is not the way) return it for all of them;\n```\nVedi https://example.test/the/path/for/it"
            ),
            Some("it")
        );
        assert_eq!(
            text_language("Fatto: `the one with all of them` è in main."),
            Some("it")
        );
        assert_eq!(text_language("OK 1.2.3"), None);
    }

    #[test]
    fn a_wav_is_read_from_its_header() {
        let mut file = b"RIFF\0\0\0\0WAVE".to_vec();
        // A chunk before the format is skipped.
        file.extend_from_slice(b"LIST\x03\0\0\0abc\0");
        file.extend_from_slice(b"fmt \x10\0\0\0");
        for value in [1u16, 2] {
            file.extend_from_slice(&value.to_le_bytes());
        }
        file.extend_from_slice(&24_000u32.to_le_bytes());
        file.extend_from_slice(&96_000u32.to_le_bytes());
        file.extend_from_slice(&4u16.to_le_bytes());
        file.extend_from_slice(&16u16.to_le_bytes());
        file.extend_from_slice(b"data\x08\0\0\0");
        for sample in [1i16, -1, 2, -2] {
            file.extend_from_slice(&sample.to_le_bytes());
        }
        assert_eq!(read_wav(&file).unwrap(), (24_000, 2, vec![1, -1, 2, -2]));
        assert_eq!(
            read_wav(&super::super::hearing::wav(&[7, 8])).unwrap(),
            (16_000, 1, vec![7, 8])
        );
        assert!(read_wav(b"RIFF\0\0\0\0WAVEdata\0\0\0\0").is_err());
    }
}
