import { afterEach, expect, test } from "bun:test";
import type { Approval } from "./chat";
import {
  blockRuns,
  placeApprovals,
  chatTurns,
  currentStep,
  deliveredMessages,
  errorShown,
  forkAfter,
  sessionBlocks,
  wholeToolOutput,
  recordsResync,
  sessionReader,
  turnSummary,
} from "./session-events";
import type { SessionRecord, ToolBlock } from "./session-events";
import { toolLine } from "./tool-view";
import type { SessionEvent } from "./session-events";

const at = (event: Record<string, unknown>, offset: number, time?: string) =>
  ({ at: offset, time: time ?? null, ...event }) as SessionEvent;
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("repeated edits show just the retained prefix and corrected turn, including after earlier pages arrive", () => {
  const input = (offset: number) =>
    at(
      { type: "input", text: crypto.randomUUID(), chat: null, delivery: null },
      offset,
    );
  const prefix = input(11),
    original = input(22),
    correction = input(55),
    final = input(88);
  const older = [prefix, original, at({ type: "text", text: "abandoned" }, 33)];
  const newer = [
    at({ type: "input_edited", before: 22 }, 44),
    correction,
    at({ type: "text", text: "superseded" }, 66),
    at({ type: "input_edited", before: 55 }, 77),
    final,
  ];
  expect(sessionBlocks(newer).map((b) => b.key)).toEqual(["88.0"]);
  expect(sessionBlocks([...older, ...newer]).map((b) => b.key)).toEqual([
    "11.0",
    "88.0",
  ]);
});

test("a command its harness records once more as it ends stays one call, with its result", () => {
  const call = (offset: number) =>
    at(
      {
        type: "tool_call",
        id: "a",
        name: "exec_command",
        input: { cmd: "make" },
      },
      offset,
    );
  const result = (offset: number, output: string) =>
    at({ type: "tool_result", id: "a", output, error: false }, offset);
  const once = sessionBlocks([
    call(1),
    call(2),
    result(2, "x"),
    result(3, "y"),
  ]);
  expect(once.map((block) => block.key)).toEqual(["1.0"]);
  expect((once[0] as ToolBlock).result?.output).toBe("y");
  // The same name again, once the first was answered, is another call.
  expect(sessionBlocks([call(1), result(2, "x"), call(3)])).toHaveLength(2);
});

test("a session's events become blocks: a tool joins its result, a turn's start draws nothing", () => {
  const blocks = sessionBlocks([
    at({ type: "turn_started" }, 0),
    at(
      { type: "input", text: "Run the tests", chat: "c-group", delivery: "d1" },
      10,
    ),
    at({ type: "thinking", text: "Tests first." }, 20),
    at(
      {
        type: "tool_call",
        id: "t1",
        name: "Bash",
        input: { command: "bun test" },
      },
      30,
    ),
    at({ type: "text", text: "Running them now." }, 30),
    at({ type: "tool_result", id: "t1", output: "12 pass", error: false }, 40),
    at(
      { type: "tool_call", id: "t2", name: "Read", input: { path: "a.ts" } },
      50,
    ),
    at({ type: "turn_ended", status: "interrupted" }, 60),
  ]);
  // Keys name the record and the place in it: the call and the text share record 30.
  expect(blocks).toEqual([
    {
      key: "10.0",
      time: null,
      kind: "input",
      text: "Run the tests",
      chat: "c-group",
      at: 10,
    },
    {
      key: "20.0",
      time: null,
      kind: "thinking",
      text: "Tests first.",
      until: null,
    },
    {
      key: "30.0",
      time: null,
      kind: "tool",
      id: "t1",
      name: "Bash",
      input: { command: "bun test" },
      result: { output: "12 pass", error: false, time: null, at: 40 },
    },
    // Where it is in the record: a message an extension refers to.
    {
      key: "30.1",
      time: null,
      kind: "text",
      text: "Running them now.",
      at: 30,
    },
    // The turn ended before Read gave anything back.
    {
      key: "50.0",
      time: null,
      kind: "tool",
      id: "t2",
      name: "Read",
      input: { path: "a.ts" },
      stopped: true,
    },
    {
      key: "60.0",
      time: null,
      kind: "turn",
      status: "interrupted",
      since: null,
    },
  ]);
  // Tools one after another make one run; anything between them starts another.
  expect(
    blockRuns(blocks).map((r) =>
      r.kind === "tools" ? r.tools.map((t) => t.id) : r.kind,
    ),
  ).toEqual(["input", "thinking", ["t1"], "text", ["t2"], "turn"]);
  const [first, second] = blockRuns([blocks[2]!, blocks[4]!]);
  expect(first).toMatchObject({ kind: "tools", key: "30.0" });
  expect(second).toBeUndefined();
});

