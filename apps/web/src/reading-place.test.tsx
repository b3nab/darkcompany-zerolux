import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";

/** What tells a view its content changed size: here, told by the test. */
class Resized {
  static all: Resized[] = [];
  constructor(public tell: () => void) {
    Resized.all.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}
class Seen {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  ResizeObserver: Resized,
  IntersectionObserver: Seen,
  getComputedStyle: browser.getComputedStyle.bind(browser),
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
const { useReadingPlace } = await import("./reading");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  Resized.all = [];
});
afterAll(async () => {
  browser.Element.prototype.getBoundingClientRect = bounds;
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

// A page happy-dom does not lay out: twenty parts one under the other, each as tall as
// `tall` says, in a view 900 px high scrolled to where its own `scrollTop` says, under the
// space their list has above it.
const tall = Array.from({ length: 20 }, () => 1000);
let view: HTMLElement;
let list: HTMLElement;
const space = () => parseFloat(list?.style.marginTop || "0");
const bounds = browser.Element.prototype.getBoundingClientRect;
browser.Element.prototype.getBoundingClientRect = function (this: Element) {
  const at = this.getAttribute("data-part");
  const box = (top: number, height: number) => ({
    top,
    bottom: top + height,
    left: 0,
    right: 800,
    width: 800,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
  if (at === null) return box(0, 900);
  const above = tall.slice(0, Number(at)).reduce((sum, h) => sum + h, 0);
  return box(above - view.scrollTop + space(), tall[Number(at)]!);
} as never;

function Read() {
  // Its reader is somewhere in it, not at its end.
  const reading = useReadingPlace(false);
  return (
    <div
      ref={(element) => {
        if (element) view = element;
        return reading.scroller(element);
      }}
      onScroll={reading.onScroll}
    >
      <div
        ref={(element) => {
          if (element) list = element;
          return reading.list(element);
        }}
      >
        {tall.map((_, at) => (
          <div key={at} data-part={at} />
        ))}
      </div>
    </div>
  );
}
async function shown() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<Read />));
  Object.defineProperty(view, "clientHeight", { value: 900 });
  Object.defineProperty(view, "scrollHeight", {
    get: () => tall.reduce((sum, h) => sum + h, 0) + space(),
  });
}
/** The reader scrolls the view to `top`, and the view hears of it. */
const scrolled = (top: number) =>
  act(async () => {
    view.scrollTop = top;
    view.dispatchEvent(new browser.Event("scroll") as never);
  });
/** What the view watches changed size, and it hears of it. */
const resized = () =>
  act(async () => {
    for (const watch of Resized.all) watch.tell();
  });
/** The reader leaves the view alone for a moment. */
const alone = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 280));
  });
/** How far below the top of the view the part `at` starts. */
const where = (at: number) =>
  view.querySelector(`[data-part="${at}"]`)!.getBoundingClientRect().top;

test("while the reader moves the view, a part that grows above what is read moves nothing under them, and their scroll is not written", async () => {
  await shown();
  tall.fill(1000);
  await scrolled(5000);
  expect(where(5)).toBe(0);
  // In one frame: a part above grows by 240, and the reader's wheel goes up by 90. The
  // scroll is told first, what changed size after it.
  tall[1] = 1240;
  await scrolled(4910);
  await resized();
  // What they read is where their wheel alone would have it: 90 lower, not 330.
  expect(where(5)).toBe(90);
  // The scroll is theirs while they move it: what grew is in the list's own space.
  expect(view.scrollTop).toBe(4910);
  // Left alone, the space goes into the scroll, and nothing moves.
  await alone();
  expect(list.style.marginTop).toBe("");
  expect(view.scrollTop).toBe(5150);
  expect(where(5)).toBe(90);
  // A part above that shrinks while nothing scrolls: the scroll takes it at once.
  tall[2] = 37;
  await resized();
  expect(view.scrollTop).toBe(5150 - 963);
  expect(where(5)).toBe(90);
});

test("near the top of the list, the scroll takes at once what changed size above what is read", async () => {
  await shown();
  tall.fill(1000);
  await scrolled(2000);
  tall[0] = 1240;
  await scrolled(1910);
  await resized();
  expect(list.style.marginTop).toBe("");
  expect(view.scrollTop).toBe(2150);
  expect(where(2)).toBe(90);
});

test("the list's own space is never seen at its top: as the reader nears it, it goes into the scroll", async () => {
  await shown();
  tall.fill(1000);
  await scrolled(8000);
  // A part above shrinks by 963 while the reader goes up: that much space is above the list.
  tall[1] = 37;
  await scrolled(7910);
  expect(view.scrollTop).toBe(7910);
  expect(where(8)).toBe(90);
  // They go on up, to within a screen of it.
  await scrolled(1500);
  expect(list.style.marginTop).toBe("");
  expect(view.scrollTop).toBe(1500 - 963);
  // What is on the screen is what their scroll brought there.
  expect(where(1)).toBe(1000 - (1500 - 963));
  await resized();
  expect(view.scrollTop).toBe(1500 - 963);
});

test("a part that starts above the view and changes size moves nothing below it", async () => {
  await shown();
  tall.fill(1000);
  // The fifth part starts above the view; the sixth starts in it, half a screen down.
  await scrolled(4500);
  await alone();
  expect(where(5)).toBe(500);
  tall[4] = 700;
  await resized();
  expect(where(5)).toBe(500);
  expect(view.scrollTop).toBe(4200);
});

test("a part that fills the view is the one read: it stays where it is as what is above it grows", async () => {
  tall.fill(1000);
  tall[4] = 3000;
  await shown();
  await scrolled(4100);
  await alone();
  expect(where(4)).toBe(-100);
  tall[1] = 1240;
  await resized();
  expect(where(4)).toBe(-100);
  expect(view.scrollTop).toBe(4340);
});

test("a scroll alone is the reader's: nothing puts it back", async () => {
  await shown();
  tall.fill(1000);
  await scrolled(5000);
  await scrolled(4000);
  await resized();
  expect(view.scrollTop).toBe(4000);
  await alone();
  expect(view.scrollTop).toBe(4000);
});
