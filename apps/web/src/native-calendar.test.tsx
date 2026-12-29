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
  Event: browser.Event,
  KeyboardEvent: browser.KeyboardEvent,
  MouseEvent: browser.MouseEvent,
  PointerEvent: browser.PointerEvent,
  MutationObserver: browser.MutationObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  CSS: browser.CSS,
  DOMRect: browser.DOMRect,
  HTMLButtonElement: browser.HTMLButtonElement,
  ShadowRoot: browser.ShadowRoot,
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

// A grid laid out as a browser would: the hours' gutter 56 wide, then days 100 wide each,
// 56 pixels an hour from the top.
const HOUR = 56;
const element = browser.HTMLElement.prototype as unknown as {
  getBoundingClientRect: () => DOMRect;
  setPointerCapture: (id: number) => void;
};
const originals = ["getBoundingClientRect", "setPointerCapture"].map(
  (key) => [key, Object.getOwnPropertyDescriptor(element, key)] as const,
);
element.setPointerCapture = () => {};
element.getBoundingClientRect = function (this: HTMLElement) {
  const day = this.parentElement
    ? [...this.parentElement.children].indexOf(this) - 1
    : -1;
  const hours = this.getAttribute("role") === "gridcell" && day >= 0;
  return {
    left: hours ? 56 + day * 100 : 0,
    top: 0,
    width: hours ? 100 : 756,
    height: 24 * HOUR,
    right: 0,
    bottom: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
};

const { createRoot } = await import("react-dom/client");
const { TimeGrid } = await import("./native-calendar");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  for (const [key, descriptor] of originals)
    if (descriptor) Object.defineProperty(element, key, descriptor);
    else Reflect.deleteProperty(element, key);
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const days = ["2026-12-07", "2026-12-08", "2026-12-09"];
const review = {
  id: "review",
  title: "Review",
  start: "2026-12-07T10:00:00",
  end: "2026-12-07T11:00:00",
};

async function draw(props: Partial<Parameters<typeof TimeGrid>[0]>) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(<TimeGrid days={days} events={[]} now={null} {...props} />),
  );
  return host;
}

/** A press, a drag through the points given, and a release, as a mouse does it. */
async function drag(target: Element, points: [x: number, y: number][]) {
  const fire = (type: string, [x, y]: [number, number], on = target) =>
    act(async () => {
      on.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          button: 0,
          pointerId: 1,
          clientX: x,
          clientY: y,
        }),
      );
    });
  await fire("pointerdown", points[0]!);
  for (const point of points.slice(1)) await fire("pointermove", point);
  await fire("pointerup", points.at(-1)!);
  await act(async () => {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

const block = (host: Element, id: string) =>
  host.querySelector(`[data-anchor="${id}"]`)!;
const at = (hour: number) => hour * HOUR + 5;
const local = (moment: string) => new Date(moment).getTime();

const press = (key: string, modifiers: KeyboardEventInit = {}) =>
  act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...modifiers,
      }),
    );
  });
const focus = (target: Element) =>
  act(async () => (target as HTMLElement).focus());

test("the keyboard creates a timed range and an inclusive all-day range, with a chance to cancel", async () => {
  const made: string[][] = [];
  const host = await draw({ onCreate: (...range) => void made.push(range) });
  const [allDay, monday, tuesday] =
    host.querySelectorAll<HTMLElement>('[role="gridcell"]');
  await focus(monday!);
  await press("ArrowDown");
  await press("ArrowRight");
  expect(document.activeElement).toBe(tuesday!);
  await press("ArrowDown", { shiftKey: true });
  expect(host.querySelector("[role=status]")!.textContent).not.toBe("");
  expect(made).toEqual([]);
  await press("Enter");
  expect(made[0]!.map(local)).toEqual([
    new Date(2026, 11, 8, 8, 15).getTime(),
    new Date(2026, 11, 8, 9, 0).getTime(),
  ]);
  await focus(allDay!);
  await press("ArrowRight");
  await press("Escape");
  expect(host.querySelector("[role=status]")!.textContent).toBe("");
  expect(made).toHaveLength(1);
  await press("ArrowRight");
  await press("ArrowRight", { shiftKey: true });
  await press(" ");
  expect(made[1]).toEqual(days.slice(1));
});

test("keys move and resize an event only on confirmation, never a fixed event", async () => {
  const moves: string[][] = [];
  const host = await draw({
    events: [review, { ...review, fixed: true, id: "fixed" }],
    onMove: (...change) => void moves.push(change),
    onCreate: () => {
      throw new Error("event keys reached empty time");
    },
  });
  await focus(block(host, "fixed"));
  await press("ArrowDown");
  await press("Enter");
  await focus(block(host, "review"));
  await press("ArrowDown");
  await press("Escape");
  await press("Enter");
  await press("ArrowRight");
  await press("ArrowUp", { altKey: true });
  await press("ArrowDown", { shiftKey: true });
  expect(moves).toEqual([]);
  await press("Enter");
  expect(moves).toHaveLength(1);
  expect(moves[0]![0]).toBe(review.id);
  expect(moves[0]!.slice(1).map(local)).toEqual([
    new Date(2026, 11, 8, 9, 59).getTime(),
    new Date(2026, 11, 8, 11, 14).getTime(),
  ]);
  const updated = { ...review, start: moves[0]![1]!, end: moves[0]![2]! };
  await act(async () =>
    root!.render(<TimeGrid days={days} events={[updated]} now={null} />),
  );
  expect(document.activeElement).toBe(block(host, review.id));
  expect(host.querySelector('[role="gridcell"][tabindex="0"]')).toBeNull();
});

