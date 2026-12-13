import { expect, test } from "bun:test";
import {
  clockTime,
  messageTime,
  agentsForChat,
  chatPreview,
  directChat,
  authorColor,
  authorColors,
  freshness,
  mergeMessages,
  newId,
  outbox,
  receipt,
  refreshesSessions,
  pageBefore,
  parseEvent,
  inputImagesError,
  inputPreview,
  isThread,
  listedSessions,
  liveSessions,
  parentsOf,
  threadsOf,
  threadsUnder,
  workingIn,
} from "./chat";
import type { ChatSession, Conversation, Message, Outgoing } from "./chat";
import { ApiError } from "./client";
import type { Actor } from "./client";

const actor = (
  id: string,
  name: string,
  kind: Actor["kind"] = "agent",
): Actor => ({
  id,
  name,
  kind,
  owner_id: kind === "agent" ? "owner" : null,
  invited_by: null,
  harness: kind === "agent" ? "claude-code" : null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  created_at: 0,
  archived: false,
});
const actors = [
  actor("owner", "Owner", "human"),
  actor("aspen", "aspen"),
  actor("birch", "birch"),
  actor("codex", "Codex CLI"),
];
const group: Conversation = {
  id: "g",
  kind: "group",
  title: "General",
  paused: false,
  members: [
    { actor_id: "owner", session_id: null },
    { actor_id: "aspen", session_id: "s-aspen" },
    { actor_id: "birch", session_id: "s-birch" },
  ],
  last_seq: 0,
  last_message: null,
};
const dm: Conversation = {
  ...group,
  id: "d",
  kind: "dm",
  title: "aspen",
  members: [
    { actor_id: "owner", session_id: null },
    { actor_id: "aspen", session_id: "s-aspen-2" },
  ],
};
const msg = (seq: number, text = `m${seq}`): Message => ({
  id: `id-${seq}`,
  conversation_id: "g",
  seq,
  author_id: "owner",
  text,
  reply_to_delivery_id: null,
  created_at: seq,
  deliveries: [],
});
const bytes = (value: unknown) =>
  new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value),
  );

test("only well-formed chat events are accepted", () => {
  const event = {
    event_id: "e1",
    type: "message.created",
    conversation_id: "g",
    message_id: "m",
    seq: 3,
  };
  expect(parseEvent(bytes(event))).toEqual(event as never);
  expect(parseEvent(bytes("{not json"))).toBeUndefined();
  expect(parseEvent(bytes({ ...event, type: "prompt" }))).toBeUndefined();
  expect(parseEvent(bytes({ ...event, event_id: 1 }))).toBeUndefined();
  // Notices without an ID get one from what they name.
  const output = { type: "session.output", session_id: "s", end: 9 };
  expect(parseEvent(bytes(output))?.event_id).toBe("session.output:s:9");
  const live = { type: "session.live", session_id: "s", first: 4, changes: [] };
  expect(parseEvent(bytes(live))?.event_id).toBe("session.live:s:4");
  const terminal = {
    type: "terminal.output",
    terminal_id: "t",
    session_id: "s",
    end: 7,
    ended: false,
  };
  expect(parseEvent(bytes(terminal))?.event_id).toBe("terminal.output:t:7");
  // Its end at the same offset is a notice of its own.
  expect(parseEvent(bytes({ ...terminal, ended: true }))?.event_id).toBe(
    "terminal.output:t:7:ended",
  );
  // The extensions' notice names nothing: each one arrives as a notice of its own.
  const changed = { type: "extensions.changed" };
  const first = parseEvent(bytes(changed))?.event_id;
  const second = parseEvent(bytes(changed))?.event_id;
  expect(first).toStartWith("extensions.changed:");
  expect(second).not.toBe(first);
  // A queue's notice says only that it changed: each one is a notice of its own.
  const queue = { type: "session.queue", session_id: "s" };
  const once = parseEvent(bytes(queue))?.event_id;
  expect(once).toStartWith("session.queue:s:");
  expect(parseEvent(bytes(queue))?.event_id).not.toBe(once);
  // So does the notice that a computer's network changed.
  const network = { type: "network.changed", host_id: "h" };
  const heard = parseEvent(bytes(network))?.event_id;
  expect(heard).toStartWith("network.changed:h:");
  expect(parseEvent(bytes(network))?.event_id).not.toBe(heard);
});

