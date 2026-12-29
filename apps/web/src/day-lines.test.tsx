import { expect, jest, mock, test } from "bun:test";
import { act } from "react";
import type { ChatEvent, DayLines } from "@zerolux/chat";
import { testWindow } from "./test-window";

testWindow();
type Heard = { event: (event: ChatEvent) => void; sync: () => void };
let heard: Heard;
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: (handlers: Heard & { status: (status: "live") => void }) => {
    heard = handlers;
    handlers.status("live");
    handlers.sync();
    return () => {};
  },
}));

const { createRoot } = await import("react-dom/client");
const { setKernelFetch, useChat, useDayLines, LINE_DAY } =
  await import("@zerolux/chat");

test("the day lines follow shift notices and recover changes after reconnecting", async () => {
  const kernel = "https://fixture.example.test";
  const reads: number[] = [];
  const lines: DayLines = {
    sessions: { s1: [{ kind: "working", from: 100, to: null }] },
    chats: {},
  };
  setKernelFetch(async (url) => {
    const address = new URL(url);
    if (address.pathname === "/api/shift") {
      const { searchParams } = address;
      reads.push(
        Number(searchParams.get("to")) - Number(searchParams.get("from")),
      );
      return Response.json({ lines });
    }
    return Response.json({ conversations: [], sessions: [], approvals: [] });
  });
  let shown: DayLines;
  function Page() {
    const chat = useChat(true, kernel);
    shown = useDayLines(chat, true, LINE_DAY, kernel).lines;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  jest.useFakeTimers();
  try {
    await act(async () => root.render(<Page />));
    const tick = () => act(async () => jest.advanceTimersByTime(2000));
    await tick();
    expect(reads.at(-1)).toBe(LINE_DAY);
    expect(shown!).toEqual(lines);
    const read = reads.length;
    lines.sessions.s1 = [{ kind: "failed", from: 200, to: 300 }];
    await act(async () => {
      heard.event({
        event_id: crypto.randomUUID(),
        type: "shift.changed",
        session_id: "s1",
      });
      heard.event({
        event_id: crypto.randomUUID(),
        type: "shift.changed",
        session_id: "s1",
      });
    });
    await tick();
    expect(reads.length).toBe(read + 1);
    expect(shown!).toEqual(lines);
    lines.sessions.s1 = [];
    await act(async () => heard.sync());
    await tick();
    expect(reads.length).toBe(read + 2);
    expect(shown!).toEqual(lines);
  } finally {
    await act(async () => root.unmount());
    jest.useRealTimers();
    setKernelFetch();
  }
});
