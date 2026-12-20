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

test("a narrow panel's row shows only the tabs that fit whole, the one shown among them; the others are in +N, with their counts, to choose", async () => {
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
  const inRow = () => tabList().map((tab) => tab.getAttribute("data-tab"));
  const more = () => document.querySelector('[aria-label="More panels"]');
  try {
    const { chosen } = await panel("files");
    // Three fit: none is drawn cut at the row's end.
    expect(inRow()).toEqual(["files", "terminal", "background"]);
    expect(more()?.textContent).toBe("+3");
    await click(more());
    const choices = [...document.querySelectorAll("[data-tab-choice]")];
    expect(choices.map((c) => c.getAttribute("data-tab-choice"))).toEqual([
      "produced",
      "ext:aspen.git/changes",
      "about",
    ]);
    expect(choices[1]?.textContent).toContain("3");
    await click(choices[1]);
    expect(chosen).toEqual(["ext:aspen.git/changes"]);
    await act(async () => root?.unmount());
    document.body.replaceChildren();

    // The tab shown is in the row wherever its place is, in the room of the last that fitted.
    await panel("about");
    expect(inRow()).toEqual(["files", "terminal", "about"]);
    expect(selected()).toEqual(["about"]);
    expect(more()?.textContent).toBe("+3");
  } finally {
    for (const [key, descriptor] of kept)
      if (descriptor) Object.defineProperty(box, key, descriptor);
      else Reflect.deleteProperty(box, key);
  }
});

// A session's own view, on a kernel that answers what the view reads.
const { MemoryRouter } = await import("react-router");
const { extensionsNotice, setKernelFetch } = await import("@zerolux/chat");
const { SessionView, ConsoleList } = await import("./Console");
const kernel = {
  running: 0,
  produced: 0,
  pieces: [] as UiPiece[],
  asked: [] as string[],
  /** The session's record, as the kernel reads it. */
  events: [] as unknown[],
};
setKernelFetch(async (url) => {
  const path = url.replace(/^.*?\/api/, "").split("?")[0]!;
  kernel.asked.push(path);
  if (path.endsWith("/background-commands"))
    return Response.json({
      background_commands: Array.from({ length: kernel.running }, (_, i) => ({
        id: `b${i}`,
        status: "running",
      })),
    });
  if (path.includes("/produced"))
    return Response.json({
      files: Array.from({ length: kernel.produced }, (_, i) => ({
        path: `f${i}.ts`,
        change: "modified",
      })),
      complete: true,
    });
  if (path === "/extensions")
    return Response.json({
      extensions: kernel.pieces.length
        ? [
            {
              id: "aspen.git",
              enabled: true,
              contributes: { ui: kernel.pieces },
            },
          ]
        : [],
    });
  const empty: Record<string, unknown> = {
    actions: { actions: [] },
    commands: { commands: [] },
    events: {
      events: kernel.events,
      first: 0,
      next: kernel.events.length,
      end: kernel.events.length,
    },
    queue: { queue: [] },
    subagents: { subagents: [] },
  };
  return Response.json(empty[path.split("/").at(-1)!] ?? {});
});
afterAll(() => setKernelFetch());

const OWNER = "owner";
const people = [
  { id: OWNER, name: "Owner", kind: "human" },
  { id: "aspen", name: "aspen", kind: "agent", owner_id: OWNER },
] as unknown as import("./api").Actor[];
const fixture = (more: Record<string, unknown> = {}) =>
  ({
    id: "s1",
    owner_id: OWNER,
    shared: null,
    actor_id: "aspen",
    host_id: null,
    harness: "pi",
    status: "connected",
    activity: "idle",
    title: "Fix the build",
    native_session_id: "native-s1",
    workspace: "/tmp/aspen",
    created_at: 1,
    pinned_at: null,
    archived_at: null,
    ...more,
  }) as unknown as import("@zerolux/chat").ChatSession;
