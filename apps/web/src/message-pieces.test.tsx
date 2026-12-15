import { afterAll, afterEach, expect, test } from "bun:test";
import { act, useEffect } from "react";
import { Window } from "happy-dom";
import type { UiContext, UiPiece } from "@zerolux/chat";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  Node: browser.Node,
  NodeFilter: browser.NodeFilter,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  SVGElement: browser.SVGElement,
  ShadowRoot: browser.ShadowRoot,
  Document: browser.Document,
  DocumentFragment: browser.DocumentFragment,
  Event: browser.Event,
  MouseEvent: browser.MouseEvent,
  KeyboardEvent: browser.KeyboardEvent,
  PointerEvent: browser.PointerEvent,
  FocusEvent: browser.FocusEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  IntersectionObserver: browser.IntersectionObserver,
  DOMRect: browser.DOMRect,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  matchMedia: browser.matchMedia.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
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
const { MessageActions, nativeViews } = await import("./extension-view");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const click = (control: Element | null | undefined) =>
  act(async () => (control as HTMLElement).click());
const settle = () => act(async () => Bun.sleep(5));

test("a message's piece that is a view opens about the message, anew each time it is chosen", async () => {
  // The app's own view for the piece: what it was opened about, and how often it began.
  let began = 0;
  nativeViews["aspen.projects/message"] = ({
    context,
  }: {
    context: UiContext;
  }) => {
    useEffect(() => void began++, []);
    return <p data-about={JSON.stringify(context)} />;
  };
  const piece: UiPiece = {
    extension: "aspen.projects",
    space: "message",
    name: "message",
    title: "New task",
    view: { kind: "native" },
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MessageActions
        pieces={[piece]}
        context={{ session_id: "s-1", at: 120 }}
      />,
    ),
  );
  const about = () =>
    [...document.querySelectorAll("[data-about]")].map((shown) =>
      JSON.parse(shown.getAttribute("data-about")!),
    );
  expect(about()).toEqual([]);
  const choose = async () => {
    await click(document.querySelector('[aria-haspopup="menu"]'));
    await settle();
    await click(document.querySelector('[role="menuitem"]'));
    await settle();
  };
  await choose();
  expect(about()).toEqual([{ session_id: "s-1", at: 120 }]);
  expect(began).toBe(1);
  // Chosen again, as after its sheet closed: the view begins again.
  await choose();
  expect(about()).toHaveLength(1);
  expect(began).toBe(2);
});
