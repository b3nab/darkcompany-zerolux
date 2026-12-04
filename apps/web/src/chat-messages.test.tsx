import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Chat, ChatEvent, Conversation, Message } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(
  Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]),
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });
// The connection joins and stays live; the test speaks for the kernel through it.
type Heard = { event: (event: ChatEvent) => void; sync: () => void };
let heard: Heard | undefined;
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: (handlers: Heard & { status: (status: "live") => void }) => {
    heard = handlers;
    handlers.status("live");
    handlers.sync();
    return () => {};
  },
}));

const { createRoot } = await import("react-dom/client");
const { setKernelFetch, useChat, useMessages } = await import("@zerolux/chat");

afterAll(() => {
  setKernelFetch();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
});

const KERNEL = "https://fixture.example.test";
const chatOf = (id: string, last_seq: number): Conversation => ({
  id,
  kind: "group",
  title: id,
  paused: false,
  members: [],
  last_seq,
  last_message: null,
});
const message = (conversation_id: string, seq: number): Message => ({
  id: `${conversation_id}-${seq}`,
  conversation_id,
  seq,
  author_id: "owner",
  text: `${conversation_id} ${seq}`,
  reply_to_delivery_id: null,
  created_at: seq,
  deliveries: [],
});

test("two chats shown side by side each keep their own messages, as long as a view shows them", async () => {
  const stored: Record<string, Message[]> = {
    aspen: [message("aspen", 1), message("aspen", 2)],
    birch: [message("birch", 1)],
  };
  const reads: string[] = [];
  setKernelFetch(async (url) => {
    const { pathname, searchParams } = new URL(url, KERNEL);
    const of = /\/conversations\/([^/]+)\/messages$/.exec(pathname)?.[1];
    if (of) {
      reads.push(of);
      const after = Number(searchParams.get("after") ?? 0);
      return Response.json({
        messages: stored[of]!.filter((m) => m.seq > after),
        has_more: false,
        next_cursor: 0,
      });
    }
    return Response.json({
      conversations: Object.entries(stored).map(([id, all]) =>
        chatOf(id, all.at(-1)!.seq),
      ),
      sessions: [],
      approvals: [],
    });
  });
  let chat!: Chat, side: Message[] | undefined;
  function Probe({ beside }: { beside?: Conversation }) {
    chat = useChat(true, KERNEL);
    side = useMessages(chat, beside).messages;
    return null;
  }
  const texts = (messages: Message[] | undefined) =>
    messages?.map((m) => m.text);
  const said = (id: string, seq: number) => {
    stored[id]!.push(message(id, seq));
    heard!.event({
      event_id: crypto.randomUUID(),
      type: "message.created",
      conversation_id: id,
      message_id: `${id}-${seq}`,
      seq,
    });
  };
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Probe beside={chatOf("birch", 1)} />));
    await act(async () => chat.select(chatOf("aspen", 2)));
    expect(texts(chat.messages)).toEqual(["aspen 1", "aspen 2"]);
    expect(texts(side)).toEqual(["birch 1"]);

    // A message in the chat beside is read there, and changes nothing in the selected one.
    await act(async () => said("birch", 2));
    expect(texts(side)).toEqual(["birch 1", "birch 2"]);
    expect(texts(chat.messages)).toEqual(["aspen 1", "aspen 2"]);

    // Selecting the chat shown beside takes what is loaded of it, and leaving the selection
    // keeps it while the view beside still shows it.
    reads.length = 0;
    await act(async () => chat.select(chatOf("birch", 2)));
    expect(texts(chat.messages)).toEqual(["birch 1", "birch 2"]);
    expect(reads).toEqual([]);
    expect(chat.messagesOf("aspen")).toEqual([]);
    await act(async () => chat.select(undefined));
    expect(texts(side)).toEqual(["birch 1", "birch 2"]);

    // Once no view shows it, the chat is no longer read as it changes.
    await act(async () => root.render(<Probe />));
    expect(chat.messagesOf("birch")).toEqual([]);
    reads.length = 0;
    await act(async () => said("birch", 3));
    expect(reads).toEqual([]);
  } finally {
    await act(async () => root.unmount());
  }
});