test("pages merge by sequence and newer copies replace delivery states", () => {
  const updated = {
    ...msg(2),
    deliveries: [
      { id: "d", actor_id: "aspen", status: "read" as const, last_error: null },
    ],
  };
  const merged = mergeMessages([msg(1), msg(2)], [msg(3), updated, msg(1)]);
  expect(merged.map((m) => m.seq)).toEqual([1, 2, 3]);
  expect(merged[1]).toBe(updated);
});

test("the last page starts 100 sequences before the end", () => {
  expect(pageBefore(0)).toBe(0);
  expect(pageBefore(42)).toBe(0);
  expect(pageBefore(250)).toBe(150);
});

test("any live session of an agent may join any chat", () => {
  const session = (id: string, status: ChatSession["status"]): ChatSession => ({
    id,
    owner_id: "owner",
    shared: null,
    created: false,
    actor_id: id.split("-")[1]!,
    host_id: null,
    harness: "claude-code",
    native_session_id: id,
    title: id,
    workspace: "/w",
    status,
    attention_reason: null,
    waiting: 0,
    created_at: 1,
    pinned_at: null,
    archived_at: null,
    budget_usd: null,
    parent_session_id: null,
    activity: "idle",
  });
  const sessions = [
    session("s-aspen-1", "connected"),
    session("s-aspen-2", "stopped"),
    session("s-aspen-3", "attention"),
    session("s-birch-1", "connected"),
  ];
  // Already in a group or a direct chat makes no difference.
  expect(liveSessions(sessions, "aspen").map((s) => s.id)).toEqual([
    "s-aspen-1",
    "s-aspen-3",
  ]);
  expect(liveSessions(sessions, "cedar")).toEqual([]);
});

test("an older response never overwrites a newer one", () => {
  const order = freshness();
  const working = order.start(); // A: asked first, answers "Working" last.
  const idle = order.start(); // B: asked later, answers "Idle" first.
  expect(order.accept("sessions", idle)).toBe(true);
  expect(order.accept("sessions", working)).toBe(false);
  // Each thing is ordered on its own, and in-order answers all apply.
  expect(order.accept("approvals", working)).toBe(true);
  const next = order.start();
  expect(order.accept("sessions", next)).toBe(true);
  expect(order.accept("sessions", next)).toBe(true);
});

test("reads and actions share one order: a late answer never undoes a newer state", async () => {
  const later = <T>() => {
    let resolve!: (value: T) => void;
    return { promise: new Promise<T>((r) => (resolve = r)), resolve };
  };
  const order = freshness();
  let shown = "";
  const show = (value: string) => {
    shown = value;
  };
  // The POST that stores a message answers after the GET that already saw it read.
  const post = later<string>(),
    get = later<string>();
  const posted = order.run("m:1", () => post.promise, show);
  const got = order.run("m:1", () => get.promise, show);
  get.resolve("read");
  await got;
  post.resolve("stored");
  await posted;
  expect(shown).toBe("read");
  // A GET started before Stop does not undo Stop's result.
  const before = later<string>(),
    stop = later<string>();
  const listed = order.run("sessions", () => before.promise, show);
  const stopped = order.run("sessions", () => stop.promise, show);
  stop.resolve("stopped");
  await stopped;
  before.resolve("connected");
  await listed;
  expect(shown).toBe("stopped");
});

test("stored and delivered messages refresh the waiting counts", () => {
  const events = [
    { type: "message.created", conversation_id: "c", message_id: "m", seq: 1 },
    { type: "delivery.changed", conversation_id: "c", message_id: "m" },
    { type: "session.changed", session_id: "s" },
  ] as const;
  for (const event of events)
    expect(refreshesSessions({ event_id: "e", ...event })).toBe(true);
  expect(
    refreshesSessions({
      event_id: "e",
      type: "approval.changed",
      approval_id: "a",
    }),
  ).toBe(false);
});

test("message IDs are v4 UUIDs without crypto.randomUUID, which plain HTTP lacks", () => {
  const ids = new Set(Array.from({ length: 1000 }, newId));
  expect(ids.size).toBe(1000);
  for (const id of ids)
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
});