test("what a harness's own tool writes to the person is the agent's message, whole and in the open, and no tool's work", () => {
  const said = "Tests are red on main.\n\nI go on with the kernel meanwhile.";
  for (const name of ["send_message_to_user_async", "PushNotification"]) {
    const blocks = sessionBlocks([
      at({ type: "input", text: "Fix it", chat: null }, 0),
      at({ type: "tool_call", id: "m1", name, input: { message: said } }, 10),
      at(
        {
          type: "tool_result",
          id: "m1",
          output: '{"accepted":true}',
          error: false,
        },
        20,
      ),
      at(
        { type: "tool_call", id: "t1", name: "Bash", input: { command: "ls" } },
        30,
      ),
      at({ type: "tool_result", id: "t1", output: "a", error: false }, 40),
      // Written and never answered before the turn ended: its words are there all the same.
      at(
        { type: "tool_call", id: "m2", name, input: { message: "Done." } },
        50,
      ),
      at({ type: "turn_ended", status: "completed" }, 60),
    ]);
    expect(blocks.map((block) => block.kind)).toEqual([
      "input",
      "text",
      "tool",
      "text",
      "turn",
    ]);
    expect(blocks[1]).toEqual({
      key: "10.0",
      time: null,
      kind: "text",
      text: said,
    });
    expect(blocks[2]).toMatchObject({ kind: "tool", name: "Bash" });
    expect(blocks[3]).toMatchObject({ kind: "text", text: "Done." });
    // Read as the agent's words wherever its work is counted: no tool among a turn's tools.
    expect(turnSummary(blocks).tools).toBe(1);
  }
});

test("a message to the person that its tool failed to send keeps its words, and says the failure", () => {
  const blocks = sessionBlocks([
    at(
      {
        type: "tool_call",
        id: "m1",
        name: "send_message_to_user_async",
        input: { message: "Heads up" },
      },
      10,
    ),
    at({ type: "tool_result", id: "m1", output: "not sent", error: true }, 20),
  ]);
  expect(blocks).toMatchObject([
    { key: "10.0", kind: "text", text: "Heads up" },
    {
      key: "20.0",
      kind: "tool",
      id: "m1",
      name: "send_message_to_user_async",
      result: { output: "not sent", error: true },
    },
  ]);
});

test("a call of such a tool that carries no words stays the tool it is", () => {
  const blocks = sessionBlocks([
    at(
      {
        type: "tool_call",
        id: "m1",
        name: "send_message_to_user_async",
        input: {},
      },
      10,
    ),
    at({ type: "tool_result", id: "m1", output: "", error: false }, 20),
  ]);
  expect(blocks).toMatchObject([
    { kind: "tool", id: "m1", result: { error: false } },
  ]);
});

test("a harness's own notice is a line of its own, not the owner's input, and starts no turn's time", () => {
  const blocks = sessionBlocks([
    at(
      { type: "notice", text: 'Background command "Build" completed' },
      0,
      "t0",
    ),
    at({ type: "text", text: "It built." }, 10, "t1"),
    at({ type: "turn_ended", status: "completed" }, 20, "t2"),
  ]);
  expect(blocks.map((block) => block.kind)).toEqual(["notice", "text", "turn"]);
  expect(blocks[2]).toMatchObject({ kind: "turn", since: "t1" });
});

