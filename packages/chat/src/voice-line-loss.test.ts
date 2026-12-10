import { afterEach, expect, test } from "bun:test";
import type { Approval } from "./chat";
import type { SessionEvent } from "./session-events";
import { createVoiceLine } from "./voice-line";
import type { VoiceLineSession } from "./voice-line";
import type { VoiceReading } from "./voice-reader";
import { heldInMemory } from "./voice";
import type { HeldRecordings } from "./voice";
import { answerDraftOf } from "./answer-draft";
import type { QuestionDraft } from "./answer-draft";
import { currentDrafts, draftOf, saveDraft } from "./drafts";
import { forgetUnsent, keepUnsentIn, unsentFor } from "./unsent";

const originalFetch = globalThis.fetch;
const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => close());
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(currentDrafts())) saveDraft(key, "");
  for (const input of unsentFor("http://fixture.test")) forgetUnsent(input.id);
});
const idle = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

/** Session records as the kernel serves them: empty ones. */
function kernel() {
  const events = new Map<string, SessionEvent[]>();
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input, "http://test");
    const record = events.get(url.pathname) ?? [];
    const end = record.length;
    return Response.json({ events: record, first: 0, next: end, end });
  }) as typeof fetch;
  return {
    say(id: string) {
      events.set(`/api/sessions/${id}/events`, []);
    },
  };
}

/** A line with a fake reader, microphone and chat; transcription answers when told. */
function fixture({
  readFor = (_: string): number => 0,
  hold,
}: {
  readFor?: (text: string) => number;
  hold?: (box: string) => HeldRecordings;
} = {}) {
  let reading: VoiceReading | undefined;
  let finishReading: (done: boolean) => void = () => {};
  const readers = new Set<() => void>();
  const reader = {
    read(item: VoiceReading) {
      reader.stop();
      reading = item;
      readers.forEach((fn) => fn());
      return new Promise<boolean>((resolve) => {
        finishReading = (done) => {
          if (reading !== item) return;
          reading = undefined;
          resolve(done);
          readers.forEach((fn) => fn());
        };
      });
    },
    stop: () => finishReading(false),
    getSnapshot: () => reading,
    subscribe(fn: () => void) {
      readers.add(fn);
      return () => void readers.delete(fn);
    },
  };
  const recorder = {
    async start() {},
    async stop() {
      return new Blob(["audio"]);
    },
    async cancel() {},
  };
  const inputs: string[] = [];
  const decisions: unknown[][] = [];
  const chat = {
    async input(_record: unknown, text: string) {
      inputs.push(text);
      return {} as never;
    },
    async decide(...args: unknown[]) {
      decisions.push(args);
    },
    async answer(...args: unknown[]) {
      decisions.push(args);
    },
  };
  // Transcription: each recording waits until the test says what was heard.
  const heard: {
    resolve: (text: string) => void;
    reject: (e: Error) => void;
  }[] = [];
  let at = 1000;
  let level = 0;
  const line = createVoiceLine({
    reader,
    recorder,
    chat,
    storage: { getItem: () => null, setItem: () => {} },
    workspace: "kernel/w",
    person: "me",
    locale: "en",
    level: () => level,
    kernel: "http://fixture.test",
    recognize: () =>
      new Promise<string>((resolve, reject) => heard.push({ resolve, reject })),
    hold,
    now: () => at,
    sampleEvery: 1,
    readFor,
  });
  cleanup.push(line.close);
  return {
    line,
    inputs,
    decisions,
    transcribed: (text: string) => heard.shift()?.resolve(text),
    unheard: () => heard.shift()?.reject(new TypeError("Failed to fetch")),
    finishReading: () => finishReading(true),
    later: (ms: number) => void (at += ms),
    setLevel: (value: number) => void (level = value),
  };
}

const aspen: VoiceLineSession = {
  sessionId: "aspen",
  title: "aspen work",
  agent: "aspen",
  label: "aspen · aspen work",
  own: true,
  live: true,
  draft: "agent:aspen",
};

