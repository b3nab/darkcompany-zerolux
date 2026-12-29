import { afterEach, expect, mock, test } from "bun:test";
import { act } from "react";
import type { Chat, ChatEvent, ChatSession } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
let emit: (event: ChatEvent) => void;
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: (handlers: {
    event: typeof emit;
    status: (now: string) => void;
    sync: () => void;
  }) => {
    emit = handlers.event;
    handlers.status("live");
    handlers.sync();
    return () => {};
  },
}));
const { createRoot } = await import("react-dom/client");
const { setKernelFetch, useChat } = await import("@zerolux/chat");
afterEach(() => setKernelFetch());

test("sessions read while one of them writes keep what it wrote meanwhile, and take a later answer", async () => {
  const session = (end: string, output_at: number) =>
    ({
      id: "s",
      title: "Task",
      status: "connected",
      activity: "working",
      summary: end,
      output_at,
    }) as ChatSession;
  let answer = session("first", 1);
  let held: Promise<void> | undefined;
  setKernelFetch(async (url) => {
    const path = new URL(url, "https://fixture.example.test").pathname;
    if (!path.endsWith("/sessions"))
      return Response.json({
        conversations: [],
        approvals: [],
        messages: [],
        sessions: [],
      });
    const sessions = [answer];
    await held;
    return Response.json({ sessions });
  });
  let chat!: Chat;
  function View() {
    chat = useChat(true);
    return null;
  }
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  await act(async () => root.render(<View />));
  const shown = () => chat.sessions[0]?.summary;
  expect(shown()).toBe("first");

  // Read now, answered once it has written more.
  let release = () => {};
  held = new Promise((resolve) => (release = resolve));
  await act(async () =>
    emit({ type: "session.changed", event_id: "a", session_id: "s" }),
  );
  await act(async () =>
    emit({
      type: "session.output",
      event_id: "b",
      session_id: "s",
      end: 9,
      output_at: 5,
      summary: "second",
    }),
  );
  await act(async () => release());
  expect(chat.sessions[0]).toMatchObject({ summary: "second", output_at: 5 });

  held = undefined;
  answer = session("third", 7);
  await act(async () =>
    emit({ type: "session.changed", event_id: "c", session_id: "s" }),
  );
  expect(shown()).toBe("third");
  await act(async () => root.unmount());
});
