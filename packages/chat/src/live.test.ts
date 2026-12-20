import { expect, test } from "bun:test";
import {
  applyLive,
  contextShare,
  contextPercent,
  liveInTools,
  liveLeft,
  liveNotice,
  liveResync,
  liveState,
  noLive,
  watchLive,
} from "./live";
import type { LiveItem, LiveNotice, LiveRead, LiveState } from "./live";
import type { ToolBlock } from "./session-events";

const notice = (
  first: number,
  changes: LiveNotice["changes"],
  session_id = "aspen",
): LiveNotice => ({ type: "session.live", session_id, first, changes });

test("changes build what is in progress, in order, each applied once", () => {
  let state: LiveState | undefined = applyLive(noLive, {
    first: 1,
    changes: [
      { type: "append", item: "t", kind: "thinking", text: "Let me " },
      { type: "append", item: "t", kind: "thinking", text: "look" },
      { type: "append", item: "m", kind: "text", text: "Hello" },
    ],
  });
  expect(state).toEqual({
    seq: 3,
    items: [
      { id: "t", kind: "thinking", text: "Let me look" },
      { id: "m", kind: "text", text: "Hello" },
    ],
    queue: [],
    usage: null,
    goal: null,
    compacting: false,
  });
  const goal = {
    objective: "Ship the release",
    status: "active" as const,
    token_budget: 500_000,
    tokens_used: 1_200,
    time_used_seconds: 30,
  };
  // A notice already applied in part: only what follows seq counts.
  state = applyLive(state!, {
    first: 3,
    changes: [
      { type: "append", item: "m", kind: "text", text: "Hello" },
      { type: "set", item: "cmd", kind: "output", text: "line 1\n" },
      { type: "set", item: "cmd", kind: "output", text: "line 2\n" },
      { type: "done", item: "t" },
      {
        type: "queue",
        items: [{ id: "q1", text: "then run the tests", changeable: true }],
      },
      { type: "usage", context_tokens: 42_000, context_window: 200_000 },
      { type: "goal", goal },
    ],
  });
  const usage = {
    context_tokens: 42_000,
    context_window: 200_000,
    total_tokens: null,
    cost_usd: null,
  };
  expect(state).toEqual({
    seq: 9,
    items: [
      { id: "t", kind: "thinking", text: "Let me look", done: true },
      { id: "m", kind: "text", text: "Hello" },
      { id: "cmd", kind: "output", text: "line 2\n" },
    ],
    queue: [{ id: "q1", text: "then run the tests", changeable: true }],
    usage,
    goal,
    compacting: false,
  });
  // The turn's end leaves what waits for the next one, what it used and its goal.
  expect(
    applyLive(state!, { first: 10, changes: [{ type: "clear" }] }),
  ).toEqual({
    seq: 10,
    items: [],
    queue: [{ id: "q1", text: "then run the tests", changeable: true }],
    usage,
    goal,
    compacting: false,
  });
  // A missing change: the state is read again.
  expect(
    applyLive(state!, { first: 11, changes: [{ type: "clear" }] }),
  ).toBeUndefined();
});

test("a compaction shows from its start to its end, through a turn's end", () => {
  const started = applyLive(noLive, {
    first: 1,
    changes: [{ type: "compacting", active: true }],
  });
  expect(started?.compacting).toBe(true);
  // A compaction runs outside turns too: the turn's end leaves it.
  const cleared = applyLive(started!, {
    first: 2,
    changes: [{ type: "clear" }],
  });
  expect(cleared?.compacting).toBe(true);
  expect(
    applyLive(cleared!, {
      first: 3,
      changes: [{ type: "compacting", active: false }],
    })?.compacting,
  ).toBe(false);
});