test("messages the kernel has not received are kept through a restart of the client, and go first after it", async () => {
  const message = (id: string): Outgoing => ({
    conversation_id: "c",
    id,
    text: id,
  });
  // What a client would write to its storage at each change.
  let stored: Outgoing[] = [];
  let answer = Promise.withResolvers<void>();
  const posted: string[] = [];
  const box = outbox(
    async (m) => {
      posted.push(m.id);
      await answer.promise;
    },
    () => {},
    () => {},
    (kept) => (stored = kept),
  );
  // On its way, the kernel may not have it: kept from before it is answered.
  const first = box.send(message("a"));
  expect(stored.map((m) => m.id)).toEqual(["a"]);
  answer.reject(new TypeError("Failed to fetch"));
  await first;
  await box.flush().catch(() => {});
  // Not received: it waits, kept, with the one written after it.
  await box.send(message("b"));
  expect(stored.map((m) => m.id)).toEqual(["a", "b"]);
  box.close();

  // The client starts again with what it kept: sent first, same IDs, in their order.
  answer = Promise.withResolvers<void>();
  answer.resolve();
  const again: string[] = [];
  let waiting: Outgoing[] = stored;
  const restarted = outbox(
    async (m) => void again.push(m.id),
    (next) => (waiting = next),
    () => {},
    (kept) => (stored = kept),
    stored,
  );
  await restarted.send(message("c"));
  await restarted.flush();
  expect(again).toEqual(["a", "b", "c"]);
  expect(waiting).toEqual([]);
  expect(stored).toEqual([]);
  // A client that reads what it kept only later hands it over then: once each.
  restarted.restore([message("d"), message("d2")]);
  restarted.restore([message("d")]);
  await restarted.flush();
  expect(again).toEqual(["a", "b", "c", "d", "d2"]);
  expect(stored).toEqual([]);
});

test("a message the kernel did not receive is kept and sent again, same ID, in order", async () => {
  let down = true;
  const posted: string[] = [];
  let waiting: Outgoing[] = [];
  const refused: unknown[] = [];
  const box = outbox(
    async (m) => {
      posted.push(m.id);
      if (m.text === "refused")
        throw new ApiError("Conversation is paused", 409);
      if (down) throw new TypeError("Failed to fetch");
    },
    (next) => {
      waiting = next;
    },
    (error) => refused.push(error),
  );
  const message = (id: string, text = id): Outgoing => ({
    conversation_id: "c",
    id,
    text,
  });
  // Kernel restarting: the send resolves, the message is kept.
  await box.send(message("a"));
  await box.flush();
  expect(waiting.map((m) => m.id)).toEqual(["a"]);
  // A later one waits behind it, so the order holds.
  await box.send(message("b"));
  await box.send(message("c", "refused"));
  expect(waiting.map((m) => m.id)).toEqual(["a", "b", "c"]);
  // Back: sent in order with the same IDs; a refusal is dropped and reported.
  down = false;
  await box.flush();
  expect(waiting).toEqual([]);
  expect(posted.filter((id) => id === "a").length).toBeGreaterThan(1);
  expect(posted.slice(-3)).toEqual(["a", "b", "c"]);
  expect(refused).toHaveLength(1);
  // With the kernel up, a refusal is the sender's error, and nothing is kept.
  await expect(box.send(message("d", "refused"))).rejects.toMatchObject({
    status: 409,
  });
  expect(waiting).toEqual([]);
});

test("a group chat shows one mark per message: sent, delivered to everyone, read by everyone", () => {
  const d = (status: Message["deliveries"][number]["status"]) => ({
    id: status,
    actor_id: status,
    status,
    last_error: null,
  });
  expect(receipt([])).toBeUndefined();
  expect(receipt([d("read"), d("stored")])).toBe("sent");
  expect(receipt([d("read"), d("uncertain")])).toBe("sent");
  expect(receipt([d("read"), d("notified")])).toBe("delivered");
  expect(receipt([d("read"), d("read")])).toBe("read");
});

