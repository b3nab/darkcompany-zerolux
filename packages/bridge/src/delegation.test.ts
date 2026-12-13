import { expect, test } from "bun:test";
import {
  readSession,
  sendSession,
  startSession,
  stopSession,
} from "./delegation.ts";

function kernel() {
  const calls: { path: string; body?: unknown }[] = [];
  const call = async <T>(path: string, body?: unknown): Promise<T> => {
    calls.push({ path, body });
    if (path === "/sessions")
      return { session: { id: "child", title: "Codex" } } as T;
    if (path === "/sessions/child")
      return {
        session: {
          id: "child",
          title: "Codex",
          harness: "codex",
          status: "connected",
          activity: "idle",
          last_turn: "completed",
          summary: "Tests pass",
        },
      } as T;
    if (path.startsWith("/sessions/child/events"))
      return {
        events: [
          { type: "input", text: "earlier" },
          { type: "text", text: "old answer" },
          { type: "input", text: "run the tests" },
          { type: "tool_call", name: "shell" },
          { type: "text", text: "All 12 pass." },
          { type: "text", text: "Nothing else to do." },
        ],
      } as T;
    return {} as T;
  };
  return { calls, call };
}

test("a delegated session starts with its work, answers, takes more words and stops", async () => {
  const k = kernel();
  const started = await startSession(k.call, {
    harness: "codex",
    workspace: "/work",
    prompt: "run the tests",
    model: "fixture-model",
  });
  expect(started.id).toBe("child");
  expect(k.calls.slice(0, 2)).toEqual([
    {
      path: "/sessions",
      // Delegated work does not wait for approvals: the harness's own auto mode.
      body: {
        harness: "codex",
        workspace: "/work",
        approval_policy: "never",
        model: "fixture-model",
      },
    },
    { path: "/sessions/child/input", body: { text: "run the tests" } },
  ]);
  expect(await readSession(k.call, "child")).toEqual({
    id: "child",
    title: "Codex",
    harness: "codex",
    status: "connected",
    working: false,
    last_turn: "completed",
    answer: "All 12 pass.\n\nNothing else to do.",
  });
  await sendSession(k.call, "child", "also lint", "queue");
  await stopSession(k.call, "child");
  expect(k.calls.slice(-2)).toEqual([
    {
      path: "/sessions/child/input",
      body: { text: "also lint", mode: "queue" },
    },
    { path: "/sessions/child/stop", body: {} },
  ]);
});

test("what a delegated session wrote with its harness's own tool for the person is part of what it answered", async () => {
  const events = [
    { type: "input", text: "run the tests" },
    {
      type: "tool_call",
      id: "m1",
      name: "send_message_to_user_async",
      input: { message: "Tests are red on main." },
    },
    { type: "tool_result", id: "m1", output: '{"accepted":true}' },
    { type: "tool_call", id: "t1", name: "shell", input: { command: "ls" } },
    { type: "text", text: "Fixed." },
    {
      type: "tool_call",
      id: "m2",
      name: "PushNotification",
      input: { message: "Done, have a look." },
    },
    { type: "tool_call", id: "m3", name: "PushNotification", input: {} },
  ];
  const call = async <T>(path: string): Promise<T> =>
    (path.includes("/events")
      ? { events }
      : {
          session: {
            id: "child",
            title: "Codex",
            harness: "codex",
            status: "connected",
          },
        }) as T;
  expect((await readSession(call, "child")).answer).toBe(
    "Tests are red on main.\n\nFixed.\n\nDone, have a look.",
  );
});
