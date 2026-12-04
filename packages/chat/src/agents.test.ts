import { expect, test } from "bun:test";
import { agentRows } from "./agents";
import type { Approval, ChatSession } from "./chat";
import type { Actor } from "./client";

const actor = (id: string, patch: Partial<Actor> = {}): Actor => ({
  id,
  name: id,
  kind: "agent",
  owner_id: "owner",
  invited_by: null,
  harness: "pi",
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  created_at: 0,
  archived: false,
  ...patch,
});
const session = (id: string, patch: Partial<ChatSession>): ChatSession => ({
  id,
  owner_id: "owner",
  shared: null,
  created: true,
  actor_id: null,
  host_id: null,
  harness: "pi",
  native_session_id: id,
  title: id,
  workspace: "/w",
  status: "connected",
  attention_reason: null,
  activity: "idle",
  waiting: 0,
  created_at: 0,
  pinned_at: null,
  archived_at: null,
  budget_usd: null,
  parent_session_id: null,
  ...patch,
});
const request = (id: string, patch: Partial<Approval>): Approval => ({
  id,
  actor_id: null,
  session_id: "",
  conversation_id: null,
  delivery_id: null,
  kind: "question",
  summary: id,
  details: {},
  status: "pending",
  decision: null,
  scope: null,
  reason: null,
  answer: null,
  native_request_id: id,
  created_at: 0,
  ...patch,
});

test("agents are listed by what they need of you, their work, and their last work", () => {
  const actors = [
    actor("aspen"),
    actor("birch"),
    actor("cedar"),
    actor("maple"),
    actor("olive"),
    actor("retired", { archived: true }),
    actor("owner", { kind: "human", owner_id: null, harness: null }),
  ];
  const sessions = [
    session("aspen-1", { actor_id: "aspen", activity: "working" }),
    session("aspen-2", { actor_id: "aspen", activity: "working" }),
    session("birch-1", { actor_id: "birch", activity: "working" }),
    session("birch-2", { actor_id: "birch", activity: "working" }),
    session("cedar-old", {
      actor_id: "cedar",
      status: "stopped",
      output_at: 10,
    }),
    session("cedar-new", {
      actor_id: "cedar",
      status: "stopped",
      output_at: 30,
    }),
    session("maple-1", { actor_id: "maple", output_at: 50 }),
    session("own", { activity: "working" }),
    session("theirs", {
      actor_id: "olive",
      owner_id: "someone",
      activity: "working",
    }),
  ];
  const approvals = [
    request("later", {
      actor_id: "birch",
      session_id: "birch-2",
      created_at: 9,
    }),
    request("first", {
      actor_id: "birch",
      session_id: "birch-1",
      created_at: 4,
    }),
    request("mine", { session_id: "own", created_at: 6 }),
    // Another person's session asks them, not you.
    request("not-yours", { actor_id: "olive", session_id: "theirs" }),
  ];
  const rows = agentRows(
    { approvals, sessions, conversations: [] },
    actors,
    "owner",
  );
  const names = (group: { actor: Actor }[]) => group.map((r) => r.actor.name);

  // What waits for you comes first, each agent with its requests oldest first.
  expect(names(rows.needs)).toEqual(["birch"]);
  expect(rows.needs[0]!.needs.map((need) => need.approvalId)).toEqual([
    "first",
    "later",
  ]);
  expect(rows.needs[0]!.opens).toBe("birch-1");
  expect(rows.needs[0]!.line).toBe("first");

  // Then those at work, opening a session at work; the others' agents among them.
  expect(names(rows.working)).toEqual(["aspen", "olive"]);
  expect(rows.working[0]!.sessions.map((s) => s.id)).toEqual([
    "aspen-1",
    "aspen-2",
  ]);
  expect(rows.working[0]!.opens).toBe("aspen-1");

  // Then the rest, the latest to work first, opening its last session; none archived, no person.
  expect(names(rows.idle)).toEqual(["maple", "cedar"]);
  expect(rows.idle[1]!.opens).toBe("cedar-new");

  // A request of a session that works for no agent still waits for you.
  expect(rows.others.map((need) => need.approvalId)).toEqual(["mine"]);
});

test("an agent that never worked has nothing to open but its own page", () => {
  const rows = agentRows(
    { approvals: [], sessions: [], conversations: [] },
    [actor("aspen")],
    "owner",
  );
  expect(rows.idle).toHaveLength(1);
  expect(rows.idle[0]!.opens).toBeUndefined();
  expect(rows.idle[0]!.line).toBe("");
});
