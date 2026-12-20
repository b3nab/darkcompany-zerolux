import { expect, test } from "bun:test";
import { folderName } from "./chat";
import type { Approval, ChatSession, DiscoveredSession } from "./chat";
import {
  consoleRows,
  dayGroup,
  foldStarted,
  rowLine,
  startedAbove,
} from "./console-rows";
import type { ConsoleRow, RowState } from "./console-rows";
import { sessionStateLabels } from "./presence";
import { requestLine } from "./requests";

// A fixed afternoon: Tuesday 3 November 2026, 15:00 local time.
const now = new Date(2026, 10, 3, 15, 0).getTime();
const at = (days: number, hour = 10) =>
  new Date(2026, 10, 3 - days, hour, 0).getTime();

const session = (id: string, more: Partial<ChatSession> = {}): ChatSession => ({
  id,
  owner_id: "owner",
  shared: null,
  created: false,
  actor_id: null,
  host_id: null,
  harness: "pi",
  native_session_id: `native-${id}`,
  title: id,
  workspace: "/home/owner/work",
  status: "connected",
  attention_reason: null,
  activity: null,
  waiting: 0,
  created_at: at(30),
  pinned_at: null,
  archived_at: null,
  budget_usd: null,
  parent_session_id: null,
  ...more,
});
const native = (id: string, last: number | null): DiscoveredSession => ({
  id,
  harness: "claude-code",
  title: id,
  workspace: "/home/owner/work",
  last_activity_at: last,
  native_session_id: id,
  availability: "attention",
  can_create_context: false,
  reason: null,
});
const asking: Approval = {
  id: "a1",
  session_id: "asks",
  status: "pending",
  kind: "permission",
} as Approval;

test("the Live view groups open requests with running work and dates other sessions by their last activity", () => {
  const rows = consoleRows({
    live: true,
    now,
    approvals: [asking],
    sessions: [
      session("older", { output_at: at(20) }),
      session("today-early", { output_at: at(0, 9) }),
      session("pinned-old", { output_at: at(40), pinned_at: 1 }),
      session("works", { activity: "working", output_at: at(3) }),
      session("asks", { output_at: at(10) }),
      session("failed", { status: "attention", output_at: at(2) }),
      session("today-late", { output_at: at(0, 14) }),
      session("yesterday", { output_at: at(1) }),
      session("this-week", { output_at: at(4) }),
    ],
  });
  expect(rows.map((r) => [r.key, r.group])).toEqual([
    ["pinned-old", "pinned"],
    ["works", "running"],
    ["asks", "running"],
    ["today-late", "today"],
    ["today-early", "today"],
    ["yesterday", "yesterday"],
    ["failed", "week"],
    ["this-week", "week"],
    ["older", "older"],
  ]);
  expect(rows.find((r) => r.key === "asks")?.state).toBe("asks");
  expect(rows.find((r) => r.key === "failed")?.state).toBe("failed");
});

test("a session with no output yet is dated by when it began, and a tie goes to the latest begun", () => {
  const rows = consoleRows({
    live: true,
    now,
    approvals: [],
    sessions: [
      session("never-wrote", { created_at: at(0, 12) }),
      session("tie-first", { output_at: at(2), created_at: at(9) }),
      session("tie-second", { output_at: at(2), created_at: at(5) }),
    ],
  });
  expect(rows.map((r) => [r.key, r.group, r.at])).toEqual([
    ["never-wrote", "today", at(0, 12)],
    ["tie-second", "week", at(2)],
    ["tie-first", "week", at(2)],
  ]);
});

test("the project's own sessions join the days by their own last activity, one without any last", () => {
  const rows = consoleRows({
    live: true,
    now,
    approvals: [],
    sessions: [session("ours", { output_at: at(1) })],
    natives: [native("theirs", at(0, 8)), native("unknown", null)],
  });
  expect(rows.map((r) => [r.kind, r.group])).toEqual([
    ["native", "today"],
    ["session", "yesterday"],
    ["native", "older"],
  ]);
});

test("a delegate stays right under its coordinator, in its coordinator's group", () => {
  const rows = consoleRows({
    live: true,
    now,
    approvals: [],
    sessions: [
      session("child", { output_at: at(0, 14), parent_session_id: "lead" }),
      session("lead", { output_at: at(5) }),
      session("other", { output_at: at(1) }),
    ],
  });
  expect(rows.map((r) => [r.key, r.group, r.depth])).toEqual([
    ["other", "yesterday", 0],
    ["lead", "week", 0],
    ["child", "week", 1],
  ]);
});

test("the other lists are by last activity alone, delegates under their coordinator", () => {
  const rows = consoleRows({
    now,
    approvals: [],
    sessions: [
      session("b", { output_at: at(3) }),
      session("a", { output_at: at(1), pinned_at: 1 }),
      session("c", { output_at: at(0), parent_session_id: "b" }),
    ],
  });
  expect(rows.map((r) => [r.key, r.group, r.depth])).toEqual([
    ["a", undefined, 0],
    ["b", undefined, 0],
    ["c", undefined, 1],
  ]);
});

