import { expect, test } from "bun:test";
import { blockRuns } from "@zerolux/chat";
import type { LiveItem, SessionBlock } from "@zerolux/chat";
import { withLive } from "./live-rows";

const tool = (at: number, id: string, name: string): SessionBlock => ({
  key: `${at}.0`,
  time: null,
  kind: "tool",
  id,
  name,
  input: {},
});
const text = (at: number): SessionBlock => ({
  key: `${at}.0`,
  time: null,
  kind: "text",
  text: "Checking",
});

test("what prints goes in the run of the tool it is within, the rest after the work", () => {
  // A Codex script running a command of its own, then words, then a tool printing its own.
  const runs = blockRuns([
    tool(1, "call-1", "exec"),
    text(2),
    tool(3, "call-2", "exec_command"),
    tool(4, "call-3", "exec_command"),
  ]);
  const nested: LiveItem = {
    id: "exec-1",
    kind: "output",
    text: "a",
    within: "call-1",
    tool: { name: "exec_command", input: { cmd: "make" } },
  };
  const own: LiveItem = {
    id: "call-3",
    kind: "output",
    text: "b",
    within: "call-3",
  };
  const unrecorded: LiveItem = { id: "exec-2", kind: "output", text: "c" };
  const words: LiveItem = { id: "m", kind: "text", text: "Done" };
  const shown = withLive(runs, [nested, own, unrecorded, words]);
  expect(
    shown.runs.map((run) => ("live" in run ? run.live : undefined)),
  ).toEqual([[nested], undefined, [own]]);
  // A row with nothing printing stays the same item: the list does not draw it again.
  expect(shown.runs[1]).toBe(runs[1]!);
  expect(shown.left).toEqual([unrecorded, words]);
});
