import { afterEach, expect, test } from "bun:test";
import type { Approval, Chat, Question } from "./index";
import type { SessionEvent } from "./session-events";
import { createVoiceLine, voiceLineSessions } from "./voice-line";
import type { VoiceLineSession } from "./voice-line";
import { VoicePreparationFailed } from "./voice-reader";
import type { VoiceReading, VoiceReadingNow } from "./voice-reader";
import { answerDraftOf, forgetAnswerDraft } from "./answer-draft";
import type { QuestionDraft } from "./answer-draft";
import { currentDrafts, draftOf, saveDraft } from "./drafts";
import { voiceSessionKey } from "./voice-queue";

const originalFetch = globalThis.fetch;
const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => close());
  globalThis.fetch = originalFetch;
});
const idle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Session records as the kernel serves them, a page of two events at a time. */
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
  return {
    say(id: string, ...texts: string[]) {
      const record = events.get(`/api/sessions/${id}/events`) ?? [];
      for (const text of texts)
        record.push({
          type: "text",
          text,
          at: record.length,
          time: null,
        } as SessionEvent);
      events.set(`/api/sessions/${id}/events`, record);
      return record.length;
    },
  };
}

function fixture({
  said = ["Run the tests."],
  readFor = (_text: string): number => 0,
} = {}) {
  const reads: VoiceReading[] = [];
  let reading: VoiceReadingNow | undefined;
  let finish: (done: boolean) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const readers = new Set<() => void>();
  const reader = {
    read(item: VoiceReading) {
      reader.stop();
      reading = item;
      reads.push(item);
      readers.forEach((fn) => fn());
      return new Promise<boolean>((resolve, reject) => {
        const end = () => {
          if (reading?.key !== item.key) return false;
          reading = undefined;
          readers.forEach((fn) => fn());
          return true;
        };
        finish = (done) => void (end() && resolve(done));
        fail = (error) => void (end() && reject(error));
      });
    },
    stop: () => finish(false),
    getSnapshot: () => reading,
    subscribe(fn: () => void) {
      readers.add(fn);
      return () => void readers.delete(fn);
    },
  };
  const mic = { opened: 0, stopped: 0, cancelled: 0, heard: 0 };
  const recorder = {
    async start() {
      mic.opened++;
    },
    async stop() {
      mic.stopped++;
      return new Blob(["audio"]);
    },
    async cancel() {
      mic.cancelled++;
    },
  };
  const inputs: { to: string; native?: boolean; text: string }[] = [];
  const decisions: unknown[][] = [];
  const chat = {
    async input(
      record: string | { sessionId: string; native?: boolean },
      text: string,
    ) {
      const to = typeof record === "string" ? { sessionId: record } : record;
      inputs.push({ to: to.sessionId, native: to.native, text });
      return {} as Awaited<ReturnType<Chat["input"]>>;
    },
    async decide(...args: Parameters<Chat["decide"]>) {
      decisions.push(args);
    },
    async answer(...args: Parameters<Chat["answer"]>) {
      decisions.push(args);
    },
  };
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  let at = 1000;
  let level = 0;
  const queue = [...said];
  const options = {
    reader,
    recorder,
    chat,
    storage,
    workspace: "kernel/w",
    person: "me",
    locale: "en",
    level: () => {
      mic.heard++;
      return level;
    },
    kernel: "http://fixture.test",
    recognize: async () => queue.shift() ?? "",
    now: () => at,
    sampleEvery: 1,
    readFor,
  };
  const line = createVoiceLine(options);
  cleanup.push(line.close);
  return {
    line,
    options,
    reads,
    mic,
    inputs,
    decisions,
    storage,
    finish: () => finish(true),
    /** What reads waits for its voice to be prepared, this far; none, and it speaks. */
    preparing(preparing?: { done: number; total: number }) {
      if (!reading) return;
      reading = { ...reading, preparing };
      readers.forEach((fn) => fn());
    },
    fail: (error: unknown) => fail(error),
    later: (ms: number) => void (at += ms),
    setLevel: (value: number) => void (level = value),
  };
}

