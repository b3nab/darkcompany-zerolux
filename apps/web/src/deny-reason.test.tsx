import { afterAll, expect, test } from "bun:test";

import { Window } from "happy-dom";
const browser = new Window({ url: "https://fixture.example.test" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  matchMedia: browser.matchMedia.bind(browser),
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  Element: browser.Element,
  Node: browser.Node,
  ShadowRoot: browser.ShadowRoot,
  ResizeObserver: browser.ResizeObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ApprovalCard } = await import("./ApprovalCard");

const OWNER = "0b7c2f1e-0000-4000-8000-000000000001";
const ASPEN = "0b7c2f1e-0000-4000-8000-0000000000a1";
const actors = [
  { id: OWNER, name: "Owner", kind: "human", owner_id: null, archived: false },
  { id: ASPEN, name: "aspen", kind: "agent", owner_id: OWNER, archived: false },
];
const approval = {
  id: "a1",
  actor_id: ASPEN,
  session_id: "s-aspen",
  conversation_id: null,
  delivery_id: null,
  kind: "permission",
  summary: "Run bun test",
  details: { command: "bun test" },
  status: "pending",
  decision: null,
  scope: null,
  reason: null,
  answer: null,
  native_request_id: "native-a1",
  created_at: 1,
};
const chat = {
  sessions: [{ id: "s-aspen", owner_id: OWNER, shared: null, actor_id: ASPEN }],
  conversations: [],
  decide: async () => {},
};

async function open() {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(() =>
    root.render(
      h(ApprovalCard, {
        approval: approval as never,
        chat: chat as never,
        actors: actors as never,
        busy: false,
        perform: async () => true,
      }),
    ),
  );
  const reason = () =>
    host.querySelector('input[aria-label="Reason"]') as HTMLInputElement;
  return { host, root, reason };
}

test("a deny reason being written is found again when the request is shown again", async () => {
  const first = await open();
  expect(first.reason()).not.toBeNull();
  await act(() => {
    const input = first.reason();
    Object.getOwnPropertyDescriptor(
      browser.HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "not on the shared machine, use the sandbox");
    input.dispatchEvent(
      new browser.Event("input", { bubbles: true }) as unknown as Event,
    );
  });
  expect(first.reason().value).toBe(
    "not on the shared machine, use the sandbox",
  );
  // The person opens another session, then comes back to this one.
  await act(() => first.root.unmount());
  const again = await open();
  expect(again.reason().value).toBe(
    "not on the shared machine, use the sandbox",
  );
  await act(() => again.root.unmount());
});