test("what ZeroLux itself tells a session is a notice, not the owner's input; a chat's message stays an input", () => {
  const told =
    "[ZeroLux] Background command 4b1a ended: exit code 0, after 2 s.\n$ true\n```\n\n```";
  const delivered =
    '[ZeroLux] "Kernel"\nChat: chat-1; delivery: d-1\n"Owner" [message m]:\n> go';
  const blocks = sessionBlocks([
    at({ type: "input", text: told, chat: null, delivery: null }, 0),
    at({ type: "input", text: delivered, chat: "chat-1", delivery: "d-1" }, 1),
  ]);
  expect(blocks.map((block) => block.kind)).toEqual(["notice", "input"]);
  expect(blocks[0]).toMatchObject({ text: told.slice("[ZeroLux] ".length) });
});

test("a chat's messages given to a session read one by one, each by its author and chat, without the envelope", () => {
  // As the kernel and the bridge write it: the chat, the IDs, the workspace, the open threads,
  // then each message under its author, every line of it quoted.
  const chat = "3f1c0a52-7d2e-4b8a-9c41-2a6e5f9d0b17";
  const envelope = [
    '[ZeroLux] "Launch"',
    `Chat: ${chat}; delivery: 8e2b7c41-1d3f-4a6b-b5c2-9f0e1a2d3c4b`,
    'Workspace: "Northwind" (b39e69cf-dbc9-4159-8094-76af52648ce6)',
    'Threads: "Deploy" on 44fc4abd-724a-4b67-a71d-ab1ebaaf7650',
    '"Owner" [message 03f901eb-ec17-4b84-a08a-479b4beb9235]:',
    "> Can you check the nightly build?",
    '"maple" (peer) [message 5c7e9a1b-2d4f-4e6a-8b0c-1d2e3f4a5b6c]:',
    "> It took 40 minutes.",
    "> ",
    "> > the cache missed",
  ].join("\n");
  const messages = deliveredMessages(envelope)!;
  expect(
    messages.map(({ author, peer, chat, title }) => [
      author,
      peer,
      chat,
      title,
    ]),
  ).toEqual([
    ["Owner", false, chat, "Launch"],
    ["maple", true, chat, "Launch"],
  ]);
  // Each message's own words, its quote kept, and none of the envelope's IDs.
  expect(messages[1]!.text).toBe("It took 40 minutes.\n\n> the cache missed");
  for (const { text } of messages)
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  // A thread by its own title; a quoted name stays one name.
  expect(
    deliveredMessages(
      '[ZeroLux] thread "Deploy" of "Launch" (closed)\nChat: t1; delivery: d2\n"a \\"b\\"" (peer) [message m3]:\n> done',
    )?.map(({ title, author, text }) => [title, author, text]),
  ).toEqual([["Deploy", 'a "b"', "done"]]);
  // Words that are not only envelopes are shown as they are.
  expect(deliveredMessages("Run the tests")).toBeUndefined();
  expect(deliveredMessages(`${envelope}\nand this`)).toBeUndefined();
});

test("a message between agents is a line of its own, from whom to whom, its words only when readable", () => {
  const blocks = sessionBlocks([
    at(
      {
        type: "agent_message",
        from: "/root",
        to: "/root/logs",
        kind: "new_task",
        text: null,
      },
      0,
      "t0",
    ),
    at(
      {
        type: "agent_message",
        from: "/root/logs",
        to: "/root",
        kind: "final_answer",
        text: "All green",
      },
      10,
      "t1",
    ),
  ]);
  expect(blocks).toMatchObject([
    { kind: "agent_message", from: "/root", to: "/root/logs", text: null },
    {
      kind: "agent_message",
      from: "/root/logs",
      purpose: "final_answer",
      text: "All green",
    },
  ]);
});

test("a tool reads as one line of what it was given", () => {
  expect(toolLine({ command: "bun test", description: "Run" })).toBe(
    "bun test",
  );
  expect(toolLine({ file_path: "src/a.ts", limit: 20 })).toBe("src/a.ts");
  expect(toolLine({ limit: 20, note: "first text" })).toBe("first text");
  expect(toolLine("plain")).toBe("");
});