const session = (
  id: string,
  more: Partial<VoiceLineSession> = {},
): VoiceLineSession => ({
  sessionId: id,
  title: `${id} work`,
  agent: id,
  label: `${id} · ${id} work`,
  own: true,
  live: true,
  ...more,
});
const permission = (id: string, sessionId: string): Approval =>
  ({
    id,
    actor_id: null,
    session_id: sessionId,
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
  }) as Approval;

test("Read aloud defaults by owner and screen, and a choice survives a restart", async () => {
  kernel();
  const { line, options } = fixture();
  const aspen = session("aspen");
  const birch = session("birch");
  const shared = session("cedar", { own: false });
  line.update({
    sessions: [aspen, birch, shared],
    approvals: [],
    screen: aspen,
  });
  await idle();
  expect([aspen, birch, shared].map(line.mode)).toEqual([
    "everything",
    "requests_and_ends",
    "off",
  ]);
  await line.setMode(birch, "off");
  await line.setMode(shared, "everything");
  line.close();
  const again = createVoiceLine(options);
  cleanup.push(again.close);
  again.update({
    sessions: [aspen, birch, shared],
    approvals: [],
    screen: birch,
  });
  again.mode(birch);
  again.mode(shared);
  await idle();
  // The choices stay; the session on the screen changes only its default.
  expect([aspen, birch, shared].map(again.mode)).toEqual([
    "requests_and_ends",
    "off",
    "everything",
  ]);
});

test("the line reads what followed sessions say only while it is on, one at a time", async () => {
  const records = kernel();
  const { line, reads, finish } = fixture();
  const aspen = session("aspen");
  const birch = session("birch", { own: false });
  const world = { sessions: [aspen, birch], approvals: [], screen: aspen };
  line.update(world);
  records.say("aspen", "first");
  line.update({
    ...world,
    sessions: [{ ...aspen, end: records.say("aspen") }, birch],
  });
  await idle();
  expect(reads).toHaveLength(0);
  line.setOn(true);
  await idle();
  const end = records.say("aspen", "second", "third");
  records.say("birch", "never");
  line.update({
    ...world,
    sessions: [
      { ...aspen, end },
      { ...birch, end: 1 },
    ],
  });
  await idle();
  await idle();
  expect(reads.map((r) => r.session)).toEqual([voiceSessionKey(aspen)]);
  finish();
  await idle();
  expect(reads.map((r) => r.key)).toEqual(["1.0", "2.0"]);
  expect(line.getSnapshot().queue.waiting).toHaveLength(0);
  line.setOn(false);
  expect(line.getSnapshot().reading).toBeUndefined();
});

test("held talk sends once to the session on the screen; a tap, silence or a cancel sends nothing", async () => {
  kernel();
  const { line, inputs, mic, later } = fixture({
    said: ["Run the tests.", ""],
  });
  const aspen = session("aspen");
  line.update({
    sessions: [aspen, session("birch")],
    approvals: [],
    screen: aspen,
  });
  // A tap.
  line.press();
  later(50);
  line.release();
  await idle();
  expect(mic.cancelled).toBe(1);
  later(1000);
  // A hold.
  line.press();
  await idle();
  expect(line.getSnapshot().phase).toBe("listening");
  later(600);
  line.release();
  await idle();
  await idle();
  expect(inputs).toEqual([
    { to: "aspen", native: undefined, text: "Run the tests." },
  ]);
  expect(line.getSnapshot().heard).toMatchObject({ outcome: "sent" });
  // A hold that heard nothing.
  later(1000);
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  // Cancelled by Esc while held.
  later(1000);
  line.press();
  await idle();
  expect(line.silence()).toBe(true);
  later(600);
  line.release();
  await idle();
  expect(inputs).toHaveLength(1);
  expect(line.getSnapshot().phase).toBe("idle");
});

