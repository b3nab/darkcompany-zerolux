import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { act, useState } from "react";
import type { Browse } from "./browse";
import { testWindow } from "./test-window";
import type {
  Chat,
  ChatSession,
  SessionEvent,
  SessionTab,
  UiPiece,
} from "@zerolux/chat";

testWindow();
const { createRoot } = await import("react-dom/client");
const { sessionTabs } = await import("@zerolux/chat");
const { SessionPanel } = await import("./session-panel");
let root: ReturnType<typeof createRoot> | undefined;

// Each step where it is, as the wider densities draw it.
beforeEach(async () =>
  (await import("@/components/density")).setDensity("normal"),
);
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  kernel.running = 0;
  kernel.produced = 0;
  kernel.pieces = [];
  kernel.events = [];
  kernel.background = undefined;
  kernel.harness = undefined;
  kernel.record = undefined;
  kernel.requests.length = 0;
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
      ?.querySelector("[data-slot=count]")?.textContent,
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

// A session's own view, on a kernel that answers what the view reads.
const { MemoryRouter } = await import("react-router");
const {
  backgroundNotice,
  extensionsNotice,
  recordEdited,
  setKernelFetch,
  draftOf,
  saveDraft,
  useBackgroundOutput,
} = await import("@zerolux/chat");
const { SessionView } = await import("./Console");
const { TurnLine } = await import("./TurnLine");
const { RunCommand } = await import("./app-menu");
const { List } = await import("./List");
const kernel = {
  running: 0,
  produced: 0,
  pieces: [] as UiPiece[],
  /** The session's record, as the kernel reads it. */
  events: [] as unknown[],
  requests: [] as string[],
  background: undefined as
    | ((url: string) => Response | Promise<Response>)
    | undefined,
  /** What the session's harness holds, and after a change to it, where a test says. */
  harness: undefined as ((change?: unknown) => unknown) | undefined,
  /** What its box offers. */
  commands: { commands: [] as unknown[], elsewhere: [] as string[] },
  /** The session's record as its reader is given it, where a test serves it itself. */
  record: undefined as (() => unknown) | undefined,
};
setKernelFetch(async (url, init) => {
  const request = url.replace(/^.*?\/api/, "");
  kernel.requests.push(request);
  const path = request.split("?")[0]!;
  if (path === "/meetings") return Response.json({ meetings: [] });
  if (path === "/ext/aspen.git/count")
    return Response.json({ result: { count: kernel.produced } });
  if (path.endsWith("/harness"))
    return kernel.harness
      ? Response.json(
          kernel.harness(
            init?.body ? JSON.parse(String(init.body)) : undefined,
          ),
        )
      : new Response(null, { status: 404 });
  if (kernel.record && path.endsWith("/events"))
    return Response.json(kernel.record());
  if (kernel.background && path.includes("/background-commands"))
    return kernel.background(url);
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
        path: `/tmp/aspen/src/f${i}.ts`,
        folder: "/tmp/aspen",
        session_id: "s1",
        at: null,
        change: "modified",
      })),
      complete: true,
    });
  if (path.endsWith("/file")) {
    const file = new URL(url, "https://fixture.example.test").searchParams.get(
      "path",
    );
    return Response.json({ path: file, text: `opened=${file}` });
  }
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
  const first = Number(new URLSearchParams(request.split("?")[1]).get("after"));
  const empty: Record<string, unknown> = {
    actions: { actions: [] },
    commands: kernel.commands,
    files: { files: [] },
    search: { results: [], truncated: false },
    events: {
      events: kernel.events.slice(first),
      first,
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
  }) as unknown as ChatSession;
const chatOf = (sessions = [fixture()]) =>
  ({
    known: true,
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
  }) as unknown as Chat;
const settle = () => act(async () => Bun.sleep(5));

async function view(session = fixture(), sessions = [session]) {
  const chat = chatOf(sessions);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await renderSession(session, chat);
  return chat;
}