test("a chat's turns start at its inputs, end with the turn, and skip other chats' work", () => {
  const events = [
    at({ type: "turn_started" }, 0),
    at({ type: "input", text: "Hi", chat: "c-group", delivery: "d1" }, 10),
    at({ type: "thinking", text: "Plan." }, 20),
    at(
      { type: "tool_call", id: "t1", name: "Bash", input: { command: "ls" } },
      30,
    ),
    at({ type: "turn_ended", status: "completed" }, 40),
    at({ type: "input", text: "Other", chat: "c-dm", delivery: "d2" }, 50),
    at({ type: "text", text: "Not here" }, 60),
    at({ type: "input", text: "Again", chat: "c-group", delivery: "d3" }, 70),
    at({ type: "text", text: "On it" }, 80),
  ];
  const turns = chatTurns(events, "c-group");
  expect(turns.map((t) => [t.delivery, t.ended, t.events.length])).toEqual([
    ["d1", true, 3],
    ["d3", false, 1],
  ]);
  // An input joining a running turn takes it over: the earlier part is done.
  const joined = chatTurns(
    [
      at({ type: "input", text: "A", chat: "c-group", delivery: "d1" }, 0),
      at({ type: "text", text: "On A" }, 10),
      at({ type: "input", text: "B", chat: "c-group", delivery: "d2" }, 20),
    ],
    "c-group",
  );
  expect(joined.map((t) => [t.delivery, t.ended])).toEqual([
    ["d1", true],
    ["d2", false],
  ]);
  const first = sessionBlocks(turns[0]!.events);
  expect(turnSummary(first)).toEqual({
    tools: 1,
    reasoned: true,
    files: 0,
    added: 0,
    removed: 0,
  });
});

/**
 * A kernel serving one record's events, two per page back, all of them forward. With
 * `branched`, as a record served by the branch its harness stands on.
 */
function fakeRecord(events: SessionEvent[], end: number, branched?: number) {
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(url);
    const query = new URL(url, "http://kernel.test").searchParams;
    const before = query.get("before");
    if (before !== null) {
      const stop = Math.min(Number(before), end);
      const page = events.filter((e) => e.at < stop).slice(-2);
      const first = events.indexOf(page[0]!) > 0 ? page[0]!.at : 0;
      return Response.json({ events: page, first, next: stop, end, branched });
    }
    const after = Number(query.get("after"));
    return Response.json({
      events: events.filter((e) => e.at >= after),
      first: after,
      next: end,
      end,
      branched,
    });
  }) as typeof fetch;
  return urls;
}

test("a session is read back from the end to a time, then forward as it grows", async () => {
  const time = (minute: number) => `2026-01-01T10:0${minute}:00Z`;
  const events = [0, 1, 2, 3, 4].map((n) =>
    at({ type: "text", text: `e${n}` }, n * 10, time(n)),
  );
  fakeRecord(events.slice(0, 4), 40);
  let shown: SessionRecord | undefined;
  const reader = sessionReader("s/1", "c-group", (record) => (shown = record));
  // Back to the first event at or before 10:01: two pages.
  await reader.earlier(Date.parse(time(1)));
  expect(shown?.events.map((e) => e.at)).toEqual([0, 10, 20, 30]);
  expect(shown?.first).toBe(0);
  // The record grew by one event.
  fakeRecord(events, 50);
  await reader.grow(50);
  expect(shown?.events.map((e) => e.at)).toEqual([0, 10, 20, 30, 40]);
  expect(shown?.next).toBe(50);
  reader.close();
});

test("a session is read back to a place of its record at once, and not again once it is read", async () => {
  const events = Array.from({ length: 9 }, (_, n) =>
    at({ type: "text", text: `e${n}` }, n * 10),
  );
  const urls = fakeRecord(events, 90);
  const drawn: number[] = [];
  const reader = sessionReader("s-place", undefined, (record) =>
    drawn.push(record.events.length),
  );
  await reader.earlier();
  await reader.earlier(undefined, 25);
  // Drawn once however many pages it took, with all that follows the place.
  expect(drawn).toEqual([2, 8]);
  const asked = urls.length;
  await reader.earlier(undefined, 40);
  expect(urls.length).toBe(asked);
  reader.close();
});

