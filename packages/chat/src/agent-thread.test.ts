import { afterEach, expect, test } from "bun:test";
import {
  agentFolder,
  chapterLabel,
  currentChapter,
  mainSession,
  readThread,
  setAgentFolder,
} from "./agent-thread";
import type { AgentThread, Chapter } from "./agent-thread";
import { setKernelFetch } from "./client";

afterEach(() => setKernelFetch());

const base = "http://192.0.2.10:4310/w/ws-a";
const chapter = (
  session_id: string,
  patch: Partial<Chapter> = {},
): Chapter => ({
  session_id,
  folder: "/work",
  harness: "pi",
  status: "stopped",
  stopped: true,
  started_at: 0,
  last_at: null,
  title: session_id,
  ...patch,
});

test("an agent's folder is set, and its thread read, at the agent", async () => {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const thread: AgentThread = { chapters: [chapter("s-1")], current: "s-1" };
  setKernelFetch(async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({
      method,
      path: url.slice(`${base}/api`.length),
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    return Response.json(
      method === "GET" ? thread : { actor: { id: "a/1", folder: "/work" } },
    );
  });
  expect((await setAgentFolder("a/1", "/work", base)).folder).toBe("/work");
  await readThread(base, "a/1");
  expect(calls).toEqual([
    { method: "PUT", path: "/actors/a%2F1/folder", body: { folder: "/work" } },
    { method: "GET", path: "/actors/a%2F1/thread" },
  ]);
});

test("the current chapter is the one words written to the agent would go on in", () => {
  const first = chapter("s-1");
  const second = chapter("s-2", { status: "connected", stopped: false });
  expect(currentChapter({ chapters: [first, second], current: "s-2" })).toBe(
    second,
  );
  // A writing that would start a session has no chapter yet.
  expect(
    currentChapter({ chapters: [first, second], current: null }),
  ).toBeUndefined();
  expect(currentChapter(undefined)).toBeUndefined();
});

test("words go to work in the agent's folder, or where its thread goes on before it has one", () => {
  const thread: AgentThread = {
    chapters: [chapter("s-1", { folder: "/first" }), chapter("s-2")],
    current: "s-1",
  };
  expect(agentFolder({ folder: "/own" }, thread)).toBe("/own");
  expect(agentFolder({ folder: null }, thread)).toBe("/first");
  // No folder of its own and no session to go on in: one is to be chosen.
  expect(agentFolder({}, { ...thread, current: null })).toBeUndefined();
});

test("two chapters of one day, folder and title read apart, by when each last worked", () => {
  const at = (hour: number) => new Date(2026, 11, 4, hour).getTime();
  const morning = chapter("s-1", { title: "pi", last_at: at(9) });
  const afternoon = chapter("s-2", { title: "pi", last_at: at(15) });
  expect(chapterLabel(morning, at(18))).not.toBe(
    chapterLabel(afternoon, at(18)),
  );
});

test("a main session is there to choose only when the agent has another session, or a chat in one", () => {
  const session = (id: string, patch = {}) => ({
    id,
    actor_id: "oak",
    archived_at: null,
    parent_session_id: null,
    ...patch,
  });
  const chatIn = (session_id: string | null, actor_id = "oak") => ({
    members: [{ actor_id, session_id }] as never,
  });
  const one = session("one");
  const place = (
    sessions: ReturnType<typeof session>[],
    conversations: ReturnType<typeof chatIn>[] = [],
    main: string | null = null,
  ) =>
    mainSession(
      one,
      { id: "oak", main_session_id: main },
      { sessions, conversations },
    );
  // Its only session: everything goes to it already, chosen or not.
  expect(place([one], [chatIn("one"), chatIn(null, "me")])).toBeUndefined();
  expect(place([one], [], "one")).toBeUndefined();
  // Another agent's, one put away and one it delegated work to are not others to choose from.
  expect(
    place([
      one,
      session("elm", { actor_id: "elm" }),
      session("old", { archived_at: 1 }),
      session("helper", { parent_session_id: "one" }),
    ]),
  ).toBeUndefined();
  expect(place([one, session("two")])).toBe("offered");
  expect(place([one, session("two")], [], "one")).toBe("main");
  // Its chats still go to one put away: they can be brought here.
  expect(
    place([one, session("old", { archived_at: 1 })], [chatIn("old")]),
  ).toBe("offered");
  for (const patch of [{ archived_at: 1 }, { parent_session_id: "two" }])
    expect(
      mainSession(
        session("one", patch),
        { id: "oak", main_session_id: "one" },
        { sessions: [one, session("two")], conversations: [] },
      ),
    ).toBeUndefined();
});