const chatOf = (sessions = [fixture()]) =>
  ({
    sessions,
    approvals: [],
    conversations: [],
    outputs: {},
    live: async () => ({ seq: 0, items: [], queue: [] }),
    sentInputs: () => [],
    unrecordedInput: async () => {},
    markSeen: () => {},
    updateSession: async () => {},
    forkSession: async () => ({ session: fixture({ id: "s2" }) }),
    stop: async () => {},
  }) as unknown as import("@zerolux/chat").Chat;
const settle = () => act(async () => Bun.sleep(5));

async function view(session = fixture(), sessions = [session]) {
  const chat = chatOf(sessions);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <SessionView
          session={session}
          chat={chat}
          actors={people}
          busy={false}
          perform={async (work) => (await work(), true)}
        />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const header = () => document.querySelector("section header")!;
// Beside the name: its signals, by tab, then Panel and the menu.
const beside = () =>
  [...header().querySelectorAll("button")].map(
    (button) =>
      button.getAttribute("data-signal") ?? button.getAttribute("aria-label"),
  );

test("beside a session's name: only Panel and its menu, and a signal for each tab that counts something", async () => {
  kernel.running = 0;
  kernel.produced = 0;
  await view();
  expect(beside()).toEqual(["Panel", "Session actions"]);
  await act(async () => root?.unmount());
  document.body.replaceChildren();

  kernel.running = 2;
  kernel.produced = 4;
  await view();
  expect(beside()).toEqual([
    "background",
    "produced",
    "Panel",
    "Session actions",
  ]);
  kernel.running = 0;
  kernel.produced = 0;
});

const shownTab = () =>
  document
    .querySelector('[role="tab"][aria-selected="true"]')
    ?.getAttribute("data-tab");
const button = (label: string) =>
  header().querySelector(`[aria-label="${label}"]`);
const signal = (key: string) =>
  header().querySelector(`[data-signal="${key}"]`);

test("a signal opens the panel on its tab, and closes it again; Panel opens it where it was left, Files the first time", async () => {
  kernel.running = 1;
  kernel.pieces = [
    {
      extension: "aspen.git",
      space: "session",
      name: "changes",
      title: "Changes",
      view: { kind: "action", action: "view" },
    } as UiPiece,
  ];
  await view(fixture({ id: "s-signals" }));
  expect(shownTab()).toBeUndefined();
  await click(signal("background"));
  expect(shownTab()).toBe("background");
  expect(button("Panel")?.getAttribute("aria-pressed")).toBe("true");
  await click(signal("background"));
  expect(shownTab()).toBeUndefined();
  // Closed from a signal, Panel opens it on the tab it showed last.
  await click(button("Panel"));
  expect(shownTab()).toBe("background");
  // Another tab chosen in the panel is the one it opens on next time.
  await click(
    [...document.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.getAttribute("data-tab") === "ext:aspen.git/changes",
    ),
  );
  expect(shownTab()).toBe("ext:aspen.git/changes");
  await click(button("Panel"));
  expect(shownTab()).toBeUndefined();
  await click(button("Panel"));
  expect(shownTab()).toBe("ext:aspen.git/changes");
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  // A session never opened before opens on Files.
  await view(fixture({ id: "s-fresh" }));
  await click(button("Panel"));
  expect(shownTab()).toBe("files");
  kernel.running = 0;
  kernel.pieces = [];
});

test("Panel is pressed only while a panel shows: when its tab is gone, one press opens the panel again", async () => {
  kernel.pieces = [
    {
      extension: "aspen.git",
      space: "session",
      name: "changes",
      title: "Changes",
      view: { kind: "action", action: "view" },
    } as UiPiece,
  ];
  await view(fixture({ id: "s-gone" }));
  await act(async () => extensionsNotice());
  await settle();
  await click(button("Panel"));
  await click(
    [...document.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.getAttribute("data-tab") === "ext:aspen.git/changes",
    ),
  );
  expect(shownTab()).toBe("ext:aspen.git/changes");
  expect(button("Panel")?.getAttribute("aria-pressed")).toBe("true");

  // Its extension is turned off: the tab is gone, and no panel is left showing.
  kernel.pieces = [];
  await act(async () => extensionsNotice());
  await settle();
  expect(shownTab()).toBeUndefined();
  expect(button("Panel")?.getAttribute("aria-pressed")).toBe("false");
  await click(button("Panel"));
  expect(shownTab()).toBe("files");
});

test("in a narrow header the signals leave room for the name: two, then only a mark on Panel", async () => {
  kernel.running = 1;
  kernel.produced = 2;
  const box = HTMLElement.prototype;
  const kept = Object.getOwnPropertyDescriptor(box, "clientWidth");
  let width = 900;
  Object.defineProperty(box, "clientWidth", {
    configurable: true,
    get() {
      return (this as Element).tagName === "HEADER" ? width : 0;
    },
  });
  try {
    await view();
    expect(beside()).toEqual([
      "background",
      "produced",
      "Panel",
      "Session actions",
    ]);
    expect(button("Panel")?.querySelector("[data-more-signals]")).toBeNull();
    await act(async () => root?.unmount());
    document.body.replaceChildren();
    width = 600;
    await view();
    expect(beside()).toEqual(["Panel", "Session actions"]);
    expect(
      button("Panel")?.querySelector("[data-more-signals]"),
    ).not.toBeNull();
  } finally {
    if (kept) Object.defineProperty(box, "clientWidth", kept);
    kernel.running = 0;
    kernel.produced = 0;
  }
});

/** What a menu offers, as the lines it shows. */
const lines = () =>
  [
    ...document.querySelectorAll(
      '[role="menuitem"], [role="menuitemcheckbox"]',
    ),
  ].map((line) => line.textContent);

test("a session's menu is one: its own button and its row in the list offer the same", async () => {
  await view();
  await click(button("Session actions"));
  const own = lines();
  expect(own.length).toBeGreaterThan(5);
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <ConsoleList
          chat={chatOf()}
          actors={people}
          busy={false}
          perform={async () => true}
        />
      </MemoryRouter>,
    ),
  );
  await settle();
  await click(document.querySelector('nav [aria-label="Session actions"]'));
  // The list has no side question nor terminal: the session does them once open.
  expect(own.filter((line) => !/…$/.test(line ?? ""))).toEqual(lines());
});

