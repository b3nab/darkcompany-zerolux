import { expect, mock, test } from "bun:test";
import type { Actor, AgentThread, ChatSession } from "@zerolux/chat";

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
  homeComputer,
  homeFolderKey,
  homeWorker,
  homeChoices,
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
  expect(homeWorker(homeChoices(), "w1", agents, false).agent?.id).toBe(
    "aspen",
  );
  chooseHomeAgent("w1", "birch");
  expect(homeWorker(homeChoices(), "w1", agents, false).agent?.id).toBe(
    "birch",
  );
  // Each workspace keeps its own.
  expect(homeWorker(homeChoices(), "w2", agents, false).agent?.id).toBe(
    "aspen",
  );
  // Written on the phone, and read again at the next launch.
  expect(JSON.parse(disk.get("documents/home-agent.json")!)).toEqual({
    w1: "birch",
  });
  disk.set("documents/home-agent.json", JSON.stringify({ w1: "aspen" }));
  await restoreHomeAgent();
  expect(homeWorker(homeChoices(), "w1", agents, false).agent?.id).toBe(
    "aspen",
  );
  // A chosen agent no longer yours, or retired, gives way to your first.
  chooseHomeAgent("w1", "olive");
  expect(homeWorker(homeChoices(), "w1", agents, false).agent?.id).toBe(
    "aspen",
  );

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

test("who can start sessions begins one of a harness until an agent is chosen", async () => {
  const agents = [agent("aspen", "owner")];
  expect(homeWorker({}, "w1", agents, true)).toEqual({
    agent: undefined,
    harness: "claude-code",
  });
  expect(homeWorker({ w1: "codex" }, "w1", agents, true).harness).toBe("codex");
  expect(homeWorker({ w1: "aspen" }, "w1", agents, true).agent?.id).toBe(
    "aspen",
  );
  // An agent that is no longer yours is not written to.
  expect(homeWorker({ w1: "birch" }, "w1", agents, true).agent).toBeUndefined();
});

test("where the kernel's computer is not one's to start on, the home's box begins on one's own joined computer, with what that runs", async () => {
  const host = (id: string, more: Record<string, unknown>) =>
    ({
      id,
      name: id,
      here: false,
      joined: true,
      online: true,
      open: false,
      person_id: "owner",
      ...more,
    }) as never;
  const theirs = [
    host("kernel", { here: true, person_id: "other" }),
    host("birch", {}),
    host("cedar", {}),
  ];
  // The first of one's own that is there; none while the kernel's own is one's to start on.
  expect(homeComputer(theirs, "owner")?.id).toBe("birch");
  expect(
    homeComputer([host("kernel", { here: true }), host("birch", {})], "owner"),
  ).toBeUndefined();
  expect(homeComputer(undefined, "owner", true)).toBeUndefined();
  // A joined computer runs the harnesses the kernel says: the one begun there is among them.
  const { joinedHarnesses } = await import("@zerolux/chat");
  for (const chosen of ["", "claude-code", "codex", "pi"])
    expect(joinedHarnesses).toContain(
      homeWorker({ w1: chosen }, "w1", [], true, true).harness,
    );
  expect(homeWorker({ w1: "pi" }, "w1", [], true, true).harness).toBe("pi");
  // A folder is kept for the computer it is on.
  expect(homeFolderKey("w1")).not.toBe(homeFolderKey("w1", "birch"));
  expect(homeFolderKey("w1", "birch")).not.toBe(homeFolderKey("w1", "cedar"));
});
