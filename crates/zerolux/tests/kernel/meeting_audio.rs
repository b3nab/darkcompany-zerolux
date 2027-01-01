//! A meeting's sound against a real `livekit-server`: people speak through the Rust SDK with
//! made-up audio, kept in memory; Voice is a fake extension that hears every phrase as the
//! same words and says every sentence as a tone. Skipped without the server or Bun.
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use futures_util::StreamExt;
use livekit::{
    StreamReader,
    options::TrackPublishOptions,
    prelude::{LocalAudioTrack, LocalTrack, RemoteTrack, Room, RoomEvent, TrackSource},
    webrtc::{
        audio_frame::AudioFrame,
        audio_source::{AudioSourceOptions, RtcAudioSource, native::NativeAudioSource},
        audio_stream::native::NativeAudioStream,
    },
};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::meetings::{Kernel, enter};

/// What the fake Voice hears in every phrase.
const HEARD: &str = "Words heard in the meeting.";
const RATE: u32 = 16_000;
/// What a microphone holds ahead of what it plays, in ms: any sound said at once.
const HELD: u32 = 10_000;

async fn kernel(voice: bool) -> Option<Kernel> {
    kernel_with(voice.then_some("voice")).await
}

/// A kernel with one of the fake Voices, if any.
async fn kernel_with(voice: Option<&str>) -> Option<Kernel> {
    if std::process::Command::new("bun")
        .arg("--version")
        .output()
        .is_err()
    {
        eprintln!("bun not installed: skipped");
        return None;
    }
    let kernel = Kernel::start().await?;
    if let Some(voice) = voice {
        let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/extensions")
            .join(voice);
        kernel
            .post("/extensions/folder", json!({ "folder": folder }))
            .await;
    }
    Some(kernel)
}

/// `seconds` of sound: a tone at `db` of full scale that rises and falls as syllables do,
/// over a constant hiss at `hiss` dB; either may be missing.
fn sound(seconds: f32, db: Option<f32>, hiss: Option<f32>) -> Vec<i16> {
    let mut noise = 0x2545_f491_u32;
    (0..(seconds * RATE as f32) as usize)
        .map(|i| {
            let t = i as f32 / RATE as f32;
            let mut value = 0.0;
            if let Some(db) = db {
                value += 10f32.powf(db / 20.0)
                    * (std::f32::consts::PI * t * 4.0).sin().abs()
                    * (std::f32::consts::TAU * 220.0 * t).sin();
            }
            if let Some(hiss) = hiss {
                noise ^= noise << 13;
                noise ^= noise >> 17;
                noise ^= noise << 5;
                value +=
                    10f32.powf(hiss / 20.0) * 1.7 * (noise as f32 / u32::MAX as f32 * 2.0 - 1.0);
            }
            (value * f32::from(i16::MAX)).clamp(-32768.0, 32767.0) as i16
        })
        .collect()
}

/// A person in the meeting's room with a microphone of made-up sound.
struct Person {
    room: Room,
    source: NativeAudioSource,
    microphone: LocalAudioTrack,
    track: String,
}

