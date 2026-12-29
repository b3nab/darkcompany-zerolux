import { expect, test } from "bun:test";
import type { Approval, ChatSession } from "./chat";
import { permissionShown, requestLine, requestsFor } from "./requests";

const asking = (details: Record<string, unknown>): Approval => ({
  id: "a1",
  actor_id: "aspen",
  session_id: "s1",
  conversation_id: null,
  delivery_id: null,
  kind: "permission",
  summary: "An agent asks",
  details,
  status: "pending",
  decision: null,
  scope: null,
  reason: null,
  answer: null,
  native_request_id: "n1",
  created_at: 0,
});

test("each owner can decide pending requests from their own sessions", () => {
  const mine = asking({});
  const theirs = { ...mine, id: "a2", session_id: "s2" };
  const chat = {
    approvals: [
      mine,
      { ...mine, id: "answered", status: "delivered" as const },
      theirs,
    ],
    sessions: [
      { id: "s1", owner_id: "owner" },
      { id: "s2", owner_id: "birch" },
    ] as ChatSession[],
  };
  expect(requestsFor(chat, "owner")).toEqual([mine]);
  expect(requestsFor(chat, "birch")).toEqual([theirs]);
  expect(requestsFor(chat, undefined)).toEqual([]);
});

test("a permission reads as what it would do, for each harness", () => {
  expect(
    permissionShown(asking({ tool: "Bash", input: { command: "bun test" } })),
  ).toMatchObject({ command: "bun test", text: undefined });
  // A plan Claude Code proposes is read as the plan, not as the tool's arguments.
  expect(
    permissionShown(
      asking({ tool: "ExitPlanMode", input: { plan: "1. Read\n2. Fix" } }),
    ),
  ).toMatchObject({ text: "1. Read\n2. Fix" });
  expect(
    permissionShown(
      asking({
        tool: "Edit",
        input: { file_path: "src/a.ts", old_string: "a", new_string: "b\nc" },
      }),
    ),
  ).toMatchObject({
    files: [{ path: "src/a.ts", added: 2, removed: 1 }],
  });
  expect(
    permissionShown(
      asking({
        method: "item/commandExecution/requestApproval",
        params: { reason: "Needs the network" },
        item: { command: "bun install", cwd: "/work" },
      }),
    ),
  ).toMatchObject({
    command: "bun install",
    cwd: "/work",
    text: "Needs the network",
  });
  expect(
    permissionShown(
      asking({
        method: "item/fileChange/requestApproval",
        params: {},
        item: {
          changes: [
            { path: "a.md", diff: "--- a\n+++ b\n+one\n+two\n-three" },
            { path: "b.md", diff: "+x" },
          ],
        },
      }),
    ).files,
  ).toEqual([
    { path: "a.md", added: 2, removed: 1 },
    { path: "b.md", added: 1, removed: 0 },
  ]);
  expect(
    permissionShown(
      asking({ method: "confirm", title: "Deploy", message: "Now?" }),
    ),
  ).toMatchObject({ text: "Deploy\n\nNow?" });
  expect(permissionShown(asking({ other: true })).text).toBe("An agent asks");
});

test("a request in one line names what a permission would do, not its tool", () => {
  const line = requestLine(
    asking({ tool: "Bash", input: { command: "bun test\nbun run build" } }),
  );
  expect(line).toContain("bun test");
  expect(line).not.toContain("bun run build");
  expect(line).not.toContain("An agent asks");
  // A question stays as it was asked.
  expect(requestLine({ ...asking({}), kind: "question" })).toBe(
    "An agent asks",
  );
});
