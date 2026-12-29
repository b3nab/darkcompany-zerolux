import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Chat } from "@zerolux/chat";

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
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: (handlers: {
    status: (status: "live") => void;
    sync: () => void;
  }) => {
    handlers.status("live");
    handlers.sync();
    return () => {};
  },
}));

const { createRoot } = await import("react-dom/client");
const { setKernelFetch, useChat } = await import("@zerolux/chat");

afterAll(() => {
  setKernelFetch();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
});

const KERNEL = "https://fixture.example.test";

test("words written to an agent go to the agent, and show in the session the kernel says took them", async () => {
  const writes: { path: string; body: unknown }[] = [];
  let answers = "s-shown";
  setKernelFetch(async (url, init) => {
    const { pathname } = new URL(url, KERNEL);
    if (init?.method === "POST") {
      writes.push({
        path: pathname.slice("/api".length),
        body: JSON.parse(String(init.body)),
      });
      return Response.json({
        session: { id: answers, status: "connected" },
        created: answers !== "s-shown",
      });
    }
    return Response.json({ conversations: [], approvals: [], sessions: [] });
  });
  let chat!: Chat;
  function Probe() {
    chat = useChat(true, KERNEL);
    return null;
  }
  const waiting = (session: string) =>
    chat.sentInputs(session, [], []).map((input) => input.text);
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Probe />));

    // With nothing chosen, only the words go: the kernel takes the agent's last session.
    let taken!: Awaited<ReturnType<Chat["inputAgent"]>>;
    await act(async () => {
      taken = await chat.inputAgent("a-1", "Go on", { shown: "s-shown" });
    });
    expect(writes).toEqual([
      { path: "/actors/a-1/input", body: { text: "Go on", mode: "queue" } },
    ]);
    expect(taken).toMatchObject({ session: { id: "s-shown" }, created: false });
    expect(waiting("s-shown")).toEqual(["Go on"]);

    // In another folder, where it has no session: the words show in the one that was started.
    answers = "s-new";
    await act(async () => {
      taken = await chat.inputAgent("a-1", "Start over", {
        shown: "s-shown",
        folder: "/work/other",
        mode: "steer",
      });
    });
    expect(writes[1]).toEqual({
      path: "/actors/a-1/input",
      body: {
        text: "Start over",
        mode: "steer",
        folder: "/work/other",
      },
    });
    expect(taken).toMatchObject({ session: { id: "s-new" }, created: true });
    expect(waiting("s-new")).toEqual(["Start over"]);
    expect(waiting("s-shown")).toEqual(["Go on"]);
  } finally {
    await act(async () => root.unmount());
  }
});

test("failed decisions stay with their requests and only an explicit retry is marked sent again", async () => {
  const requests = [
    { id: "p", status: "pending" },
    { id: "q", status: "pending" },
  ];
  const sent: string[] = [];
  setKernelFetch(async (url, init) => {
    if (init?.method !== "POST")
      return Response.json({
        conversations: [],
        approvals: requests,
        sessions: [],
      });
    const path = new URL(url, KERNEL).pathname;
    sent.push(path);
    if (sent.length === 1) return new Response(null, { status: 503 });
    return Response.json({
      approval: { id: path.split("/").at(-2), status: "decided" },
    });
  });
  let chat!: Chat;
  function Probe() {
    chat = useChat(true, KERNEL);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => {
      await expect(chat.decide("p", "allow")).rejects.toThrow();
    });
    expect(chat.approvals[0]).toMatchObject({
      status: "pending",
      submission: "failed",
    });
    await act(async () => chat.answer("q", { declined: true }));
    expect(chat.approvals[1]!.submission).toBeUndefined();
    await act(async () => chat.decide("p", "allow"));
    expect(chat.approvals[0]).toMatchObject({
      status: "decided",
      submission: "resent",
    });
    expect(sent).toEqual([
      "/api/chat/approvals/p/decision",
      "/api/chat/approvals/q/answer",
      "/api/chat/approvals/p/decision",
    ]);
  } finally {
    await act(async () => root.unmount());
  }
});