impl Person {
    async fn enter(kernel: &Kernel, meeting: &str) -> Self {
        let ticket = kernel
            .post(&format!("/meetings/{meeting}/join"), json!({}))
            .await;
        let (room, mut events) = enter(&ticket).await;
        tokio::spawn(async move { while events.recv().await.is_some() {} });
        let source = NativeAudioSource::new(AudioSourceOptions::default(), RATE, 1, HELD);
        let track = LocalAudioTrack::create_audio_track(
            "microphone",
            RtcAudioSource::Native(source.clone()),
        );
        let published = room
            .local_participant()
            .publish_track(
                LocalTrack::Audio(track.clone()),
                TrackPublishOptions {
                    source: TrackSource::Microphone,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        Self {
            room,
            source,
            microphone: track,
            track: published.sid().to_string(),
        }
    }

    /// Plays `samples` into the room as they sound: the microphone takes all of them at once and
    /// plays them on its own clock, so a test late to run never puts silence inside a sound;
    /// this waits as long as they sound. Silence follows by itself.
    async fn say(&self, samples: Vec<i16>) {
        let lasts = Duration::from_secs_f64(samples.len() as f64 / f64::from(RATE));
        self.source
            .capture_frame(&AudioFrame {
                samples_per_channel: samples.len() as u32,
                data: samples.into(),
                sample_rate: RATE,
                num_channels: 1,
            })
            .await
            .unwrap();
        tokio::time::sleep(lasts).await;
    }

    async fn leave(self) {
        self.room.close().await.unwrap();
    }
}

/// A subtitle received: who sent it, its text, and its attributes.
type Subtitle = (String, String, std::collections::HashMap<String, String>);

/// Another participant: the subtitles it receives, and the loudness of the voices of
/// `agent` it hears, frame by frame.
#[derive(Clone, Default)]
struct Listener {
    subtitles: Arc<Mutex<Vec<Subtitle>>>,
    heard: Arc<Mutex<Vec<(Instant, i16)>>>,
    tracks: Arc<Mutex<Vec<String>>>,
    room: Arc<Mutex<Option<Room>>>,
}

impl Listener {
    async fn enter(kernel: &Kernel, meeting: &str, agent: Option<String>) -> Self {
        let ticket = kernel
            .post(&format!("/meetings/{meeting}/join"), json!({}))
            .await;
        let (room, mut events) = enter(&ticket).await;
        let listener = Self::default();
        let me = listener.clone();
        tokio::spawn(async move {
            while let Some(event) = events.recv().await {
                match event {
                    RoomEvent::TextStreamOpened {
                        reader,
                        topic,
                        participant_identity,
                    } if topic == "lk.transcription" => {
                        let Some(reader) = reader.take() else {
                            continue;
                        };
                        let subtitles = me.subtitles.clone();
                        tokio::spawn(async move {
                            let attributes = reader.info().attributes();
                            let text = reader.read_all().await.unwrap();
                            subtitles.lock().unwrap().push((
                                participant_identity.0,
                                text,
                                attributes,
                            ));
                        });
                    }
                    RoomEvent::TrackPublished {
                        publication,
                        participant,
                    } if agent.as_ref().is_some_and(|agent| {
                        participant.identity().0.starts_with(&format!("{agent}:"))
                    }) =>
                    {
                        publication.set_subscribed(true);
                    }
                    RoomEvent::TrackSubscribed {
                        track: RemoteTrack::Audio(track),
                        publication,
                        ..
                    } => {
                        me.tracks
                            .lock()
                            .unwrap()
                            .push(publication.sid().to_string());
                        let heard = me.heard.clone();
                        tokio::spawn(async move {
                            let mut stream =
                                NativeAudioStream::new(track.rtc_track(), RATE as i32, 1);
                            while let Some(frame) = stream.next().await {
                                let peak = frame
                                    .data
                                    .iter()
                                    .map(|s| s.saturating_abs())
                                    .max()
                                    .unwrap_or(0);
                                heard.lock().unwrap().push((Instant::now(), peak));
                            }
                        });
                    }
                    _ => {}
                }
            }
        });
        *listener.room.lock().unwrap() = Some(room);
        listener
    }

    fn subtitles(&self) -> Vec<Subtitle> {
        self.subtitles.lock().unwrap().clone()
    }

    /// When the agent's voice was last heard, and since when it was heard at all.
    fn voice(&self) -> Option<(Instant, Instant)> {
        let heard = self.heard.lock().unwrap();
        let mut loud = heard.iter().filter(|(_, peak)| *peak > 1000);
        let first = loud.clone().next()?.0;
        Some((first, loud.next_back()?.0))
    }

    async fn leave(self) {
        let room = self.room.lock().unwrap().take();
        if let Some(room) = room {
            room.close().await.unwrap();
        }
    }
}

/// Waits for `wanted` to hold, checking every 100 ms.
async fn until(what: &str, within: Duration, mut wanted: impl AsyncFnMut() -> bool) {
    let deadline = Instant::now() + within;
    while !wanted().await {
        assert!(Instant::now() < deadline, "never: {what}");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

async fn messages(kernel: &Kernel, chat: &str) -> Vec<Value> {
    let (status, page) = kernel
        .call(&format!("/conversations/{chat}/messages"), None, None)
        .await;
    assert!(status.is_success(), "{status} {page}");
    page["messages"].as_array().unwrap().clone()
}

/// A meeting with an agent invited, and the agent's session token.
async fn with_agent(kernel: &Kernel) -> (Value, String, String) {
    let meeting = kernel.start_meeting("Planning").await;
    let id = meeting["id"].as_str().unwrap();
    let agent = kernel.agent("Aspen").await;
    let actor = agent.actor.as_ref().unwrap().id.clone();
    kernel
        .post(
            &format!("/meetings/{id}/invite"),
            json!({ "actor_id": actor }),
        )
        .await;
    (meeting, actor, agent.token)
}

/// The agent writes in the meeting's conversation, with its session.
async fn answer(kernel: &Kernel, chat: &str, token: &str, text: &str) {
    let (status, body) = kernel
        .call(
            &format!("/conversations/{chat}/messages"),
            Some(token),
            Some(json!({ "id": Uuid::new_v4().to_string(), "text": text })),
        )
        .await;
    assert!(status.is_success(), "{status} {body}");
}

#[tokio::test(flavor = "multi_thread")]
async fn what_a_person_says_becomes_their_messages_and_the_rooms_subtitles() {
    let Some(kernel) = kernel(true).await else {
        return;
    };
    let owner = kernel.owner().await;
    let meeting = kernel.start_meeting("Planning").await;
    let (id, chat) = (
        meeting["id"].as_str().unwrap(),
        meeting["chat_id"].as_str().unwrap(),
    );
    let other = Listener::enter(&kernel, id, None).await;
    let person = Person::enter(&kernel, id).await;

    // The kernel takes a moment to hear a microphone just shared.
    person.say(sound(3.0, None, None)).await;
    person.say(sound(1.5, Some(-20.0), None)).await;
    // They draw breath, and go on: one message. Then they are done, and say another thing.
    person.say(sound(0.7, None, None)).await;
    person.say(sound(2.0, Some(-20.0), None)).await;
    person.say(sound(3.0, None, None)).await;
    person.say(sound(1.0, Some(-20.0), None)).await;
    person.say(sound(1.0, None, None)).await;

    until(
        "two messages of the person's",
        Duration::from_secs(20),
        async || messages(&kernel, chat).await.len() >= 2,
    )
    .await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    let written = messages(&kernel, chat).await;
    assert!(
        written
            .iter()
            .all(|message| message["author_id"] == owner.as_str())
    );
    let texts: Vec<&str> = written
        .iter()
        .map(|message| message["text"].as_str().unwrap())
        .collect();
    assert_eq!(texts, [format!("{HEARD} {HEARD}"), HEARD.to_owned()]);
    until("three subtitles", Duration::from_secs(10), async || {
        other.subtitles().len() == 3
    })
    .await;
    for (_, text, attributes) in other.subtitles() {
        assert_eq!(text, HEARD);
        assert_eq!(attributes["lk.transcribed_track_id"], person.track);
        assert_eq!(attributes["lk.transcription_final"], "true");
    }
    person.leave().await;
    other.leave().await;
    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn silence_and_a_constant_sound_say_nothing_at_any_volume() {
    let Some(kernel) = kernel(true).await else {
        return;
    };
    let meeting = kernel.start_meeting("Planning").await;
    let (id, chat) = (
        meeting["id"].as_str().unwrap(),
        meeting["chat_id"].as_str().unwrap(),
    );
    let quiet = Person::enter(&kernel, id).await;
    let soft = Person::enter(&kernel, id).await;
    let loud = Person::enter(&kernel, id).await;
    tokio::join!(
        quiet.say(sound(6.0, None, None)),
        soft.say(sound(6.0, None, Some(-55.0))),
        loud.say(sound(6.0, None, Some(-25.0))),
    );
    // The backgrounds stop; then one of them speaks: only that is written.
    tokio::time::sleep(Duration::from_secs(2)).await;
    quiet.say(sound(2.0, Some(-20.0), None)).await;
    until("the phrase said", Duration::from_secs(20), async || {
        !messages(&kernel, chat).await.is_empty()
    })
    .await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(messages(&kernel, chat).await.len(), 1);
    for person in [quiet, soft, loud] {
        person.leave().await;
    }
    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_invited_agent_answers_aloud_with_its_subtitles_and_is_never_transcribed() {
    let Some(kernel) = kernel(true).await else {
        return;
    };
    let (meeting, agent, token) = with_agent(&kernel).await;
    let (id, chat) = (
        meeting["id"].as_str().unwrap(),
        meeting["chat_id"].as_str().unwrap(),
    );
    // It has a voice of its own.
    kernel
        .post("/ext/zerolux.voice/give", json!({ "actor_id": agent }))
        .await;
    let other = Listener::enter(&kernel, id, Some(agent.clone())).await;
    // The agent is in the room as itself.
    until(
        "the agent in the room",
        Duration::from_secs(15),
        async || {
            kernel.meetings().await[0]["participants"]
                .as_array()
                .unwrap()
                .contains(&json!(agent))
        },
    )
    .await;

    let words = "The plan is ready. We start on Monday.";
    answer(&kernel, chat, &token, words).await;
    until("the agent's voice", Duration::from_secs(40), async || {
        other.voice().is_some()
    })
    .await;
    until("its two subtitles", Duration::from_secs(10), async || {
        other.subtitles().len() == 2
    })
    .await;
    let tracks = other.tracks.lock().unwrap().clone();
    assert_eq!(tracks.len(), 1);
    let subtitles = other.subtitles();
    assert_eq!(
        subtitles.iter().map(|s| s.1.as_str()).collect::<Vec<_>>(),
        ["The plan is ready.", "We start on Monday."]
    );
    for (sender, _, attributes) in &subtitles {
        assert!(sender.starts_with(&format!("{agent}:")), "{sender}");
        assert_eq!(attributes["lk.transcribed_track_id"], tracks[0]);
        assert_eq!(attributes["lk.transcription_final"], "true");
    }
    assert_eq!(said_with(&kernel).await, ["speak", "speak"]);
    // Said in full, its voice is no message of anyone's.
    tokio::time::sleep(Duration::from_secs(3)).await;
    let written = messages(&kernel, chat).await;
    assert_eq!(written.len(), 1, "{written:?}");
    assert_eq!(written[0]["text"], words);
    other.leave().await;
    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_person_who_speaks_stops_the_agent_and_its_message_stays_whole() {
    let Some(kernel) = kernel(true).await else {
        return;
    };
    let (meeting, agent, token) = with_agent(&kernel).await;
    let (id, chat) = (
        meeting["id"].as_str().unwrap(),
        meeting["chat_id"].as_str().unwrap(),
    );
    let other = Listener::enter(&kernel, id, Some(agent.clone())).await;
    let person = Person::enter(&kernel, id).await;

    let words = (1..=12)
        .map(|n| format!("This is sentence number {n}."))
        .collect::<Vec<_>>()
        .join(" ");
    answer(&kernel, chat, &token, &words).await;
    until("the agent's voice", Duration::from_secs(40), async || {
        other.voice().is_some()
    })
    .await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    // The person starts speaking over it.
    let speaking = Instant::now();
    person.say(sound(1.5, Some(-20.0), None)).await;
    person.say(sound(1.0, None, None)).await;
    tokio::time::sleep(Duration::from_secs(3)).await;
    let (_, last) = other.voice().unwrap();
    // Without a voice of its own, the standard one.
    assert!(
        said_with(&kernel)
            .await
            .iter()
            .all(|action| action == "speak_default")
    );
    // Left alone, it would speak for seven seconds more.
    eprintln!(
        "the agent was last heard {:?} after the person started",
        last.saturating_duration_since(speaking)
    );
    assert!(
        last < speaking + Duration::from_millis(1500),
        "the agent spoke {:?} after the person started",
        last - speaking
    );
    // What it wrote stays whole; what the person said reaches it as a message.
    let written = messages(&kernel, chat).await;
    assert_eq!(written[0]["text"], words);
    until("the person's words", Duration::from_secs(15), async || {
        messages(&kernel, chat)
            .await
            .iter()
            .any(|m| m["text"] == HEARD)
    })
    .await;

    person.leave().await;
    other.leave().await;
    kernel.stop().await;
}

/// An agent in a meeting whose Voice says each sentence in two halves, the second only once the
/// test lets it, and tells a sound as the test says.
struct Flowing {
    kernel: Kernel,
    chat: String,
    agent: String,
    token: String,
    other: Listener,
    person: Person,
}

impl Flowing {
    async fn start() -> Option<Self> {
        let kernel = kernel_with(Some("voice-flowing")).await?;
        let (meeting, agent, token) = with_agent(&kernel).await;
        let id = meeting["id"].as_str().unwrap();
        let other = Listener::enter(&kernel, id, Some(agent.clone())).await;
        let person = Person::enter(&kernel, id).await;
        // The kernel takes a moment to hear a microphone just shared.
        person.say(sound(3.0, None, None)).await;
        Some(Self {
            chat: meeting["chat_id"].as_str().unwrap().to_owned(),
            kernel,
            agent,
            token,
            other,
            person,
        })
    }

    async fn ask(&self, action: &str, input: Value) -> Value {
        let path = format!("/ext/zerolux.voice/{action}");
        self.kernel.post(&path, input).await["result"].clone()
    }

    /// The agent says `text`, and is heard: how many subtitles it has by then.
    async fn says(&self, text: &str, subtitles: usize) {
        answer(&self.kernel, &self.chat, &self.token, text).await;
        until("the agent's words", Duration::from_secs(40), async || {
            self.said() == subtitles && self.ask("state", json!({})).await["holding"] == 1
        })
        .await;
    }

    /// The agent's subtitles.
    fn said(&self) -> usize {
        let subtitles = self.other.subtitles();
        subtitles
            .iter()
            .filter(|subtitle| subtitle.0.starts_with(&self.agent))
            .count()
    }

    async fn messages(&self) -> usize {
        messages(&self.kernel, &self.chat).await.len()
    }

    async fn stop(self) {
        self.person.leave().await;
        self.other.leave().await;
        self.kernel.stop().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_is_heard_while_its_sentence_is_made_and_words_over_it_stop_it() {
    let Some(call) = Flowing::start().await else {
        return;
    };
    call.says("The plan is ready.", 1).await;
    // It is heard, and the rest of it is not made yet.
    until("the first half", Duration::from_secs(10), async || {
        call.other.voice().is_some()
    })
    .await;
    call.ask("go", json!({})).await;
    until("the other half", Duration::from_secs(10), async || {
        let (first, last) = call.other.voice().unwrap();
        last - first > Duration::from_millis(700)
    })
    .await;

    call.says("We start on Monday. Then we rest.", 2).await;
    call.person.say(sound(1.5, Some(-20.0), None)).await;
    // Voice hears that nobody wants the rest; the sentence after it is never begun.
    until(
        "the sentence stopped",
        Duration::from_secs(15),
        async || call.ask("state", json!({})).await == json!({ "holding": 0, "stopped": 1 }),
    )
    .await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(call.said(), 2);
    assert_eq!(call.messages().await, 3);
    call.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_noise_and_a_nod_stop_no_agent_and_a_noise_is_nobodys_message() {
    let Some(call) = Flowing::start().await else {
        return;
    };
    call.says("The plan is ready. We start on Monday.", 1).await;
    // A noise as long as words, which a model would write as some.
    call.ask("hears", json!({ "seconds": 0.0, "text": "Thank you." }))
        .await;
    call.person.say(sound(1.5, Some(-20.0), None)).await;
    call.person.say(sound(1.5, None, None)).await;
    assert_eq!(call.messages().await, 1);
    // One who follows: their word is written, and the agent goes on.
    call.ask("hears", json!({ "seconds": 1.0, "text": "Sì, ok." }))
        .await;
    call.person.say(sound(1.5, Some(-20.0), None)).await;
    until("the nod written", Duration::from_secs(15), async || {
        call.messages().await == 2
    })
    .await;
    assert_eq!(
        call.ask("state", json!({})).await,
        json!({ "holding": 1, "stopped": 0 })
    );
    let before = Instant::now();
    call.ask("go", json!({})).await;
    until("the next sentence", Duration::from_secs(15), async || {
        call.said() == 2 && call.other.voice().is_some_and(|(_, last)| last > before)
    })
    .await;
    call.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn without_voice_the_meeting_goes_on_and_writes_nothing() {
    let Some(kernel) = kernel(false).await else {
        return;
    };
    let (meeting, agent, token) = with_agent(&kernel).await;
    let (id, chat) = (
        meeting["id"].as_str().unwrap(),
        meeting["chat_id"].as_str().unwrap(),
    );
    let other = Listener::enter(&kernel, id, Some(agent)).await;
    let person = Person::enter(&kernel, id).await;
    person.say(sound(1.0, None, None)).await;
    person.say(sound(2.0, Some(-20.0), None)).await;
    person.say(sound(1.0, None, None)).await;
    answer(&kernel, chat, &token, "Nobody hears this.").await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    let written = messages(&kernel, chat).await;
    assert_eq!(written.len(), 1, "{written:?}");
    assert!(other.subtitles().is_empty());
    assert!(other.voice().is_none());
    assert_eq!(kernel.meetings().await[0]["id"], id);
    person.leave().await;
    other.leave().await;
    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_person_who_leaves_as_they_finish_a_phrase_still_has_it_written() {
    let Some(kernel) = kernel(true).await else {
        return;
    };
    let owner = kernel.owner().await;
    let meeting = kernel.start_meeting("Planning").await;
    let (id, chat) = (
        meeting["id"].as_str().unwrap(),
        meeting["chat_id"].as_str().unwrap(),
    );
    let other = Listener::enter(&kernel, id, None).await;
    let person = Person::enter(&kernel, id).await;
    // The kernel takes a moment to hear a microphone just shared. Then a phrase, and the
    // person leaves at once: no quiet after it ends it.
    person.say(sound(3.0, None, None)).await;
    person.say(sound(2.0, Some(-20.0), None)).await;
    person.leave().await;
    until(
        "the phrase said before leaving",
        Duration::from_secs(20),
        async || !messages(&kernel, chat).await.is_empty(),
    )
    .await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    let written = messages(&kernel, chat).await;
    assert_eq!(written.len(), 1, "{written:?}");
    assert_eq!(written[0]["author_id"], owner.as_str());
    other.leave().await;
    kernel.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_person_who_mutes_as_they_finish_a_phrase_has_it_written_and_the_next_one_too() {
    let Some(kernel) = kernel(true).await else {
        return;
    };
    let meeting = kernel.start_meeting("Planning").await;
    let (id, chat) = (
        meeting["id"].as_str().unwrap(),
        meeting["chat_id"].as_str().unwrap(),
    );
    let person = Person::enter(&kernel, id).await;
    // The kernel takes a moment to hear a microphone just shared. Then, as with Space held: they
    // talk, and are muted with the last word.
    person.say(sound(3.0, None, None)).await;
    for said in 1..=2 {
        person.microphone.unmute();
        person.say(sound(2.0, Some(-20.0), None)).await;
        person.microphone.mute();
        until(
            "what they said before muting",
            Duration::from_secs(20),
            async || messages(&kernel, chat).await.len() == said,
        )
        .await;
    }
    person.leave().await;
    kernel.stop().await;
}

/// The voices Voice was asked for, in order.
async fn said_with(kernel: &Kernel) -> Vec<String> {
    use sea_orm::{EntityTrait, QueryOrder};
    zerolux::entity::extension_calls::Entity::find()
        .order_by_asc(zerolux::entity::extension_calls::Column::At)
        .all(kernel.store.db())
        .await
        .unwrap()
        .into_iter()
        .map(|call| call.action)
        .filter(|action| action.starts_with("speak"))
        .collect()
}