test("a record served by the branch its harness stands on is read again from its end once that branch is another", async () => {
  const said = (text: string, offset: number) =>
    at({ type: "text", text }, offset);
  const texts = (record?: SessionRecord) =>
    record?.events.map((e) => (e.type === "text" ? e.text : e.type));
  // The second way taken from an input: what came before it, and its own turn.
  fakeRecord([said("before", 0), said("second", 40)], 50, 30);
  let shown: SessionRecord | undefined;
  const reader = sessionReader("s-ways", undefined, (r) => (shown = r));
  let dropped = 0;
  const heard: string[] = [];
  const aloud = sessionReader("s-ways", undefined, () => {}, undefined, false, {
    append: (events) =>
      heard.push(...events.map((e) => (e.type === "text" ? e.text : e.type))),
    reset: () => void dropped++,
  });
  await reader.earlier();
  await aloud.earlier();
  expect(texts(shown)).toEqual(["before", "second"]);
  // More of the same branch is added to what is held.
  let urls = fakeRecord(
    [said("before", 0), said("second", 40), said("more", 50)],
    60,
    30,
  );
  await reader.grow(60);
  await aloud.grow(60);
  expect(texts(shown)).toEqual(["before", "second", "more"]);
  expect(urls.some((url) => url.includes("before="))).toBe(false);
  expect(heard).toEqual(["more"]);
  expect(dropped).toBe(0);
  // Its harness went back to the first way: what is held is no longer in sight, and the
  // record is read again as it is served now, though no notice said so.
  const first = [said("before", 0), said("first", 20), said("its end", 25)];
  urls = fakeRecord(first, 70, 60);
  await reader.grow(70);
  await aloud.grow(70);
  expect(texts(shown)).toEqual(["first", "its end"]);
  expect(shown?.first).toBe(20);
  expect(urls.filter((url) => url.includes("before=")).length).toBe(2);
  // What is read aloud starts again too, and says nothing of what it had not read forward.
  expect(dropped).toBe(1);
  expect(heard).toEqual(["more"]);
  // Reading back while the branch changes again is noticed the same way.
  urls = fakeRecord([said("before", 0), said("second", 40)], 80, 70);
  await reader.earlier();
  expect(texts(shown)).toEqual(["before", "second"]);
  expect(shown?.first).toBe(0);
  // And the same branch read back is only added to.
  fakeRecord(
    [said("a", 0), said("b", 10), said("c", 20), said("d", 30)],
    90,
    70,
  );
  await reader.reset();
  expect(texts(shown)).toEqual(["c", "d"]);
  await reader.earlier();
  expect(texts(shown)).toEqual(["a", "b", "c", "d"]);
  reader.close();
  aloud.close();
});

test("after a reconnection a record on screen is read to its end, though its notice was missed", async () => {
  const events = [0, 1, 2].map((n) =>
    at({ type: "text", text: `e${n}` }, n * 10),
  );
  fakeRecord(events.slice(0, 1), 10);
  let shown: SessionRecord | undefined;
  const reader = sessionReader("s-missed", undefined, (r) => (shown = r));
  await reader.earlier();
  expect(shown?.events.map((e) => e.at)).toEqual([0]);
  // The record grew while its notice was lost.
  const urls = fakeRecord(events, 30);
  recordsResync();
  // Reads go one after another: this one waits for the resync's.
  await reader.grow(0);
  expect(shown?.events.map((e) => e.at)).toEqual([0, 10, 20]);
  // A closed reader reads nothing more.
  reader.close();
  urls.length = 0;
  recordsResync();
  await reader.grow(0);
  expect(urls.filter((url) => url.includes("s-missed"))).toEqual([]);
});