async function renderSession(session: ChatSession, chat: Chat) {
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
const signals = () =>
  [...header().querySelectorAll("[data-signal]")].map((el) =>
    el.getAttribute("data-signal"),
  );
const shownTab = () =>
  document
    .querySelector('[role="tab"][aria-selected="true"]')
    ?.getAttribute("data-tab");
const panelButton = () =>
  header().querySelector("button[aria-pressed]:not([data-signal])")!;
const signal = (key: string) =>
  header().querySelector(`[data-signal="${key}"]`)!;

test("an open session reads only the next record page for words, then the counts for a tool, and its files where they show", async () => {
  const session = fixture({
    id: "s-stream",
    activity: "working",
    output_at: 100,
  });
  const path = `/sessions/${session.id}`;
  kernel.events = [
    {
      type: "input",
      at: 0,
      time: null,
      text: "start",
      chat: null,
      delivery: null,
    },
  ];
  kernel.pieces = [
    {
      ...piece("changes"),
      badge: "count",
      view: { kind: "action", action: "view" },
    },
  ];
  const chat = await view(session);
  await act(async () => extensionsNotice());
  await settle();
  const count = "/ext/aspen.git/count";
  expect(kernel.requests).toContain(count);
  const append = async (event: SessionEvent) => {
    kernel.requests.length = 0;
    const end = kernel.events.push(event);
    const at = 100 * end;
    const grown = { ...session, output_at: at };
    await renderSession(grown, {
      ...chat,
      sessions: [grown],
      outputs: { [session.id]: { end, at } },
    });
  };
  for (const type of ["text", "thinking", "text"] as const) {
    const at = kernel.events.length;
    await append({ type, at, time: null, text: `stream-${at}` });
    expect(kernel.requests).toEqual([`${path}/events?after=${at}`]);
    expect(document.querySelector(`[data-at="${at}"]`)).not.toBeNull();
  }
  await append({
    type: "tool_call",
    at: 4,
    time: null,
    id: "write",
    name: "write",
    input: { path: "src/f0.ts", content: "fixture" },
  });
  kernel.produced = 1;
  await append({
    type: "tool_result",
    at: 5,
    time: null,
    id: "write",
    error: false,
    output: "ok",
  });
  // The files are the Overview's: they are read once, by it, when it is open.
  expect(kernel.requests).not.toContain(`${path}/produced`);
  expect(kernel.requests).toContain(count);
  expect(signal("ext:aspen.git/changes").textContent).toBe("1");
  kernel.requests.length = 0;
  await click(panelButton());
  await settle();
  expect(
    kernel.requests.filter((one) => one === `${path}/produced`),
  ).toHaveLength(1);
  expect(document.body.textContent).toContain("f0.ts");
});

test("the session header signals running work in Overview, keeping produced files in the panel", async () => {
  await view();
  expect(signals()).toEqual([]);
  await act(async () => root?.unmount());
  document.body.replaceChildren();

  kernel.running = 2;
  kernel.produced = 4;
  await view();
  expect(signals()).toEqual(["about"]);
  expect(signal("about").textContent).toBe("2");
  await click(signal("about"));
  expect(shownTab()).toBe("about");
  await click(
    [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("f0.ts"),
    ),
  );
  expect(shownTab()).toBe("files");
  expect(document.body.textContent).toContain("opened=src/f0.ts");
});

test("Overview and a background run follow the same command through its last read, respecting a scroll up", async () => {
  const command = "bun run check";
  const id = "build";
  const session_id = "s-follow";
  const reads: string[] = [];
  let ended = false;
  kernel.events = [
    {
      type: "tool_call",
      at: 1,
      time: null,
      id: "call",
      name: "zerolux_background_run",
      input: { command },
    },
    {
      type: "tool_result",
      at: 2,
      time: null,
      id: "call",
      error: false,
      output: JSON.stringify({ id, status: "running" }),
    },
  ];
  kernel.background = (url) => {
    if (!url.includes("?after="))
      return Response.json({
        background_commands: [
          {
            command,
            id,
            session_id,
            started_at: 5,
            status: ended ? "exited" : "running",
            exit_code: ended ? 19 : null,
            ended_at: ended ? 3005 : null,
            error: ended ? "fixture-19" : null,
          },
        ],
      });
    reads.push(url.split("/background-commands/")[1]!);
    return Response.json({
      output: ended
        ? { start: 5, text: "end", next: 8, end: 8 }
        : { start: 0, text: "line\n", next: 5, end: 5 },
    });
  };
  await view(fixture({ id: session_id }));
  expect(reads).toEqual([]);
  await click(document.querySelector('[data-at="1"] button[aria-expanded]'));
  await click(signal("about"));
  await click(
    document.querySelector('button [data-status="running"]')?.closest("button"),
  );
  expect(reads).toEqual(["build?after=0"]);
  const printed = [...document.querySelectorAll("pre")].filter(
    (el) => el.textContent === "line\n",
  );
  expect(printed).toHaveLength(2);
  for (const pre of printed)
    Object.defineProperty(pre, "scrollHeight", { value: 120 });
  printed[0]!.dispatchEvent(new Event("scroll"));
  ended = true;
  await act(async () =>
    backgroundNotice({
      type: "background_command.changed",
      session_id,
      background_command_id: id,
      status: "exited",
    }),
  );
  expect(reads).toEqual(["build?after=0", "build?after=5"]);
  expect(printed.map((el) => el.textContent)).toEqual([
    "line\nend",
    "line\nend",
  ]);
  expect(printed.map((el) => el.scrollTop)).toEqual([0, 120]);
  const finished = [...document.querySelectorAll('[data-status="exited"]')];
  expect(finished).toHaveLength(2);
  for (const el of finished) expect(el.textContent).toContain("19");
  expect(document.querySelectorAll('[role="alert"]')).toHaveLength(2);
});

test("a command ending mid-read takes its final bytes once and releases the buffer when closed", async () => {
  const reads: string[] = [];
  const first = Promise.withResolvers<Response>();
  const chunk = (start: number, text: string) =>
    Response.json({
      output: {
        start,
        text,
        next: start + text.length,
        end: start + text.length,
      },
    });
  kernel.background = (url) => {
    const offset = url.split("?after=")[1]!;
    reads.push(offset);
    if (reads.length === 1) return first.promise;
    return offset === "0" ? chunk(0, "abc") : chunk(2, "c");
  };
  function Output({ running }: { running: boolean }) {
    const { text } = useBackgroundOutput("build", running);
    return <pre>{text}</pre>;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const draw = (running: boolean) =>
    act(async () =>
      root!.render(
        <>
          <Output running={running} />
          <Output running={running} />
        </>,
      ),
    );
  await draw(true);
  await draw(false);
  expect(reads).toEqual(["0"]);
  await act(async () => first.resolve(chunk(0, "ab")));
  expect(reads).toEqual(["0", "2"]);
  expect(
    [...document.querySelectorAll("pre")].map((pre) => pre.textContent),
  ).toEqual(["abc", "abc"]);
  await act(async () => root!.render(null));
  await draw(false);
  expect(reads).toEqual(["0", "2", "0"]);
});

test("a completion notice opens by id, keeping its recorded tail if output cannot be read", async () => {
  const command = "bun test";
  const ids = ["first", "second"];
  const reads: string[] = [];
  kernel.events = ids.map((id, at) => ({
    type: "notice",
    time: null,
    at,
    text: `Background command ${id} ended: exit code 0, after 2 s.\n$ ${command}\n\`\`\`\n${id}-tail\n\`\`\``,
  }));
  kernel.background = (url) => {
    if (!url.includes("?after="))
      return Response.json({
        background_commands: ids.map((id) => ({
          id,
          command,
          status: "exited",
          exit_code: 0,
          started_at: 1,
          ended_at: 2001,
        })),
      });
    reads.push(url.split("/background-commands/")[1]!);
    return reads.length === 1
      ? Response.json({
          output: { start: 0, end: 12, next: 12, text: "a\nfirst-tail" },
        })
      : new Response(null, { status: 404 });
  };
  await view(fixture({ id: "s-notices" }));
  for (const at of [0, 1])
    await click(
      document.querySelector(`[data-at="${at}"] button[aria-expanded]`),
    );
  expect(reads).toEqual(["first?after=0", "second?after=0"]);
  expect(document.querySelector('[data-at="0"]')?.textContent).toContain(
    "a\nfirst-tail",
  );
  expect(document.querySelector('[data-at="1"]')?.textContent).toContain(
    "second-tail",
  );
  expect(document.querySelector('[data-at="1"] [role="alert"]')).not.toBeNull();
});

test("background reads, stops and lists only open commands the session names", async () => {
  const reads: string[] = [];
  const commands = ["one", "two"].map((id) => ({
    id,
    command: "bun test",
    status: "stopped",
    started_at: 20,
    ended_at: 40,
  }));
  kernel.background = (url) => {
    if (!url.includes("?after="))
      return Response.json({ background_commands: commands });
    reads.push(url.split("/background-commands/")[1]!);
    return Response.json({ output: { start: 0, text: "", next: 0, end: 0 } });
  };
  kernel.events = [
    {
      type: "tool_call",
      at: 1,
      time: null,
      id: "a",
      name: "zerolux_background_read",
      input: { id: "one" },
    },
    {
      type: "tool_call",
      at: 2,
      time: null,
      id: "b",
      name: "zerolux_background_stop",
      input: { id: "two" },
    },
    {
      type: "tool_call",
      at: 3,
      time: null,
      id: "c",
      name: "zerolux_background_list",
      input: {},
    },
    {
      type: "tool_result",
      at: 4,
      time: null,
      id: "c",
      error: false,
      output: JSON.stringify([{ id: "other" }, { id: "two" }]),
    },
  ];
  await view(fixture({ id: "s-tools" }));
  for (const at of [1, 2, 3])
    await click(
      document.querySelector(`[data-at="${at}"] button[aria-expanded]`),
    );
  expect(reads).toEqual(["one?after=0", "two?after=0"]);
  const offered = document.querySelectorAll(
    '[data-at="3"] button [data-status="stopped"]',
  );
  expect(offered).toHaveLength(1);
  await click(offered[0]?.closest("button"));
  expect(
    document.querySelector('[data-at="3"] pre[role="region"]'),
  ).not.toBeNull();
  expect(reads).toEqual(["one?after=0", "two?after=0"]);
});

test("a signal toggles its tab and Panel remembers the last tab for each session", async () => {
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
  await click(signal("about"));
  expect(shownTab()).toBe("about");
  expect(panelButton().getAttribute("aria-pressed")).toBe("true");
  await click(signal("about"));
  expect(shownTab()).toBeUndefined();
  // Closed from a signal, Panel opens it on the tab it showed last.
  await click(panelButton());
  expect(shownTab()).toBe("about");
  // Another tab chosen in the panel is the one it opens on next time.
  await click(
    [...document.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.getAttribute("data-tab") === "ext:aspen.git/changes",
    ),
  );
  expect(shownTab()).toBe("ext:aspen.git/changes");
  await click(panelButton());
  expect(shownTab()).toBeUndefined();
  await click(panelButton());
  expect(shownTab()).toBe("ext:aspen.git/changes");
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  // A new session opens on Overview.
  await view(fixture({ id: "s-fresh" }));
  await click(panelButton());
  expect(shownTab()).toBe("about");
});

test("a session's overview says who started it: ZeroLux, or its person in a terminal before it was hired", async () => {
  const started = async (id: string, more: Record<string, unknown>) => {
    await view(fixture({ id, ...more }));
    await click(panelButton());
    const facts = [
      ...document.querySelectorAll('section[aria-label="Session"] dl > *'),
    ].map((one) => one.textContent ?? "");
    await act(async () => root?.unmount());
    document.body.replaceChildren();
    return facts;
  };
  const made = await started("s-made", { created: true, origin: "owned" });
  const hired = await started("s-hired", {
    created: false,
    origin: "attached",
  });
  // The same facts but for one, which tells the two apart.
  expect(made).toHaveLength(hired.length);
  expect(made.filter((fact, i) => fact !== hired[i])).toHaveLength(1);
});

test("a file of its instructions opens by its path inside the session's folder; one outside it is no control", async () => {
  kernel.harness = () => ({
    version: "",
    context: [],
    servers: [],
    skills: [],
    agents: [],
    memory: [
      { path: "/tmp/aspen/docs/AGENTS.md" },
      { path: "/home/owner/AGENTS.md" },
    ],
    hooks: [],
    ways: [],
    next: null,
  });
  await view(fixture({ id: "s-memory" }));
  await click(panelButton());
  await settle();
  const part = document.querySelector('section[aria-label="What it can use"]')!;
  await click(part.querySelector<HTMLElement>("button[aria-expanded]")!);
  // The one in its folder is the only one to press.
  const files = [...part.querySelectorAll<HTMLElement>("button")].filter(
    (button) => !button.hasAttribute("aria-expanded"),
  );
  expect(files).toHaveLength(1);
  kernel.requests.length = 0;
  await click(files[0]!);
  await settle();
  expect(
    kernel.requests
      .filter((request) => request.includes("/file?"))
      .map((request) => new URLSearchParams(request.split("?")[1]).get("path")),
  ).toEqual(["docs/AGENTS.md"]);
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
  await click(panelButton());
  await click(
    [...document.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.getAttribute("data-tab") === "ext:aspen.git/changes",
    ),
  );
  expect(shownTab()).toBe("ext:aspen.git/changes");
  expect(panelButton()?.getAttribute("aria-pressed")).toBe("true");

  // Its extension is turned off: the tab is gone, and no panel is left showing.
  kernel.pieces = [];
  await act(async () => extensionsNotice());
  await settle();
  expect(shownTab()).toBeUndefined();
  expect(panelButton()?.getAttribute("aria-pressed")).toBe("false");
  await click(panelButton());
  expect(shownTab()).toBe("about");
});

test("a narrow header replaces the signals with a single mark on Panel", async () => {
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
    expect(signals()).toEqual(["about"]);
    expect(panelButton()?.querySelector("[data-more-signals]")).toBeNull();
    await act(async () => root?.unmount());
    document.body.replaceChildren();
    width = 600;
    await view();
    expect(signals()).toEqual([]);
    expect(panelButton()?.querySelector("[data-more-signals]")).not.toBeNull();
  } finally {
    if (kept) Object.defineProperty(box, "clientWidth", kept);
    else Reflect.deleteProperty(box, "clientWidth");
  }
});

test("the session's menu and the list's menu pin the same session", async () => {
  const calls: unknown[] = [];
  const chat = {
    ...chatOf(),
    updateSession: async (...args: unknown[]) => {
      calls.push(args);
    },
  };
  const perform: import("@zerolux/chat").Perform = async (work) => (
    await work(),
    true
  );
  root = createRoot(document.body.appendChild(document.createElement("div")));
  for (const list of [false, true]) {
    await act(async () =>
      root!.render(
        <MemoryRouter>
          {list ? (
            <List
              chat={chat}
              actors={people}
              natives={[]}
              perform={perform}
              beside={() => {}}
            />
          ) : (
            <SessionView
              chat={chat}
              session={chat.sessions[0]!}
              actors={people}
              busy={false}
              perform={perform}
            />
          )}
        </MemoryRouter>,
      ),
    );
    await settle();
    const row = list
      ? document
          .querySelector('a[data-row][href="/console/s1"]')
          ?.closest("[data-line]")
      : header();
    await click(row?.querySelector('button[aria-haspopup="menu"]'));
    await click(
      document
        .querySelector('[role="menuitem"] .lucide-pin')
        ?.closest('[role="menuitem"]'),
    );
  }
  expect(calls).toEqual([
    ["s1", { pinned: true }],
    ["s1", { pinned: true }],
  ]);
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

const { sessionShortcut, useSessionKeys, useSessionControls, togglePanelOf } =
  await import("./session-panel");
const { useAppMenu } = await import("./app-menu");
const { Search } = await import("./Search");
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

test("the panel's numbered shortcuts require the system modifier and Alt", () => {
  const key = (init: Partial<KeyboardEvent>, mac = false) =>
    sessionShortcut(
      {
        key: "",
        code: "",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        ...init,
      },
      mac,
    );
  expect(
    key({ key: "∆", code: "Digit3", metaKey: true, altKey: true }, true),
  ).toBe(3);
  expect(
    key({ key: "∆", code: "Digit3", metaKey: true, altKey: true }),
  ).toBeUndefined();
  expect(key({ key: "3", code: "Digit3", ctrlKey: true, altKey: true })).toBe(
    3,
  );
  // Ctrl with Alt is also how Windows tells AltGr: a digit's key that writes something else
  // there, as # on a French keyboard, is typing.
  expect(
    key({ key: "#", code: "Digit3", ctrlKey: true, altKey: true }),
  ).toBeUndefined();
  expect(key({ code: "Digit3", metaKey: true }, true)).toBeUndefined();
  expect(
    key({ code: "Digit0", metaKey: true, altKey: true }, true),
  ).toBeUndefined();
});

function Front({ id }: { id?: string }) {
  useSessionKeys(id);
  useAppMenu((command) => {
    if (command === "panel") togglePanelOf(id);
  }, true);
  return null;
}

async function front(id: string | undefined) {
  const chat = chatOf([fixture({ id: "keys" })]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <Front id={id} />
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
  await press({ key: "j", altKey: true });
  expect(shownTab()).toBe("about");
  await press({ key: "2", code: "Digit2", ctrlKey: true, altKey: true });
  expect(shownTab()).toBe("files");
  // A place with no tab does nothing.
  await press({ key: "9", code: "Digit9", ctrlKey: true, altKey: true });
  expect(shownTab()).toBe("files");
  await press({ key: "j", altKey: true });
  expect(shownTab()).toBeUndefined();
});

test("a character typed with AltGr on a digit's key is typed, and no tab is chosen", async () => {
  await front("keys");
  const held = { ctrlKey: true, altKey: true };
  // The digit itself with Ctrl and Alt held is taken, and chooses the tab at its place.
  const first = await press({ key: "1", code: "Digit1", ...held });
  expect(first.defaultPrevented).toBe(true);
  expect(shownTab()).toBe("about");
  // AltGr+3 on a French keyboard, as Windows tells it: the same keys held, the key writes #.
  const typed = await press({ key: "#", code: "Digit3", ...held });
  expect(typed.defaultPrevented).toBe(false);
  expect(shownTab()).toBe("about");
});

test("only the session in front responds, leaving browser shortcuts alone", async () => {
  await front(undefined);
  await press({ key: "j", altKey: true });
  expect(shownTab()).toBeUndefined();
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  await front("keys");
  expect((await press({ key: "j", metaKey: true })).defaultPrevented).toBe(
    false,
  );
  expect((await press({ key: "j", ctrlKey: true })).defaultPrevented).toBe(
    false,
  );
  expect(shownTab()).toBeUndefined();
  await press({ key: "1", code: "Digit1", ctrlKey: true, altKey: true });
  expect(shownTab()).toBe("about");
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
    <Search
      open
      setOpen={() => {}}
      chat={chat}
      actors={people}
      natives={[]}
      places={[]}
      session={session}
    />
  );
}

test("Search opens tabs and runs commands of the session in front", async () => {
  const forked: string[] = [];
  const chat = {
    ...chatOf([fixture({ id: "palette" })]),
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
  expect(
    document.querySelector('[cmdk-item][data-value$=" panel"]'),
  ).toBeNull();

  await act(async () => draw("palette"));
  await settle();
  expect(
    document.querySelectorAll('[cmdk-item][data-value$=" panel"]'),
  ).toHaveLength(3);
  await click(
    document
      .querySelector("[cmdk-item] .lucide-file-search")
      ?.closest("[cmdk-item]"),
  );
  expect(shownTab()).toBe("files");
  // Commands from the session's menu appear as one searches.
  const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "session");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  await click(
    document
      .querySelector("[cmdk-item] .lucide-git-fork")
      ?.closest("[cmdk-item]"),
  );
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

test("untimed turns remain selectable without inventing a duration", async () => {
  const scroller = document.createElement("div");
  scroller.appendChild(document.createElement("div")).dataset.at = "1";
  let left = false;
  const turn = (at: number, from: number | null, to: number | null) => ({
    at,
    words: `test-${at}`,
    from,
    to,
    failed: false,
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <TurnLine
        turns={[turn(1, null, null), turn(2, null, 9), turn(3, 0, 240_000)]}
        scroller={{ current: scroller }}
        backTo={async () => {}}
        leave={() => {
          left = true;
        }}
        working={false}
        asks={false}
      />,
    ),
  );
  const turns = [...document.querySelectorAll<HTMLButtonElement>("nav button")];
  expect(turns.map((one) => Number(one.style.flexGrow))).toEqual([1, 1, 2]);
  await act(async () => turns[0]!.click());
  expect(left).toBe(true);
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

test("a command of the harness's own terminal is done here, stays in the box when it is not, and never reaches the agent as words", async () => {
  const own = (name: string, more = {}) => ({
    name,
    invoke: `/${name}`,
    description: "",
    ...more,
  });
  kernel.commands = {
    commands: [
      own("reload", { runs: true }),
      own("name", { argument_hint: "name", does: "rename" }),
      own("new", { does: "new" }),
      own("greet"),
    ],
    elsewhere: ["quit"],
  };
  const done: unknown[][] = [];
  const chat = {
    ...chatOf(),
    runCommand: async (...ran: unknown[]) => {
      done.push(["run", ...ran]);
      if (ran[1] === "/reload" && done.length > 1) throw new Error("busy");
    },
    input: async (...said: unknown[]) => void done.push(["words", said[1]]),
    updateSession: async (...said: unknown[]) =>
      void done.push(["update", said[1]]),
  } as unknown as Chat;
  const windowRan: string[] = [];
  const write = async (text: string) => {
    saveDraft("s1", text);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () =>
      root!.render(
        <RunCommand.Provider value={(id) => windowRan.push(id)}>
          <MemoryRouter>
            <SessionView
              session={fixture({ actor_id: null })}
              chat={chat}
              actors={people}
              busy={false}
              perform={async (work) => (await work(), true)}
            />
          </MemoryRouter>
        </RunCommand.Provider>,
      ),
    );
    await settle();
    await act(async () =>
      document.querySelector("section form textarea")!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await settle();
    const refused = !!document.querySelector('section form [role="alert"]');
    await act(async () => root!.unmount());
    document.body.replaceChildren();
    return { kept: draftOf("s1"), refused };
  };
  try {
    expect(await write("/reload")).toEqual({ kept: "", refused: false });
    expect(await write("/name Plans")).toEqual({ kept: "", refused: false });
    expect(await write("/new")).toEqual({ kept: "", refused: false });
    // The harness runs what it offers, and an unknown one is words.
    await write("/greet Ada");
    await write("/tmp is full");
    expect(done).toEqual([
      ["run", "s1", "/reload"],
      ["update", { title: "Plans" }],
      ["words", "/greet Ada"],
      ["words", "/tmp is full"],
    ]);
    expect(windowRan).toEqual(["new-session"]);
    // Not here, or not done: it stays to be written again.
    expect(await write("/quit")).toEqual({ kept: "/quit", refused: true });
    expect(await write("/reload")).toEqual({ kept: "/reload", refused: true });
    expect(done.length).toBe(5);
  } finally {
    saveDraft("s1", "");
    kernel.commands = { commands: [], elsewhere: [] };
  }
});

test("the ways taken from an input: an arrow shows the other with what followed there, and back again", async () => {
  const input = (text: string, at: number) => ({
    type: "input",
    at,
    time: null,
    text,
    chat: null,
    delivery: null,
  });
  const said = (text: string, at: number) => ({
    type: "text",
    at,
    time: null,
    text,
  });
  // Its record as the kernel serves it: by the way its pi stands on.
  const ways = [
    [
      input("began", 0),
      said("zeroth", 10),
      input("way-one", 20),
      said("answer-one", 30),
    ],
    [
      input("began", 0),
      said("zeroth", 10),
      input("way-two", 50),
      said("answer-two", 60),
    ],
  ];
  let now = 2;
  const asked: unknown[] = [];
  kernel.record = () => ({
    events: ways[now - 1],
    first: 0,
    next: 100,
    end: 100,
    branched: 40 + now,
  });
  kernel.harness = (change) => {
    if (change) {
      asked.push(change);
      now = (change as { branch: { to: number } }).branch.to;
    }
    return {
      version: "",
      context: [],
      servers: [],
      skills: [],
      agents: [],
      memory: [],
      hooks: [],
      ways: [],
      next: null,
      branches: [{ at: now === 1 ? 20 : 50, now, of: 2 }],
    };
  };
  await view(fixture({ id: "s-ways" }));
  const shown = () => document.body.textContent ?? "";
  // Which way is taken of how many, with an arrow each side.
  const arrows = () =>
    [...document.querySelectorAll("span")].find((span) =>
      /^\s*\d \/ \d\s*$/.test(span.textContent ?? ""),
    );
  const go = async (arrow: number) => {
    await act(async () =>
      (
        arrows()!.querySelectorAll("button")[arrow] as HTMLButtonElement
      ).click(),
    );
    await settle();
    // As the kernel's notice has every view of the session do once its branch changed.
    await act(async () => recordEdited("s-ways"));
    await settle();
  };
  expect(arrows()?.textContent).toContain("2 / 2");
  expect(shown()).toContain("answer-two");
  expect(shown()).not.toContain("way-one");
  // The way before: asked of its harness at the input's place in the record.
  await go(0);
  expect(asked).toEqual([{ branch: { at: 50, to: 1 } }]);
  expect(arrows()?.textContent).toContain("1 / 2");
  expect(shown()).toContain("way-one");
  expect(shown()).toContain("answer-one");
  expect(shown()).not.toContain("way-two");
  expect(shown()).not.toContain("answer-two");
  // And back to the way after.
  await go(1);
  expect(asked).toEqual([
    { branch: { at: 50, to: 1 } },
    { branch: { at: 20, to: 2 } },
  ]);
  expect(arrows()?.textContent).toContain("2 / 2");
  expect(shown()).toContain("answer-two");
  expect(shown()).not.toContain("answer-one");
});

test("in a tab, what a session opens beside itself is at its edge: one at a time, each in its place", async () => {
  const { TabPanes } = await import("./strip");
  const { home, startWith } = await import("./browse");
  const { MotionGlobalConfig } = await import("motion/react");
  const skip = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  const browse = home(startWith("/console/edge"));
  const chat = chatOf([fixture({ id: "edge" })]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <TabPanes
          tabs={{ browse, go: () => {} }}
          label={() => ({ title: "Fixture", mark: null })}
          page={() => (
            <SessionView
              session={chat.sessions[0]!}
              chat={chat}
              actors={people}
              busy={false}
              perform={async () => true}
            />
          )}
        />
      </MemoryRouter>,
    ),
  );
  await settle();
  const edge = () =>
    [...document.querySelectorAll<HTMLElement>("[data-beside]")].map(
      (button) => [
        button.dataset.beside,
        button.getAttribute("aria-pressed") === "true",
      ],
    );
  const keys = edge().map(([key]) => key as string);
  expect(keys).toContain("about");
  expect(keys).toContain("files");
  const only = (open?: string) => keys.map((key) => [key, key === open]);
  expect(edge()).toEqual(only());
  for (const key of ["about", "files"]) {
    await click(document.querySelector(`[data-beside="${key}"]`));
    expect(edge()).toEqual(only(key));
  }
  // The same button puts it away.
  await click(document.querySelector('[data-beside="files"]'));
  expect(edge()).toEqual(only());
  // Nothing of the session is among the tabs.
  expect(
    document.querySelectorAll('[role="tablist"] ~ * [aria-pressed]').length,
  ).toBe(0);
  MotionGlobalConfig.skipAnimations = skip;
});

test("Esc stops the session it is pressed in, and with two side by side never the other", async () => {
  const { TabPanes } = await import("./strip");
  const { beside, show, startWith } = await import("./browse");
  const { MotionGlobalConfig } = await import("motion/react");
  const skip = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  const working = { activity: "working", can_control: true } as const;
  const sessions = ["left", "right"].map((id) => fixture({ id, ...working }));
  const stopped: string[] = [];
  const chat = {
    ...chatOf(sessions),
    interrupt: async (id: string) => void stopped.push(id),
  } as unknown as Chat;
  const two = beside(startWith("/console/left"), "/console/right");
  let go!: (change: (b: Browse) => Browse) => void;
  function Sides() {
    const [browse, change] = useState(two);
    go = change;
    return (
      <TabPanes
        tabs={{ browse, go }}
        label={() => ({ title: "Fixture", mark: null })}
        page={(path) => {
          const one = sessions.find(({ id }) => path.endsWith(id))!;
          return (
            <SessionView
              key={one.id}
              session={one}
              chat={chat}
              actors={people}
              busy={false}
              perform={async (work) => {
                await work();
                return true;
              }}
            />
          );
        }}
      />
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  try {
    await act(async () =>
      root!.render(
        <MemoryRouter>
          <Sides />
        </MemoryRouter>,
      ),
    );
    await settle();
    const escape = async (at: Element) => {
      stopped.length = 0;
      await act(async () => {
        at.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await settle();
      return stopped.slice();
    };
    const pane = (id: string) =>
      document.querySelector(`[data-session-pane="${id}"]`)!;
    expect(await escape(pane("left"))).toEqual(["left"]);
    expect(await escape(pane("right"))).toEqual(["right"]);
    // With nothing under the keyboard, the side in use.
    for (const side of [1, 0]) {
      await act(async () => go((b) => show(b, side, b.front[side]!)));
      expect(await escape(document.body)).toEqual([["left", "right"][side]!]);
    }
    // Anywhere else in the window, none.
    const elsewhere = document.body.appendChild(
      document.createElement("input"),
    );
    expect(await escape(elsewhere)).toEqual([]);
  } finally {
    MotionGlobalConfig.skipAnimations = skip;
  }
});
