import { expect, test } from "bun:test";
import type { Approval, ChatSession } from "./chat";
import type { Actor } from "./client";
import {
  earlierNoticeChoice,
  agentPresence,
  consoleSessions,
  delegatedBy,
  delegatedTo,
  nestDelegates,
  noticeText,
  sessionAttention,
  sessionAttentions,
  sessionMatches,
  sessionNotices,
} from "./presence";

const session = (
  id: string,
  status: ChatSession["status"],
  activity: ChatSession["activity"] = null,
): ChatSession => ({
  id,
  owner_id: "owner",
  shared: null,
  created: false,
  actor_id: "aspen",
  host_id: null,
  harness: "pi",
  native_session_id: `native-${id}`,
  title: id,
  workspace: "/home/owner/work",
  status,
  attention_reason: null,
  activity,
  waiting: 0,
  created_at: 1,
  pinned_at: null,
  archived_at: null,
  budget_usd: null,
  parent_session_id: null,
});

test("the console lists live sessions working first, and keeps the stopped ones apart", () => {
  const { live, stopped } = consoleSessions([
    session("starting", "connecting"),
    session("idle", "connected", "idle"),
    session("done", "stopped"),
    session("busy", "connected", "working"),
  ]);
  expect(live.map((s) => s.id)).toEqual(["busy", "idle", "starting"]);
  expect(stopped.map((s) => s.id)).toEqual(["done"]);
});

test("a session is found by each word typed: its title, agent, folder, harness or summary", () => {
  const release = {
    ...session("release", "connected"),
    title: "Release check",
    summary: "The tests pass on main",
  };
  const actors = [{ id: "aspen", name: "Aspen" }] as Actor[];
  expect(sessionMatches(release, actors, "")).toBe(true);
  expect(sessionMatches(release, actors, "aspen  RELEASE")).toBe(true);
  expect(sessionMatches(release, actors, "work pi")).toBe(true);
  expect(sessionMatches(release, actors, "tests main")).toBe(true);
  expect(sessionMatches(release, actors, "release birch")).toBe(false);
});

const request = (
  sessionId: string,
  kind: Approval["kind"],
  status: Approval["status"] = "pending",
): Approval => ({
  id: `${sessionId}-${kind}`,
  actor_id: "aspen",
  session_id: sessionId,
  conversation_id: null,
  delivery_id: null,
  kind,
  summary: "Run bun test",
  details: {},
  status,
  decision: null,
  scope: null,
  reason: null,
  answer: null,
  native_request_id: "n1",
  created_at: 1,
});

test("a session's state for you: what it asks first, then work, failure, news, quiet", () => {
  const idle = { ...session("a", "connected", "idle"), output_at: 100 };
  expect(sessionAttention(idle, [request("a", "permission")])).toBe("approval");
  expect(sessionAttention(idle, [request("a", "question")])).toBe("input");
  // An answered request asks nothing.
  expect(
    sessionAttention({ ...idle, seen_at: 200 }, [
      request("a", "permission", "resolved"),
    ]),
  ).toBe("idle");
  expect(sessionAttention(session("a", "connected", "working"), [])).toBe(
    "working",
  );
  expect(
    sessionAttention({ ...idle, last_turn: "error", seen_at: 200 }, []),
  ).toBe("failed");
  expect(sessionAttention({ ...idle, seen_at: 50 }, [])).toBe("unseen");
  expect(sessionAttention({ ...idle, seen_at: 150 }, [])).toBe("idle");
  // Archived ones leave the Console's lists.
  const lists = consoleSessions([
    session("on", "connected"),
    { ...session("away", "connected"), archived_at: 9 },
  ]);
  expect(lists.live.map((s) => s.id)).toEqual(["on"]);
  expect(lists.archived.map((s) => s.id)).toEqual(["away"]);
});

test("a session reports new requests, failures and finishes once, after its first observation", () => {
  const working = session("aspen", "connected", "working");
  const idle = {
    ...session("aspen", "connected", "idle"),
    summary: "Fixed the build",
  };
  const asks = [request("aspen", "permission")];
  const look = (sessions: ChatSession[], approvals: Approval[] = []) =>
    sessionAttentions(sessions, approvals);
  expect(sessionNotices({}, look([working]))).toEqual([]);
  expect(sessionNotices(look([working]), look([working]))).toEqual([]);
  expect(sessionNotices(look([working]), look([working], asks))).toEqual([
    { id: "aspen", notice: "approval" },
  ]);
  // Answered, it works on: nothing to say until it ends.
  expect(sessionNotices(look([working], asks), look([working]))).toEqual([]);
  expect(sessionNotices(look([working]), look([idle]))).toEqual([
    { id: "aspen", notice: "finished" },
  ]);
  expect(
    sessionNotices(look([idle]), look([{ ...idle, last_turn: "error" }])),
  ).toEqual([{ id: "aspen", notice: "failed" }]);
  // A stopped session is no longer followed.
  expect(
    sessionNotices(look([working]), look([session("aspen", "stopped")])),
  ).toEqual([]);
  expect(noticeText("finished", idle, [], "aspen").body).toBe(
    "Fixed the build",
  );
});

test("a session knows the session that delegated work to it, and the ones it delegated to", () => {
  const lead = session("lead", "connected");
  const first = { ...session("first", "connected"), parent_session_id: "lead" };
  const second = {
    ...session("second", "stopped"),
    parent_session_id: "lead",
    created_at: 2,
  };
  const all = [lead, first, second, session("apart", "connected")];
  expect(delegatedBy(first, all)).toBe(lead);
  expect(delegatedBy(lead, all)).toBeUndefined();
  // The latest first.
  expect(delegatedTo("lead", all).map((s) => s.id)).toEqual([
    "second",
    "first",
  ]);
  expect(delegatedTo("apart", all)).toEqual([]);
});

test("a delegated session comes right after its coordinator, deeper, however deep; the others keep their order", () => {
  const row = (id: string, parent: string | null = null) => ({
    session: { ...session(id, "connected"), parent_session_id: parent },
  });
  const nested = nestDelegates([
    row("child-of-b", "b"),
    row("a"),
    row("grandchild", "child-of-b"),
    row("b"),
    row("orphan", "elsewhere"),
    row("second-of-b", "b"),
  ]);
  expect(nested.map((r) => [r.session.id, r.depth])).toEqual([
    ["a", 0],
    ["b", 0],
    ["child-of-b", 1],
    ["grandchild", 2],
    ["second-of-b", 1],
    ["orphan", 0],
  ]);
  // Sessions that started each other in a ring are still listed, once.
  const ring = nestDelegates([row("x", "y"), row("y", "x")]);
  expect(ring.map((r) => r.session.id).sort()).toEqual(["x", "y"]);
});

test("an agent whose sessions stopped reads as one at rest, unlike one with no session to go on with", () => {
  const idle = agentPresence("aspen", [session("a", "connected", "idle")]);
  expect(agentPresence("aspen", [session("b", "stopped")]).label).toBe(
    idle.label,
  );
  const archived = { ...session("c", "stopped"), archived_at: 1 };
  expect(agentPresence("aspen", [archived]).label).not.toBe(idle.label);
  expect(agentPresence("aspen", []).label).not.toBe(idle.label);
});

test("a choice of notices kept under its earlier name stays chosen", () => {
  expect(earlierNoticeChoice({ needs: false, finished: true })).toEqual({
    asks: false,
    finished: true,
  });
  // Kept as it is now, or not a choice at all: left as it is.
  const now = { asks: true, finished: false };
  expect(earlierNoticeChoice(now)).toBe(now);
  expect(earlierNoticeChoice(null)).toBeNull();
});
