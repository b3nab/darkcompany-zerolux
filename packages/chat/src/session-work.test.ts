import { expect, test } from "bun:test";
import type { Approval } from "./chat";
import type { LiveItem } from "./live";
import { liveLeft } from "./live";
import { placeApprovals } from "./session-events";
import type { ApprovalItem, SessionBlock, ToolBlock } from "./session-events";
import {
  changedFiles,
  holdsPlace,
  liveInWork,
  sessionRows,
  workPhrase,
} from "./session-work";
import type { SessionRow, WorkRow } from "./session-work";

type Item = SessionBlock | ApprovalItem;
const time = (at: number) =>
  `2026-01-01T10:00:${String(at).padStart(2, "0")}.000Z`;
const block = <B extends object>(at: number, rest: B) => ({
  key: `${at}.0`,
  time: time(at),
  ...rest,
});
const input = (at: number): SessionBlock =>
  block(at, { kind: "input", text: "Go", chat: null, at });
const text = (at: number): SessionBlock =>
  block(at, { kind: "text", text: `Words ${at}` });
const thought = (at: number): SessionBlock =>
  block(at, { kind: "thinking", text: "Hm" });
const ended = (at: number, status = "completed"): SessionBlock =>
  block(at, { kind: "turn", status, since: time(0) });
const tool = (
  at: number,
  name = "Bash",
  given: object = { command: `step ${at}` },
  output: string | null = "ok",
): ToolBlock =>
  block(at, {
    kind: "tool",
    id: `t${at}`,
    name,
    input: given,
    ...(output === null
      ? {}
      : { result: { output, error: false, time: time(at) } }),
  });
const agent = (at: number, output: string | null) =>
  tool(at, "Task", { description: "Look", prompt: "Look" }, output);
const kinds = (rows: SessionRow<Item>[]) => rows.map((row) => row.kind);
const works = (rows: SessionRow<Item>[]) =>
  rows.filter((row): row is WorkRow<Item> => row.kind === "work");
const ids = (work: WorkRow<Item>) => work.tools.map((one) => one.id);

test("in compact density all that is done between two messages is one row, whatever comes among it", () => {
  const blocks = [
    input(0),
    thought(1),
    text(2),
    tool(3),
    thought(4),
    tool(5),
    thought(6),
    tool(7),
    text(8),
    thought(9),
    tool(10),
  ];
  const rows = sessionRows(blocks, "compact");
  expect(kinds(rows)).toEqual(["input", "text", "work", "text", "work"]);
  expect(works(rows).map(ids)).toEqual([["t3", "t5", "t7"], ["t10"]]);
  // What it opens on keeps the thoughts where they were.
  expect(works(rows)[0]!.steps.map((step) => step.kind)).toEqual([
    "tools",
    "thinking",
    "tools",
    "thinking",
    "tools",
  ]);
  // As more is done, it stays the same row.
  const more = sessionRows([...blocks, thought(11), tool(12)], "compact");
  expect(more.map((row) => row.key)).toEqual(rows.map((row) => row.key));
  // The other densities list each run of tools as it was.
  expect(kinds(sessionRows(blocks, "normal"))).toContain("tools");
  expect(works(sessionRows(blocks, "normal"))).toEqual([]);
});

test("a request that waits and a subagent at work stand on their own; answered and done, they are in the work", () => {
  const approval = (status: Approval["status"]) =>
    ({
      id: "a",
      status,
      created_at: Date.parse(time(3)),
    }) as unknown as Approval;
  const around = (status: Approval["status"], output: string | null) =>
    sessionRows<Item>(
      placeApprovals(
        [input(0), tool(2), tool(4), agent(5, output), tool(6)],
        [approval(status)],
      ),
      "compact",
      true,
    );
  const waits = around("pending", null);
  expect(kinds(waits)).toEqual(["input", "work", "approval", "work", "tool"]);
  expect(works(waits).map((work) => work.active)).toEqual([false, true]);
  // The tool that asks is said by its request alone, not as done or running.
  const asking = (before: SessionBlock[]) =>
    sessionRows<Item>(
      placeApprovals(
        [input(0), ...before, tool(2, "Bash", { command: "rm" }, null)],
        [approval("pending")],
      ),
      "compact",
      true,
    );
  expect(kinds(asking([]))).toEqual(["input", "approval"]);
  const [before] = works(asking([tool(1)]));
  expect(before!.active).toBe(false);
  expect(workPhrase(before!)).toMatchObject({
    subject: "step 1",
    running: false,
  });
  const over = around("delivered", "Found it");
  expect(kinds(over)).toEqual(["input", "work"]);
  expect(ids(works(over)[0]!)).toEqual(["t2", "t4", "t5", "t6"]);
});

