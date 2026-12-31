import { expect, jest, mock, setSystemTime, spyOn, test } from "bun:test";
import { act, memo, useEffect } from "react";
import type {
  Chat,
  ChatEvent,
  ChatSession,
  Conversation,
  Workspace,
} from "@zerolux/chat";
import { add, startWith } from "./browse";
import { testWindow } from "./test-window";

const browser = testWindow();
browser.happyDOM.setInnerWidth(1440);
type Connector =
  typeof import("../../../packages/chat/src/realtime").connectRealtime;
let emit: (event: ChatEvent) => void;
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: ((handlers) => {
    emit = handlers.event;
    handlers.status("live");
    handlers.sync();
    return () => {};
  }) satisfies Connector,
}));

const { createRoot } = await import("react-dom/client");
const { MemoryRouter, NavLink } = await import("react-router");
const { MotionGlobalConfig, Reorder } = await import("motion/react");
const {
  setKernelFetch,
  useChat,
  SessionOutput,
  useWorkspaceChat,
  useSessionEnd,
  useLatestSession,
  useSessionSummary,
  useSessionOutputs,
  useVoiceStreams,
} = await import("@zerolux/chat");
const board = await import("./HomeBoard");
const list = await import("./List");
const rail = await import("./Rail");
const search = await import("./Search");
const swipe = await import("./bits/SwipeRow");
const { App } = await import("./App");

const health = { version: "fixture", capabilities: ["chat-v1"] };
const workspace: Workspace = {
  workspace: { id: "fixture", name: "Fixture", created_at: 1 },
  onboarding_required: false,
  actors: [
    {
      id: "owner",
      name: "Owner",
      kind: "human",
      owner_id: null,
      invited_by: null,
      harness: null,
      model: null,
      effort: null,
      permission_mode: null,
      approval_policy: null,
      sandbox: null,
      archived: false,
      created_at: 1,
    },
  ],
};