test("a name said first sends to that session; a native one goes by its record", async () => {
  kernel();
  const { line, inputs, later } = fixture({
    said: ["Birch, skip the flaky one."],
  });
  const aspen = session("aspen");
  const birch = session("birch", { native: true, own: false, live: false });
  line.update({ sessions: [aspen, birch], approvals: [], screen: aspen });
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  expect(inputs).toEqual([
    { to: "birch", native: true, text: "skip the flaky one." },
  ]);
});

test("the first words said to an agent go to its session that spoke last, though the line was off and not told", async () => {
  kernel();
  const { line, inputs, later } = fixture({ said: ["Maple, go on"] });
  const older = session("older", { agent: "maple" });
  const newer = session("newer", { agent: "maple" });
  line.update({ sessions: [older, newer], approvals: [] });
  line.follow(() => ({ sessions: [newer, older], approvals: [] }));
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  expect(inputs.map(({ to }) => to)).toEqual(["newer"]);
});

test("the request just read is answered by voice, and a secret one leaves the microphone closed", async () => {
  const records = kernel();
  const { line, decisions, reads, finish, mic, later } = fixture({
    said: ["For this session."],
  });
  records.say("aspen");
  const aspen = session("aspen");
  const request = permission("r1", "aspen");
  line.update({ sessions: [aspen], approvals: [], screen: undefined });
  line.setOn(true);
  await idle();
  line.update({ sessions: [aspen], approvals: [request] });
  await idle();
  expect(reads.at(-1)?.key).toBe("request:r1");
  finish();
  await idle();
  expect(line.getSnapshot().request?.id).toBe("r1");
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  expect(decisions).toEqual([["r1", "allow", { scope: "session" }]]);
  expect(line.getSnapshot().heard?.outcome).toBe("answered");

  const secret: Approval = {
    ...permission("r2", "aspen"),
    kind: "question",
    details: {
      questions: [
        { id: "q", question: "Token?", options: [], secret: true },
      ] as Question[],
    },
  };
  line.update({ sessions: [aspen], approvals: [secret] });
  await idle();
  finish();
  await idle();
  expect(line.getSnapshot().requestOnScreen).toBe(true);
  const opened = mic.opened;
  line.press();
  await idle();
  expect(mic.opened).toBe(opened);
});

test("what is said for a form's fields is never written down and still fills the form; a question's answer is kept as its form keeps it", async () => {
  const records = kernel();
  const { line, decisions, finish, later } = fixture({
    said: ["maple", "olive", "birch"],
  });
  records.say("aspen");
  const aspen = session("aspen");
  const say = async () => {
    line.press();
    later(600);
    line.release();
    await idle();
    await idle();
  };
  const read = async (request: Approval) => {
    line.update({ sessions: [aspen], approvals: [request] });
    await idle();
    finish();
    await idle();
    expect(line.getSnapshot().request?.id).toBe(request.id);
  };
  line.update({ sessions: [aspen], approvals: [] });
  line.setOn(true);
  await idle();

  // Its schema does not say which field is a secret: nothing said for it reaches the drafts.
  const form: Approval = {
    ...permission("f1", "aspen"),
    kind: "form",
    details: {
      mode: "form",
      schema: {
        type: "object",
        properties: { first: { type: "string" }, second: { type: "string" } },
        required: ["first", "second"],
      },
    },
  };
  await read(form);
  await say();
  expect(line.getSnapshot().heard?.outcome).toBe("kept");
  expect(JSON.stringify(currentDrafts())).not.toContain("maple");
  expect(answerDraftOf("http://fixture.test", "f1")).toBeUndefined();
  // The line still holds it: the next field completes the form.
  await say();
  expect(decisions).toEqual([
    ["f1", { action: "accept", content: { first: "maple", second: "olive" } }],
  ]);
  expect(JSON.stringify(currentDrafts())).not.toContain("olive");
  expect(answerDraftOf("http://fixture.test", "f1")).toBeUndefined();

  // A question that is not a secret: its answer waits with the request, as on the screen.
  const question: Approval = {
    ...permission("q1", "aspen"),
    kind: "question",
    details: {
      questions: [
        { id: "a", question: "Which tree?", options: [] },
        { id: "b", question: "Which leaf?", options: [] },
      ] as Question[],
    },
  };
  await read(question);
  await say();
  expect(
    answerDraftOf<QuestionDraft>("http://fixture.test", "q1")?.texts.a,
  ).toBe("birch");
  forgetAnswerDraft("http://fixture.test", "q1");
});