test("a record whose first read the kernel did not answer is read once it does, and goes on", async () => {
  const events = [0, 1, 2].map((n) =>
    at({ type: "text", text: `e${n}` }, n * 10),
  );
  globalThis.fetch = (async () => {
    throw new TypeError("fixture: no answer");
  }) as unknown as typeof fetch;
  let shown: SessionRecord | undefined;
  const reader = sessionReader("s-late", undefined, (r) => (shown = r));
  await reader.earlier();
  expect(shown?.error).not.toBe("");
  expect(shown?.events).toEqual([]);
  // The kernel answers again: the same read, tried again, shows the record and clears the error.
  fakeRecord(events.slice(0, 2), 20);
  await reader.again();
  expect(shown?.error).toBe("");
  expect(shown?.events.map((e) => e.at)).toEqual([0, 10]);
  // A notice of more work is followed from there.
  fakeRecord(events, 30);
  await reader.grow(30);
  expect(shown?.events.map((e) => e.at)).toEqual([0, 10, 20]);
  // A way back that failed is gone again as far as it was asked.
  globalThis.fetch = (async () => {
    throw new TypeError("fixture: no answer");
  }) as unknown as typeof fetch;
  let behind: SessionRecord | undefined;
  const late = sessionReader("s-behind", undefined, (r) => (behind = r));
  await late.earlier(0);
  expect(behind?.error).not.toBe("");
  fakeRecord(events, 30);
  await late.again();
  expect(behind?.error).toBe("");
  expect(behind?.events.map((e) => e.at)).toEqual([0, 10, 20]);
  late.close();
  // A read that fails on its way to an end goes there again.
  globalThis.fetch = (async () => {
    throw new TypeError("fixture: no answer");
  }) as unknown as typeof fetch;
  await reader.grow(40);
  expect(shown?.error).not.toBe("");
  fakeRecord([...events, at({ type: "text", text: "e3" }, 30)], 40);
  await reader.again();
  expect(shown?.error).toBe("");
  expect(shown?.events.map((e) => e.at)).toEqual([0, 10, 20, 30]);
  reader.close();
});

test("the reader's first read starts at the end, scoped to the chat", async () => {
  const urls = fakeRecord([at({ type: "text", text: "x" }, 0)], 10);
  const reader = sessionReader("s/1", "c group", () => {});
  await reader.earlier();
  expect(urls).toEqual([
    `/api/sessions/s%2F1/events?before=${Number.MAX_SAFE_INTEGER}&chat=c%20group`,
  ]);
});

test("a native session of the project is read where its harness keeps it, from the end", async () => {
  const urls = fakeRecord([at({ type: "text", text: "x" }, 0)], 10);
  const reader = sessionReader(
    "claude/1",
    undefined,
    () => {},
    undefined,
    true,
  );
  await reader.earlier();
  expect(urls).toEqual([
    `/api/sessions/native/claude%2F1/events?before=${Number.MAX_SAFE_INTEGER}`,
  ]);
  reader.close();
});

test("a kernel that reads only forward asks for an update instead of looping", async () => {
  let calls = 0;
  globalThis.fetch = (async (_url: string) => {
    calls++;
    return Response.json({ events: [], next: 0, end: 0 });
  }) as typeof fetch;
  let shown: SessionRecord | undefined;
  await sessionReader("s1", undefined, (r) => (shown = r)).earlier(0);
  expect(calls).toBe(1);
});

