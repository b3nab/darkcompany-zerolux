import { afterAll, afterEach, beforeEach, expect, jest, test } from "bun:test";
import { act, type ReactNode } from "react";
import { testWindow } from "./test-window";
import type { Chat, ChatSession, Conversation } from "@zerolux/chat";
import type { Actor } from "./api";
import type { Listed } from "./List";
import type { Home, Item } from "./widgets";

const browser = testWindow();
const { createRoot } = await import("react-dom/client");
const { MotionGlobalConfig } = await import("motion/react");
const skipAnimations = MotionGlobalConfig.skipAnimations;
MotionGlobalConfig.skipAnimations = true;
const { MemoryRouter, useLocation } = await import("react-router");
const {
  setKernelFetch,
  setKernelUrl,
  keepHomesIn,
  kernelUrl,
  extensionsNotice,
  rowTime,
} = await import("@zerolux/chat");
const { List, Peek, column: kept } = await import("./List");
const { SessionOutput, useSessionIndex } = await import("./session-output");
const { Deck } = await import("./Deck");
const { last } = await import("./new-work");
const { HomeBoard, putOnHome, writeOnHome } = await import("./HomeBoard");
const { first } = await import("./widgets");
const { BottomBar } = await import("./BottomBar");
const { Coming } = await import("./components/coming");
const { TabPanes } = await import("./strip");
const { startWith } = await import("./browse");
const before = kernelUrl();
// A fresh key for each test's shared reads.
let workspace = 0;
beforeEach(() => setKernelUrl(`https://fixture.example.test/${++workspace}`));
const answer = async () => Response.json({ meetings: [], extensions: [] });
setKernelFetch(answer);
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  browser.happyDOM.setInnerWidth(1024);
  jest.useRealTimers();
  setKernelFetch(answer);
  kept.set("sessions");
});
afterAll(async () => {
  MotionGlobalConfig.skipAnimations = skipAnimations;
  setKernelFetch();
  setKernelUrl(before);
});

const actor = (id: string, kind: Actor["kind"]): Actor => ({
  id,
  name: id,
  kind,
  owner_id: kind === "agent" ? "owner" : null,
  invited_by: null,
  harness: kind === "agent" ? "pi" : null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  archived: false,
  created_at: 1,
});
const actors = [
  actor("owner", "human"),
  actor("aspen", "agent"),
  actor("birch", "agent"),
  actor("cedar", "agent"),
];
const session = (id: string, agent: string, fields: Partial<ChatSession>) =>
  ({
    id,
    actor_id: agent,
    owner_id: "owner",
    harness: "pi",
    status: "connected",
    activity: "idle",
    title: id,
    native_session_id: `native-${id}`,
    workspace: "/tmp/aspen",
    created_at: 1,
    ...fields,
  }) as ChatSession;
// The newest work first: one running, one stopped in another folder, one put away.
const sessions = [
  session("running", "aspen", { output_at: 300 }),
  session("stopped", "birch", {
    status: "stopped",
    workspace: "/tmp/birch",
    output_at: 200,
  }),
  session("put-away", "cedar", { archived_at: 100, output_at: 100 }),
];

const chat = (over: Partial<Chat> = {}) =>
  ({
    sessions: [],
    approvals: [],
    conversations: [],
    outputs: {},
    known: true,
    notSent: () => false,
    ...over,
  }) as Chat;
function Where() {
  const { pathname, search } = useLocation();
  return <output data-path={pathname + search} />;
}
const path = () => document.querySelector("output")?.dataset.path;
async function show(children: ReactNode) {
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <Where />
        {children}
      </MemoryRouter>,
    ),
  );
}
const perform = async () => true;
async function list(
  listed = sessions,
  approvals: unknown[] = [],
  over: Partial<Chat> = {},
  beside = (_path: string) => {},
) {
  await show(
    <List
      chat={chat({
        sessions: listed,
        approvals: approvals as Chat["approvals"],
        ...over,
      })}
      actors={actors}
      natives={[]}
      beside={beside}
      perform={perform}
    />,
  );
}
const rows = (within: ParentNode = document) =>
  [...within.querySelectorAll('a[href^="/console/"]')].map((row) =>
    row.getAttribute("href"),
  );
const click = (control: Element | null | undefined) =>
  act(async () => (control as HTMLElement).click());
const choose = async (at: number) => {
  await click(
    document.querySelector('nav [data-slot="dropdown-menu-trigger"]'),
  );
  await click(document.querySelectorAll('[role="menuitem"]')[at]);
};