test("a followed session reads its state, then follows the notices", async () => {
  const reads: string[] = [];
  let answer: LiveRead = {
    seq: 4,
    items: [{ id: "m", kind: "text", text: "Hel" }],
  };
  const read = async (sessionId: string) => {
    reads.push(sessionId);
    return answer;
  };
  let heard = 0;
  const stop = watchLive("aspen", read, () => heard++);
  // A notice while the first read is out waits for it.
  liveNotice(
    notice(4, [
      { type: "append", item: "m", kind: "text", text: "XX" },
      { type: "append", item: "m", kind: "text", text: "lo" },
    ]),
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(liveState("aspen").items).toEqual([
    { id: "m", kind: "text", text: "Hello" },
  ]);
  // A kernel without a queue reads as an empty one.
  expect(liveState("aspen").queue).toEqual([]);
  expect(liveState("aspen").seq).toBe(5);
  // A gap reads it again.
  answer = {
    seq: 9,
    items: [],
    queue: [{ id: "q1", text: "next", changeable: false }],
  };
  liveNotice(notice(8, [{ type: "clear" }]));
  await Promise.resolve();
  await Promise.resolve();
  expect(liveState("aspen")).toEqual({
    seq: 9,
    items: [],
    queue: [{ id: "q1", text: "next", changeable: false }],
    usage: null,
    goal: null,
    compacting: false,
  });
  // So does a reconnection.
  liveResync();
  await Promise.resolve();
  expect(reads).toEqual(["aspen", "aspen", "aspen"]);
  expect(heard).toBeGreaterThan(0);
  // Others' notices and unfollowed sessions change nothing.
  liveNotice(notice(10, [{ type: "clear" }], "birch"));
  expect(liveState("birch")).toEqual(noLive);
  stop();
  expect(liveState("aspen")).toEqual(noLive);
});

test("words that stream change only what is in progress: the queue, the usage and the goal are the ones they were", async () => {
  const stop = watchLive(
    "cedar",
    async () => ({
      seq: 1,
      items: [],
      queue: [{ id: "q1", text: "next", changeable: true }],
      usage: {
        context_tokens: 10,
        context_window: 100,
        total_tokens: null,
        cost_usd: null,
      },
    }),
    () => {},
  );
  await Promise.resolve();
  await Promise.resolve();
  const before = liveState("cedar");
  liveNotice(
    notice(
      2,
      [{ type: "append", item: "m", kind: "text", text: "Hello" }],
      "cedar",
    ),
  );
  const after = liveState("cedar");
  expect(after.items).toEqual([{ id: "m", kind: "text", text: "Hello" }]);
  // A view that shows one of these draws again only when that one changes.
  expect(after.queue).toBe(before.queue);
  expect(after.usage).toBe(before.usage);
  expect(after.goal).toBe(before.goal);
  expect(after.compacting).toBe(before.compacting);
  stop();
});

test("a tool's output keeps the tool it came from, through its notices and a read again", async () => {
  const tool = {
    name: "exec_command",
    input: { cmd: "for i in 1 2 3; do echo first-$i; done", workdir: "/w" },
  };
  // The tool comes with the item's first piece; the next ones only carry more of it.
  const state = applyLive(noLive, {
    first: 1,
    changes: [
      { type: "append", item: "exec-1", kind: "output", text: "a\n", tool },
      { type: "append", item: "exec-1", kind: "output", text: "b\n" },
    ],
  });
  expect(state?.items).toEqual([
    { id: "exec-1", kind: "output", text: "a\nb\n", tool },
  ]);
  // Read again, as the kernel holds it.
  const stop = watchLive(
    "cedar",
    async () => ({
      seq: 2,
      items: [{ id: "exec-1", kind: "output", text: "a\nb\n", tool }],
    }),
    () => {},
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(liveState("cedar").items).toEqual([
    { id: "exec-1", kind: "output", text: "a\nb\n", tool },
  ]);
  stop();
});

test("the context's share is known only when the harness says both numbers", () => {
  expect(
    contextShare({
      context_tokens: 50_000,
      context_window: 200_000,
      total_tokens: null,
      cost_usd: null,
    }),
  ).toBe(0.25);
  // Without both numbers, or past the window, the share says what it can.
  expect(contextShare(null)).toBeUndefined();
  expect(
    contextShare({
      context_tokens: 9,
      context_window: null,
      total_tokens: 9,
      cost_usd: 0,
    }),
  ).toBeUndefined();
  expect(
    contextShare({
      context_tokens: 300,
      context_window: 200,
      total_tokens: null,
      cost_usd: null,
    }),
  ).toBe(1.5);
  expect(
    contextShare({
      context_tokens: 0,
      context_window: 200,
      total_tokens: null,
      cost_usd: null,
    }),
  ).toBe(0);
  expect(contextPercent(0.99999)).toBe(99);
  expect(contextPercent(1)).toBe(100);
});

test("fresh usage survives an older live read and duplicate notices", async () => {
  const session = "context-change";
  const previous = {
    context_tokens: 42_000,
    context_window: 200_000,
    total_tokens: null,
    cost_usd: null,
  };
  const updated = { ...previous, context_window: 1_000_000 };
  const oldRead: LiveRead = { seq: 10, items: [], usage: previous };
  let reads = 0;
  let finish!: (state: LiveRead) => void;
  const stop = watchLive(
    session,
    () => {
      reads++;
      return reads === 1
        ? Promise.resolve(oldRead)
        : new Promise<LiveRead>((resolve) => (finish = resolve));
    },
    () => {},
  );
  try {
    await Promise.resolve();
    expect(contextShare(liveState(session).usage)).toBe(0.21);

    liveResync();
    liveNotice(notice(11, [{ type: "usage", ...updated }], session));
    finish(oldRead);
    await Promise.resolve();
    expect(liveState(session).usage).toEqual(updated);
    expect(contextShare(liveState(session).usage)).toBe(0.042);
    expect(liveState(session).seq).toBe(11);

    liveNotice(notice(10, [{ type: "usage", ...previous }], session));
    expect(liveState(session).usage).toEqual(updated);
    expect(liveState(session).seq).toBe(11);
    expect(reads).toBe(2);
  } finally {
    stop();
  }
});

test("what prints now goes in its tool's row, in a row of its own after the tools running it, or at the end", () => {
  const tool = (id: string, name: string): ToolBlock => ({
    key: `${id}.0`,
    time: null,
    kind: "tool",
    id,
    name,
    input: {},
  });
  const script = tool("call-1", "exec");
  const read = tool("call-2", "read");
  const items: LiveItem[] = [
    { id: "call-1", kind: "output", text: "a", within: "call-1" },
    {
      id: "exec-1",
      kind: "output",
      text: "b",
      within: "call-1",
      tool: { name: "exec_command", input: { cmd: "ls" } },
    },
    { id: "call-2", kind: "output", text: "c", within: "call-2" },
    { id: "call-3", kind: "output", text: "d", within: "call-3" },
    { id: "exec-2", kind: "output", text: "e" },
  ];
  // A read drawn in a group has no row of its own to hold what it prints.
  const { own, rows } = liveInTools([script, read], items, new Set(["call-2"]));
  expect([...own.keys()]).toEqual(["call-1"]);
  expect(rows.map(({ item, tool }) => [item.id, tool.name])).toEqual([
    ["exec-1", "exec_command"],
    ["call-2", "read"],
  ]);
  // A tool drawn on its own, as a subagent's, holds none either: those go at the end.
  const runs = [{ kind: "tools", tools: [script, read] }, { kind: "tool" }];
  expect(liveLeft(runs, items).map((item) => item.id)).toEqual([
    "call-3",
    "exec-2",
  ]);
});