test("an owner's command is a block of its own, opening no turn and no chat's work", () => {
  const t = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, "0")}Z`;
  const events = [
    at({ type: "command", text: "/compact keep the plan" }, 0, t(0)),
    at({ type: "compacted", summary: "The plan" }, 10, t(5)),
    at(
      { type: "input", text: "go", chat: "c-group", delivery: "d1" },
      20,
      t(30),
    ),
    at({ type: "text", text: "done" }, 30, t(40)),
    at({ type: "turn_ended", status: "completed" }, 40, t(42)),
  ];
  const blocks = sessionBlocks(events);
  expect(blocks.map((b) => b.kind)).toEqual([
    "command",
    "compacted",
    "input",
    "text",
    "turn",
  ]);
  expect(blocks[0]).toMatchObject({
    kind: "command",
    text: "/compact keep the plan",
  });
  // The turn's time starts at its input, not at the command or compaction before it.
  expect(blocks.at(-1)).toMatchObject({ kind: "turn", since: t(30) });
  // Nor is the command part of a chat's work.
  const [turn] = chatTurns(
    [
      at({ type: "input", text: "go", chat: "c-group", delivery: "d1" }, 0),
      at({ type: "command", text: "/compact" }, 10),
      at({ type: "text", text: "done" }, 20),
    ],
    "c-group",
  );
  expect(turn?.events.map((e) => e.type)).toEqual(["text"]);
});

test("a turn knows when it began, reasoning how long it took, a summary what it changed", () => {
  const t = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, "0")}Z`;
  const blocks = sessionBlocks([
    at({ type: "turn_started" }, 0, t(0)),
    at({ type: "thinking", text: "**Fixing the path**\nThen test." }, 10, t(1)),
    at(
      {
        type: "tool_call",
        id: "e1",
        name: "Edit",
        input: { file_path: "a.ts", old_string: "a\nb", new_string: "c" },
      },
      20,
      t(5),
    ),
    at({ type: "tool_result", id: "e1", output: "ok", error: false }, 30, t(6)),
    at(
      {
        type: "tool_call",
        id: "w1",
        name: "Write",
        input: { file_path: "b.ts", content: "x\ny" },
      },
      40,
      t(7),
    ),
    at({ type: "tool_result", id: "w1", output: "ok", error: false }, 50, t(8)),
    at({ type: "turn_ended", status: "completed" }, 60, t(30)),
  ]);
  expect(blocks[0]).toMatchObject({ kind: "thinking", until: t(5) });
  expect(blocks.at(-1)).toMatchObject({
    kind: "turn",
    since: t(0),
    time: t(30),
  });
  expect(turnSummary(blocks)).toEqual({
    tools: 2,
    reasoned: true,
    files: 2,
    added: 3,
    removed: 2,
  });
  // The live step names the reasoning by its heading.
  expect(currentStep(blocks.slice(0, 1))).toBe("Fixing the path");
});

test("a read is drawn once when it ends, and not at all when it changed nothing", async () => {
  const time = (minute: number) => `2026-01-01T10:0${minute}:00Z`;
  const events = [0, 1, 2, 3].map((n) =>
    at({ type: "text", text: `e${n}` }, n * 10, time(n)),
  );
  fakeRecord(events, 40);
  let draws = 0;
  const reader = sessionReader("s1", "c-group", () => draws++);
  // Two pages back to 10:00, one drawing.
  await reader.earlier(Date.parse(time(0)));
  expect(draws).toBe(1);
  // A notice for what is already read draws nothing.
  await reader.grow(40);
  expect(draws).toBe(1);
  // Nor does a page that only moves on: another chat's work, filtered out.
  fakeRecord(events, 60);
  await reader.grow(60);
  expect(draws).toBe(1);
  reader.close();
});

test("subagents and requests stand on their own; requests sit where they were made", () => {
  const t = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, "0")}Z`;
  const blocks = sessionBlocks([
    at(
      { type: "tool_call", id: "r1", name: "Read", input: { file_path: "a" } },
      0,
      t(1),
    ),
    at(
      {
        type: "tool_call",
        id: "s1",
        name: "Agent",
        input: { description: "Look" },
      },
      10,
      t(2),
    ),
    at(
      { type: "tool_call", id: "b1", name: "Bash", input: { command: "rm x" } },
      20,
      t(5),
    ),
    at({ type: "text", text: "Done" }, 30, t(9)),
  ]);
  const approval = (id: string, created: string) =>
    ({ id, created_at: Date.parse(created) }) as Approval;
  const items = placeApprovals(blocks, [
    approval("late", t(20)),
    approval("ask", t(6)),
  ]);
  expect(items.map((i) => (i.kind === "approval" ? i.key : i.key))).toEqual([
    "0.0",
    "10.0",
    "20.0",
    "ask",
    "30.0",
    "late",
  ]);
  expect(
    blockRuns(items).map((r) =>
      r.kind === "tools" ? r.tools.map((x) => x.name).join("+") : r.kind,
    ),
  ).toEqual(["Read", "tool", "Bash", "approval", "text", "approval"]);
});

test("a request answered in what a correction took back goes with it, one still open stays", () => {
  const t = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, "0")}Z`;
  const events = [
    at({ type: "input", text: "first", chat: null }, 0, t(1)),
    at({ type: "tool_call", id: "w", name: "Write", input: {} }, 10, t(3)),
    at({ type: "input_edited", before: 0 }, 20, t(8)),
    at({ type: "input", text: "again", chat: null }, 20, t(8)),
    at({ type: "text", text: "Done" }, 30, t(12)),
  ];
  const approval = (id: string, created: string, status: string) =>
    ({ id, status, created_at: Date.parse(created) }) as Approval;
  const items = placeApprovals(
    sessionBlocks(events),
    [
      approval("before", t(4), "resolved"),
      approval("open", t(5), "pending"),
      approval("after", t(9), "resolved"),
    ],
    events,
  );
  expect(
    items.flatMap((i) => (i.kind === "approval" ? [i.approval.id] : [])),
  ).toEqual(["open", "after"]);
});