test("a session whose harness stopped is listed with the others, by its last work; those put away show only when asked", async () => {
  await list();
  expect(rows()).toEqual(["/console/running", "/console/stopped"]);
  await choose(1);
  expect(rows()).toEqual(["/console/put-away"]);
  await choose(1);
  expect(rows()).toEqual(["/console/running", "/console/stopped"]);
});

test("listed by folder, each folder holds its sessions and starts a new one there", async () => {
  await list();
  await choose(0);
  const folders = () => [...document.querySelectorAll("nav h2[title]")];
  expect(
    folders().map((folder) => [
      folder.getAttribute("title"),
      rows(folder.parentElement!.nextElementSibling!),
    ]),
  ).toEqual([
    ["/tmp/aspen", ["/console/running"]],
    ["/tmp/birch", ["/console/stopped"]],
  ]);
  const prior = last.current();
  await click(folders()[1]!.querySelector("a"));
  expect(path()).toBe("/new");
  expect(last.current().folder).toBe("/tmp/birch");
  last.set(prior);

  // The way chosen is kept for the next time the list shows.
  await show(null);
  await list();
  expect(folders()).toHaveLength(2);
  await choose(0);
  expect(folders()).toHaveLength(0);
});

test("the sessions one started fold under it, show when asked, keep their place, and say when one asks", async () => {
  // Running started two, the first of which started one more, and asks.
  const started = [
    ...sessions,
    session("first", "birch", { parent_session_id: "running", output_at: 290 }),
    session("second", "cedar", {
      parent_session_id: "running",
      output_at: 280,
    }),
    session("deeper", "birch", { parent_session_id: "first", output_at: 270 }),
  ];
  const asks = [{ id: "r", session_id: "deeper", status: "pending" }];
  const toggles = () => [
    ...document.querySelectorAll("nav [data-line] + button[aria-expanded]"),
  ];
  await list(started, asks);
  // Folded: one line says them, and that one under it asks.
  expect(rows()).toEqual(["/console/running", "/console/stopped"]);
  expect(toggles()).toHaveLength(1);
  expect(toggles()[0]?.textContent).toContain("3");
  expect(toggles()[0]!.getAttribute("aria-expanded")).toBe("false");
  expect(toggles()[0]!.querySelector("[role=img]")).not.toBeNull();
  await click(toggles()[0]);
  expect(rows()).toEqual([
    "/console/running",
    "/console/first",
    "/console/second",
    "/console/stopped",
  ]);
  expect(toggles().map((one) => one.getAttribute("aria-expanded"))).toEqual([
    "true",
    "false",
  ]);
  // Opened stays opened the next time the list shows.
  await show(null);
  await list(started, asks);
  expect(rows()).toHaveLength(4);
  await click(toggles()[0]);
  expect(rows()).toEqual(["/console/running", "/console/stopped"]);
});

