import { afterAll, expect, mock, test } from "bun:test";
import { act, createElement } from "react";
import { Window } from "happy-dom";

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
  connectRealtime: (handlers: { status: (s: "live") => void }) => {
    handlers.status("live");
    return () => {};
  },
}));

const { createRoot } = await import("react-dom/client");
const { keepUnsentIn, setKernelFetch, unsentFor, useChat } =
  await import("@zerolux/chat");

afterAll(() => {
  setKernelFetch();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
});

const KERNEL = "https://fixture.example.test";

test("an input its kernel refused, kept through a restart, is not let go for an earlier input with the same words", async () => {
  setKernelFetch(async () =>
    Response.json({ conversations: [], approvals: [], sessions: [] }),
  );
  // Before the app closed: "go on" went (after 5) and arrived; "go on" again (after 6) was
  // refused.
  let saved = "";
  keepUnsentIn(
    [
      {
        kernel: KERNEL,
        input: {
          id: "second",
          session_id: "s1",
          text: "go on",
          images: [],
          mode: "queue",
          after: 6,
          status: "failed",
          error: "Refused",
        },
      },
    ],
    (all) => (saved = JSON.stringify(all)),
  );
  let chat!: ReturnType<typeof useChat>;
  function Probe() {
    chat = useChat(true, KERNEL);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(createElement(Probe)));
    // The session shows its record: the first "go on", the one that arrived.
    const shown = chat.sentInputs(
      "s1",
      [
        {
          key: "10:0",
          time: null,
          kind: "input",
          text: "go on",
          chat: null,
          at: 10,
        },
      ],
      [],
    );
    expect(shown.map((input) => input.id)).toEqual(["second"]);
    expect(unsentFor(KERNEL).map((input) => input.id)).toEqual(["second"]);
    // What it keeps for the next restart has it still.
    expect(saved === "" || saved.includes('"second"')).toBe(true);
  } finally {
    await act(async () => root.unmount());
  }
});
