import { useEffect, useRef, useState } from "react";
import { DisconnectReason, Room, RoomEvent, Track } from "livekit-client";
import type { AudioTrack, Participant, VideoTrack } from "livekit-client";
import { errorMessage, kernelUrl, request } from "./client";
import { rereadShown, sharedRead, useSharedRead } from "./shared-read";

export type { AudioTrack, Track, VideoTrack } from "livekit-client";

/** A live meeting: a LiveKit room that people and agents join. */
export interface Meeting {
  id: string;
  title: string;
  /** The chat it was started from, if any. */
  conversation_id: string | null;
  /** Its own conversation, which goes on after the call. */
  chat_id: string;
  /** The person who started it: they, or the workspace's owner, end it. */
  started_by: string;
  started_at: number;
  /** Null while it is live. */
  ended_at: number | null;
  /** The actors in the room now. */
  participants: string[];
  /** The people and agents brought in: a person until they come, an agent for good. */
  invited: string[];
}
interface RoomAccess {
  url: string;
  token: string;
}

// In a meeting's room, what a person says becomes their message in `chat_id`; each invited agent
// is a participant of its own that says its messages on a microphone track; every phrase, theirs
// and the agents', comes as a final text stream on `lk.transcription`, its
// `lk.transcribed_track_id` the track it was said on.

/** No meetings: the same list each time, so nothing is drawn again for it. */
const none: Meeting[] = [];

// One read of a kernel's live meetings for every screen that shows them.
const listed = (kernel: string) =>
  request<{ meetings: Meeting[] }>(kernel, "/meetings").then(
    ({ meetings }) => meetings,
  );

/** A meeting started, ended or changed who is in it, or notices may have been missed. */
export const meetingsNotice = (kernel: string) => rereadShown(listed, kernel);

/** The live meeting a chat is the conversation of. */
export const liveMeeting = (meetings: Meeting[], conversationId: string) =>
  meetings.find((meeting) => meeting.chat_id === conversationId);

/** Who ends a meeting: whoever started it, and the workspace's owner. */
export const mayEnd = (
  meeting: Meeting,
  me: string | undefined,
  owns: boolean,
) => owns || meeting.started_by === me;

/**
 * The live meetings, one read for every screen, read again when the kernel says one changed;
 * a kernel without meetings leaves the list empty.
 */
export function useMeetings(enabled: boolean, kernel = kernelUrl()) {
  const [server] = useState(kernel);
  const { read } = useSharedRead(listed, server, enabled);
  // Read since this screen opened: a list kept from before may miss what started since.
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (enabled)
      void sharedRead(listed, server, true).then(() => setFresh(true));
  }, [enabled, server]);
  const api = <T>(path: string, body?: unknown) =>
    request<T>(server, path, body);
  const again = () => sharedRead(listed, server);
  return {
    meetings: read?.items ?? none,
    /** Listed since this screen opened: a meeting missing now is not live. */
    loaded: fresh && read?.items !== undefined,
    error: read?.error ?? "",
    async start(title: string, conversation_id: string | null = null) {
      const { meeting } = await api<{ meeting: Meeting }>("/meetings", {
        title,
        conversation_id,
      });
      await again();
      return meeting;
    },
    /**
     * Calls from a chat: a meeting's own goes on where it was, with its conversation and its
     * agents; any other chat's is the one it had before, or its first.
     */
    async call(conversation_id: string) {
      const { meeting } = await api<{ meeting: Meeting }>("/meetings", {
        conversation_id,
      });
      await again();
      return meeting;
    },
    join: (meetingId: string) =>
      api<RoomAccess>(`/meetings/${meetingId}/join`, {}),
    async invite(meetingId: string, actor_id: string) {
      await api(`/meetings/${meetingId}/invite`, { actor_id });
      await again();
    },
    /** Ends it for everyone in it; its conversation stays. */
    async end(meetingId: string) {
      const { meeting } = await api<{ meeting: Meeting }>(
        `/meetings/${meetingId}/end`,
        {},
      );
      await again();
      return meeting;
    },
  };
}
export type Meetings = ReturnType<typeof useMeetings>;

