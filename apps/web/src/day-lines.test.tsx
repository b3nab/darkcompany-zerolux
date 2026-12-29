import { expect, jest, mock, test } from "bun:test";
import { act } from "react";
import type { Chat, ChatEvent, DayLines } from "@zerolux/chat";
import { shiftNotice } from "../../../packages/chat/src/shift";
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
      reads.push(Date.now() - Number(searchParams.get("from")));
      // The kernel closes a stroke cut off before it receives the request.
      const now = Date.now() + 40;
      const to = Number(searchParams.get("to"));
      const working = lines.sessions.s1?.[0];
      if (working?.kind === "working" && to < now)
        return Response.json({
          now,
          lines: { ...lines, sessions: { s1: [{ ...working, to }] } },
        });
      return Response.json({ now, lines });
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

test("two views of a busy day share a refresh and catch up once after a slow read", async () => {
  const kernel = "https://busy.example.test";
  const pending: PromiseWithResolvers<Response>[] = [];
  setKernelFetch(async () => {
    const read = Promise.withResolvers<Response>();
    pending.push(read);
    return read.promise;
  });
  const sessions = Object.fromEntries(
    Array.from({ length: 400 }, (_, i) => [
      String(i),
      [{ kind: "working", from: 100, to: null }],
    ]),
  );
  const finish = (index: number) =>
    act(async () => {
      pending[index]!.resolve(
        Response.json({ lines: { sessions, chats: { c: [index] } } }),
      );
    });
  function Page({ chat }: { chat: Chat }) {
    const { lines } = useDayLines(chat, true, LINE_DAY, kernel);
    return <output>{lines.chats.c?.[0]}</output>;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  const draw = (seq: number) => {
    const chat = { conversations: [{ id: "c", last_seq: seq }] } as Chat;
    return act(async () =>
      root.render(
        <>
          <Page chat={chat} />
          <Page chat={chat} />
        </>,
      ),
    );
  };
  const change = () =>
    act(async () => {
      for (let i = 0; i < 20; i++) shiftNotice(kernel);
      jest.advanceTimersByTime(2000);
    });
  jest.useFakeTimers();
  try {
    await draw(1);
    expect(pending).toHaveLength(1);
    await finish(0);
    await change();
    await finish(1);
    expect(pending).toHaveLength(2);
    await draw(2);
    await finish(2);
    expect(pending).toHaveLength(3);
    await change();
    await change();
    expect(pending).toHaveLength(4);
    await finish(3);
    expect(pending).toHaveLength(5);
    await finish(4);
    expect(
      [...host.querySelectorAll("output")].map((o) => Number(o.value)),
    ).toEqual([4, 4]);
  } finally {
    await act(async () => root.unmount());
    jest.useRealTimers();
    setKernelFetch();
  }
});

test("a missed stop recovers on the next clock tick without needing another shift notice", async () => {
  const kernel = "https://recover.example.test";
  let reads = 0;
  setKernelFetch(async () => {
    if (++reads === 2) throw new Error();
    const stroke = { kind: "working", from: 100, to: reads === 1 ? null : 200 };
    return Response.json({ lines: { sessions: { s: [stroke] }, chats: {} } });
  });
  let shown: DayLines;
  function Page() {
    shown = useDayLines(
      { conversations: [] } as unknown as Chat,
      true,
      LINE_DAY,
      kernel,
    ).lines;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const tick = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
  jest.useFakeTimers();
  try {
    await act(async () => root.render(<Page />));
    shiftNotice(kernel);
    await tick(2000);
    expect(reads).toBe(2);
    expect(shown!.sessions.s![0]!.to).toBeNull();
    await tick(15000);
    expect(shown!.sessions.s![0]!.to).toBe(200);
    await tick(30000);
    expect(reads).toBe(3);
  } finally {
    await act(async () => root.unmount());
    jest.useRealTimers();
    setKernelFetch();
  }
});

test("a longer range keeps the day's lines while loading, but a different kernel or a disabled view starts empty", async () => {
  const pending = Promise.withResolvers<void>();
  const first = "https://first.example.test";
  const second = "https://second.example.test";
  const initial = { sessions: {}, chats: { c: [100] } };
  let fetched = false;
  setKernelFetch(async () => {
    if (fetched) await pending.promise;
    fetched = true;
    return Response.json({ lines: initial });
  });
  const chat = { conversations: [] } as unknown as Chat;
  let shown: ReturnType<typeof useDayLines>;
  function Page({
    kernel,
    enabled,
    back,
  }: {
    kernel: string;
    enabled: boolean;
    back: number;
  }) {
    shown = useDayLines(chat, enabled, back, kernel);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const draw = (kernel: string, back: number, enabled = true) =>
    act(async () =>
      root.render(<Page kernel={kernel} back={back} enabled={enabled} />),
    );
  try {
    await draw(first, LINE_DAY);
    expect(shown!.known).toBe(true);
    await draw(first, LINE_DAY * 2);
    expect(shown!.known).toBe(false);
    expect(shown!.lines).toEqual(initial);
    await draw(second, LINE_DAY * 2);
    expect(shown!.known).toBe(false);
    expect(shown!.lines.chats).toEqual({});
    await draw(first, LINE_DAY, false);
    expect(shown!.lines.chats).toEqual({});
  } finally {
    await act(async () => root.unmount());
    pending.resolve();
    setKernelFetch();
  }
});