/** Delivered to the session, or waiting in its box: anything else is lost. */
const kept = (inputs: string[], words: string) =>
  [...inputs, draftOf("agent:aspen")].some((text) => text.includes(words));

test("Voice off (or the phone going to the background) while the words are transcribed keeps them, as it does a moment later while they are shown", async () => {
  kernel();
  const { line, inputs, transcribed, later } = fixture();
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  expect(line.getSnapshot().phase).toBe("transcribing");
  // apps/web voice-pill "Voice off", apps/mobile AppState "background": setOn(false).
  line.setOn(false);
  transcribed("Run the tests.");
  await idle(10);
  expect(kept(inputs, "Run the tests.")).toBe(true);
});

test("turning hands-free off while the last phrase is transcribed keeps that phrase", async () => {
  kernel();
  const { line, inputs, transcribed, later, setLevel } = fixture();
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.setHandsFree(true);
  await idle(10);
  expect(line.getSnapshot().phase).toBe("listening");
  setLevel(0.5);
  await idle(10);
  setLevel(0);
  later(800);
  await idle(10);
  expect(line.getSnapshot().phase).toBe("transcribing");
  // The Hands-free button pressed again, on the web bar or the phone's sheet.
  line.setHandsFree(false);
  transcribed("Check the docs.");
  await idle(10);
  expect(kept(inputs, "Check the docs.")).toBe(true);
});

test("words heard and shown before they go are kept somewhere a restart finds them, not only in the line's memory", async () => {
  kernel();
  let saved: unknown = [];
  keepUnsentIn([], (all) => (saved = all));
  // As by default: they show for 1.5 to 5 seconds before going.
  const { line, inputs, transcribed, later } = fixture({
    readFor: () => 5000,
  });
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  transcribed("Run the tests.");
  await idle(10);
  expect(line.getSnapshot().sending?.text).toBe("Run the tests.");
  // The window reloads now, or the app is killed: they are kept as written and not taken.
  expect(inputs).toEqual([]);
  expect(JSON.stringify(saved)).toContain("Run the tests.");
  expect(
    unsentFor("http://fixture.test").map((input) => [
      input.text,
      input.session_id,
    ]),
  ).toEqual([["Run the tests.", "aspen"]]);
  // They go: kept no longer, and once only.
  later(5000);
  await idle(5010);
  expect(inputs).toEqual(["Run the tests."]);
  expect(unsentFor("http://fixture.test")).toEqual([]);
}, 10_000);

test("words said to a permission request that are no decision are not dropped: they reach the session or wait in its box", async () => {
  const records = kernel();
  records.say("aspen");
  const { line, inputs, decisions, transcribed, finishReading, later } =
    fixture();
  const request = {
    id: "r1",
    actor_id: null,
    session_id: "aspen",
    conversation_id: null,
    delivery_id: null,
    kind: "permission",
    summary: "run the tests",
    details: { scopes: ["once", "session"] },
    status: "pending",
    decision: null,
    scope: null,
    reason: null,
    answer: null,
    native_request_id: "native-1",
    created_at: 1,
  } as unknown as Approval;
  line.update({ sessions: [aspen], approvals: [] });
  line.setOn(true);
  await idle();
  line.update({ sessions: [aspen], approvals: [request] });
  await idle();
  finishReading();
  await idle();
  expect(line.getSnapshot().request?.id).toBe("r1");
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  transcribed("No, use bun for that instead.");
  await idle(10);
  expect(decisions).toEqual([]);
  expect(line.getSnapshot().heard?.outcome).toBe("kept");
  expect(kept(inputs, "use bun for that instead")).toBe(true);
});

