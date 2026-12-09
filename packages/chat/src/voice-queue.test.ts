import { afterEach, expect, test } from "bun:test";
import type { Approval } from "./chat";
import { recordEdited, recordsResync } from "./session-events";
import type { SessionEvent } from "./session-events";
import { voicePreferences, voiceQueue, voiceSessionKey } from "./voice-queue";
import type { VoiceReading } from "./voice-reader";

const originalFetch = globalThis.fetch;
const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => close());
  globalThis.fetch = originalFetch;
});

const session = (sessionId: string, native = false) => ({
  sessionId,
  native,
  label: "Fixture",
  locale: "en",
});
// Type-check each fixture against its particular event kind.
function event<K extends SessionEvent["type"]>(
  at: number,
  value: { type: K } & Omit<Extract<SessionEvent, { type: K }>, "at" | "time">,
): SessionEvent {
  return { ...value, at, time: null } as SessionEvent;
}
const words = (at: number) => event(at, { type: "text", text: "words" });

function kernel() {
  const events = new Map<string, SessionEvent[]>();
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input, "http://test");
    const record = events.get(url.pathname) ?? [];
    const end = (record.at(-1)?.at ?? -1) + 1;
    const tail = url.searchParams.has("before");
    const first = tail
      ? Math.max(end - 2, 0)
      : Number(url.searchParams.get("after"));
    const next = tail ? end : Math.min(end, first + 2);
    return Response.json({
      events: record.filter((e) => e.at >= first && e.at < next),
      first,
      next,
      end,
    });
  }) as typeof fetch;
  return { events };
}

