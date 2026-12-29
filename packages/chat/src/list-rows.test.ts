import { expect, test } from "bun:test";
import { chatWith } from "./chat";
import {
  endedMeetingChats,
  listRows,
  listSections,
  waitingRows,
} from "./list-rows";
import type { Actor } from "./client";
import type { Approval, ChatSession, Conversation } from "./chat";
import type { Meeting } from "./meetings";
import type { Chat } from "./useChat";

const now = Date.now();
const person = (id: string) => ({ id, name: id, kind: "human" }) as Actor;
const agent = (id: string, owner_id: string) =>
  ({ id, name: id, kind: "agent", owner_id }) as Actor;
const session = (id: string, more: Partial<ChatSession> = {}) =>
  ({
    id,
    title: id,
    owner_id: "maple",
    actor_id: null,
    harness: "codex",
    workspace: "/work/app",
    status: "connected",
    activity: "idle",
    created_at: now - 1000,
    output_at: now - 1000,
    seen_at: now,
    pinned_at: null,
    archived_at: null,
    parent_session_id: null,
    summary: null,
    last_error: null,
    last_turn: "completed",
    waiting: 0,
    ...more,
  }) as ChatSession;
const conversation = (id: string, more: Partial<Conversation> = {}) =>
  ({
    id,
    title: id,
    kind: "group",
    members: [{ actor_id: "maple" }, { actor_id: "cedar" }],
    last_seq: 0,
    read_seq: 0,
    last_message: null,
    ...more,
  }) as Conversation;
const chatOf = (more: Partial<Chat>) =>
  ({
    sessions: [],
    conversations: [],
    approvals: [],
    outputs: {},
    ...more,
  }) as unknown as Chat;
const actors = [person("maple"), person("cedar"), agent("aspen", "maple")];
const list = (chat: Chat, more: Partial<Parameters<typeof listRows>[0]> = {}) =>
  listRows({
    chat,
    actors,
    me: "maple",
    natives: [],
    meetings: [],
    kind: "all",
    opened: [],
    ...more,
  });

test("what waits comes first, then what is pinned, what works, and the rest by day", () => {
  const chat = chatOf({
    sessions: [
      session("old", { output_at: now - 3 * 86_400_000 }),
      session("works", { activity: "working" }),
      session("kept", { pinned_at: now }),
      session("asks", { waiting: 1 }),
      session("said", { seen_at: now - 5000 }),
    ],
    approvals: [
      {
        id: "a1",
        session_id: "asks",
        status: "pending",
        kind: "permission",
        summary: "",
        details: {},
        created_at: now,
      } as unknown as Approval,
    ],
    conversations: [conversation("news", { last_seq: 2 })],
  });
  const sections = listSections(list(chat));
  expect(sections.map((one) => one.key)).toEqual([
    "you",
    "pinned",
    "working",
    "week",
  ]);
  // Of what waits, what asks is before what only has news.
  expect(sections[0]!.rows[0]!.key).toBe("asks");
  expect(sections[0]!.rows.map((row) => row.key).sort()).toEqual([
    "asks",
    "chat:news",
    "said",
  ]);
});

test("one kind of it, a word of it, or by folder", () => {
  const chat = chatOf({
    sessions: [
      session("invoices", { workspace: "/work/books" }),
      session("landing"),
    ],
    conversations: [conversation("team")],
  });
  const keys = (rows: { key: string }[]) => rows.map((row) => row.key).sort();
  expect(keys(list(chat, { kind: "sessions" }))).toEqual([
    "invoices",
    "landing",
  ]);
  expect(keys(list(chat, { kind: "chats" }))).toEqual(["chat:team"]);
  expect(keys(list(chat, { query: "INVO" }))).toEqual(["invoices"]);
  expect(
    listSections(list(chat, { kind: "sessions" }), true)
      .map((one) => one.folder!)
      .sort(),
  ).toEqual(["/work/app", "/work/books"]);
});

test("a session under the one that started it is found by a search, on its own", () => {
  const chat = chatOf({
    sessions: [session("top"), session("under", { parent_session_id: "top" })],
  });
  expect(list(chat).map((row) => row.key)).toEqual(["top"]);
  expect(list(chat)[0]!.started?.count).toBe(1);
  expect(list(chat, { opened: ["top"] }).map((row) => row.depth)).toEqual([
    0, 1,
  ]);
  expect(list(chat, { query: "under" })).toMatchObject([
    { key: "under", depth: 0 },
  ]);
});

test("someone else's request does not wait for me, a room does", () => {
  const chat = chatOf({
    sessions: [session("theirs", { owner_id: "cedar", waiting: 1 })],
    approvals: [
      {
        id: "a1",
        session_id: "theirs",
        status: "pending",
        kind: "permission",
        summary: "",
        details: {},
        created_at: now,
      } as unknown as Approval,
    ],
    conversations: [conversation("call", { kind: "meeting" })],
  });
  const meeting = {
    id: "m1",
    chat_id: "call",
    title: "call",
    started_at: now,
    participants: ["cedar"],
  } as unknown as Meeting;
  expect(waitingRows(chat, actors, "maple", [meeting])).toMatchObject([
    { key: "chat:call", state: "live" },
  ]);
});

test("an ended meeting's chat is out of the list and among the ended ones, the latest first", () => {
  const said = (at: number) =>
    ({
      last_message: { created_at: at, author_id: "cedar", text: "" },
    }) as Partial<Conversation>;
  const conversations = [
    conversation("team", said(now)),
    conversation("standup", { kind: "meeting", ...said(now - 2000) }),
    conversation("review", { kind: "meeting", ...said(now - 1000) }),
    conversation("call", { kind: "meeting", ...said(now) }),
  ];
  const live = [
    { id: "m1", chat_id: "call", participants: [] },
  ] as unknown as Meeting[];
  expect(
    list(chatOf({ conversations }), { meetings: live, kind: "chats" })
      .map((row) => row.key)
      .sort(),
  ).toEqual(["chat:call", "chat:team"]);
  expect(endedMeetingChats(conversations, live).map((c) => c.id)).toEqual([
    "review",
    "standup",
  ]);
});

test("a chat of two is with its agent, or with the other person", () => {
  const two = (id: string) =>
    conversation("two", {
      kind: "dm",
      members: [{ actor_id: "maple" }, { actor_id: id }],
    } as Partial<Conversation>);
  expect(chatWith(two("aspen"), actors, "maple")?.id).toBe("aspen");
  expect(chatWith(two("cedar"), actors, "maple")?.id).toBe("cedar");
  expect(chatWith(conversation("team"), actors, "maple")).toBeUndefined();
});