test("two sessions side by side: each pane puts its panel beside its work or over it by its own width", async () => {
  const box = HTMLElement.prototype;
  const kept = Object.getOwnPropertyDescriptor(box, "clientWidth");
  // A window of 1920px split in two: one pane of 1280px, one of 640px.
  Object.defineProperty(box, "clientWidth", {
    configurable: true,
    get() {
      const pane = (this as Element).closest?.("[data-pane-width]");
      return this === (this as Element).closest?.("[data-session-pane]") && pane
        ? Number(pane.getAttribute("data-pane-width"))
        : 0;
    },
  });
  try {
    const chat = chatOf([fixture({ id: "wide" }), fixture({ id: "narrow" })]);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () =>
      root!.render(
        <MemoryRouter>
          {(["wide", "narrow"] as const).map((id) => (
            <div key={id} data-pane-width={id === "wide" ? 1280 : 640} id={id}>
              <SessionView
                session={chat.sessions.find((s) => s.id === id)!}
                chat={chat}
                actors={people}
                busy={false}
                perform={async () => true}
              />
            </div>
          ))}
        </MemoryRouter>,
      ),
    );
    await settle();
    const pane = (id: string) => document.getElementById(id)!;
    for (const id of ["wide", "narrow"])
      await click(pane(id).querySelector('header [aria-label="Panel"]'));
    // Beside: in the pane's own row, next to the work; over: on the work, inside the pane.
    expect(pane("wide").querySelector("[data-panel-over]")).toBeNull();
    expect(pane("wide").querySelector('[role="tablist"]')).not.toBeNull();
    expect(
      pane("narrow").querySelector("[data-panel-over] [role='tablist']"),
    ).not.toBeNull();
    // Neither covers the other.
    expect(document.querySelectorAll("[data-panel-over]")).toHaveLength(1);
    // Under 700px the panel over the work takes the whole pane.
    expect(
      pane("narrow")
        .querySelector("[data-panel-over]")
        ?.getAttribute("data-panel-over"),
    ).toBe("whole");
  } finally {
    if (kept) Object.defineProperty(box, "clientWidth", kept);
  }
});