function fixture() {
  let reading: VoiceReading | undefined;
  let finish: (done: boolean) => void = () => {};
  const listeners = new Set<() => void>();
  const reads: VoiceReading[] = [];
  const reader = {
    read(item: VoiceReading) {
      expect(reading).toBeUndefined();
      reading = item;
      reads.push(item);
      return new Promise<boolean>((resolve) => {
        finish = (done) => {
          reading = undefined;
          resolve(done);
          listeners.forEach((fn) => fn());
        };
      });
    },
    stop() {
      finish(false);
    },
    getSnapshot: () => reading,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  const errors: unknown[] = [];
  let at = 100;
  const queue = voiceQueue(
    reader,
    (error) => {
      errors.push(error);
    },
    () => ++at,
  );
  cleanup.push(queue.close);
  return { queue, reads, errors, finish: () => finish(true), reader };
}
const idle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const approval = (id: string, sessionId: string) =>
  ({
    id,
    session_id: sessionId,
    kind: "permission",
    summary: "permission",
    status: "pending",
    created_at: 20,
  }) as Approval;

test("follows from the initial tail once across pages and reconnects, skipping non-agent output", async () => {
  const { events } = kernel();
  const a = session("a");
  const history = [words(0), words(1)];
  events.set("/api/sessions/a/events", history);
  const { reads, queue, finish } = fixture();
  await queue.follow(a, "everything", [approval("old", "a")]);
  history.push(
    event(2, { type: "thinking", text: "private" }),
    event(3, { type: "tool_result", id: "t", output: "stdout", error: false }),
    words(4),
    words(4),
    event(5, { type: "notice", text: "command output" }),
    words(6),
  );
  await Promise.all([queue.grow(a, 7), recordsResync(), queue.grow(a, 7)]);
  for (let i = 0; i < 3; i++) {
    finish();
    await idle();
  }
  expect(reads.map((r) => [r.session, r.key])).toEqual([
    ["session:a", "4.0"],
    ["session:a", "4.1"],
    ["session:a", "6.0"],
  ]);
  expect(queue.getSnapshot().lastRead?.at).toBe(103);
  expect(reads[0]!.text.length).toBeGreaterThan(reads[1]!.text.length);
});

test("chooses among session heads in priority order and keeps the order of each session", async () => {
  const { events } = kernel();
  const ids = ["hold", "a", "b", "c", "d", "e"];
  const { queue, reads, finish } = fixture();
  await Promise.all(
    ids.map((id) => queue.follow(session(id), "everything", [])),
  );
  events.set("/api/sessions/hold/events", [words(0)]);
  await queue.grow(session("hold"), 1);
  // A's later failure cannot overtake its text. Other sessions can go first.
  events.set("/api/sessions/a/events", [
    words(0),
    event(1, { type: "error", message: "error" }),
  ]);
  events.set("/api/sessions/b/events", [
    event(0, { type: "turn_ended", status: "completed" }),
  ]);
  events.set("/api/sessions/c/events", [
    event(0, { type: "error", message: "error" }),
  ]);
  events.set("/api/sessions/e/events", [words(0)]);
  await recordsResync();
  const request = approval("r", "d");
  await queue.follow(session("d"), "everything", [request]);
  await queue.follow(session("d"), "everything", [request]);
  expect(reads).toHaveLength(1);
  for (let i = 0; i < 7; i++) {
    finish();
    await idle();
  }
  expect(reads.map((r) => r.session)).toEqual([
    "session:hold",
    "session:d",
    "session:c",
    "session:b",
    "session:a",
    "session:a",
    "session:e",
  ]);
  expect(queue.getSnapshot().waiting).toHaveLength(0);
});

test("skip, mode changes, resolved requests and unfollow clear only the matching items", async () => {
  const { events } = kernel();
  const a = session("same");
  const b = session("same", true);
  const { queue, reads, finish } = fixture();
  await queue.follow(a, "everything", []);
  await queue.follow(b, "requests_and_ends", []);
  events.set("/api/sessions/same/events", [words(0), words(1), words(2)]);
  await queue.grow(a, 3);
  events.set("/api/sessions/native/same/events", [
    words(0),
    event(1, { type: "turn_ended", status: "completed" }),
  ]);
  await recordsResync();
  const req = approval("r", "same");
  await queue.follow(a, "everything", [req]);
  await queue.follow(a, "everything", [{ ...req, status: "decided" }]);
  expect(queue.getSnapshot().waiting.some((i) => i.requestId === req.id)).toBe(
    false,
  );
  queue.skip();
  await idle();
  expect(reads.at(-1)?.session).toBe(voiceSessionKey(b));
  await queue.follow(a, "off", []);
  finish();
  await idle();
  expect(reads.map((r) => r.key)).toEqual(["0.0", "1.0"]);
  expect(queue.getSnapshot().lastRead?.record.native).toBe(true);
});

test("stale request snapshots cannot replay a question that was already heard", async () => {
  kernel();
  const a = session("a");
  const { queue, reads, finish } = fixture();
  const request = approval("r", "a");
  await queue.follow(a, "everything", []);
  await queue.follow(a, "everything", [request]);
  finish();
  await idle();
  await queue.follow(a, "everything", []);
  await queue.follow(a, "everything", [request]);
  expect(reads).toHaveLength(1);
});

test("manual playback and a microphone pause leave waiting items silent", async () => {
  const { events } = kernel();
  const a = session("a");
  const { reader, queue, reads, finish } = fixture();
  await queue.follow(a, "everything", []);
  const manual = reader.read({
    session: "manual",
    key: "m",
    text: "words",
    locale: "en",
  });
  events.set("/api/sessions/a/events", [words(0), words(1)]);
  await queue.grow(a, 2);
  expect(reads).toHaveLength(1);
  finish();
  await manual;
  await idle();
  queue.pause();
  await idle();
  expect(queue.getSnapshot().paused).toBe(true);
  expect(queue.getSnapshot().lastRead).toBeUndefined();
  expect(queue.getSnapshot().waiting.map((i) => i.key)).toEqual(["0.0", "1.0"]);
  queue.resume();
  await idle();
  finish();
  await idle();
  finish();
  await idle();
  expect(reads.map((i) => i.key)).toEqual(["m", "0.0", "0.0", "1.0"]);
});

test("skip while paused for the microphone drops what was being read, not the rest", async () => {
  const { events } = kernel();
  const a = session("a");
  const { queue, reads, finish } = fixture();
  await queue.follow(a, "everything", []);
  events.set("/api/sessions/a/events", [words(0), words(1)]);
  await queue.grow(a, 2);
  queue.pause();
  queue.skip();
  queue.skip();
  expect(queue.getSnapshot().waiting.map((i) => i.key)).toEqual(["1.0"]);
  queue.resume();
  await idle();
  finish();
  await idle();
  expect(reads.map((i) => i.key)).toEqual(["0.0", "1.0"]);
});

test("each item says what it is about: the words, what ended, what a request asks", async () => {
  const { events } = kernel();
  const a = { ...session("a"), summary: "The tests pass." };
  const { queue } = fixture();
  await queue.follow(a, "everything", []);
  events.set("/api/sessions/a/events", [
    event(0, { type: "text", text: "The tests pass. All of them." }),
    event(1, { type: "turn_ended", status: "completed" }),
  ]);
  await queue.grow(a, 2);
  await queue.follow(a, "everything", [
    { ...approval("r", "a"), summary: "bun test" },
  ]);
  const { current, waiting } = queue.getSnapshot();
  expect([current, ...waiting].map((i) => [i!.kind, i!.about])).toEqual([
    ["text", "The tests pass."],
    ["end", "The tests pass."],
    ["request", "bun test"],
  ]);
});

test("an interrupted playback settling late cannot clear the restarted item", async () => {
  const { events } = kernel();
  const a = session("a");
  const { reader, queue, finish } = fixture();
  const read = reader.read;
  reader.read = async (item) => {
    const heard = await read(item);
    if (!heard) await idle();
    return heard;
  };
  await queue.follow(a, "everything", []);
  events.set("/api/sessions/a/events", [words(0)]);
  await queue.grow(a, 1);
  queue.pause();
  queue.resume();
  await idle();
  await idle();
  expect(queue.getSnapshot().current?.key).toBe("0.0");
  finish();
  await idle();
  expect(queue.getSnapshot().lastRead?.key).toBe("0.0");
});

test("end notices use prose from their turn even when the kernel lists a later tool summary", async () => {
  const { events } = kernel();
  const a = { ...session("a"), summary: "z".repeat(150) };
  const { queue, reads } = fixture();
  await queue.follow(a, "requests_and_ends", []);
  events.set("/api/sessions/a/events", [
    words(0),
    event(1, { type: "turn_ended", status: "completed" }),
  ]);
  await queue.grow(a, 2);
  expect(reads).toHaveLength(1);
  expect(reads[0]!.text.length).toBeLessThan(a.summary.length);
});

test("a record replacement drops its stale queue and starts again from the new end", async () => {
  const { events } = kernel();
  const a = session("a");
  const { queue, reads, finish } = fixture();
  await queue.follow(a, "everything", []);
  events.set("/api/sessions/a/events", [words(0), words(1), words(2)]);
  await queue.grow(a, 3);
  events.set("/api/sessions/a/events", [words(0)]);
  await recordEdited("a");
  expect(queue.getSnapshot().waiting).toHaveLength(0);
  events.get("/api/sessions/a/events")!.push(words(1));
  await recordsResync();
  finish();
  await idle();
  expect(reads.map((r) => r.key)).toEqual(["0.0", "1.0"]);
});

test("a person's choices survive restart per workspace and kind of session", async () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, v: string) => {
      kept.set(key, v);
    },
  };
  const a = session("x");
  await voicePreferences(storage, "kernel/w/a", "me").set(
    a,
    "requests_and_ends",
  );
  const prefs = voicePreferences(storage, "kernel/w/a", "me");
  expect(await prefs.get(a, "everything")).toBe("requests_and_ends");
  expect(await prefs.get(session("x", true), "everything")).toBe("everything");
  expect(
    await voicePreferences(storage, "kernel/w/b", "me").get(a, "off"),
  ).toBe("off");
  expect(
    await voicePreferences(storage, "kernel/w/a", "you").get(a, "off"),
  ).toBe("off");
});