test("a turn that ended is one row, then its last words and the files it changed, however it is read but detailed", () => {
  const edit = tool(4, "Edit", {
    file_path: "/work/a.ts",
    old_string: "one",
    new_string: "one\ntwo",
  });
  const blocks = [
    input(0),
    text(1),
    tool(2),
    text(3),
    edit,
    text(5),
    ended(6),
    input(7),
    text(8),
    ended(9),
  ];
  for (const density of ["compact", "normal"] as const) {
    const rows = sessionRows(blocks, density);
    expect(kinds(rows)).toEqual([
      "input",
      "work",
      "text",
      "changes",
      "input",
      // A plain answer says by itself that it ended.
      "text",
    ]);
    const [turn] = works(rows);
    expect(turn!.turn?.key).toBe("6.0");
    expect(ids(turn!)).toEqual(["t2", "t4"]);
    expect(turn!.steps.map((step) => step.kind)).toEqual(
      density === "compact"
        ? ["text", "work", "text", "work"]
        : ["text", "tools", "text", "tools"],
    );
  }
  expect(kinds(sessionRows(blocks, "detailed"))).not.toContain("work");
  expect(changedFiles([edit])).toEqual([
    { path: "/work/a.ts", added: 2, removed: 1 },
  ]);
});

test("a link to a place in work that is one row finds the row that has it", () => {
  const [turn] = works(
    sessionRows(
      [input(0), tool(1), text(2), tool(3), text(4), ended(5)],
      "compact",
    ),
  );
  expect([0, 1, 2, 3, 4].map((at) => holdsPlace(turn!, at))).toEqual([
    false,
    true,
    true,
    true,
    false,
  ]);
});

test("work that goes on is named by what is done now, then by the last thing done until the next", () => {
  const row = (blocks: SessionBlock[], working = true) =>
    works(sessionRows(blocks, "compact", working)).at(-1)!;
  const going = row([
    input(0),
    tool(1),
    tool(2, "Bash", { command: "b" }, null),
  ]);
  expect(workPhrase(going)).toMatchObject({
    subject: "b",
    running: true,
    failed: 0,
  });
  const between = row([input(0), tool(1), tool(2), thought(3)]);
  expect(workPhrase(between)).toMatchObject({
    subject: "step 2",
    running: true,
  });
  // A tool not recorded yet is the work's, not a line of its own.
  const live: LiveItem = {
    id: "x",
    kind: "output",
    text: "…",
    tool: { name: "Bash", input: { command: "unrecorded" } },
  };
  expect(liveInWork(between, [live])).toEqual([live]);
  expect(liveLeft([between], [live])).toEqual([]);
  expect(workPhrase(between, [live]).subject).toBe("unrecorded");
  // Over, it is all that was done, and how much of it failed.
  const failed = tool(3, "Bash", { command: "c" }, "Exit code 2\nno");
  const over = row([input(0), tool(1), tool(2), failed, text(4)], false);
  expect(over.active).toBe(false);
  expect(liveInWork(over, [live])).toEqual([]);
  expect(liveLeft([over], [live])).toEqual([live]);
  expect(workPhrase(over)).toMatchObject({ running: false, failed: 1 });
  expect(workPhrase(over).subject).toBeUndefined();
});