/** A phrase said in the room, as its subtitle shows it. */
export interface Subtitle {
  id: string;
  /** Who said it, when the room knows. */
  actorId?: string;
  text: string;
}
/** Where a room's final subtitles travel. */
const TRANSCRIPTION = "lk.transcription";
/** How long a subtitle stays, in ms. */
const SUBTITLE_TTL = 6000;
/** The subtitles shown at once, the latest last. */
const SHOWN = 3;

/** An identity in a room is `<actor>:<connection>`. */
const actorOf = (identity: string) => identity.split(":")[0]!;

/**
 * Follows a room's subtitles until what it returns is called: each final line with who said
 * it, the owner of the track it names or else its sender, gone after `ttl` ms.
 */
export function followSubtitles(
  room: Pick<
    Room,
    | "registerTextStreamHandler"
    | "unregisterTextStreamHandler"
    | "localParticipant"
    | "remoteParticipants"
  >,
  changed: (lines: Subtitle[]) => void,
  ttl = SUBTITLE_TTL,
) {
  let lines: Subtitle[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const speaker = (track: string | undefined, sender: string) =>
    [room.localParticipant, ...room.remoteParticipants.values()].find(
      (p) => track !== undefined && p.trackPublications.has(track),
    )?.identity ?? sender;
  room.registerTextStreamHandler(TRANSCRIPTION, (reader, { identity }) => {
    const track = reader.info.attributes?.["lk.transcribed_track_id"];
    void reader.readAll().then(
      (text) => {
        if (!text.trim()) return;
        const line = {
          id: reader.info.id,
          actorId: actorOf(speaker(track, identity)),
          text,
        };
        lines = [...lines, line].slice(-SHOWN);
        changed(lines);
        const timer = setTimeout(() => {
          timers.delete(timer);
          lines = lines.filter((one) => one !== line);
          changed(lines);
        }, ttl);
        timers.add(timer);
      },
      () => {},
    );
  });
  return () => {
    room.unregisterTextStreamHandler(TRANSCRIPTION);
    timers.forEach(clearTimeout);
  };
}

/** Someone in the room as the screen shows them: their tracks and whether they speak. */
export interface Seat {
  identity: string;
  actorId: string;
  local: boolean;
  speaking: boolean;
  microphone: boolean;
  hand: boolean;
  camera?: VideoTrack;
  screen?: VideoTrack;
  /** What the others hear; this client never plays its own. */
  audio?: AudioTrack;
}

/** A participant's track from `source`, unless it is muted. */
const shown = (participant: Participant, source: Track.Source) => {
  const publication = participant.getTrackPublication(source);
  return publication && !publication.isMuted ? publication : undefined;
};

const nameOf = (e: unknown) => (e instanceof Error ? e.name : "");

/** Why a microphone or a camera did not start, in words for whoever pressed it. */
export function deviceError(e: unknown, device: "microphone" | "camera") {
  switch (nameOf(e)) {
    case "NotAllowedError":
      return `ZeroLux may not use the ${device}. Allow it in the system's privacy settings.`;
    case "NotFoundError":
    case "OverconstrainedError":
      return `There is no ${device} here.`;
    case "NotReadableError":
    case "AbortError":
      return `The ${device} did not start. Another app may be using it.`;
    default:
      return errorMessage(e);
  }
}

/**
 * Inside one meeting's room while `meetingId` is set: who is there and what they share, what
 * they say as subtitles, and this client's own microphone, camera, screen and raised hand.
 * Leaving is unsetting `meetingId`; `closed` is called when the kernel closes the room.
 */
export function useRoom(
  meetingId: string | undefined,
  join: (meetingId: string) => Promise<RoomAccess>,
  closed?: () => void,
) {
  const [room, setRoom] = useState<Room>();
  const [error, setError] = useState("");
  const [subtitles, setSubtitles] = useState<Subtitle[]>([]);
  const close = useRef(closed);
  close.current = closed;
  // Room state lives in the LiveKit objects; every event re-reads it.
  const [, setVersion] = useState(0);
  const changed = () => setVersion((v) => v + 1);
  useEffect(() => {
    if (!meetingId) return;
    const current = new Room({ adaptiveStream: true, dynacast: true });
    for (const event of [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.ActiveSpeakersChanged,
      RoomEvent.ParticipantAttributesChanged,
      RoomEvent.AudioPlaybackStatusChanged,
      RoomEvent.Disconnected,
    ] as const)
      current.on(event, changed);
    // The kernel deleted the room: the meeting ended for everyone in it.
    current.on(RoomEvent.Disconnected, (reason) => {
      if (reason === DisconnectReason.ROOM_DELETED) close.current?.();
    });
    // Heard from the start, before anyone speaks.
    const unsubscribe = followSubtitles(current, setSubtitles);
    let left = false;
    (async () => {
      const { url, token } = await join(meetingId);
      if (left) return;
      await current.connect(url, token);
      if (left) return void current.disconnect();
      setError("");
      setRoom(current);
      await current.localParticipant
        .setMicrophoneEnabled(true)
        .catch((e: unknown) => !left && setError(deviceError(e, "microphone")));
    })().catch((e: unknown) => {
      if (!left) setError(errorMessage(e));
    });
    return () => {
      left = true;
      unsubscribe();
      setSubtitles([]);
      setRoom(undefined);
      void current.disconnect();
    };
    // `join` only builds a request; the room follows the meeting alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingId]);

  const local = room?.localParticipant;
  const participants: Participant[] = room
    ? [room.localParticipant, ...room.remoteParticipants.values()]
    : [];
  const act = (
    work: () => Promise<unknown>,
    said: (e: unknown) => string = errorMessage,
  ) =>
    work().then(
      () => (setError(""), changed()),
      (e: unknown) => setError(said(e)),
    );
  return {
    error,
    /** Connected: before that there are no seats and nothing to toggle. */
    live: !!room,
    seats: participants.map<Seat>((p) => ({
      identity: p.identity,
      actorId: actorOf(p.identity),
      local: p === local,
      speaking: p.isSpeaking,
      microphone: p.isMicrophoneEnabled,
      hand: p.attributes.hand === "raised",
      camera: shown(p, Track.Source.Camera)?.videoTrack,
      screen: shown(p, Track.Source.ScreenShare)?.videoTrack,
      audio:
        p === local ? undefined : shown(p, Track.Source.Microphone)?.audioTrack,
    })),
    /** What is said in the room now, the latest last. */
    subtitles,
    microphone: !!local?.isMicrophoneEnabled,
    camera: !!local?.isCameraEnabled,
    screen: !!local?.isScreenShareEnabled,
    hand: local?.attributes.hand === "raised",
    /** The browser held the others' sound back until the owner acts on the page. */
    muted: !!room && !room.canPlaybackAudio,
    setMicrophone: (on: boolean) =>
      act(
        async () => local?.setMicrophoneEnabled(on),
        (e) => deviceError(e, "microphone"),
      ),
    setCamera: (on: boolean) =>
      act(
        async () => local?.setCameraEnabled(on),
        (e) => deviceError(e, "camera"),
      ),
    setScreen: (on: boolean) =>
      act(
        async () => local?.setScreenShareEnabled(on),
        // Closing the choice of what to share is changing one's mind.
        (e) => (nameOf(e) === "NotAllowedError" ? "" : errorMessage(e)),
      ),
    setHand: (up: boolean) =>
      act(async () => local?.setAttributes({ hand: up ? "raised" : "" })),
    startAudio: () => act(async () => room?.startAudio()),
  };
}