test("a row says its latest words without their Markdown, and what its request asks in the request's own words", async () => {
  browser.happyDOM.setInnerWidth(400);
  // pi's confirmation, whose stored summary says nothing of what it is.
  const confirm = {
    id: "r",
    session_id: "running",
    status: "pending",
    kind: "permission",
    summary: "pi asks for your confirmation",
    details: {
      method: "confirm",
      title: "Delete the build folder",
      message: "rm -rf ./build",
    },
    created_at: 1,
  };
  await list(
    [
      session("running", "aspen", { output_at: 300 }),
      session("stopped", "birch", {
        status: "stopped",
        output_at: 200,
        // The agent's latest text, its lines joined on one line by the kernel.
        summary:
          "Here is where the backlog stands. ## Open issues | Issue | Owner | |---|---| | **Flaky** test | `birch` | - Pin the toolchain",
      }),
    ],
    [confirm],
  );
  const asks = document.querySelector(
    'a[href="/console/running"]',
  )!.textContent!;
  const latest = document.querySelector(
    'a[href="/console/stopped"]',
  )!.textContent!;
  expect(asks).toContain(confirm.details.title);
  expect(asks).not.toContain(confirm.summary);
  expect(latest).not.toMatch(/[#|`*]|--/);
  for (const words of [
    "Open issues",
    "Flaky test",
    "birch",
    "Pin the toolchain",
  ])
    expect(latest).toContain(words);
});

test("a visible preview and phone row follow the session while the list stays mounted", async () => {
  browser.happyDOM.setInnerWidth(400);
  const first = session("active", "aspen", {
    activity: "working",
    output_at: 300,
    summary: "Old draft",
  });
  const failed = session("failed", "birch", {
    last_turn: "error",
    last_failure: "File missing",
    summary: "Partial draft",
  });
  const initial = chat({ sessions: [first, failed] });
  const visible = (
    <>
      <aside>
        <Peek
          row={{
            mark: null,
            title: first.title,
            about: first.workspace,
            session: first,
            state: "running",
            at: first.output_at!,
          }}
          chat={initial}
          perform={perform}
        />
      </aside>
      <List
        chat={initial}
        actors={actors}
        natives={[]}
        beside={() => {}}
        perform={perform}
      />
    </>
  );
  function Live({ current }: { current: ChatSession }) {
    const { output } = useSessionIndex({
      ...initial,
      sessions: [current, failed],
    });
    return (
      <SessionOutput.Provider value={output}>{visible}</SessionOutput.Provider>
    );
  }
  await show(<Live current={first} />);
  const peek = document.querySelector("aside")!;
  const phone = document.querySelector('a[href="/console/active"]')!;
  expect(peek.textContent).toContain(first.summary!);
  expect(phone.textContent).toContain(first.summary!);
  const next = { ...first, output_at: Date.now(), summary: "**New** draft" };
  await show(<Live current={next} />);
  expect(peek.textContent).toContain(rowTime(next.output_at));
  expect(peek.textContent).toContain("New draft");
  expect(phone.textContent).toContain("New draft");
  const other = document.querySelector('a[href="/console/failed"]')!;
  expect(other.textContent).toContain(failed.last_failure!);
  expect(other.textContent).not.toContain(failed.summary!);
});

const group: Conversation = {
  id: "group",
  title: "Work",
  kind: "group",
  members: [],
  paused: false,
  last_seq: 2,
  read_seq: 1,
  last_message: { author_id: "aspen", text: "Draft", created_at: 20 },
};

test("a request on the deck opens its conversation and its session", async () => {
  const request = {
    id: "request",
    actor_id: "aspen",
    session_id: "running",
    conversation_id: group.id,
    kind: "permission",
    details: {},
    status: "pending",
  } as Chat["approvals"][number];
  await show(
    <Deck
      chat={chat({ sessions, conversations: [group], approvals: [request] })}
      actors={actors}
      me="owner"
      busy={false}
      perform={perform}
    />,
  );
  for (const to of ["/chats/group", "/console/running"]) {
    await click(document.querySelector(`article a[href="${to}"]`));
    expect(path()).toBe(to);
  }
});

/** What the column lists, as the bar's buttons choose it. */
const column = (listed: Listed) => act(async () => kept.set(listed));

test("sessions, chats and meetings each have their list: no threads, no other kind, and a row opens beside without leaving", async () => {
  const opened: string[] = [];
  const conversations = [
    group,
    { ...group, kind: "thread", id: "thread" },
    { ...group, kind: "meeting", id: "past" },
  ] as Conversation[];
  await list(
    sessions.map((session) => ({ ...session, seen_at: 300 })),
    [],
    { conversations },
    (to) => opened.push(to),
  );
  const links = () =>
    [...document.querySelectorAll("nav a[data-row]")].map((link) =>
      link.getAttribute("href"),
    );
  expect(links()).toEqual(["/console/running", "/console/stopped"]);
  await column("meetings");
  expect(links()).toEqual(["/chats/past"]);
  await column("chats");
  expect(links()).toEqual(["/chats/group"]);
  const link = document.querySelector("nav a[data-row]")!;
  await act(async () => {
    link.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        altKey: true,
      }),
    );
  });
  expect(opened).toEqual(["/chats/group"]);
  expect(path()).toBe("/");
  await click(link);
  expect(path()).toBe("/chats/group");
});

test("the meetings wait for their rooms to be read before saying there are none, and a live one leads into its room", async () => {
  const pending = Promise.withResolvers<Response>();
  setKernelFetch(async (url) =>
    url.endsWith("/meetings") ? pending.promise : answer(),
  );
  await column("meetings");
  await list([], [], { known: false });
  expect(document.querySelector("nav [role=status]")).not.toBeNull();
  expect(document.querySelector("nav p")).toBeNull();
  await list([], [], { conversations: [{ ...group, kind: "meeting" }] });
  await act(async () =>
    pending.resolve(
      Response.json({
        meetings: [
          { id: "here", chat_id: group.id, participants: [], started_at: 20 },
        ],
      }),
    ),
  );
  expect(document.querySelector("nav [role=status]")).toBeNull();
  expect(document.querySelector("nav a[data-row]")?.getAttribute("href")).toBe(
    "/meetings?room=here",
  );
  await list([]);
  expect(document.querySelector("nav p")).not.toBeNull();
});

