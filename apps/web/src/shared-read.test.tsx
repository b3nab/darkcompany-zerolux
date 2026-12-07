import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  Event: browser.Event,
  MutationObserver: browser.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.keys(globals).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
for (const [key, value] of Object.entries(globals))
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });

const { createRoot } = await import("react-dom/client");
const { setKernelFetch, threadsNotice, useAgentThread } =
  await import("@zerolux/chat");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  setKernelFetch();
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const kernel = "http://192.0.2.10:4310/w/ws-a";

test("a notice reads again only what a screen shows: with no agent in view, no agent's thread is asked for", async () => {
  const asked: string[] = [];
  setKernelFetch(async (url) => {
    asked.push(url.slice(`${kernel}/api`.length));
    return Response.json({ chapters: [], current: null });
  });
  function View({ agent }: { agent?: string }) {
    useAgentThread(agent, kernel);
    return null;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<View />));
  await act(async () => threadsNotice(kernel));
  expect(asked).toEqual([]);

  // An agent in view: its thread is read, and read again at a notice.
  await act(async () => root!.render(<View agent="aspen" />));
  asked.length = 0;
  await act(async () => threadsNotice(kernel));
  expect(asked).toEqual(["/actors/aspen/thread"]);

  // Out of view again: the next notice asks for nothing.
  await act(async () => root!.render(<View />));
  asked.length = 0;
  await act(async () => threadsNotice(kernel));
  expect(asked).toEqual([]);
});
