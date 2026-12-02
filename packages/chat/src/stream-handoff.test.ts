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

test("finished tool output leaves the live footer even when its native record is off the page", () => {
  for (const end of ["done", "clear", "snapshot"] as const) {
    const h = new StreamHandoff();
    h.change({ type: "set", item: "tool-A", kind: "output", text: "chunk" });
    expect(h.project([]).rows).toHaveLength(1);
    if (end === "snapshot") h.snapshot([]);
    else if (end === "clear") h.change({ type: "clear" });
    else h.change({ type: "done", item: "tool-A" });
    // Ending transmission isn't a durable result. Preserve the partial until we see it.
    expect(h.project([]).rows).toHaveLength(1);
    const page: SessionEvent[] = [
      {
        type: "tool_result",
        id: "tool-A",
        output: "fixture",
        error: false,
        at: 21,
        time: null,
      },
    ];
    const projection = h.project(page);
    expect(projection.rows).toHaveLength(0);
    h.observe(page, projection.accepted);
    h.snapshot([{ kind: "output", id: "tool-A", text: "chunk", done: true }]);
    expect(h.project([]).rows).toHaveLength(0);
  }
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
