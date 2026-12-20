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
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

// A page happy-dom does not lay out: twenty parts one under the other, each as tall as
// `tall` says, in a view 900 px high scrolled to where its own `scrollTop` says.
const tall = Array.from({ length: 20 }, () => 1000);
let view: HTMLElement;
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
  return box(above - view.scrollTop, tall[Number(at)]!);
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
      <div ref={reading.list}>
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
    get: () => tall.reduce((sum, h) => sum + h, 0),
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

test("a part that grows above what is read moves nothing under the reader, though their scroll is heard of first", async () => {
  await shown();
  tall.fill(1000);
  await scrolled(5000);
  // In one frame: a part above grows by 240, and the reader's wheel goes up by 90. The
  // scroll is told first, what changed size after it.
  tall[1] = 1240;
  await scrolled(4910);
  await resized();
  // What they read is where their wheel alone would have it: 90 lower, not 330.
  expect(view.scrollTop).toBe(5150);
  // And a part above that shrinks while nothing scrolls.
  tall[2] = 37;
  await resized();
  expect(view.scrollTop).toBe(5150 - 963);
});

test("a scroll alone is the reader's: nothing puts it back", async () => {
  await shown();
  tall.fill(1000);
  await scrolled(5000);
  await scrolled(4000);
  await resized();
  expect(view.scrollTop).toBe(4000);
});
