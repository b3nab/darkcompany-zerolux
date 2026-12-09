import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { SessionTab, UiPiece } from "@zerolux/chat";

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
  HTMLInputElement: browser.HTMLInputElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLAnchorElement: browser.HTMLAnchorElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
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
const { sessionTabs } = await import("@zerolux/chat");
const { SessionPanel } = await import("./session-panel");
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

const piece = (name: string): UiPiece => ({
  extension: "aspen.git",
  space: "session",
  name,
  title: name,
  view: { kind: "native", entry: `ui/native/${name}.js` },
});
const tabs: SessionTab[] = sessionTabs({
  access: { read: true, write: true },
  pieces: [piece("changes")],
  counts: { "aspen.git/changes": 3 },
  running: 0,
  made: 0,
});
const click = (control: Element | null | undefined) =>
  act(async () => (control as HTMLElement).click());
const tabList = () => [...document.querySelectorAll('[role="tab"]')];
const selected = () =>
  tabList()
    .filter((tab) => tab.getAttribute("aria-selected") === "true")
    .map((tab) => tab.getAttribute("data-tab"));

async function panel(shown: string, more: Record<string, unknown> = {}) {
  const chosen: string[] = [];
  let closed = 0;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <SessionPanel
        tabs={tabs}
        shown={shown}
        choose={(key) => chosen.push(key)}
        close={() => closed++}
        {...more}
      >
        <p id="body" />
      </SessionPanel>,
    ),
  );
  return { chosen, closed: () => closed };
}

test("the panel shows its tabs, the one shown selected, an extension's with its count", async () => {
  const { chosen, closed } = await panel("ext:aspen.git/changes");
  expect(tabList().map((tab) => tab.getAttribute("data-tab"))).toEqual([
    "files",
    "terminal",
    "background",
    "produced",
    "ext:aspen.git/changes",
    "about",
  ]);
  expect(selected()).toEqual(["ext:aspen.git/changes"]);
  expect(
    tabList()
      .find((tab) => tab.getAttribute("data-tab") === "ext:aspen.git/changes")
      ?.querySelector(".font-mono")?.textContent,
  ).toBe("3");
  // A tab chosen is the panel's to show; its close button closes it.
  await click(tabList()[1]);
  expect(chosen).toEqual(["terminal"]);
  await click(document.querySelector('[aria-label="Close panel"]'));
  expect(closed()).toBe(1);
  expect(document.getElementById("body")).not.toBeNull();
});

test("a subagent opened from its call is a tab of its own, after the others", async () => {
  await panel("subagent", { extra: { key: "subagent", title: "Explore" } });
  expect(tabList().at(-1)?.getAttribute("data-tab")).toBe("subagent");
  expect(selected()).toEqual(["subagent"]);
});

test("tabs scrolled out of a narrow panel are listed in +N, with their counts, to choose", async () => {
  // Nothing lays the page out here: each tab is 100px wide and the row shows three.
  const box = HTMLElement.prototype;
  const at = (el: Element) =>
    [...(el.parentElement?.children ?? [])].indexOf(el);
  const sizes = {
    offsetLeft: { get: (el: Element) => at(el) * 100 },
    offsetWidth: { get: () => 100 },
    clientWidth: {
      get: (el: Element) => (el.getAttribute("role") === "tablist" ? 300 : 0),
    },
  };
  const kept = Object.keys(sizes).map(
    (key) => [key, Object.getOwnPropertyDescriptor(box, key)] as const,
  );
  for (const [key, { get }] of Object.entries(sizes))
    Object.defineProperty(box, key, {
      configurable: true,
      get() {
        return get(this as Element);
      },
    });
  try {
    const { chosen } = await panel("files");
    const more = document.querySelector('[aria-label="More panels"]');
    expect(more?.textContent).toBe("+3");
    await click(more);
    const choices = [...document.querySelectorAll("[data-tab-choice]")];
    expect(choices.map((c) => c.getAttribute("data-tab-choice"))).toEqual([
      "produced",
      "ext:aspen.git/changes",
      "about",
    ]);
    expect(choices[1]?.textContent).toContain("3");
    await click(choices[1]);
    expect(chosen).toEqual(["ext:aspen.git/changes"]);
  } finally {
    for (const [key, descriptor] of kept)
      if (descriptor) Object.defineProperty(box, key, descriptor);
      else Reflect.deleteProperty(box, key);
  }
});