test("the panel is beside the work from 1024px of pane, over it below: the whole pane under 700px, else its end", async () => {
  const { panelBeside, panelWhole } = await import("./session-panel");
  expect([1440, 1024, 1023, 640].map(panelBeside)).toEqual([
    true,
    true,
    false,
    false,
  ]);
  expect([1023, 700, 699, 390].map(panelWhole)).toEqual([
    false,
    false,
    true,
    true,
  ]);
});

const { sessionShortcut, useSessionKeys, useSessionControls } =
  await import("./session-panel");
const { CommandMenu } = await import("./CommandMenu");
/** A key pressed on the window: the event, to see whether it was taken. */
async function press(init: KeyboardEventInit & { code?: string }) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await act(async () => {
    window.dispatchEvent(event);
  });
  return event;
}

test("⌘J opens and closes a panel, ⌥⌘1…9 choose its tabs by place; others are not the panel's", () => {
  const key = (init: Partial<KeyboardEvent>) =>
    sessionShortcut({
      key: "",
      code: "",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...init,
    });
  expect(key({ key: "j", metaKey: true })).toBe("panel");
  expect(key({ key: "j", ctrlKey: true })).toBe("panel");
  expect(key({ key: "∆", code: "Digit3", metaKey: true, altKey: true })).toBe(
    3,
  );
  expect(key({ key: "3", code: "Digit3", ctrlKey: true, altKey: true })).toBe(
    3,
  );
  // Ctrl with Alt is also how Windows tells AltGr: a digit's key that writes something else
  // there, as # on a French keyboard, is typing.
  expect(
    key({ key: "#", code: "Digit3", ctrlKey: true, altKey: true }),
  ).toBeUndefined();
  expect(key({ key: "j" })).toBeUndefined();
  expect(key({ key: "J", metaKey: true, shiftKey: true })).toBeUndefined();
  expect(key({ code: "Digit3", metaKey: true })).toBeUndefined();
  expect(key({ code: "Digit0", metaKey: true, altKey: true })).toBeUndefined();
});

function Front({ id, desktop }: { id?: string; desktop: boolean }) {
  useSessionKeys(id, desktop);
  return null;
}

async function front(id: string | undefined, desktop = false) {
  const chat = chatOf([fixture({ id: "keys" })]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <Front id={id} desktop={desktop} />
        <SessionView
          session={chat.sessions[0]!}
          chat={chat}
          actors={people}
          busy={false}
          perform={async () => true}
        />
      </MemoryRouter>,
    ),
  );
  await settle();
}

test("the keys reach the panel of the session in front", async () => {
  await front("keys");
  await press({ key: "j", metaKey: true });
  expect(shownTab()).toBe("files");
  await press({ key: "∆", code: "Digit3", metaKey: true, altKey: true });
  expect(shownTab()).toBe("background");
  // A place with no tab does nothing.
  await press({ code: "Digit9", metaKey: true, altKey: true });
  expect(shownTab()).toBe("background");
  await press({ key: "j", metaKey: true });
  expect(shownTab()).toBeUndefined();
});

test("a character typed with AltGr on a digit's key is typed, and no tab is chosen", async () => {
  await front("keys");
  const held = { ctrlKey: true, altKey: true };
  // The digit itself with Ctrl and Alt held is taken, and chooses the tab at its place.
  const first = await press({ key: "1", code: "Digit1", ...held });
  expect(first.defaultPrevented).toBe(true);
  expect(shownTab()).toBe("files");
  // AltGr+3 on a French keyboard, as Windows tells it: the same keys held, the key writes #.
  const typed = await press({ key: "#", code: "Digit3", ...held });
  expect(typed.defaultPrevented).toBe(false);
  expect(shownTab()).toBe("files");
});

test("with no session in front the keys do nothing; in the desktop app ⌘J is its menu's", async () => {
  await front(undefined);
  await press({ key: "j", metaKey: true });
  expect(shownTab()).toBeUndefined();
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  await front("keys", true);
  await press({ key: "j", metaKey: true });
  expect(shownTab()).toBeUndefined();
  await press({ code: "Digit1", metaKey: true, altKey: true });
  expect(shownTab()).toBe("files");
});

