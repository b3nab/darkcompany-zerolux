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
  // A frame lasts what a screen's does: what is drawn a part a frame is seen part by part.
  requestAnimationFrame: (frame: (now: number) => void) =>
    setTimeout(() => frame(performance.now()), 16),
  cancelAnimationFrame: (frame: ReturnType<typeof setTimeout>) =>
    clearTimeout(frame),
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
  browser.Element.prototype.getBoundingClientRect = bounds;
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

// Where each part is, as a page would lay them out: a thousand pixels apart, the part
// `reading` at the top of what is seen. happy-dom lays nothing out.
let reading = 19;
const bounds = browser.Element.prototype.getBoundingClientRect;
browser.Element.prototype.getBoundingClientRect = function (this: Element) {
  const at = Number(
    this.closest("[data-at]")?.getAttribute("data-at") ?? reading,
  );
  const top = (at - reading) * 1000;
  return {
    top,
    bottom: top + 900,
    left: 0,
    right: 800,
    width: 800,
    height: 900,
    x: 0,
    y: top,
    toJSON: () => ({}),
  };
} as never;

let view: HTMLElement;
/** A record of `parts` parts in a view that scrolls, its reader at the last of them. */
async function shown(parts = blocks) {
  reading = parts.length - 1;
  view = document.body.appendChild(document.createElement("div"));
  view.style.overflowY = "auto";
  root = createRoot(view.appendChild(document.createElement("div")));
  await act(async () => root!.render(<SessionBlocks blocks={parts} />));
}
const near = (at: number, isIntersecting: boolean) =>
  act(async () => Seen.all[0]!.tell([{ target: plain(at)!, isIntersecting }]));
/** The reader turns the wheel over the view for as long as `during` lasts. */
async function turning(during: () => Promise<void>) {
  const wheel = () => view.dispatchEvent(new browser.Event("wheel") as never);
  wheel();
  const timer = setInterval(wheel, 40);
  try {
    await during();
  } finally {
    clearInterval(timer);
  }
}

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

test("while the reader moves the view, a part that stays near what is seen is drawn whole, and stays so; one only passed is not", async () => {
  await shown();
  await turning(async () => {
    // Passed by a fast scroll: near, then no longer, before it was drawn.
    await near(3, true);
    await wait(30);
    await near(3, false);
    await wait(300);
    expect(plain(3)).not.toBeNull();
    // Near, and staying so.
    await near(5, true);
    await wait(300);
    expect(plain(5)).toBeNull();
    expect(whole(5)).not.toBeNull();
    // Nothing else was drawn ahead while the wheel turned.
    expect(document.querySelectorAll("[data-far]")).toHaveLength(11);
  });
});

test("once the reader leaves the view alone, the parts around what is seen are drawn whole, the nearest first, and no farther than a few screens", async () => {
  await shown();
  const left = () =>
    [...document.querySelectorAll("[data-far]")].map((part) =>
      Number(part.parentElement!.getAttribute("data-at")),
    );
  await turning(() => wait(300));
  expect(left()).toHaveLength(12);
  // Left alone: part by part, and never one farther before one nearer.
  const seen = new Set<number>();
  for (let step = 0; step < 40; step++) {
    await wait(25);
    const plain = left();
    seen.add(plain.length);
    expect(plain).toEqual(plain.map((_, at) => at));
  }
  // Those ten screens away and more stay their words alone.
  expect(left()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  expect(seen.size).toBeGreaterThan(2);
});

test("far from what is seen again, words drawn whole go back to being their words alone, each as tall as it was; the latest stay", async () => {
  // Thirty parts: the latest eight are whole at once, three more once the view rests.
  await shown(
    Array.from({ length: 30 }, (_, at) => ({
      key: `${at}.0`,
      time: null,
      kind: "text" as const,
      text: words(at),
      at,
    })),
  );
  await wait(700);
  for (const at of [19, 20, 21]) expect(plain(at)).toBeNull();
  // The reader is at the record's beginning now, twenty screens up, and goes on turning
  // the wheel: what they left far below is its words again all the same.
  await turning(async () => {
    reading = 0;
    await wait(900);
    expect(plain(21)).not.toBeNull();
    expect(whole(21)).toBeNull();
  });
  await wait(1200);
  // What is around them there is whole; what they left far below is its words again.
  for (const at of [0, 5, 10]) expect(plain(at)).toBeNull();
  for (const at of [19, 20, 21]) {
    expect(whole(at)).toBeNull();
    expect(plain(at)!.textContent).toBe(words(at));
    expect((plain(at) as unknown as HTMLElement).style.height).toBe("900px");
  }
  // The latest, where a reader comes back to, are whole however far they went.
  for (const at of [22, 29]) expect(plain(at)).toBeNull();
  // Back near one that rests, it is drawn again.
  await turning(async () => {
    reading = 21;
    await near(21, true);
    await wait(300);
  });
  expect(plain(21)).toBeNull();
  expect(whole(21)).not.toBeNull();
});