test("a message the kernel saved, though its answer was lost, is not shown as not sent", async () => {
  let posts = 0;
  let waiting: Outgoing[] = [];
  const box = outbox(
    async () => {
      posts++;
      throw new TypeError("connection lost after the kernel saved it");
    },
    (next) => {
      waiting = next;
    },
    () => {},
  );
  await box.send({ conversation_id: "c", id: "m1", text: "hello" });
  expect(waiting.map((m) => m.id)).toEqual(["m1"]);
  // The chat's own read of the conversation now returns m1.
  box.received(["m0", "m1"]);
  expect(waiting).toEqual([]);
  const before = posts;
  await box.flush();
  expect(posts).toBe(before); // Not sent again.
});

test("a view cannot be replaced while the first send or an offline message is pending", async () => {
  let finish!: () => void;
  const box = outbox(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    () => {},
    () => {},
  );
  expect(box.pending()).toBe(false);
  const sent = box.send({ conversation_id: "a", id: "m1", text: "stay in A" });
  expect(box.pending()).toBe(true);
  finish();
  await sent;
  expect(box.pending()).toBe(false);

  const offline = outbox(
    async () => {
      throw new TypeError("offline");
    },
    () => {},
    () => {},
  );
  await offline.send({ conversation_id: "a", id: "m2", text: "not for B" });
  expect(offline.pending()).toBe(true);
  offline.close();
  expect(offline.pending()).toBe(true);
});

test("a message the kernel shows back before its send answer is lost is not queued", async () => {
  let answer!: (error: unknown) => void;
  let waiting: Outgoing[] = [];
  const box = outbox(
    () =>
      new Promise<void>((_, reject) => {
        answer = reject;
      }),
    (next) => {
      waiting = next;
    },
    () => {},
  );
  const sending = box.send({ conversation_id: "c", id: "m1", text: "hi" });
  box.received(["m1"]); // The chat's read returns it while the send still waits.
  answer(new TypeError("answer lost"));
  await sending;
  expect(waiting).toEqual([]);
});

test("disconnected, a resend under way stops before the next message", async () => {
  let down = true;
  let release!: () => void;
  const posted: string[] = [];
  const box = outbox(
    async (m) => {
      posted.push(m.id);
      if (down) throw new TypeError("kernel A restarting");
      if (m.id === "a1") await new Promise<void>((r) => (release = r));
    },
    () => {},
    () => {},
  );
  await box.send({ conversation_id: "c", id: "a1", text: "first" });
  await box.send({ conversation_id: "c", id: "a2", text: "second" });
  down = false;
  const flushing = box.flush(); // a1's resend now waits for its answer.
  await new Promise((r) => setTimeout(r, 0));
  box.close(); // The owner switches to kernel B.
  release();
  await flushing;
  // a2 waited behind a1 and is never sent: not to A after leaving it, nor anywhere else.
  expect(posted).not.toContain("a2");
  expect(posted.at(-1)).toBe("a1");
});

test("closed and opened again, as React does in development, it still resends", async () => {
  let down = true;
  let waiting: Outgoing[] = [];
  const posted: string[] = [];
  const box = outbox(
    async (m) => {
      posted.push(m.id);
      if (down) throw new TypeError("kernel restarting");
    },
    (next) => {
      waiting = next;
    },
    () => {},
  );
  box.open();
  box.close();
  box.open(); // setup → cleanup → setup
  await box.send({ conversation_id: "c", id: "m1", text: "offline" });
  expect(waiting.map((m) => m.id)).toEqual(["m1"]);
  down = false;
  await box.flush();
  expect(waiting).toEqual([]);
  expect(posted.at(-1)).toBe("m1");
});

test("an author keeps one color, the same on every client", () => {
  const id = "0b7c2f1e-0000-4000-8000-0000000000a1";
  expect(authorColor(id)).toBe(authorColor(id));
  expect(authorColors).toContain(authorColor(id));
  // The rule both clients rely on: the sum of the character codes, modulo six.
  expect(authorColor("a")).toBe("text-author-1");
  expect(authorColor("ab")).toBe("text-author-3");
});

