import { expect, test } from "bun:test";
import { createVoiceTalk } from "./voice-talk";
import { sessionVoiceTurn, voiceDestination, voiceRoute } from "./voice-route";
import type { VoiceAddressBook } from "./voice-route";
import { draftOf, saveDraft } from "./drafts";

const a = { sessionId: "a", title: "Build", agent: "Oak" };
const b = { sessionId: "b", title: "Build docs", agent: "Oak", native: true };
const c = { sessionId: "c", title: "Tests" };
const book: VoiceAddressBook = {
  sessions: [a, b, c],
  screen: a,
  lastRead: { record: c, at: 100 },
};

test("a whole leading name wins, then a recent reply, then the open record", () => {
  for (const [said, at, target, text] of [
    ["BUILD docs, fix 42", 105, b, "fix 42"],
    ["oak: fix 42", 105, a, "fix 42"],
    ["oakland", 105, c, "oakland"],
    ["buildable", 90_000, a, "buildable"],
  ] as const) {
    expect(voiceRoute(said, book, at)).toEqual({ kind: "input", target, text });
  }
  expect(voiceRoute("build docs.", book, 105).kind).toBe("empty");
  expect(
    voiceRoute(
      "oak, 12",
      { ...book, screen: c, lastRead: { record: b, at: 1 } },
      90_000,
    ),
  ).toMatchObject({ target: b });
});

test("without a name, words go to the session just read, then to the screen", () => {
  expect(voiceDestination(book, 105)).toBe(c);
  expect(voiceDestination(book, 100 + 8001)).toBe(a);
  expect(voiceDestination({ sessions: [a, b, c] }, 105)).toBeUndefined();
});

test("a turn keeps the record selected at speech onset and uses the Composer input", async () => {
  const calls: unknown[] = [];
  const input = async (...args: unknown[]) => {
    calls.push(args);
    return {};
  };
  const context = { ...book };
  const turn = sessionVoiceTurn(
    context,
    { input },
    { draftKey: "fixture", command: () => {} },
    102,
  );
  context.lastRead = { record: b, at: 400 };
  context.screen = b;
  await turn("123");
  await turn("Build docs, 456");
  expect(calls).toEqual([
    [c, "123", "queue"],
    [b, "456", "queue"],
  ]);
});

test("words without a destination survive with the previous draft and line commands stay local", async () => {
  const commands: string[] = [];
  const context = { sessions: [] };
  const draftKey = "voice-line-fixture";
  saveDraft(draftKey, "1");
  try {
    const turn = sessionVoiceTurn(
      context,
      {
        input: async () => {
          throw Error();
        },
      },
      {
        draftKey,
        command: (c) => {
          commands.push(c);
        },
      },
      0,
    );
    await turn("salta.");
    await turn("2");
    expect(commands).toEqual(["skip"]);
    expect(draftOf(draftKey)).toBe("1 2");
  } finally {
    saveDraft(draftKey, "");
  }
});

function rig() {
  let starts = 0,
    stops = 0,
    drops = 0,
    reads = 0,
    destination = 1,
    now = 0;
  let words = "42",
    opening = Promise.resolve(),
    recognition = Promise.resolve(),
    allowed = true;
  const deliveries: number[] = [];
  const talk = createVoiceTalk({
    recorder: {
      async start() {
        starts++;
        await opening;
      },
      async stop() {
        stops++;
        return new Blob(["fixture"]);
      },
      async cancel() {
        drops++;
      },
    },
    recognize: async () => {
      reads++;
      await recognition;
      return words;
    },
    begin: () => {
      if (!allowed) return;
      const to = destination;
      return async () => {
        deliveries.push(to);
      };
    },
    now: () => now,
  });
  return {
    talk,
    deliveries,
    counts: () => [starts, stops, drops, reads],
    setDestination: (next: number) => (destination = next),
    at: (t: number) => (now = t),
    result: (value: string) => (words = value),
    block: () => (allowed = false),
    opening: (p: Promise<void>) => (opening = p),
    recognition: (p: Promise<void>) => (recognition = p),
  };
}

test("release during opening and duplicate finals deliver a held turn once", async () => {
  const r = rig(),
    pending = Promise.withResolvers<void>();
  r.opening(pending.promise);
  const started = r.talk.start("hold");
  const released = r.talk.finish(),
    again = r.talk.finish();
  r.setDestination(2);
  pending.resolve();
  await Promise.all([started, released, again]);
  expect(r.counts()).toEqual([1, 1, 0, 1]);
  expect(r.deliveries).toEqual([1]);
  expect(r.talk.getSnapshot()).toBe("idle");
});

test("opening, transcribing and silent turns can all end without a delivery", async () => {
  const r = rig(),
    opening = Promise.withResolvers<void>();
  r.opening(opening.promise);
  const started = r.talk.start("hold"),
    end = r.talk.finish(),
    drop = r.talk.cancel();
  opening.resolve();
  await Promise.all([started, end, drop]);
  expect(r.counts()).toEqual([1, 0, 1, 0]);
  const pending = Promise.withResolvers<void>();
  r.recognition(pending.promise);
  await r.talk.start("hold");
  const finishing = r.talk.finish();
  await Bun.sleep(0);
  expect(r.counts()[3]).toBe(1);
  const cancelled = r.talk.cancel();
  pending.resolve();
  await Promise.all([finishing, cancelled]);
  r.result("  ");
  await r.talk.start("hold");
  await r.talk.finish();
  r.block();
  await r.talk.start("hold");
  expect(r.counts()[0]).toBe(3);
  expect(r.deliveries).toEqual([]);
});

test("hands-free samples close each spoken phrase, pin its destination and rearm after delivery", async () => {
  const r = rig();
  await r.talk.start("hands-free");
  r.at(2000);
  await r.talk.sample(0);
  expect(r.counts()).toEqual([1, 0, 0, 0]);
  r.setDestination(2);
  await r.talk.sample(0.7);
  r.setDestination(3);
  r.at(2300);
  await r.talk.sample(0);
  expect(r.counts()[1]).toBe(0);
  r.at(3000);
  await r.talk.sample(0);
  expect(r.deliveries).toEqual([2]);
  expect(r.counts()).toEqual([2, 1, 0, 1]);
  r.at(3300);
  await r.talk.sample(0.8);
  r.at(4600);
  await r.talk.sample(0);
  expect(r.deliveries).toEqual([2, 3]);
  await r.talk.cancel();
  expect(r.talk.getSnapshot()).toBe("idle");
});

test("stop listening closes the line on an open session while a named instruction still reaches it", () => {
  expect(voiceRoute("Stop listening.", book, 103)).toEqual({
    kind: "line",
    command: "stopListening",
  });
  expect(voiceRoute("Oak, stop listening.", book, 103)).toEqual({
    kind: "input",
    target: a,
    text: "stop listening.",
  });
});

test("cancel from a sending-state subscriber still precedes delivery", async () => {
  const r = rig();
  const off = r.talk.subscribe(() => {
    if (r.talk.getSnapshot() === "sending") void r.talk.cancel();
  });
  await r.talk.start("hold");
  await r.talk.finish();
  off();
  expect(r.deliveries).toEqual([]);
});

test("local playback starting before hands-free speech drops its recording before recognition", async () => {
  const r = rig();
  await r.talk.start("hands-free");
  // The client's turn policy reports the speaker busy on the next sample.
  r.block();
  await r.talk.sample(0.7);
  expect(r.counts()).toEqual([1, 0, 1, 0]);
  expect(r.deliveries).toEqual([]);
});