function workload() {
  const started = Date.now();
  const sessions: ChatSession[] = Array.from({ length: 400 }, (_, i) => ({
    id: `s${i}`,
    title: `Task ${i}`,
    owner_id: "owner",
    actor_id: null,
    shared: null,
    created: true,
    host_id: null,
    harness: "pi",
    native_session_id: `native-${i}`,
    workspace: "/tmp/fixture",
    status: "connected",
    activity: i < 20 ? "working" : "idle",
    attention_reason: null,
    waiting: 0,
    created_at: started - 5000 - i,
    output_at: started - i,
    seen_at: started,
    summary: `Summary ${i}`,
    pinned_at: null,
    archived_at: null,
    budget_usd: null,
    parent_session_id: null,
  }));
  const conversations: Conversation[] = Array.from({ length: 60 }, (_, i) => ({
    id: `c${i}`,
    kind: "group",
    title: `Chat ${i}`,
    paused: false,
    members: [{ actor_id: "owner", session_id: null }],
    last_seq: 1,
    read_seq: 1,
    last_message: {
      author_id: "owner",
      text: `Update ${i}`,
      created_at: started - 500 - i,
    },
  }));
  const requests: string[] = [];
  setKernelFetch(async (url) => {
    const { pathname } = new URL(url, "https://fixture.example.test");
    const path = pathname.replace(/^\/api\//, "");
    requests.push(path);
    if (path === "sessions") return Response.json({ sessions });
    if (path === "conversations") return Response.json({ conversations });
    if (path === "workspace") return Response.json(workspace);
    if (path === "health") return Response.json(health);
    if (path === "home") return Response.json({ items: null, revision: 0 });
    if (path === "shift")
      return Response.json({ lines: { sessions: {}, chats: {} } });
    if (path.endsWith("/live"))
      return Response.json({ items: [], seq: 0, queue: [] });
    if (path.endsWith("/events"))
      return Response.json({ first: 0, next: 0, end: 0, events: [] });
    return Response.json({
      extensions: [],
      meetings: [],
      sessions: [],
      approvals: [],
      hosts: [],
      models: [],
      subscriptions: [],
      actions: [],
    });
  });
  const output = (
    i: number,
    end: number,
    output_at: number,
    summary: string,
  ) => {
    const session = sessions[i]!;
    Object.assign(session, { output_at, summary });
    emit({
      type: "session.output",
      event_id: `out-${i}-${end}`,
      session_id: session.id,
      end,
      output_at,
      summary,
    });
  };
  return { started, sessions, conversations, requests, output };
}

test("a busy home follows a single stream without redrawing unrelated surfaces", async () => {
  // Keep the home in front and another worker's tab behind it.
  sessionStorage.setItem(
    "zerolux-browse:",
    JSON.stringify(add(startWith("/"), "/console/s1", true)),
  );
  const { started, sessions, requests, output } = workload();
  const skip = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  const listRenders = spyOn(list, "List");
  const homeRenders = spyOn(board, "HomeBoard");
  // The window around its pages: the bar of places and the search over everything.
  const railRenders = spyOn(rail, "Rail");
  const searchRenders = spyOn(search, "Search");
  // Each Strip renders one reorder group. The pages alongside it change independently.
  const strips = spyOn(
    Reorder.Group as unknown as { render: () => unknown },
    "render",
  );
  // Every row of the list draws its link: the rows drawn, by where they lead.
  const links = spyOn(
    NavLink as unknown as {
      render: (props: { "data-row"?: boolean; to: string }) => unknown;
    },
    "render",
  );
  const rowsDrawn = () =>
    links.mock.calls.flatMap(([props]) =>
      "data-row" in props ? props.to : [],
    );
  jest.useFakeTimers();
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <App initialWorkspace={workspace} initialHealth={health} />
        </MemoryRouter>,
      ),
    );
    await act(async () => jest.advanceTimersByTime(450));
    const working = () => document.querySelector('[data-widget="working"]')!;
    const first = () =>
      document
        .querySelector('a[data-row][href^="/console/"]')
        ?.getAttribute("href");
    const widget = (id: string) =>
      working().querySelector(`a[href="/console/${id}"]`)?.textContent;
    expect(first()).toBe("/console/s0");
    expect(document.querySelectorAll("a[data-row]")).toHaveLength(460);
    expect(document.querySelector('[data-tab="Task 1"]')).not.toBeNull();
    expect(working().querySelectorAll('a[href^="/console/"]')).toHaveLength(20);
    listRenders.mockClear();
    homeRenders.mockClear();
    railRenders.mockClear();
    searchRenders.mockClear();
    strips.mockClear();
    links.mockClear();
    requests.length = 0;

    // At ten updates a second the latest step changes, but the worker is already first.
    for (let tick = 1; tick <= 10; tick++) {
      await act(async () => {
        jest.advanceTimersByTime(100);
        output(0, tick, started + tick * 100, `line-${tick}`);
      });
      expect(widget("s0")).toContain(`line-${tick}`);
    }
    expect({
      List: listRenders.mock.calls.length,
      HomeBoard: homeRenders.mock.calls.length,
      Rail: railRenders.mock.calls.length,
      Search: searchRenders.mock.calls.length,
      Strip: strips.mock.calls.length,
      requests,
    }).toEqual({
      List: 0,
      HomeBoard: 0,
      Rail: 0,
      Search: 0,
      Strip: 0,
      requests: [],
    });
    expect(widget("s1")).toContain("Summary 1");
    expect(first()).toBe("/console/s0");

    await act(async () =>
      emit({
        type: "session.live",
        event_id: "live",
        session_id: "s0",
        first: 1,
        changes: [
          { type: "set", item: "a", kind: "text", text: "active-line" },
        ],
      }),
    );
    expect(widget("s0")).toContain("active-line");
    await act(async () =>
      emit({
        type: "session.live",
        event_id: "done",
        session_id: "s0",
        first: 2,
        changes: [{ type: "done", item: "a" }],
      }),
    );
    expect(widget("s0")).toContain("line-10");
    await act(async () =>
      emit({
        type: "session.live",
        event_id: "clear",
        session_id: "s0",
        first: 3,
        changes: [{ type: "clear" }],
      }),
    );
    expect(widget("s0")).toContain("line-10");
    expect(requests).toEqual([]);

    // Another worker overtakes the first, then its name changes everywhere it appears. Of
    // all the rows, only its own is drawn again each time.
    const others = () => rowsDrawn().filter((to) => to !== "/console/s1");
    await act(async () => output(1, 1, started + 1100, "ahead"));
    expect(first()).toBe("/console/s1");
    expect(widget("s1")).toContain("ahead");
    expect(others()).toEqual([]);
    links.mockClear();
    sessions[1]!.title = "revised";
    await act(async () =>
      emit({ type: "session.changed", event_id: "rename", session_id: "s1" }),
    );
    expect(
      document.querySelector('a[data-row][href="/console/s1"]')?.textContent,
    ).toContain("revised");
    expect(widget("s1")).toContain("revised");
    expect(document.querySelector('[data-tab="revised"]')).not.toBeNull();
    expect(rowsDrawn()).toContain("/console/s1");
    expect(others()).toEqual([]);
    // What is read again by the clock, and answers the same, draws no row.
    links.mockClear();
    await act(async () => jest.advanceTimersByTime(60_000));
    expect(rowsDrawn()).toEqual([]);
    const handle = document.querySelector<HTMLElement>(
      '[role="separator"][aria-valuenow]',
    )!;
    const before = Number(handle.getAttribute("aria-valuenow"));
    await act(async () => {
      handle.focus();
      handle.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    expect(Number(handle.getAttribute("aria-valuenow"))).toBeGreaterThan(
      before,
    );
    expect(localStorage.getItem("zerolux-panel-list")).toBe(
      handle.getAttribute("aria-valuenow"),
    );
    expect(listRenders).toHaveBeenCalled();
    expect(homeRenders).toHaveBeenCalled();
    expect(strips).toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    listRenders.mockRestore();
    homeRenders.mockRestore();
    railRenders.mockRestore();
    searchRenders.mockRestore();
    strips.mockRestore();
    links.mockRestore();
    MotionGlobalConfig.skipAnimations = skip;
    setKernelFetch();
    jest.useRealTimers();
  }
}, 30000);