test("an event dragged to another day and hour moves there, as long as it was, and is not opened", async () => {
  const moves: string[][] = [];
  const opened: string[] = [];
  const host = await draw({
    events: [review],
    onMove: (...move) => void moves.push(move),
    onPressEvent: (id) => void opened.push(id),
  });
  await drag(block(host, "review"), [
    [106, at(10)],
    [150, at(11)],
    [206, at(12)],
  ]);
  expect(moves).toHaveLength(1);
  const [id, start, end] = moves[0]!;
  expect(id).toBe("review");
  expect([local(start!), local(end!)]).toEqual([
    new Date(2026, 11, 8, 12, 0).getTime(),
    new Date(2026, 11, 8, 13, 0).getTime(),
  ]);
  expect(opened).toEqual([]);
});

test("a press without a drag opens the event and moves nothing", async () => {
  const moves: string[][] = [];
  const opened: string[] = [];
  const host = await draw({
    events: [review],
    onMove: (...move) => void moves.push(move),
    onPressEvent: (id) => void opened.push(id),
  });
  await drag(block(host, "review"), [
    [106, at(10)],
    [107, at(10)],
  ]);
  expect(moves).toEqual([]);
  expect(opened).toEqual(["review"]);
});

test("its lower edge dragged moves its end on the quarter hour; a fixed event stays put", async () => {
  const moves: string[][] = [];
  const host = await draw({
    events: [
      review,
      {
        ...review,
        id: "invite",
        start: "2026-12-09T10:00:00",
        end: "2026-12-09T11:00:00",
        fixed: true,
      },
    ],
    onMove: (...move) => void moves.push(move),
  });
  const edge = block(host, "review").querySelector("[data-edge]")!;
  await drag(edge, [
    [106, at(11) - 6],
    [106, at(12)],
    [106, 12.5 * HOUR + 2],
  ]);
  expect(
    moves.map(([id, start, end]) => [id, local(start!), local(end!)]),
  ).toEqual([
    [
      "review",
      new Date(2026, 11, 7, 10, 0).getTime(),
      new Date(2026, 11, 7, 12, 30).getTime(),
    ],
  ]);
  // Neither a body nor an edge to take hold of.
  expect(block(host, "invite").querySelector("[data-edge]")).toBeNull();
  await drag(block(host, "invite"), [
    [306, at(10)],
    [306, at(13)],
  ]);
  expect(moves).toHaveLength(1);
});

test("empty time dragged over gives back its range; without onMove nothing moves", async () => {
  const made: string[][] = [];
  const host = await draw({
    events: [review],
    onCreate: (...range) => void made.push(range),
  });
  const tuesday = host.querySelector('[role="gridcell"][aria-label*="8"]')!;
  await drag(tuesday, [
    [156, 14 * HOUR + 3],
    [156, 15 * HOUR + 20],
  ]);
  expect(made.map(([start, end]) => [local(start!), local(end!)])).toEqual([
    [
      new Date(2026, 11, 8, 14, 0).getTime(),
      new Date(2026, 11, 8, 15, 30).getTime(),
    ],
  ]);
  expect(block(host, "review").querySelector("[data-edge]")).toBeNull();
});

test("every event, among the hours or all day, is named for a Popover to point at", async () => {
  const host = await draw({
    events: [
      review,
      {
        id: "offsite",
        title: "Offsite",
        start: "2026-12-08",
        end: "2026-12-09",
        allDay: true,
      },
    ],
  });
  expect(
    [...host.querySelectorAll("[data-anchor]")].map((one) =>
      one.getAttribute("data-anchor"),
    ),
  ).toEqual(["offsite", "review"]);
});

test("a popover shows what it holds while open, and Esc closes it", async () => {
  const { AnchoredPopover } = await import("./native-popover");
  let closed = 0;
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const show = (open: boolean) =>
    act(async () =>
      root!.render(
        <AnchoredPopover
          open={open}
          anchor="review"
          title="Review"
          onClose={() => void (closed += 1)}
        >
          <p>Thursday at ten</p>
        </AnchoredPopover>,
      ),
    );
  await show(true);
  await act(async () => new Promise((done) => setTimeout(done, 50)));
  expect(document.body.textContent).toContain("Thursday at ten");
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  expect(closed).toBe(1);
  await show(false);
  await act(async () => new Promise((done) => setTimeout(done, 50)));
  expect(document.body.textContent).not.toContain("Thursday at ten");
});
