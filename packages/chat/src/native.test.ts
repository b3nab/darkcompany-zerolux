import { expect, test } from "bun:test";
import type { DiscoveredSession } from "./chat";
import { byActivity } from "./native";

const native = (
  id: string,
  last_activity_at: number | null,
): DiscoveredSession => ({
  id,
  harness: "claude-code",
  title: id,
  workspace: "/projects/aspen",
  last_activity_at,
  native_session_id: id,
  availability: "attachable",
  can_create_context: true,
  reason: null,
});

test("a project's native sessions come the latest active first, those without activity last", () => {
  expect(
    byActivity([native("a", 10), native("b", null), native("c", 30)]).map(
      (s) => s.id,
    ),
  ).toEqual(["c", "a", "b"]);
});