test("the day's lines of a page behind another tab are not read again for a chat's message", async () => {
  sessionStorage.setItem(
    "zerolux-browse:",
    JSON.stringify(add(startWith("/"), "/chats/c3", true)),
  );
  const { requests, conversations, started } = workload();
  const skip = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  jest.useFakeTimers();
  const said = async (id: string, seq: number) => {
    const chat = conversations.find((c) => c.id === id)!;
    chat.last_seq = seq;
    chat.last_message = {
      author_id: "owner",
      text: "more",
      created_at: started + seq,
    };
    requests.length = 0;
    await act(async () => {
      emit({
        type: "message.created",
        event_id: `said-${id}-${seq}`,
        conversation_id: id,
        message_id: `m-${id}-${seq}`,
        seq,
      });
      jest.advanceTimersByTime(300);
    });
    return requests.filter((path) => path === "shift");
  };
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <App initialWorkspace={workspace} initialHealth={health} />
        </MemoryRouter>,
      ),
    );
    await act(async () => jest.advanceTimersByTime(450));
    // The home is in front, with its day in sight: what is said moves its lines.
    expect(document.querySelector('[data-widget="today"]')).not.toBeNull();
    expect(await said("c5", 2)).toHaveLength(1);
    // Behind the chat's tab it shows nothing: nothing of it is asked. The tab is pressed:
    // its number is a shortcut on some platforms only.
    await act(async () => {
      document
        .querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')!
        .click();
      jest.advanceTimersByTime(450);
    });
    expect(
      document.querySelector('[data-widget="today"]')?.closest("[inert]"),
    ).not.toBeNull();
    expect(await said("c5", 3)).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    MotionGlobalConfig.skipAnimations = skip;
    setKernelFetch();
    jest.useRealTimers();
    sessionStorage.clear();
  }
}, 30000);