test("the activity bubble shows only agents whose current turn serves this chat", () => {
  const general: Conversation = {
    id: "general",
    kind: "group",
    title: "General",
    paused: false,
    last_seq: 1,
    last_message: { author_id: "owner", text: "Hello", created_at: 1 },
    members: [
      { actor_id: "owner", session_id: null },
      { actor_id: "maple", session_id: "s-maple" },
      { actor_id: "cedar", session_id: "s-cedar" },
      { actor_id: "olive", session_id: "s-olive" },
    ],
  };
  const session = (
    id: string,
    activity: ChatSession["activity"],
    activity_conversation_id?: string | null,
  ): ChatSession => ({
    id,
    owner_id: "owner",
    shared: null,
    created: false,
    actor_id: id.slice(2),
    host_id: null,
    harness: "claude-code",
    native_session_id: id,
    title: id,
    workspace: "/w",
    status: "connected",
    attention_reason: null,
    waiting: 0,
    created_at: 1,
    pinned_at: null,
    archived_at: null,
    budget_usd: null,
    parent_session_id: null,
    activity,
    activity_conversation_id,
  });
  expect(
    workingIn(general, [
      session("s-maple", "working", "general"),
      // Working, but for another chat, or for inputs from several chats.
      session("s-cedar", "working", "other"),
      session("s-olive", "working", null),
    ]),
  ).toEqual(["maple"]);
  expect(workingIn(general, [session("s-maple", "idle", "general")])).toEqual(
    [],
  );
  // Stopped, or needing attention, with the last Working it reported: no bubble.
  for (const status of ["stopped", "attention"] as const)
    expect(
      workingIn(general, [
        { ...session("s-maple", "working", "general"), status },
      ]),
    ).toEqual([]);

  // The list of chats says the same in place of the last message, paused or not.
  const name = (id: string) => id[0]!.toUpperCase() + id.slice(1);
  const busy = [
    session("s-maple", "working", "general"),
    session("s-cedar", "working", "general"),
  ];
  const preview = (
    sessions: ChatSession[],
    chat = general,
    conversations = [chat],
  ) => chatPreview(chat, conversations, sessions, name);
  expect(preview(busy).working).toBe(true);
  expect(preview(busy.slice(0, 1), { ...general, paused: true }).working).toBe(
    true,
  );
  const idle = [session("s-maple", "idle", "general")];
  expect(preview(idle)).toEqual({ text: "Owner: Hello", working: false });
  // A message that only shares files is listed by their names.
  const shared = {
    ...general,
    last_message: {
      ...general.last_message!,
      text: "[plan.md](zerolux:file/f1)\n[photo.png](zerolux:file/f2)",
    },
  };
  expect(preview(idle, shared).text).toBe("Owner: plan.md, photo.png");
  // Threads are not listed: their work shows on their chat, each agent once.
  const thread: Conversation = {
    ...general,
    id: "thread",
    kind: "thread",
    parent_id: "general",
    members: [
      { actor_id: "maple", session_id: "s-maple-2" },
      { actor_id: "cedar", session_id: "s-cedar" },
    ],
  };
  expect(
    preview(
      [
        session("s-maple", "working", "general"),
        { ...session("s-maple", "working", "thread"), id: "s-maple-2" },
        session("s-cedar", "working", "thread"),
      ],
      general,
      [general, thread],
    ).working,
  ).toBe(true);
  // Nor are the threads under a thread: work two threads down shows on the chat too.
  const deeper: Conversation = {
    ...thread,
    id: "deeper",
    parent_id: "thread",
    members: [{ actor_id: "olive", session_id: "s-olive" }],
  };
  const below = [session("s-olive", "working", "deeper")];
  expect(preview(below, general, [general, thread]).working).toBe(false);
  expect(preview(below, general, [general, thread, deeper]).working).toBe(true);
});

