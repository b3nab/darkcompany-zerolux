import { expect, test } from "bun:test";
import { StreamHandoff } from "./stream-handoff";
import type { SessionEvent } from "./session-events";

const text = (at: number, text: string): SessionEvent => ({
  type: "text",
  at,
  time: null,
  text,
});
test("finished output survives clear, an empty HTTP snapshot and an unrelated record until its own row arrives", () => {
  const h = new StreamHandoff();
  const seen = [text(1, "old")];
  h.observe(seen, []);
  h.change({ type: "append", item: "m", kind: "text", text: "fixture" });
  h.change({ type: "done", item: "m" });
  h.change({ type: "clear" });
  h.snapshot([]);
  const unrelated = [...seen, text(20, "different")];
  const before = h.project(unrelated);
  expect(before.rows.map((i) => i.id)).toEqual(["m"]);
  h.observe(unrelated, before.accepted);
  const page = [...unrelated, text(32, "fixture")];
  const next = h.project(page);
  expect(next.rows).toHaveLength(0);
  expect(next.accepted).toHaveLength(1);
  h.observe(page, next.accepted);
  expect(h.project(page).rows).toHaveLength(0);
});
test("a late tool delta cannot sit beneath the next turn once its result is in history", () => {
  const h = new StreamHandoff();
  const result: SessionEvent = {
    type: "tool_result",
    id: "tool-A",
    output: {},
    error: false,
    at: 20,
    time: null,
  };
  const page = [result, text(25, "later")];
  h.observe(page, []);
  h.change({ type: "append", item: "tool-A", kind: "output", text: "chunk" });
  expect(h.project(page).rows).toHaveLength(0);
});

const called = (at: number, id: string): SessionEvent => ({
  type: "tool_call",
  id,
  name: "tool",
  input: {},
  at,
  time: null,
});
const result = (at: number, id: string): SessionEvent => ({
  type: "tool_result",
  id,
  output: "fixture",
  error: false,
  at,
  time: null,
});
const output = (h: StreamHandoff, item: string) =>
  h.change({ type: "set", item, kind: "output", text: "chunk" });
const shown = (h: StreamHandoff, page: SessionEvent[]) => {
  const projection = h.project(page);
  h.observe(page, projection.accepted);
  return projection.rows.map((row) => row.id);
};

test("a tool's output so far stays through the end of its tool until its result is recorded", () => {
  const h = new StreamHandoff();
  const id = crypto.randomUUID();
  output(h, id);
  h.change({ type: "done", item: id });
  // Ended, its result not read yet: nothing else shows what it printed.
  expect(shown(h, [called(10, id)])).toEqual([id]);
  expect(shown(h, [called(10, id), result(21, id)])).toEqual([]);
  // What a reconnection replays of it is not shown again, wherever the record is read.
  h.snapshot([{ kind: "output", id, text: "chunk", done: true }]);
  expect(shown(h, [])).toEqual([]);
});

test("no output so far outlives its turn, or what the kernel still holds of it", () => {
  // A call the record never names, as one tool makes of another, has no result to wait for.
  for (const end of ["clear", "snapshot"] as const) {
    const h = new StreamHandoff();
    const [parent, words] = [crypto.randomUUID(), crypto.randomUUID()];
    output(h, `${parent}/1`);
    h.change({ type: "set", item: words, kind: "text", text: "answer" });
    expect(shown(h, []).sort()).toEqual([`${parent}/1`, words].sort());
    if (end === "clear") h.change({ type: "clear" });
    else h.snapshot([]);
    // The agent's own words still wait for their record; a tool's progress does not.
    expect(shown(h, [])).toEqual([words]);
  }
});

test("the calls a tool makes of other tools show while they run and go with the tool that made them", () => {
  const h = new StreamHandoff();
  const parent = crypto.randomUUID();
  const page = [called(10, parent)];
  for (const nested of [`${parent}/1`, `${parent}/2`, `${parent}/2/1`])
    output(h, nested);
  expect(shown(h, page)).toHaveLength(3);
  // One of them ended: it has no record of its own, so it does not wait for one.
  h.change({ type: "done", item: `${parent}/1` });
  expect(shown(h, page)).toEqual([`${parent}/2`, `${parent}/2/1`]);
  // The tool that made them is recorded: whatever they were printing goes with it, the
  // other tool running beside it stays.
  const other = crypto.randomUUID();
  output(h, other);
  const recorded = [...page, called(11, other), result(30, parent)];
  expect(shown(h, recorded)).toEqual([other]);
  // A late line from one of them is not shown under what follows.
  output(h, `${parent}/3`);
  h.change({
    type: "append",
    item: `${parent}/2`,
    kind: "output",
    text: "late",
  });
  expect(shown(h, recorded)).toEqual([other]);
  // An id that only begins like the tool's is another tool.
  output(h, `${parent}x/1`);
  expect(shown(h, recorded)).toEqual([other, `${parent}x/1`]);
});