test("a narrow window's list draws again only the row that changed", async () => {
  browser.happyDOM.setInnerWidth(390);
  // Not at midnight, when every row's day changes with the clock.
  const now = new Date().setHours(12, 0, 0, 0);
  setSystemTime(now);
  const { started, sessions, output } = workload();
  const skip = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  // Every row under a thumb is one swipe row, named by its title.
  const swipes = spyOn(swipe, "default");
  const rowsDrawn = () => swipes.mock.calls.map(([props]) => props.label);
  const others = (title: string) => rowsDrawn().filter((one) => one !== title);
  jest.useFakeTimers({ now });
  try {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/console"]}>
          <App initialWorkspace={workspace} initialHealth={health} />
        </MemoryRouter>,
      ),
    );
    await act(async () => jest.advanceTimersByTime(450));
    const first = () =>
      document.querySelector('a[href^="/console/"]')?.getAttribute("href");
    expect(first()).toBe("/console/s0");
    expect(document.querySelectorAll('a[href^="/console/"]')).toHaveLength(400);
    swipes.mockClear();

    await act(async () => output(1, 1, started + 1100, "ahead"));
    expect(first()).toBe("/console/s1");
    expect(others("Task 1")).toEqual([]);
    swipes.mockClear();
    sessions[1]!.title = "revised";
    await act(async () =>
      emit({ type: "session.changed", event_id: "rename", session_id: "s1" }),
    );
    expect(rowsDrawn()).toContain("revised");
    expect(others("revised")).toEqual([]);
    // The clock moves each row's line and the time beside it, and draws no row again.
    swipes.mockClear();
    await act(async () => jest.advanceTimersByTime(60_000));
    expect(rowsDrawn()).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    swipes.mockRestore();
    MotionGlobalConfig.skipAnimations = skip;
    setKernelFetch();
    jest.useRealTimers();
    setSystemTime();
    browser.happyDOM.setInnerWidth(1440);
  }
}, 30000);

test("the phone keeps the workspace, other records and an inactive voice line still during output", async () => {
  const { started, requests, output, sessions } = workload();
  const root = createRoot(document.createElement("div"));
  const draws = { workspace: 0, other: 0, voice: 0, linked: 0 };
  let first = "",
    linked = 0,
    spoken = 0;
  const ids = ["s0", "s1"];
  function Other() {
    useSessionEnd("s2");
    useLatestSession(sessions[2]);
    draws.other++;
    return null;
  }
  function Live({ chat }: { chat: Chat }) {
    first = useSessionSummary(chat.sessions[0]) ?? "";
    linked = useSessionOutputs(ids).s0?.end ?? 0;
    draws.linked++;
    return null;
  }
  function Voice({ chat, on }: { chat: Chat; on: boolean }) {
    const world = useVoiceStreams(chat, on);
    if (on) spoken = world.outputs.s0?.end ?? 0;
    else draws.voice++;
    return null;
  }
  const Tabs = memo(function Tabs({ chat }: { chat: Chat }) {
    draws.workspace++;
    useEffect(() => {
      if (chat.known) requests.push("workspace");
    }, [chat.conversations, chat.sessions]);
    return (
      <>
        <Other />
        <Live chat={chat} />
        <Voice on={false} chat={chat} />
        <Voice on chat={chat} />
      </>
    );
  });
  function Phone() {
    const { workspace, output } = useWorkspaceChat(useChat(true));
    return (
      <SessionOutput value={output}>
        <Tabs chat={workspace} />
      </SessionOutput>
    );
  }
  try {
    await act(async () => root.render(<Phone />));
    const baseline = { ...draws };
    requests.length = 0;
    for (let i = 0; i < 20; i++)
      await act(async () => output(i, i + 1, started + i, "changed-" + i));
    expect(draws).toEqual({
      ...baseline,
      other: baseline.other + 1,
      linked: baseline.linked + 2,
    });
    expect({ first, linked, spoken, requests }).toEqual({
      first: "changed-0",
      linked: 1,
      spoken: 1,
      requests: [],
    });
    // A timestamp alone changes neither the displayed text nor the record.
    const before = { ...draws };
    await act(async () => output(0, 1, started + 100, "changed-0"));
    expect(draws).toEqual(before);
    expect(requests).toEqual([]);
    sessions[0]!.activity = "idle";
    await act(async () =>
      emit({ type: "session.changed", event_id: "stop", session_id: "s0" }),
    );
    expect(draws.workspace).toBeGreaterThan(baseline.workspace);
    expect(requests).toContain("workspace");
  } finally {
    await act(async () => root.unmount());
    setKernelFetch();
  }
});
