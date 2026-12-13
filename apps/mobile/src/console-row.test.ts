import { expect, test } from "bun:test";
import { folderName, sessionStateLabels } from "@zerolux/chat";
import type { Approval, ChatSession } from "@zerolux/chat";
import { rowLine } from "./console-row";

const session = (more: Partial<ChatSession> = {}) =>
  ({
    id: "s1",
    status: "connected",
    activity: null,
    attention_reason: null,
    summary: null,
    workspace: "/home/owner/work",
    ...more,
  }) as ChatSession;

test("a Console row says its request, why it failed, its latest line, its work or its folder, never how its process runs", () => {
  const folder = folderName(session().workspace);
  for (const quiet of [
    session({ status: "stopped" }),
    session({ status: "connecting" }),
    session(),
    session({ activity: "idle" }),
  ])
    expect(rowLine(quiet, "idle")).toBe(folder);
  expect(rowLine(session({ activity: "working" }), "running")).toBe(
    sessionStateLabels.working,
  );
  const failed = session({ status: "attention", attention_reason: "Offline" });
  expect(rowLine(failed, "failed")).toBe("Offline");
  const latest = session({ status: "stopped", summary: "All green" });
  expect(rowLine(latest, "idle")).toBe("All green");
  const ask = { summary: "Run bun test" } as Approval;
  expect(rowLine(latest, "asks", ask)).toContain(ask.summary);
});