test("days are calendar days: late last night is yesterday, a week back is older", () => {
  const justAfterMidnight = new Date(2026, 10, 3, 0, 20).getTime();
  expect(
    dayGroup(new Date(2026, 10, 2, 23, 50).getTime(), justAfterMidnight),
  ).toBe("yesterday");
  expect(dayGroup(at(0, 0), now)).toBe("today");
  expect(dayGroup(at(6), now)).toBe("week");
  expect(dayGroup(at(7), now)).toBe("older");
  expect(dayGroup(undefined, now)).toBe("older");
});

test("the sessions a row started fold under it, saying how many and the most pressing state; the one shown and a search open them", () => {
  // A started A1 and A2, A1 started A1a; B started nothing.
  const at = (key: string, depth: number, state: RowState = "idle") =>
    ({ key, depth, state, kind: "native", at: 1 }) as unknown as ConsoleRow;
  const rows = [
    at("A", 0),
    at("A1", 1, "running"),
    at("A1a", 2, "asks"),
    at("A2", 1),
    at("B", 0),
  ];
  const keys = (shown: { key: string }[]) => shown.map((row) => row.key);
  const folded = foldStarted(rows, new Set());
  expect(keys(folded)).toEqual(["A", "B"]);
  expect(folded[0]!.started).toEqual({ count: 3, state: "asks", open: false });
  expect(folded[1]!.started).toBeUndefined();
  const one = foldStarted(rows, new Set(["A"]));
  expect(keys(one)).toEqual(["A", "A1", "A2", "B"]);
  expect(one[1]!.started).toEqual({ count: 1, state: "asks", open: false });
  // To see the session on the screen, every row above it opens.
  expect(startedAbove(rows, "A1a")).toEqual(["A", "A1"]);
  expect(startedAbove(rows, "B")).toEqual([]);
  expect(keys(foldStarted(rows, new Set(startedAbove(rows, "A1a"))))).toEqual(
    keys(rows),
  );
  expect(keys(foldStarted(rows, new Set(), true))).toEqual(keys(rows));
  expect(foldStarted(rows, new Set(), true)[0]!.started!.open).toBe(true);
});

test("a Console row says its request, why it failed, its latest line, its work or its folder, never how its process runs", () => {
  const folder = folderName(session("q").workspace);
  for (const quiet of [
    session("q", { status: "stopped" }),
    session("q", { status: "connecting" }),
    session("q"),
    session("q", { activity: "idle" }),
  ])
    expect(rowLine(quiet, "idle")).toBe(folder);
  expect(rowLine(session("w", { activity: "working" }), "running")).toBe(
    sessionStateLabels.working,
  );
  const failed = session("f", {
    status: "attention",
    attention_reason: "Offline",
  });
  expect(rowLine(failed, "failed")).toBe("Offline");
  // A turn that ended on an error: what the error said, not the words before it.
  const ended = session("e", {
    last_turn: "error",
    last_failure: "Overloaded",
    summary: "Looking into it.",
  });
  expect(rowLine(ended, "failed")).toBe("Overloaded");
  // Nothing said why: its latest words, as for any other.
  expect(
    rowLine(
      session("n", { last_turn: "error", summary: "All green" }),
      "failed",
    ),
  ).toBe("All green");
  // An error of a turn before the one that went well says nothing of it.
  expect(
    rowLine(
      session("o", {
        last_turn: "completed",
        last_failure: "Overloaded",
        summary: "All green",
      }),
      "idle",
    ),
  ).toBe("All green");
  expect(rowLine(session("l", { summary: "All green" }), "idle")).toBe(
    "All green",
  );
});

test("a Console row's request says what it asks, in the request's own words everywhere", () => {
  // pi's confirmation, as the kernel stores it: its own summary says nothing of what it is.
  const confirm = {
    ...asking,
    summary: "pi asks for your confirmation",
    details: {
      method: "confirm",
      title: "Delete the build folder",
      message: "rm -rf ./build",
    },
  } as Approval;
  const line = rowLine(session("asks"), "asks", confirm);
  expect(line).toBe(requestLine(confirm));
  expect(line).toContain(confirm.details.title as string);
  expect(line).not.toContain(confirm.summary);
  // A question says what it asks.
  const question = {
    ...asking,
    kind: "question",
    summary: "Which branch should I deploy?",
  } as Approval;
  expect(rowLine(session("asks"), "asks", question)).toBe(question.summary);
});

test("a Console row's latest words come without their Markdown, from the line the kernel joined", () => {
  // The agent's latest text as the kernel lists it: its lines joined on one line, then cut.
  const summary =
    "Here is where the backlog stands. ## Open issues | # | Issue | Owner | |---|:---:|---| " +
    "| 12 | Flaky **cache** test | `birch` | - Pin the toolchain * Fix [the key](https://x.test) " +
    "```ts const a = 1; ``` --- ~~old~~ new…";
  const line = rowLine(session("s", { summary }), "idle");
  expect(line).not.toMatch(/[#|`*~]|\]\(|--/);
  // Its words stay, in their order.
  const words = [
    "Here is where the backlog stands.",
    "Open issues",
    "Flaky cache test",
    "birch",
    "Pin the toolchain",
    "Fix the key",
    "const a = 1;",
    "old",
    "new…",
  ];
  const at = words.map((said) => line.indexOf(said));
  expect(at.every((place) => place >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  // Code keeps its own marks.
  expect(
    rowLine(session("c", { summary: "Run `bun test | grep -v *.ts`" }), "idle"),
  ).toBe("Run bun test | grep -v *.ts");
});
