import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { SessionBlock } from "@zerolux/chat";

/** What tells a page which of its elements are near what is seen: here, told by the test. */
class Seen {
  static all: Seen[] = [];
  watched = new Set<Element>();
  constructor(
    public tell: (
      entries: { target: Element; isIntersecting: boolean }[],
    ) => void,
  ) {
    Seen.all.push(this);
  }
  observe(element: Element) {
    this.watched.add(element);
  }
  unobserve(element: Element) {
    this.watched.delete(element);
  }
  disconnect() {
    this.watched.clear();
  }
}

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  matchMedia: browser.matchMedia.bind(browser),
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IntersectionObserver: Seen,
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
const { SessionBlocks } = await import("@/components/session-blocks");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  Seen.all = [];
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const words = (at: number) =>
  `Words of part ${at}, with **marks** of their own.`;
const blocks: SessionBlock[] = Array.from({ length: 20 }, (_, at) => ({
  key: `${at}.0`,
  time: null,
  kind: "text",
  text: words(at),
  at,
}));
const part = (at: number) => document.querySelector(`[data-at="${at}"]`)!;
/** Still its plain words, not drawn whole. */
const plain = (at: number) => part(at).querySelector("[data-far]");
/** Drawn whole: its marks are what they mean. */
const whole = (at: number) =>
  part(at).querySelector('[data-streamdown="strong"]');
const wait = (ms: number) => act(async () => Bun.sleep(ms));

async function shown() {
  const view = document.body.appendChild(document.createElement("div"));
  view.style.overflowY = "auto";
  root = createRoot(view.appendChild(document.createElement("div")));
  await act(async () => root!.render(<SessionBlocks blocks={blocks} />));
}
const near = (at: number, isIntersecting: boolean) =>
  act(async () => Seen.all[0]!.tell([{ target: plain(at)!, isIntersecting }]));

test("the latest of a long record are drawn whole; the others are their plain words, in the page all the same", async () => {
  await shown();
  expect(document.querySelectorAll("[data-far]")).toHaveLength(12);
  for (const at of [12, 19]) {
    expect(plain(at)).toBeNull();
    expect(whole(at)).not.toBeNull();
  }
  // Far from what is seen, its words are there as they were written: to find, to select.
  expect(whole(0)).toBeNull();
  expect(plain(0)!.textContent).toBe(words(0));
});

test("a part that stays near what is seen is drawn whole, and stays so; one only passed is not", async () => {
  await shown();
  // Passed by a fast scroll: near, then no longer, before it was drawn.
  await near(3, true);
  await wait(30);
  await near(3, false);
  await wait(200);
  expect(plain(3)).not.toBeNull();
  // Near, and staying so.
  await near(5, true);
  await wait(200);
  expect(plain(5)).toBeNull();
  expect(whole(5)).not.toBeNull();
  expect(document.querySelectorAll("[data-far]")).toHaveLength(11);
});