test("an answer stopped on its way is dropped: nothing of it is sent, kept in a box or written down", async () => {
  const records = kernel();
  const { line, decisions, inputs, finish, later } = fixture({
    said: ["maple", "birch"],
    readFor: () => 30,
  });
  records.say("aspen");
  const aspen = session("aspen", { draft: "agent:aspen" });
  const stopped = async (request: Approval, said: string) => {
    line.update({ sessions: [aspen], approvals: [request], screen: aspen });
    await idle();
    finish();
    await idle();
    expect(line.getSnapshot().request?.id).toBe(request.id);
    line.press();
    later(600);
    line.release();
    await idle();
    await idle();
    // Shown before it goes, as an answer: stopped, it is not kept anywhere.
    expect(line.getSnapshot().sending).toMatchObject({
      text: said,
      answer: true,
    });
    expect(line.silence()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(line.getSnapshot().sending).toBeUndefined();
    expect(line.getSnapshot().heard).toEqual({ text: said, outcome: "missed" });
    expect(JSON.stringify(currentDrafts())).not.toContain(said);
    expect(answerDraftOf("http://fixture.test", request.id)).toBeUndefined();
    line.resume();
  };
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.setOn(true);
  await idle();
  await stopped(
    {
      ...permission("f1", "aspen"),
      kind: "form",
      details: {
        mode: "form",
        schema: {
          type: "object",
          properties: { name: { type: "string" } },
          required: ["name"],
        },
      },
    },
    "maple",
  );
  await stopped(
    {
      ...permission("q1", "aspen"),
      kind: "question",
      details: {
        questions: [
          { id: "a", question: "Which tree?", options: [] },
        ] as Question[],
      },
    },
    "birch",
  );
  expect(decisions).toEqual([]);
  expect(inputs).toEqual([]);
  expect(draftOf("agent:aspen")).toBe("");
});

/** Waits for what is to come, not for a time: five seconds at most. */
async function until(come: () => boolean) {
  for (let i = 0; i < 1000 && !come(); i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  expect(come()).toBe(true);
}

test("two taps turn hands-free on; the end of a phrase sends it, and the line listens again", async () => {
  kernel();
  const { line, inputs, mic, later, setLevel } = fixture({
    said: ["Run the tests."],
  });
  const aspen = session("aspen");
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.press();
  later(50);
  line.release();
  later(100);
  line.press();
  later(50);
  line.release();
  await idle();
  expect(line.getSnapshot()).toMatchObject({ on: true, handsFree: true });
  // However slow the machine, what is asked next is asked once the line has heard.
  const heardOn = async () => {
    const before = mic.heard;
    await until(() => mic.heard > before + 1);
  };
  await until(() => line.getSnapshot().phase === "listening");
  setLevel(0.5);
  await heardOn();
  setLevel(0);
  later(800);
  await until(() => inputs.length > 0);
  expect(inputs).toEqual([
    { to: "aspen", native: undefined, text: "Run the tests." },
  ]);
  await until(() => line.getSnapshot().phase === "listening");
  line.setHandsFree(false);
  await idle();
  expect(line.getSnapshot().phase).toBe("idle");
  expect(mic.cancelled).toBeGreaterThan(0);
});

test("silence stops the reading and keeps it quiet until resumed", async () => {
  const records = kernel();
  const { line, reads, finish } = fixture();
  const aspen = session("aspen");
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.setOn(true);
  await idle();
  line.update({
    sessions: [{ ...aspen, end: records.say("aspen", "one", "two") }],
    approvals: [],
    screen: aspen,
  });
  await idle();
  await idle();
  expect(reads).toHaveLength(1);
  line.silence();
  await idle();
  expect(line.getSnapshot()).toMatchObject({ quiet: true, reading: undefined });
  expect(reads).toHaveLength(1);
  line.resume();
  await idle();
  expect(reads.map((r) => r.key)).toEqual(["0.0", "0.0"]);
  line.skip();
  await idle();
  expect(reads.at(-1)?.key).toBe("1.0");
  finish();
});

test("while the voice of what it reads is prepared, the line waits with it, losing nothing; a preparation that stops keeps it first, quiet until resumed", async () => {
  const records = kernel();
  const { line, reads, preparing, fail } = fixture();
  const aspen = session("aspen");
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.setOn(true);
  await idle();
  line.update({
    sessions: [{ ...aspen, end: records.say("aspen", "one", "two") }],
    approvals: [],
    screen: aspen,
  });
  await idle();
  await idle();
  preparing({ done: 1, total: 4 });
  await idle();
  expect(line.getSnapshot().reading?.preparing).toEqual({ done: 1, total: 4 });
  expect(line.getSnapshot().queue.waiting.map((item) => item.key)).toEqual([
    "1.0",
  ]);
  fail(new VoicePreparationFailed("fixture reason"));
  await idle();
  const now = line.getSnapshot();
  expect(now.error?.message).toBe("fixture reason");
  expect(now.quiet).toBe(true);
  expect(now.queue.waiting.map((item) => item.key)).toEqual(["0.0", "1.0"]);
  expect(reads).toHaveLength(1);
  line.resume();
  await idle();
  expect(reads.map((r) => r.key)).toEqual(["0.0", "0.0"]);
});

test("hands-free listens while the voice of what it reads is prepared, and gives way once it speaks", async () => {
  const records = kernel();
  const { line, mic, preparing } = fixture();
  const aspen = session("aspen");
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  line.setHandsFree(true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(line.getSnapshot().phase).toBe("listening");
  line.update({
    sessions: [{ ...aspen, end: records.say("aspen", "one") }],
    approvals: [],
    screen: aspen,
  });
  await idle();
  await idle();
  expect(line.getSnapshot().reading?.key).toBe("0.0");
  preparing({ done: 1, total: 4 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(line.getSnapshot().phase).toBe("listening");
  const opened = mic.opened;
  preparing(undefined);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(line.getSnapshot().phase).toBe("idle");
  expect(mic.opened).toBe(opened);
});

test("Listen reads a text, stops it when pressed again, and keeps what failed by its text", async () => {
  kernel();
  const { line, reads } = fixture();
  const item = {
    session: "session:aspen",
    key: "4",
    text: "words",
    locale: "en",
  };
  line.listen(item);
  expect(line.getSnapshot().reading?.key).toBe("4");
  line.listen(item);
  expect(line.getSnapshot().reading).toBeUndefined();
  expect(reads).toHaveLength(1);
});

test("the line knows the workspace's sessions by their last work, then the harnesses' own", () => {
  const made = (id: string, more: object) =>
    ({
      id,
      title: `${id} work`,
      owner_id: "me",
      actor_id: null,
      status: "connected",
      archived_at: null,
      created_at: 1,
      ...more,
    }) as Parameters<typeof voiceLineSessions>[0]["sessions"][number];
  const sessions = voiceLineSessions({
    sessions: [
      made("old", { output_at: 5, status: "stopped" }),
      made("new", { actor_id: "oak", owner_id: "you" }),
    ],
    outputs: { new: { at: 9, end: 12 } } as never,
    actors: [{ id: "oak", name: "Oak" }],
    me: "me",
    natives: [
      {
        id: "n",
        harness: "codex",
        title: "",
        workspace: "/w",
        last_activity_at: 3,
        native_session_id: "rollout-1",
        availability: "attachable",
        can_create_context: true,
        reason: null,
      },
    ],
  });
  expect(sessions.map((s) => [s.sessionId, s.own, s.live, s.end])).toEqual([
    ["new", false, true, 12],
    ["old", true, false, undefined],
    ["n", false, true, undefined],
  ]);
  expect(sessions[0]).toMatchObject({ agent: "Oak", actorId: "oak" });
  expect(sessions[2]).toMatchObject({
    native: true,
    nativeIdentity: { harness: "codex", native_session_id: "rollout-1" },
  });
});

test("words heard are shown before they go; Esc keeps them in their session's box instead", async () => {
  kernel();
  const { line, inputs, later } = fixture({
    said: ["Run the tests.", "Check the docs."],
    readFor: () => 30,
  });
  const aspen = session("aspen", { draft: "agent:aspen" });
  line.update({ sessions: [aspen], approvals: [], screen: aspen });
  saveDraft("agent:aspen", "Also");
  // Heard and shown, not gone yet; then gone once read.
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  expect(line.getSnapshot().sending).toMatchObject({
    text: "Run the tests.",
    to: { sessionId: "aspen" },
  });
  expect(inputs).toHaveLength(0);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(inputs).toEqual([
    { to: "aspen", native: undefined, text: "Run the tests." },
  ]);
  // Stopped while shown: nothing goes, the words wait in the session's box.
  later(1000);
  line.press();
  later(600);
  line.release();
  await idle();
  await idle();
  expect(line.getSnapshot().sending?.text).toBe("Check the docs.");
  expect(line.silence()).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(inputs).toHaveLength(1);
  expect(line.getSnapshot().sending).toBeUndefined();
  expect(draftOf("agent:aspen")).toBe("Also Check the docs.");
  saveDraft("agent:aspen", "");
});

test("words kept back wait in their session's own box, or in its agent's while the agent's page shows it", () => {
  const made = (id: string, actor: string | null) =>
    ({
      id,
      title: id,
      owner_id: "me",
      actor_id: actor,
      status: "connected",
      archived_at: null,
      created_at: 1,
    }) as Parameters<typeof voiceLineSessions>[0]["sessions"][number];
  const drafts = (screen?: Parameters<typeof voiceLineSessions>[0]["screen"]) =>
    Object.fromEntries(
      voiceLineSessions({
        sessions: [made("one", "oak"), made("two", "oak"), made("bare", null)],
        outputs: {},
        actors: [{ id: "oak", name: "Oak", kind: "agent", owner_id: "me" }],
        me: "me",
        screen,
      }).map((s) => [s.sessionId, s.draft]),
    );
  const own = { one: "one", two: "two", bare: "bare" };
  expect(drafts()).toEqual(own);
  // On its own page, a session writes in its own box, its agent's too.
  expect(drafts({ sessionId: "one" })).toEqual(own);
  expect(drafts({ sessionId: "one", box: "agent:oak" })).toEqual({
    ...own,
    one: "agent:oak",
  });
});

test("talk can start and finish without a hold and stops on leaving the controls", async () => {
  kernel();
  const { line, inputs } = fixture({ said: ["One.", "Two."] });
  const screen = session("tapped");
  cleanup.push(() => saveDraft("tapped", ""));
  line.update({ sessions: [screen], approvals: [], screen });
  line.tapTalk();
  await idle();
  expect(line.getSnapshot().phase).toBe("listening");
  line.tapTalk();
  await idle();
  await idle();
  expect(inputs.map((one) => one.text)).toEqual(["One."]);
  line.tapTalk();
  await idle();
  line.leaveTalk();
  await idle();
  await idle();
  expect(line.getSnapshot().phase).toBe("idle");
  expect(inputs).toHaveLength(1);
  line.close();
});