test("an answer to a question shown before it goes waits with the request, as its form keeps it; a secret's and a form's never do", async () => {
  const records = kernel();
  records.say("aspen");
  const { line, decisions, transcribed, finishReading, later } = fixture({
    readFor: () => 5000,
  });
  const asked = (approval: Partial<Approval>) =>
    ({
      actor_id: null,
      session_id: "aspen",
      conversation_id: null,
      delivery_id: null,
      status: "pending",
      decision: null,
      scope: null,
      reason: null,
      answer: null,
      native_request_id: "native-1",
      created_at: 1,
      ...approval,
    }) as Approval;
  const shown = async (request: Approval, said: string) => {
    line.update({ sessions: [aspen], approvals: [request] });
    await idle();
    finishReading();
    await idle();
    expect(line.getSnapshot().request?.id).toBe(request.id);
    line.press();
    later(600);
    line.release();
    await idle();
    await idle();
    transcribed(said);
    await idle(10);
    expect(line.getSnapshot().sending).toMatchObject({
      text: said,
      answer: true,
    });
  };
  line.update({ sessions: [aspen], approvals: [] });
  line.setOn(true);
  await idle();
  const question = asked({
    id: "q1",
    kind: "question",
    summary: "a tree",
    details: {
      questions: [
        { id: "a", question: "Which tree?", options: [] },
        { id: "b", question: "Its key?", options: [], secret: true },
      ],
    },
  });
  await shown(question, "birch");
  // The app closes now: the form finds the answer, not sent; the secret's place is empty.
  expect(decisions).toEqual([]);
  expect(
    answerDraftOf<QuestionDraft>("http://fixture.test", "q1")?.texts,
  ).toEqual({ a: "birch" });
  line.silence();
  await idle(10);
  line.resume();
  // An MCP form says no field is a secret: nothing of it is written down, shown or not.
  const form = asked({
    id: "f1",
    kind: "form",
    summary: "a name",
    details: {
      mode: "form",
      schema: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
      },
    },
  });
  await shown(form, "maple");
  expect(JSON.stringify(currentDrafts())).not.toContain("maple");
  line.silence();
  await idle(10);
});

test("words said to no session are shown as kept until they are let go or put in the box of the session on the screen", async () => {
  kernel();
  const { line, inputs, transcribed, later } = fixture();
  const say = async (words: string) => {
    line.press();
    later(600);
    line.release();
    await idle();
    await idle();
    transcribed(words);
    await idle(10);
  };
  // No session on the screen, none named: they go nowhere.
  line.update({ sessions: [aspen], approvals: [] });
  await say("Remember the release notes.");
  expect(inputs).toEqual([]);
  expect(line.getSnapshot().kept).toEqual({
    text: "Remember the release notes.",
  });
  // With a session on the screen, they can go to its box, and are kept only there.
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  expect(line.getSnapshot().kept?.to?.sessionId).toBe("aspen");
  line.placeKept();
  expect(draftOf("agent:aspen")).toBe("Remember the release notes.");
  expect(line.getSnapshot().kept).toBeUndefined();
  expect(JSON.stringify(currentDrafts())).not.toContain('"voice');
  // Discarded, they are gone from where they were kept.
  line.update({ sessions: [aspen], approvals: [] });
  await say("Check the docs.");
  expect(line.getSnapshot().kept?.text).toBe("Check the docs.");
  line.discardKept();
  expect(line.getSnapshot().kept).toBeUndefined();
  expect(JSON.stringify(currentDrafts())).not.toContain("Check the docs.");
  expect(inputs).toEqual([]);
});

test("a recording the line could not turn into text waits in the box of the session it was going to", async () => {
  kernel();
  const boxes = new Map<string, HeldRecordings>();
  const hold = (box: string) => {
    if (!boxes.has(box)) boxes.set(box, heldInMemory());
    return boxes.get(box)!;
  };
  const { line, inputs, unheard, later } = fixture({ hold });
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  unheard();
  await idle(10);
  expect(inputs).toEqual([]);
  expect(line.getSnapshot().error).toBeDefined();
  // Its box takes it as dictation, when it opens.
  const held = await hold("agent:aspen").all();
  expect(held.map((one) => [one.use, one.audio.size])).toEqual([
    ["dictation", 5],
  ]);
});