test("a fast read shows no placeholder rows, a slow one shows only the requested rows", async () => {
  jest.useFakeTimers();
  await show(<Coming rows={5} />);
  const status = () => document.querySelector("[role=status]")!;
  expect(status().childElementCount).toBe(0);
  await act(async () => jest.advanceTimersByTime(200));
  expect(status().childElementCount).toBe(0);
  await act(async () => jest.advanceTimersByTime(100));
  expect(status().childElementCount).toBe(5);
  expect(status().textContent).toBe("");
  await show(null);
  await show(<Coming />);
  expect(status().childElementCount).toBe(0);
});

const home = (over: Partial<Chat> = {}): Home => ({
  chat: chat(over),
  actors,
  me: actors[0]!,
  busy: false,
  perform,
  say: () => {},
  write: writeOnHome,
});
const board = (over: Partial<Chat> = {}) => (
  <HomeBoard home={home(over)} box={<input data-box />} />
);
const widget = (id: string) =>
  document.querySelector<HTMLElement>(`[data-widget="${id}"]`)!;

test("a pinned session and the working list share one stream and never fetch the record", async () => {
  const { liveNotice, useSessionLive } = await import("@zerolux/chat");
  const one = session("live", "aspen", {
    activity: "working",
    summary: "first-summary",
  });
  const records: string[] = [];
  setKernelFetch(async (url) => {
    if (url.endsWith("/home"))
      return Response.json({
        revision: 1,
        items: [
          { id: "working", kind: "working", size: "m" },
          { id: "pin", kind: "session", of: one.id, size: "m" },
        ],
      });
    if (url.includes("/events?")) records.push(url);
    return answer();
  });
  let reads = 0;
  const live: Chat["live"] = async () => {
    reads++;
    return { seq: 0, items: [] };
  };
  function RecordView() {
    const items = useSessionLive(one.id, live, []);
    return <span data-record>{items.map((item) => item.text)}</span>;
  }
  const draw = (end: number, open = false) =>
    show(
      <>
        {board({
          sessions: [{ ...one, summary: "summary-" + end }],
          outputs: { [one.id]: { end } },
          live,
        })}
        {open && <RecordView />}
      </>,
    );
  const record = () => document.querySelector("[data-record]")?.textContent;
  const preview = (id: string) =>
    widget(id).querySelector('a[href="/console/live"]:last-of-type')
      ?.textContent;
  await draw(10);
  expect(preview("pin")).toContain("summary-10");
  await act(async () =>
    liveNotice({
      type: "session.live",
      session_id: one.id,
      first: 1,
      changes: [
        {
          type: "append",
          item: "cmd",
          kind: "output",
          tool: { name: "Bash", input: { command: "fixture-command" } },
          text: "fixture-output",
        },
      ],
    }),
  );
  expect(preview("pin")).toContain("fixture-output");
  expect(preview("pin")).toContain("fixture-command");
  expect(preview("working")).toContain("fixture-command");
  await act(async () =>
    liveNotice({
      type: "session.live",
      session_id: one.id,
      first: 2,
      changes: [
        { type: "done", item: "cmd" },
        { type: "append", item: "message", kind: "text", text: "live-message" },
      ],
    }),
  );
  await draw(20, true);
  expect(record()).toBe("live-message");
  await act(async () =>
    liveNotice({
      type: "session.live",
      session_id: one.id,
      first: 4,
      changes: [{ type: "done", item: "message" }],
    }),
  );
  // The full view waits for the record. Previews resume following the session summary.
  expect(record()).toBe("live-message");
  expect(preview("pin")).toContain("summary-20");
  await draw(30);
  await draw(40, true);
  expect(record()).toBe("");
  expect(preview("pin")).toContain("summary-40");
  expect(reads).toBe(1);
  expect(records).toEqual([]);
});

test("home waits for the workspace, then each widget waits for its own data", async () => {
  const pending = Promise.withResolvers<void>();
  setKernelFetch(async (url) => {
    await pending.promise;
    return Response.json(
      url.includes("/shift?")
        ? { lines: { sessions: {}, chats: {} } }
        : { meetings: [], extensions: [] },
    );
  });
  await show(board({ known: false }));
  const cards = [...document.querySelectorAll("[data-widget]")];
  expect(cards.length).toBeGreaterThan(0);
  for (const card of cards) {
    expect(card.querySelector("[role=status]")).not.toBeNull();
    expect(card.querySelector("p")).toBeNull();
  }
  await show(board());
  for (const id of ["today", "you"]) {
    expect(widget(id).querySelector("[role=status]")).not.toBeNull();
    expect(widget(id).querySelector("p")).toBeNull();
  }
  await act(async () => pending.resolve());
  for (const id of ["today", "you"]) {
    expect(widget(id).querySelector("[role=status]")).toBeNull();
    expect(widget(id).querySelector("p")).not.toBeNull();
  }
  const seen: [string, number][] = [];
  await show(
    board({
      conversations: [group],
      markRead: (id, seq) => seen.push([id, seq]),
    }),
  );
  expect(widget("you").querySelector("a")?.getAttribute("href")).toBe(
    "/chats/group",
  );
  await click(widget("you").querySelector("button"));
  expect(seen).toEqual([[group.id, group.last_seq]]);
});

