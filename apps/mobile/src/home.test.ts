import { expect, mock, test } from "bun:test";
import type {
  Actor,
  AgentThread,
  Approval,
  ChatSession,
  Conversation,
  Meeting,
} from "@zerolux/chat";

// The phone's documents, in memory: what a preference writes, and what a launch reads.
const disk = new Map<string, string>();
class File {
  name: string;
  constructor(...parts: unknown[]) {
    this.name = parts.map(String).join("/");
  }
  get exists() {
    return disk.has(this.name);
  }
  create() {
    disk.set(this.name, "");
  }
  writeSync(text: string) {
    disk.set(this.name, text);
  }
  textSync() {
    return disk.get(this.name)!;
  }
  async text() {
    return disk.get(this.name)!;
  }
}
mock.module("expo-file-system", () => ({
  File,
  Directory: File,
  Paths: { document: "documents" },
}));

const {
  chooseHomeAgent,
  homeAgent,
  homeChoices,
  homeSections,
  ownAgents,
  restoreHomeAgent,
  writeToAgent,
} = await import("./home");

const agent = (id: string, owner: string, archived = false) =>
  ({ id, name: id, kind: "agent", owner_id: owner, archived }) as Actor;
const session = (id: string, more: Partial<ChatSession> = {}) =>
  ({
    id,
    owner_id: "owner",
    actor_id: "aspen",
    status: "connected",
    activity: "idle",
    title: id,
    ...more,
  }) as ChatSession;
const ask = (id: string, sessionId: string, at: number) =>
  ({
    id,
    session_id: sessionId,
    status: "pending",
    created_at: at,
  }) as Approval;
const meeting = {
  id: "m1",
  chat_id: "c1",
  participants: [],
} as never as Meeting;
const general = { id: "general", title: "General" } as Conversation;
// One agent of the owner's own: the home has its box to write to it.
const mine = [agent("aspen", "owner")];

test("the home shows only what there is, the requests waiting first", () => {
  const empty = { approvals: [], sessions: [], conversations: [] };
  expect(homeSections(empty, [], "owner", mine)).toEqual([]);
  // A request of someone else's session is theirs to answer: nothing shows here.
  const theirs = {
    ...empty,
    approvals: [ask("a1", "s9", 1)],
    sessions: [session("s9", { owner_id: "birch" })],
  };
  expect(homeSections(theirs, [], "owner", mine)).toEqual([]);
  // A session at work alone.
  const working = {
    ...empty,
    sessions: [session("s1", { activity: "working" })],
    conversations: [general],
  };
  expect(homeSections(working, [], "owner", mine).map((s) => s.kind)).toEqual([
    "running",
  ]);
  // Everything at once: what waits for you, the meeting live, then the work, the oldest
  // request first. The session waiting on your answer shows once, by its requests.
  const all = {
    ...working,
    sessions: [...working.sessions, session("s2", { activity: "working" })],
    approvals: [ask("a2", "s1", 5), ask("a1", "s1", 2), ask("a0", "s1", 9)],
  };
  const sections = homeSections(all, [meeting], "owner", mine);
  expect(sections.map((s) => s.kind)).toEqual([
    "requests",
    "meetings",
    "running",
  ]);
  expect(
    sections[0]!.kind === "requests" && sections[0]!.requests.map((r) => r.id),
  ).toEqual(["a1", "a2", "a0"]);
  expect(
    sections[2]!.kind === "running" &&
      sections[2]!.running.map((r) => r.sessionId),
  ).toEqual(["s2"]);
});

test("with no agent of yours the home offers your first, and only that", () => {
  const empty = { approvals: [], sessions: [], conversations: [] };
  // Another person's agent takes words from its person only: it is not yours to write to.
  const actors = [agent("cedar", "maple"), agent("olive", "owner", true)];
  expect(
    homeSections(empty, [], "owner", ownAgents(actors, "owner")).map(
      (section) => section.kind,
    ),
  ).toEqual(["first-agent"]);
  // What there is still shows, the way to your first agent after it.
  expect(
    homeSections(empty, [meeting], "owner", []).map((section) => section.kind),
  ).toEqual(["meetings", "first-agent"]);
  // With one of yours, its box is there and the home offers nothing more.
  expect(homeSections(empty, [], "owner", mine)).toEqual([]);
});

test("the home's box writes to the agent chosen in each workspace, and the phone keeps the choice", async () => {
  const actors = [
    agent("aspen", "owner"),
    agent("birch", "owner"),
    // Another person's agent takes words from its person only.
    agent("cedar", "maple"),
    agent("olive", "owner", true),
    { ...agent("owner", ""), kind: "human" } as Actor,
  ];
  const agents = ownAgents(actors, "owner");
  expect(agents.map((a) => a.id)).toEqual(["aspen", "birch"]);
  // Nothing chosen yet: your first agent.
  expect(homeAgent(homeChoices(), "w1", agents)?.id).toBe("aspen");
  chooseHomeAgent("w1", "birch");
  expect(homeAgent(homeChoices(), "w1", agents)?.id).toBe("birch");
  // Each workspace keeps its own.
  expect(homeAgent(homeChoices(), "w2", agents)?.id).toBe("aspen");
  // Written on the phone, and read again at the next launch.
  expect(JSON.parse(disk.get("documents/home-agent.json")!)).toEqual({
    w1: "birch",
  });
  disk.set("documents/home-agent.json", JSON.stringify({ w1: "aspen" }));
  await restoreHomeAgent();
  expect(homeAgent(homeChoices(), "w1", agents)?.id).toBe("aspen");
  // A chosen agent no longer yours, or retired, gives way to your first.
  chooseHomeAgent("w1", "olive");
  expect(homeAgent(homeChoices(), "w1", agents)?.id).toBe("aspen");

  // The words go to the agent chosen, in the session its page opens at.
  const written: unknown[] = [];
  const chat = {
    inputAgent: async (...args: unknown[]) => {
      written.push(args);
      return { session: session("s2"), created: false };
    },
  };
  const birch = agents[1]!;
  const thread: AgentThread = {
    chapters: [
      { session_id: "s1" } as AgentThread["chapters"][number],
      { session_id: "s2" } as AgentThread["chapters"][number],
    ],
    current: "s2",
  };
  await writeToAgent(chat, birch, thread, "words", []);
  // With no session taking words now, they go in where the page opens: its last one.
  await writeToAgent(chat, birch, { ...thread, current: null }, "more", []);
  // An agent with no session yet: the words start its first.
  await writeToAgent(chat, birch, { chapters: [], current: null }, "first", []);
  expect(written).toEqual([
    ["birch", "words", { images: [], shown: "s2" }],
    ["birch", "more", { images: [], shown: "s2" }],
    ["birch", "first", { images: [], shown: undefined }],
  ]);
});
