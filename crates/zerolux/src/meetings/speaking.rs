//! The invited agents speak in a meeting: what each writes in its conversation is said by
//! Voice, a sentence at a time and heard while Voice makes it, from a connection of the agent's
//! own in the room. They speak one after another, as their messages were written. A sound over
//! them lowers them, a person's voice holds them, and words stop them: see `floor`.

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
    sync::{Mutex, broadcast, mpsc, watch},
    task::JoinHandle,
};

use super::{CONNECT_TIMEOUT, Meetings, RETRY, floor};
use crate::extensions::{Caller, Extensions};

/// The extension that hears and speaks.
pub(super) const VOICE: &str = "zerolux.voice";
/// Where subtitles travel in a room.
const TRANSCRIPTION: &str = "lk.transcription";
/// What an agent's voice keeps ready to play, in ms: a person is heard over it at once.
const QUEUE_MS: u32 = 100;
/// How many pieces of sound are made ahead of the one that plays: Voice makes each some tenths
/// of a second long.
const AHEAD: usize = 64;
/// The sound Voice makes: a voice is published for it before the first is there.
const RATE: u32 = 24_000;
const CHANNELS: u32 = 1;
/// How much of it is played at once, in ms: between one and the next it hears who speaks over it.
const STEP_MS: u32 = 20;
/// What is said again as it goes on after it was held, in ms: a little of what was heard, after
/// what was still to play.
const AGAIN_MS: u32 = 300;
/// How loud it is under a sound, and how much it may change in a step, down and up.
const LOW: f32 = 0.25;
const DOWN: f32 = 0.4;
const UP: f32 = 0.12;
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
    /// Who speaks over its agents.
    pub floor: Arc<floor::Floor>,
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

/// What an agent says, in order: a sentence starts, then its sound.
enum Piece {
    Sentence {
        text: String,
        rate: u32,
        channels: u32,
    },
    Sound(Vec<i16>),
}

/// Voice, as asked for one agent of a meeting.
#[derive(Clone)]
pub(super) struct Asked {
    extensions: Arc<Extensions>,
    caller: Caller,
}

impl Asked {
    /// Something asked many times a second: no call of its own in what is recorded.
    pub(super) async fn ask(&self, action: &str, input: Value) -> anyhow::Result<Value> {
        self.extensions
            .go_on(&self.caller, VOICE, action, input)
            .await
    }

    async fn run(&self, action: &str, input: Value) -> anyhow::Result<Value> {
        self.extensions
            .run(self.caller.clone(), VOICE, action, input)
            .await
    }

    /// A sentence in one of the voices, `own` or the standard one, its sound handed over as it
    /// is made. An error when nothing of it was heard.
    async fn say(
        &self,
        own: bool,
        mut voice: Value,
        text: &str,
        flows: bool,
        pieces: &mpsc::Sender<Piece>,
    ) -> anyhow::Result<()> {
        voice["text"] = json!(text);
        let sentence = |rate, channels| Piece::Sentence {
            text: text.to_owned(),
            rate,
            channels,
        };
        if !flows {
            // A Voice from before it said a text as it made it.
            let action = if own { "speak" } else { "speak_default" };
            let said = self.run(action, voice).await?;
            let (rate, channels, samples) = read_wav(&sound(&said)?)?;
            let _ = pieces.send(sentence(rate, channels)).await;
            let _ = pieces.send(Piece::Sound(samples)).await;
            return Ok(());
        }
        // Named here, it can be stopped also before its first sound.
        let mut speech = Speech {
            id: uuid::Uuid::new_v4().to_string(),
            voice: self.clone(),
            goes_on: true,
        };
        voice["speech"] = json!(speech.id);
        let mut part = self.run("say", voice).await?;
        let rate = part["rate"].as_u64().context("Voice said no rate")?;
        let _ = pieces.send(sentence(u32::try_from(rate)?, 1)).await;
        loop {
            let samples = pcm(&sound(&part)?);
            speech.goes_on = part["done"] != true;
            if !samples.is_empty() {
                let _ = pieces.send(Piece::Sound(samples)).await;
            }
            if !speech.goes_on {
                return Ok(());
            }
            match speech.more().await {
                Ok(more) => part = more,
                // Some of it was heard: another voice does not say it again.
                Err(error) => {
                    speech.goes_on = false;
                    tracing::warn!(
                        error = format!("{error:#}"),
                        "Voice did not finish an agent's sentence"
                    );
                    return Ok(());
                }
            }
        }
    }
}