test("customizing home moves past hidden cards, resizes, takes away, and restores the original board", async () => {
  let homes: Parameters<Parameters<typeof keepHomesIn>[1]>[0] = {};
  keepHomesIn({}, (all) => (homes = all));
  const saved = (): Item[] => homes[kernelUrl()]!.items!;
  const tabs = { browse: startWith("/"), go: () => {} };
  await show(
    <TabPanes
      tabs={tabs}
      label={() => ({ title: "Fixture", mark: null })}
      page={() => board({ known: false })}
    />,
  );
  const actions = () =>
    document.querySelector('[role="tablist"]')!.parentElement!
      .lastElementChild!;
  const press = async (target: HTMLElement, key: string) =>
    act(async () => {
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });
  await act(async () => putOnHome("chat", group.id));
  expect(saved().at(-1)).toMatchObject({ kind: "chat", of: group.id });
  expect(widget("calendar")).toBeNull();
  expect(document.querySelector("[data-box]")).not.toBeNull();
  await click(actions().querySelector("button"));
  expect(document.querySelector("[data-box]")).toBeNull();
  await press(widget("team"), "ArrowLeft");
  expect(
    saved()
      .map((item) => item.id)
      .slice(0, 4),
  ).toEqual(["you", "team", "working", "calendar"]);
  await press(widget("team"), "+");
  expect(saved().find((item) => item.id === "team")?.size).toBe("m");
  await press(widget("working"), "Delete");
  expect(saved().some((item) => item.id === "working")).toBe(false);
  await click(actions().querySelector("button"));
  expect(saved()).toEqual(first);
  await press(widget("team"), "Escape");
  expect(document.querySelector("[data-box]")).not.toBeNull();
});

test("the home restores an extension's widgets in place and reads the calendar once", async () => {
  const pending = Promise.withResolvers<void>();
  let enabled = false;
  let reads = 0;
  setKernelFetch(async (url) => {
    if (url.endsWith("/extensions"))
      return Response.json({ extensions: [{ id: "zerolux.mail", enabled }] });
    if (url.endsWith("/events")) {
      reads++;
      await pending.promise;
      return Response.json({ result: { events: [] } });
    }
    if (url.endsWith("/threads"))
      return Response.json({ result: { threads: [] } });
    return answer();
  });
  await show(board());
  expect(widget("calendar")).toBeNull();
  enabled = true;
  await act(async () => extensionsNotice());
  expect(widget("calendar").nextElementSibling).toBe(widget("team"));
  expect(widget("calendar").querySelector("p")).toBeNull();
  expect(reads).toBe(1);
  await act(async () => pending.resolve());
  expect(widget("calendar").querySelector("p")).not.toBeNull();
  await show(board());
  expect(reads).toBe(1);
});

test("the bottom bar follows the kernel and links to the plan whose limits it displays", async () => {
  const id = "team/a+b";
  const limits = [
    { kind: "weekly_all", percent: 80.2 },
    { kind: "session", percent: 19.8, active: true },
  ];
  setKernelFetch(async () =>
    Response.json({
      subscriptions: [
        { id, provider: "chatgpt", limits, updated_at: Date.now() },
      ],
    }),
  );
  const kernel = { label: "fixture", host: "fixture", version: "0.1.0" };
  await show(<BottomBar kernel={{ ...kernel, tone: "connecting" }} />);
  const tone = () =>
    document.querySelector("footer [role=status]")?.getAttribute("data-tone");
  expect(tone()).toBe("connecting");
  await show(<BottomBar kernel={{ ...kernel, tone: "attention" }} />);
  expect(tone()).toBe("attention");
  expect(document.querySelector("footer [role=status]")?.textContent).toContain(
    kernel.version,
  );
  const plan = document.querySelector("footer a")!;
  expect(
    [...plan.querySelectorAll("[role=meter]")].map((meter) =>
      meter.getAttribute("aria-valuenow"),
    ),
  ).toEqual(["80", "20"]);
  expect(plan.textContent).toContain("20%");
  await click(plan);
  expect(path()).toBe("/usage?plan=team%2Fa%2Bb");
});