test("a fork that keeps a block goes on from before the next input, or keeps the whole session after the last", () => {
  const blocks = sessionBlocks([
    at({ type: "input", text: "first", chat: null }, 0),
    at({ type: "text", text: "answer one" }, 10),
    at({ type: "input", text: "second", chat: null }, 20),
    at({ type: "text", text: "answer two" }, 30),
  ]);
  const key = (text: string) =>
    blocks.find((b) => "text" in b && b.text === text)!.key;
  expect(forkAfter(blocks, key("answer one"))).toBe(20);
  expect(forkAfter(blocks, key("first"))).toBe(20);
  expect(forkAfter(blocks, key("answer two"))).toBeUndefined();
  expect(forkAfter(blocks, "missing")).toBeUndefined();
});

test("a long tool output comes cut with its whole size, and is read whole from its own record", async () => {
  const blocks = sessionBlocks([
    at(
      { type: "tool_call", id: "t1", name: "Read", input: { path: "a.ts" } },
      10,
    ),
    at(
      {
        type: "tool_result",
        id: "t1",
        output: "first lines",
        error: false,
        truncated: 90000,
      },
      20,
    ),
  ]);
  const tool = blocks[0] as ToolBlock;
  expect(tool.result).toMatchObject({
    output: "first lines",
    at: 20,
    truncated: 90000,
  });
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(url);
    return Response.json({
      events: [
        {
          type: "tool_result",
          id: "other",
          output: "no",
          error: false,
          at: 20,
          time: null,
        },
        {
          type: "tool_result",
          id: "t1",
          output: "the whole file",
          error: false,
          at: 20,
          time: null,
        },
      ],
    });
  }) as typeof fetch;
  expect(await wholeToolOutput({ sessionId: "s/1" }, tool, "")).toBe(
    "the whole file",
  );
  expect(
    await wholeToolOutput({ sessionId: "n1", native: true }, tool, ""),
  ).toBe("the whole file");
  expect(urls).toEqual([
    "/api/sessions/s%2F1/events/20",
    "/api/sessions/native/n1/events/20",
  ]);
  globalThis.fetch = (async () =>
    Response.json({ events: [] })) as unknown as typeof fetch;
  await expect(
    wholeToolOutput({ sessionId: "s1" }, tool, ""),
  ).rejects.toThrow();
});

test("an error shows a sentence, with all the harness said kept apart", () => {
  const stack =
    "OAuth refresh failed for anthropic: 400\n    at refresh (auth.js:12)\n    at turn (agent.js:40)";
  // The kernel gives the sentence and the whole: both stay as given, with whose sign-in.
  const [told] = sessionBlocks([
    at(
      {
        type: "error",
        message: "The sign-in ended",
        code: "signed_out",
        provider: "anthropic",
        details: stack,
      },
      10,
    ),
  ]);
  expect(told).toMatchObject({
    kind: "error",
    code: "signed_out",
    provider: "anthropic",
  });
  expect(errorShown(told as { message: string; details?: string })).toEqual({
    summary: "The sign-in ended",
    details: stack,
  });
  // An older record carries everything as its message: its first line shows.
  expect(errorShown({ message: stack })).toEqual({
    summary: "OAuth refresh failed for anthropic: 400",
    details: stack,
  });
  const long = "x".repeat(500);
  const cut = errorShown({ message: long });
  expect(cut.summary.length).toBeLessThan(long.length);
  expect(cut.details).toBe(long);
  // A short one has nothing more to open.
  expect(errorShown({ message: "Rate limited" })).toEqual({
    summary: "Rate limited",
  });
});
