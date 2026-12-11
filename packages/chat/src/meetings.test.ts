import { expect, test } from "bun:test";
import { listChats, parseEvent } from "./chat";
import type { Conversation } from "./chat";
import { followSubtitles, liveMeeting, mayEnd } from "./meetings";
import type { Meeting, Subtitle } from "./meetings";

const OWNER = "0b7c2f1e-0000-4000-8000-000000000001";
const MAPLE = "0b7c2f1e-0000-4000-8000-000000000002";
const ASPEN = "0b7c2f1e-0000-4000-8000-0000000000a1";

const meeting = (patch: Partial<Meeting> = {}): Meeting => ({
  id: "m-1",
  title: "Planning",
  conversation_id: null,
  chat_id: "c-meeting",
  started_by: MAPLE,
  started_at: 1,
  ended_at: null,
  participants: [MAPLE],
  invited: [],
  ...patch,
});

type Handler = Parameters<
  Parameters<typeof followSubtitles>[0]["registerTextStreamHandler"]
>[1];
/** A room with its participants and their tracks, and the subtitle handler it was given. */
function room(participants: Record<string, string[]>) {
  const [local, ...remote] = Object.entries(participants).map(
    ([identity, tracks]) => ({
      identity,
      trackPublications: new Map(tracks.map((sid) => [sid, {}])),
    }),
  );
  const handlers = new Map<string, Handler>();
  return {
    handlers,
    room: {
      localParticipant: local,
      remoteParticipants: new Map(remote.map((p) => [p.identity, p])),
      registerTextStreamHandler: (topic: string, handler: Handler) => {
        if (handlers.has(topic)) throw new Error("registered twice");
        handlers.set(topic, handler);
      },
      unregisterTextStreamHandler: (topic: string) =>
        void handlers.delete(topic),
    } as unknown as Parameters<typeof followSubtitles>[0],
    /** A final line said on `track`, sent by `sender`. */
    say(id: string, text: string, sender: string, track?: string) {
      handlers.get("lk.transcription")!(
        {
          info: {
            id,
            attributes: track ? { "lk.transcribed_track_id": track } : {},
          },
          readAll: async () => text,
        } as never,
        { identity: sender },
      );
    },
  };
}
const settled = () => new Promise((done) => setTimeout(done, 0));

test("a subtitle names who said it from the track it is tied to, else its sender, and goes", async () => {
  const fake = room({
    [`${OWNER}:a`]: ["TR_owner"],
    [`${MAPLE}:b`]: ["TR_maple"],
    [`${ASPEN}:c`]: ["TR_aspen"],
  });
  let shown: Subtitle[] = [];
  const stop = followSubtitles(fake.room, (lines) => (shown = lines), 40);
  // A person's words come from the kernel's own connection, tied to their microphone.
  fake.say("1", "first", "zerolux:listener", "TR_maple");
  await settled();
  expect(shown.map((l) => [l.actorId, l.text])).toEqual([[MAPLE, "first"]]);
  // An agent's come from its own connection.
  fake.say("2", "second", `${ASPEN}:c`);
  await settled();
  expect(shown.map((l) => l.actorId)).toEqual([MAPLE, ASPEN]);
  await new Promise((done) => setTimeout(done, 80));
  expect(shown).toEqual([]);
  stop();
  expect(fake.handlers.size).toBe(0);
});

test("only the latest subtitles stay, and none goes after the room is left", async () => {
  const fake = room({ [`${OWNER}:a`]: [] });
  let shown: Subtitle[] = [];
  let calls = 0;
  const stop = followSubtitles(
    fake.room,
    (lines) => ((shown = lines), calls++),
    30,
  );
  for (const id of ["1", "2", "3", "4"]) fake.say(id, `line ${id}`, "x:y");
  await settled();
  expect(shown.map((l) => l.id)).toEqual(["2", "3", "4"]);
  stop();
  const before = calls;
  await new Promise((done) => setTimeout(done, 60));
  expect(calls).toBe(before);
  // Left and entered again, the room takes the handler again.
  followSubtitles(fake.room, () => {})();
});

test("whoever started a meeting ends it, and the workspace's owner", () => {
  expect(mayEnd(meeting(), MAPLE, false)).toBe(true);
  expect(mayEnd(meeting(), OWNER, true)).toBe(true);
  expect(mayEnd(meeting(), OWNER, false)).toBe(false);
  expect(mayEnd(meeting(), undefined, false)).toBe(false);
});

test("the kernel's notice that a meeting changed is heard", () => {
  const bytes = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value));
  const heard = parseEvent(
    bytes({ type: "meeting.changed", meeting_id: "m-1", event_id: "e-1" }),
  );
  expect(heard).toEqual({
    type: "meeting.changed",
    meeting_id: "m-1",
    event_id: "e-1",
  });
});

test("a meeting's conversation is among the chats and the groups, its live meeting first", () => {
  const chat = (
    id: string,
    kind: Conversation["kind"],
    at: number | null,
  ): Conversation => ({
    id,
    kind,
    title: id,
    paused: false,
    members: [],
    last_seq: at ? 1 : 0,
    last_message: at ? { author_id: OWNER, text: id, created_at: at } : null,
  });
  const all = [
    chat("dm", "dm", 30),
    chat("group", "group", 20),
    chat("ended", "meeting", 10),
    chat("live", "meeting", null),
    { ...chat("thread", "thread", 40), parent_id: "group" },
  ];
  const live = [meeting({ chat_id: "live" })];
  expect(liveMeeting(live, "live")?.id).toBe("m-1");
  expect(liveMeeting(live, "ended")).toBeUndefined();
  const ids = (filter: "all" | "groups") =>
    listChats(
      all,
      filter,
      live.map((m) => m.chat_id),
    ).map((c) => c.id);
  expect(ids("all")).toEqual(["live", "dm", "group", "ended"]);
  expect(ids("groups")).toEqual(["live", "group", "ended"]);
});