test("a thread hangs under a chat or a thread at any depth, and lists its own threads", () => {
  const chat = (
    id: string,
    extra: Partial<Conversation> = {},
  ): Conversation => ({
    id,
    kind: "group",
    title: id,
    paused: false,
    members: [],
    last_seq: 1,
    last_message: null,
    ...extra,
  });
  const under = (id: string, parent: string) =>
    chat(id, {
      kind: "thread",
      parent_id: parent,
      root_message_id: `on-${id}`,
    });
  const general = chat("general");
  const plan = under("plan", "general");
  const tests = under("tests", "plan");
  const flaky = under("flaky", "tests");
  const docs = under("docs", "general");
  const all = [general, plan, tests, flaky, docs];
  const ids = (list: Conversation[]) => list.map((c) => c.id);
  // Where each one is: from its chat down to the thread above it.
  expect(ids(parentsOf(flaky, all))).toEqual(["general", "plan", "tests"]);
  expect(ids(parentsOf(plan, all))).toEqual(["general"]);
  expect(parentsOf(general, all)).toEqual([]);
  // A thread's own threads, as a chat's; and everything under a chat, at any depth.
  expect(ids(threadsOf(tests, all))).toEqual(["flaky"]);
  expect(ids(threadsOf(general, all)).sort()).toEqual(["docs", "plan"]);
  expect(ids(threadsUnder(general, all)).sort()).toEqual([
    "docs",
    "flaky",
    "plan",
    "tests",
  ]);
  expect(threadsUnder(flaky, all)).toEqual([]);
});

test("a direct chat's line gives the other's words without their name; one's own and a group's keep their author", () => {
  const name = (id: string) => id[0]!.toUpperCase() + id.slice(1);
  const direct = (author: string): Conversation => ({
    id: "direct",
    kind: "dm",
    title: "aspen",
    paused: false,
    members: [
      { actor_id: "owner", session_id: null },
      { actor_id: "aspen", session_id: "s-aspen" },
    ],
    last_seq: 2,
    last_message: { author_id: author, text: "All green", created_at: 2 },
  });
  const line = (chat: Conversation, me?: string) =>
    chatPreview(chat, [chat], [], name, me).text;
  expect(line(direct("aspen"), "owner")).toBe("All green");
  expect(line(direct("owner"), "owner")).toBe("Owner: All green");
  // A group names whoever wrote, as before.
  expect(line({ ...direct("aspen"), kind: "group" }, "owner")).toBe(
    "Aspen: All green",
  );
  // A direct chat one is not in, or a reader not known: every author named.
  expect(line(direct("aspen"), "maple")).toBe("Aspen: All green");
  expect(line(direct("aspen"))).toBe("Aspen: All green");
});

test("a chat lists its threads, open ones first, and threads are not chats", () => {
  const chat = (
    id: string,
    extra: Partial<Conversation> = {},
  ): Conversation => ({
    id,
    kind: "group",
    title: id,
    paused: false,
    members: [],
    last_seq: 1,
    last_message: { author_id: "owner", text: "Hello", created_at: 1 },
    ...extra,
  });
  const general = chat("general");
  const closed = chat("closed", {
    kind: "thread",
    parent_id: "general",
    root_message_id: "m1",
    closed_at: 5,
    last_seq: 9,
  });
  const quiet = chat("quiet", {
    kind: "thread",
    parent_id: "general",
    root_message_id: "m2",
    last_seq: 2,
  });
  const busy = chat("busy", {
    kind: "thread",
    parent_id: "general",
    root_message_id: "m3",
    last_seq: 7,
  });
  const elsewhere = chat("elsewhere", {
    kind: "thread",
    parent_id: "other",
    root_message_id: "m4",
  });
  expect(
    threadsOf(general, [general, closed, quiet, busy, elsewhere]).map(
      (c) => c.id,
    ),
  ).toEqual(["busy", "quiet", "closed"]);
  expect([general, busy].map(isThread)).toEqual([false, true]);
});

test("the team lists live sessions, ones needing attention, and the latest stopped one ZeroLux continues", () => {
  const s = (
    id: string,
    native: string,
    status: ChatSession["status"],
    origin: ChatSession["origin"],
    attention_reason: string | null = null,
  ): ChatSession => ({
    id,
    owner_id: "owner",
    shared: null,
    created: false,
    actor_id: "agent",
    host_id: null,
    harness: "claude-code",
    native_session_id: native,
    title: id,
    workspace: "/w",
    status,
    attention_reason,
    waiting: 0,
    created_at: 1,
    pinned_at: null,
    archived_at: null,
    budget_usd: null,
    parent_session_id: null,
    origin,
  });
  const listed = listedSessions([
    s("live", "n1", "connected", "attached"),
    s("gone", "n2", "stopped", "attached"),
    s("unconfirmed", "n3", "stopped", "attached", "The turn may still finish."),
    s("owned-old", "n4", "stopped", "owned"),
    s("owned-new", "n4", "stopped", "owned"),
    s("owned-back", "n5", "stopped", "owned"),
    s("owned-live", "n5", "connected", "owned"),
    { ...s("pi-old", "n1", "stopped", "attached"), harness: "pi" },
    { ...s("pi-stopped", "n1", "stopped", "attached"), harness: "pi" },
    // Codex continues any thread of its own, one ZeroLux joined too.
    { ...s("codex-stopped", "n6", "stopped", "attached"), harness: "codex" },
  ]);
  expect(listed.map((x) => x.id)).toEqual([
    "live",
    "unconfirmed",
    "owned-new",
    "owned-live",
    "pi-stopped",
    "codex-stopped",
  ]);
});