test("an earlier identical reply cannot take a new stream and a recorded tool result must match the call", () => {
  const h = new StreamHandoff();
  const older = [text(10, "same")];
  h.observe(older, []);
  for (const id of ["x", "y"])
    h.change({ type: "set", item: id, kind: "text", text: "same" });
  h.change({ type: "set", item: "cmd", kind: "output", text: "out" });
  const p = h.project([
    ...older,
    text(20, "same"),
    {
      type: "tool_result",
      id: "other",
      output: "out",
      error: false,
      at: 25,
      time: null,
    },
  ]);
  expect(p.rows.map((i) => i.id)).toEqual(["y", "cmd"]);
});

// A Codex script (`exec`, its code mode) runs commands of its own: each streams under an id
// Codex gives it, `exec-<uuid>`, that its rollout never holds as a call; paginated rollouts
// record the command once it ends.
const script: SessionEvent = {
  type: "tool_call",
  id: "call_fixture_1",
  name: "exec",
  input:
    'const first = await tools.exec_command({ cmd: "for i in 1 2 3; do echo first-$i; done" });',
  at: 100,
  time: null,
};
const command = (n: number) => ({
  id: `exec-${n}7fe9c38-2efc-4ed8-945e-71c953cd293${n}`,
  tool: {
    name: "exec_command",
    input: { cmd: `for i in 1 2 3; do echo step${n}-$i; done`, workdir: "/w" },
  },
});
const runs = (h: StreamHandoff, n: number) => {
  const { id, tool } = command(n);
  h.change({ type: "append", item: id, kind: "output", text: "a\n", tool });
  h.change({ type: "append", item: id, kind: "output", text: "b\n" });
  return id;
};
const projected = (h: StreamHandoff, page: SessionEvent[]) => {
  const projection = h.project(page);
  h.observe(page, projection.accepted);
  return projection.rows;
};

test("a script's commands show in its block while each runs, and a long one never piles them up", () => {
  const h = new StreamHandoff();
  const page = [script];
  for (let n = 1; n <= 6; n++) {
    const id = runs(h, n);
    // Only the one running: none of those that ended stays beside it.
    expect(projected(h, page).map((row) => row.id)).toEqual([id]);
    // With the command it runs, in the block of the script running it.
    expect(projected(h, page)).toEqual([
      {
        id,
        kind: "output",
        text: "a\nb\n",
        tool: command(n).tool,
        within: script.id,
      },
    ]);
    h.change({ type: "done", item: id });
    expect(projected(h, page)).toEqual([]);
  }
  // The script's own result ends whatever it still had running.
  const last = runs(h, 7);
  expect(projected(h, page).map((row) => row.id)).toEqual([last]);
  expect(projected(h, [...page, result(400, script.id)])).toEqual([]);
  h.change({ type: "append", item: last, kind: "output", text: "late\n" });
  expect(projected(h, [...page, result(400, script.id)])).toEqual([]);
});

test("a script's command its record holds once it ends gives way to it", () => {
  const h = new StreamHandoff();
  const id = runs(h, 1);
  expect(projected(h, [script]).map((row) => row.within)).toEqual([script.id]);
  // Recorded before its end reaches this view: the record's block is the one left.
  const recorded = [script, called(200, id), result(200, id)];
  expect(projected(h, recorded)).toEqual([]);
});

test("a tool's output the record does not hold yet is drawn as its tool, then in its block", () => {
  const h = new StreamHandoff();
  const id = runs(h, 1);
  // The record shown has not caught up: the output stands as its own tool, named.
  expect(projected(h, [])).toEqual([
    { id, kind: "output", text: "a\nb\n", tool: command(1).tool },
  ]);
  // Ended before the record shows what ran it: it waits for that, not for a turn's end.
  h.change({ type: "done", item: id });
  expect(projected(h, []).map((row) => row.id)).toEqual([id]);
  expect(projected(h, [script])).toEqual([]);
  // A tool the record calls by its own id holds its own output.
  const own = crypto.randomUUID();
  h.change({ type: "append", item: own, kind: "output", text: "x" });
  expect(projected(h, [script, called(300, own)]).map((r) => r.within)).toEqual(
    [own],
  );
});

test("a command its person ran is one row: as it runs, then as the record names it, each time it is run", () => {
  const h = new StreamHandoff();
  const tool = { name: "Bash", input: { command: "bun  test" } };
  const ran = (id: string, at: number): SessionEvent[] => [
    { type: "tool_call", id, name: "Bash", input: tool.input, at, time: null },
    { type: "tool_result", id, output: "ok", error: false, at, time: null },
  ];
  const run = (item: string) =>
    h.change({ type: "append", item, kind: "output", text: "ok", tool });
  // Run once before this view opened.
  let page: SessionEvent[] = [text(1, "old"), ...ran("own:a1", 10)];
  h.observe(page, []);
  run("own:one");
  expect(h.project(page).rows.map((row) => row.id)).toEqual(["own:one"]);
  h.change({ type: "done", item: "own:one" });
  // Ended, it stays until the record has it.
  expect(h.project(page).rows).toHaveLength(1);
  page = [...page, ...ran("own:a2", 20)];
  expect(h.project(page).rows).toHaveLength(0);
  h.observe(page, []);
  run("own:two");
  h.change({ type: "done", item: "own:two" });
  expect(h.project(page).rows.map((row) => row.id)).toEqual(["own:two"]);
});