function Palette({
  id,
  chat,
}: {
  id?: string;
  chat: import("@zerolux/chat").Chat;
}) {
  const session = useSessionControls(id);
  return (
    <CommandMenu
      open
      setOpen={() => {}}
      chat={chat}
      perform={async (work) => (await work(), true)}
      session={session}
    />
  );
}

test("⌘K offers the session in front first: its tabs open, its menu's lines do what the menu does", async () => {
  const forked: string[] = [];
  const chat = {
    ...chatOf([fixture({ id: "palette" })]),
    discover: async () => ({ sessions: [], errors: [] }),
    forkSession: async (id: string) => (
      forked.push(id),
      { session: fixture({ id: "palette-fork" }) }
    ),
  } as unknown as import("@zerolux/chat").Chat;
  const draw = (id?: string) =>
    root!.render(
      <MemoryRouter>
        <SessionView
          session={chat.sessions[0]!}
          chat={chat}
          actors={people}
          busy={false}
          perform={async (work) => (await work(), true)}
        />
        <Palette id={id} chat={chat} />
      </MemoryRouter>,
    );
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => draw());
  await settle();
  expect(document.querySelector("[data-session-tab]")).toBeNull();

  await act(async () => draw("palette"));
  await settle();
  const tabs = [...document.querySelectorAll("[data-session-tab]")].map((one) =>
    one.getAttribute("data-session-tab"),
  );
  expect(tabs).toEqual([
    "files",
    "terminal",
    "background",
    "produced",
    "about",
  ]);
  // Its menu's lines, choices included, are the same as the "…" offers.
  const actions = document.querySelectorAll("[data-session-action]").length;
  expect(actions).toBeGreaterThan(8);
  await click(document.querySelector('[data-session-tab="produced"]'));
  expect(shownTab()).toBe("produced");
  await click(document.querySelector('[data-session-action="Fork"]'));
  await settle();
  expect(forked).toEqual(["palette"]);
});

test("the app that offers ⌘K the session in front draws that session too, once, not again and again", async () => {
  const chat = chatOf([fixture({ id: "parent" })]);
  let draws = 0;
  // As App does: it reads the session in front's controls and draws its view below.
  function Parent() {
    useSessionControls("parent");
    draws++;
    return (
      <SessionView
        session={chat.sessions[0]!}
        chat={chat}
        actors={people}
        busy={false}
        perform={async () => true}
      />
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <Parent />
      </MemoryRouter>,
    ),
  );
  await settle();
  expect(draws).toBeLessThan(10);
  expect(header()).not.toBeNull();
});

test("Up and Down in a session's box go through what was written to it, and replace no words of its person", async () => {
  kernel.events = [
    {
      at: 1,
      time: null,
      type: "input",
      text: "first",
      chat: null,
      delivery: null,
    },
    { at: 2, time: null, type: "text", text: "pong" },
    {
      at: 3,
      time: null,
      type: "input",
      text: "/compact",
      chat: null,
      delivery: null,
    },
    // A chat's message it read is none of what its person wrote in this box.
    {
      at: 4,
      time: null,
      type: "input",
      text: "From a chat",
      chat: "c1",
      delivery: "d1",
    },
  ];
  try {
    await view();
    const box = document.querySelector(
      "section form textarea",
    ) as unknown as HTMLTextAreaElement;
    const press = async (key: "ArrowUp" | "ArrowDown") => {
      await act(async () => {
        box.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await settle();
    };
    await press("ArrowDown");
    expect(box.value).toBe("");
    await press("ArrowUp");
    expect(box.value).toBe("/compact");
    await press("ArrowUp");
    expect(box.value).toBe("first");
    await press("ArrowUp");
    expect(box.value).toBe("first");
    await press("ArrowDown");
    expect(box.value).toBe("/compact");
    await press("ArrowDown");
    expect(box.value).toBe("");
  } finally {
    kernel.events = [];
  }
});