test("a chat offers the agents with a session, running or not, and reuses a direct chat", () => {
  const session = (
    id: string,
    actor_id: string,
    status: ChatSession["status"],
    archived_at: number | null = null,
  ) => ({ id, actor_id, status, archived_at }) as ChatSession;
  const sessions = [
    session("s1", "aspen", "connected"),
    session("s2", "birch", "stopped"),
    session("s3", "codex", "stopped", 1),
  ];
  const ids = (list: Actor[]) => list.map((a) => a.id);
  // People, agents that never had a session and those with only archived ones are left out.
  expect(ids(agentsForChat(actors, sessions))).toEqual(["aspen", "birch"]);
  expect(
    ids(agentsForChat([{ ...actors[1]!, archived: true }], sessions)),
  ).toEqual([]);
  expect(directChat([group, dm], "owner", "aspen")?.id).toBe("d");
  expect(directChat([group, dm], "owner", "birch")).toBeUndefined();
});

test("a session's output notice is an event even without an ID, and repeats of it are one", () => {
  const notice = (end: number) =>
    new TextEncoder().encode(
      JSON.stringify({ type: "session.output", session_id: "s-aspen", end }),
    );
  const first = parseEvent(notice(120));
  expect(first).toEqual({
    type: "session.output",
    session_id: "s-aspen",
    end: 120,
    event_id: "session.output:s-aspen:120",
  });
  expect(parseEvent(notice(120))?.event_id).toBe(first?.event_id);
  expect(parseEvent(notice(240))?.event_id).not.toBe(first?.event_id);
});

test("a long input shows its beginning and counts the lines after it; a short one shows whole", () => {
  expect(inputPreview("one\ntwo\nthree")).toBe(undefined);
  const many = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`);
  const folded = inputPreview(many.join("\n"))!;
  expect(many.join("\n").startsWith(folded.shown)).toBe(true);
  expect(folded.shown.split("\n").length + folded.more).toBe(400);
  // One endless line is cut too, with no lines after it.
  const line = inputPreview("x".repeat(50_000))!;
  expect(line.shown.length).toBeLessThan(50_000);
  expect(line.more).toBe(0);
});

test("images go with an input when the kernel would take them", () => {
  const png = { type: "image/png" };
  expect(inputImagesError([png, { type: "image/webp" }])).toBe(undefined);
  expect(inputImagesError([{ type: "image/svg+xml" }])).toBeDefined();
  // As many as are picked.
  expect(inputImagesError(Array(40).fill(png))).toBe(undefined);
});

test("a record's time is its hour today, and its day with the hour before", () => {
  const now = new Date(2026, 9, 31, 15, 0).getTime();
  const today = new Date(2026, 9, 31, 9, 5).getTime();
  const yesterday = new Date(2026, 9, 30, 9, 5).getTime();
  const earlier = new Date(2026, 9, 2, 9, 5).getTime();
  const lastYear = new Date(2025, 9, 2, 9, 5).getTime();
  expect(messageTime(today, now)).toBe(clockTime(today));
  for (const time of [yesterday, earlier, lastYear]) {
    expect(messageTime(time, now).endsWith(clockTime(time))).toBe(true);
    expect(messageTime(time, now).length).toBeGreaterThan(
      clockTime(time).length,
    );
  }
  expect(
    new Set([yesterday, earlier, lastYear].map((t) => messageTime(t, now)))
      .size,
  ).toBe(3);
});