/// A sentence Voice is making: dropped before its end, as when a person speaks over it, Voice
/// stops making it, and is free for what is said next.
struct Speech {
    id: String,
    voice: Asked,
    goes_on: bool,
}

impl Speech {
    async fn more(&self) -> anyhow::Result<Value> {
        self.voice
            .ask("say_more", json!({ "speech": self.id }))
            .await
    }
}

impl Drop for Speech {
    fn drop(&mut self) {
        if !self.goes_on {
            return;
        }
        let (voice, speech) = (self.voice.clone(), std::mem::take(&mut self.id));
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                let _ = voice.ask("say_stop", json!({ "speech": speech })).await;
            });
        }
    }
}

impl Meetings {
    /// Gives the meeting's invited agents their voices, until it ends or the kernel stops.
    pub(super) async fn speak(
        self,
        meeting: Arc<Meeting>,
        mut woken: broadcast::Receiver<()>,
        mut stop: watch::Receiver<bool>,
    ) {
        let mut lines: HashMap<String, (Arc<Line>, JoinHandle<()>)> = HashMap::new();
        // What hears its people is loaded before they speak.
        self.prepare(&meeting, None);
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
        let mut floor = meeting.floor.follow();
        let mut taken = 0;
        loop {
            meeting.floor.speaks(saying.is_some());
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
            // Whether a person took the floor.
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
                changed = floor.changed() => match changed {
                    Ok(()) => {
                        let now = floor.borrow_and_update().taken();
                        std::mem::replace(&mut taken, now) != now
                    }
                    Err(_) => break,
                },
                _ = stop.wait_for(|stopped| *stopped) => break,
            };
            if spoken_over {
                // A person spoke: what the agents were saying stops, and what waited.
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
        let invited = match self.0.store.invited_agents(&meeting.id).await {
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
                // Its voice is loaded before it has something to say.
                self.prepare(meeting, Some(agent));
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

    /// Voice as asked for the meeting, or for an agent in it, while the kernel runs.
    pub(super) fn voice(&self, meeting: &Meeting, agent: Option<&str>) -> Option<Asked> {
        Some(Asked {
            extensions: self.runtime()?.extensions.clone(),
            caller: Caller {
                actor_id: agent.map(str::to_owned),
                by: Some(format!("meeting:{}", meeting.id)),
                ..Caller::default()
            },
        })
    }

    /// Voice loads what it needs for the meeting, or for an agent in it, meanwhile.
    fn prepare(&self, meeting: &Meeting, agent: Option<&str>) {
        if let Some(voice) = self.voice(meeting, agent) {
            tokio::spawn(async move {
                if let Err(error) = voice.run("prepare", json!({})).await {
                    tracing::debug!(
                        error = format!("{error:#}"),
                        "Voice did not prepare for a meeting"
                    );
                }
            });
        }
    }

    /// Says an agent's message: each sentence is heard while Voice makes it, and what follows is
    /// made while it plays.
    async fn say(self, meeting: Arc<Meeting>, agent: String, line: Arc<Line>, text: String) {
        let Some(voice) = self.voice(&meeting, Some(&agent)) else {
            return;
        };
        let prepared = tokio::try_join!(
            voice.run("sentences", json!({ "text": text })),
            voice.run("voices", json!({})),
        );
        let (sentences, known) = match prepared {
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
        if sentences.is_empty() {
            return;
        }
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
            tiers.push((true, input));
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
            tiers.push((false, json!({ "language": language })));
        }
        if tiers.is_empty() {
            tracing::warn!("Voice has no voice for an agent in a meeting");
            return;
        }
        let flows = voice.extensions.has_action(VOICE, "say").await;
        let (pieces, said) = mpsc::channel(AHEAD);
        let make = async move {
            for sentence in sentences {
                for (own, input) in &tiers {
                    match voice
                        .say(*own, input.clone(), &sentence, flows, &pieces)
                        .await
                    {
                        Ok(()) => break,
                        Err(error) => tracing::warn!(
                            own,
                            error = format!("{error:#}"),
                            "Voice did not say an agent's sentence"
                        ),
                    }
                }
            }
        };
        tokio::join!(make, play(&line, said, meeting.floor.follow()));
    }
}

/// Plays what an agent says as it comes, each sentence with its subtitle.
async fn play(
    line: &Line,
    mut said: mpsc::Receiver<Piece>,
    mut floor: watch::Receiver<floor::State>,
) {
    // While the first is made. One that fails is tried again as a sentence starts.
    let _ = published(line, RATE, CHANNELS).await;
    let mut voice = None;
    let mut played = Played::default();
    while let Some(piece) = said.recv().await {
        let heard = async {
            match piece {
                Piece::Sentence {
                    text,
                    rate,
                    channels,
                } => {
                    voice = None;
                    played.last.clear();
                    let (room, now) = published(line, rate, channels).await?;
                    let track = now.track.to_string();
                    voice = Some(now);
                    subtitle(&room, &text, &track).await
                }
                Piece::Sound(samples) => {
                    let Some(voice) = &voice else {
                        return Ok(());
                    };
                    played.sound(voice, &samples, &mut floor).await
                }
            }
        };
        if let Err(error) = heard.await {
            tracing::warn!(
                error = format!("{error:#}"),
                "An agent's sentence not played"
            );
        }
    }
}

/// What was played last, and how loud.
struct Played {
    last: VecDeque<i16>,
    gain: f32,
}

impl Default for Played {
    fn default() -> Self {
        Self {
            last: VecDeque::new(),
            gain: 1.0,
        }
    }
}

impl Played {
    /// Plays some sound as the floor lets it: lower under a sound, held under a voice, then
    /// again from a little before where it was held.
    async fn sound(
        &mut self,
        voice: &Voice,
        samples: &[i16],
        floor: &mut watch::Receiver<floor::State>,
    ) -> anyhow::Result<()> {
        let of = |ms: u32| (voice.rate * ms / 1000 * voice.channels) as usize;
        let mut ahead: VecDeque<i16> = samples.iter().copied().collect();
        while !ahead.is_empty() {
            if floor.borrow_and_update().held() {
                voice.source.clear_buffer();
                floor
                    .wait_for(|state| !state.held())
                    .await
                    .context("The meeting ended")?;
                for sample in std::mem::take(&mut self.last).into_iter().rev() {
                    ahead.push_front(sample);
                }
                self.gain = 0.0;
            }
            let target = if floor.borrow().lowered() { LOW } else { 1.0 };
            let step: Vec<i16> = ahead.drain(..of(STEP_MS).min(ahead.len())).collect();
            self.last.extend(&step);
            let kept = of(QUEUE_MS + AGAIN_MS);
            self.last.drain(..self.last.len().saturating_sub(kept));
            let from = self.gain;
            self.gain = target.clamp(from - DOWN, from + UP);
            voice
                .source
                .capture_frame(&AudioFrame {
                    samples_per_channel: step.len() as u32 / voice.channels,
                    data: faded(&step, from, self.gain).into(),
                    sample_rate: voice.rate,
                    num_channels: voice.channels,
                })
                .await
                .context("Play an agent's voice")?;
        }
        Ok(())
    }
}

/// Samples as loud as `from` at their start and `to` at their end.
fn faded(samples: &[i16], from: f32, to: f32) -> Vec<i16> {
    if from == 1.0 && to == 1.0 {
        return samples.to_vec();
    }
    let long = samples.len() as f32;
    samples
        .iter()
        .enumerate()
        .map(|(at, sample)| {
            (f32::from(*sample) * (from + (to - from) * at as f32 / long)).round() as i16
        })
        .collect()
}

/// The sound of an answer of Voice's.
fn sound(said: &Value) -> anyhow::Result<Vec<u8>> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(said["audio"].as_str().context("Voice said no audio")?)
        .context("Voice's audio is not base64")
}

/// 16-bit samples, little-endian.
fn pcm(bytes: &[u8]) -> Vec<i16> {
    bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| i16::from_le_bytes(*pair))
        .collect()
}

/// The voice an agent speaks with in the room, published there the first time and when its
/// sound changes.
async fn published(line: &Line, rate: u32, channels: u32) -> anyhow::Result<(Arc<Room>, Voice)> {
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
    Ok((room, voice))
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
                return Ok((rate, u32::from(channels), pcm(body)));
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
