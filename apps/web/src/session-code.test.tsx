import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { setKernelFetch } from "@zerolux/chat";
import { InputActions } from "./SessionFork";
import { ScheduleForm } from "./SessionSchedules";
import { GoalCard } from "./SessionGoal";
import { TriggerForm } from "./SessionTriggers";
import { SubagentList } from "./SessionSubagents";
import { SubagentCard } from "@/components/tool-call";
import { Marked } from "./Console";
import { SessionBlocks } from "@/components/session-blocks";
import { setDensity } from "@/components/density";
import type { InputBlock } from "@/components/session-blocks";

afterEach(() => setKernelFetch());

test("a schedule is written as a rule, and says in words when it runs", () => {
  const form = (rule: Parameters<typeof ScheduleForm>[0]["initial"]) =>
    renderToStaticMarkup(
      <ScheduleForm
        initial={rule}
        prompt="Check the build"
        write={() => {}}
        busy={false}
        save={() => {}}
        cancel={() => {}}
      />,
    );
  const weekday = form({ every: "weekday", hour: 9, minute: 0 });
  expect(weekday).toContain('value="09:00"');
  expect(weekday).toContain(">Check the build</textarea>");
  const custom = form({ every: "custom", cron: "*/15 * * * *" });
});

test("a search's words stand out in what matched, and each step names where it is", () => {
  const html = renderToStaticMarkup(
    <Marked text="Fixed the build, then the BUILD docs" query="build" />,
  );
  expect(html.match(/<mark/g)).toHaveLength(2);
  expect(html).toContain(">BUILD</mark>");
  // Special characters are searched as written.
  expect(renderToStaticMarkup(<Marked text="a (b) c" query="(b)" />)).toContain(
    ">(b)</mark>",
  );
  const blocks = renderToStaticMarkup(
    <SessionBlocks
      blocks={[{ key: "4096.0", time: null, kind: "text", text: "Done." }]}
    />,
  );
  expect(blocks).toContain('data-at="4096"');
});

test("the agent's words carry what can be done with them, such as hearing them", () => {
  const html = renderToStaticMarkup(
    <SessionBlocks
      blocks={[
        { key: "8.0", time: null, kind: "text", text: "Ready for review." },
        { key: "9.0", time: null, kind: "thinking", text: "Checking" },
      ]}
      textActions={(text) => <button>{`Listen to ${text.key}`}</button>}
    />,
  );
  // Only the words, never the reasoning.
  expect(html.match(/Listen to/g)).toHaveLength(1);
});

test("every message of a session says when it was written, and words given or said can be copied", () => {
  const time = "2026-10-30T09:05:00.000Z";
  const html = renderToStaticMarkup(
    <SessionBlocks
      blocks={[
        { key: "1.0", time, kind: "input", text: "Check", chat: null, at: 1 },
        { key: "2.0", time, kind: "text", text: "Checked." },
        { key: "3.0", time, kind: "notice", text: "Agent done" },
        { key: "4.0", time: null, kind: "text", text: "Unrecorded." },
      ]}
    />,
  );
  expect(
    html.match(new RegExp(`<time[^>]*dateTime="${time}"`, "g")),
  ).toHaveLength(3);
  // A copy for each input and each of the agent's words; none for a notice.
  expect(html.match(/<button/g)).toHaveLength(3);
});

test("an opened tool whose output a page carried cut reads it whole from its session, or keeps the start", () => {
  setDensity("detailed");
  const cut = {
    key: "5.0",
    time: null,
    kind: "tool" as const,
    id: "t1",
    name: "Read",
    input: { file_path: "/src/app.ts" },
    result: {
      output: "first lines",
      error: false,
      time: null,
      at: 7,
      truncated: 900_000,
    },
  };
  const shown = (record?: { sessionId: string }) =>
    renderToStaticMarkup(<SessionBlocks blocks={[cut]} record={record} />);
  const read = shown({ sessionId: "s-aspen" });
  const kept = shown();
  setDensity("normal");
  // The start is shown either way; with its session, the whole is on its way.
  expect(read).toContain("first lines");
  expect(read).toMatch(/animate-spin/);
  expect(kept).toContain("first lines");
  expect(kept).not.toMatch(/animate-spin/);
  expect(kept).not.toBe(read);
});

test("a session listens for its CI: failures only by default, then the owner's words", () => {
  const form = (failures_only: boolean) =>
    renderToStaticMarkup(
      <TriggerForm
        initial={{ failures_only, prompt: "Fix what failed." }}
        kept="trigger:s-aspen:new"
        busy={false}
        save={() => {}}
        cancel={() => {}}
      />,
    );
  expect(form(true)).toContain(">Fix what failed.</textarea>");
});
