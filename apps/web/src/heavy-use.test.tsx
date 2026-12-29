import { expect, jest, mock, spyOn, test } from "bun:test";
import { act } from "react";
import type {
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
const { MemoryRouter } = await import("react-router");
const { MotionGlobalConfig, Reorder } = await import("motion/react");
const { setKernelFetch } = await import("@zerolux/chat");
const board = await import("./HomeBoard");
const list = await import("./List");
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

test("a busy home follows a single stream without redrawing unrelated surfaces", async () => {
  // Keep the home in front and another worker's tab behind it.
  sessionStorage.setItem(
    "zerolux-browse:",
    JSON.stringify(add(startWith("/"), "/console/s1", true)),
  );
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
  const skip = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  const listRenders = spyOn(list, "List");
  const homeRenders = spyOn(board, "HomeBoard");
  // Each Strip renders one reorder group. The pages alongside it change independently.
  const strips = spyOn(
    Reorder.Group as unknown as { render: () => unknown },
    "render",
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
    strips.mockClear();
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
      Strip: strips.mock.calls.length,
      requests,
    }).toEqual({ List: 0, HomeBoard: 0, Strip: 0, requests: [] });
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

    // Another worker overtakes the first, then its name changes everywhere it appears.
    await act(async () => output(1, 1, started + 1100, "ahead"));
    expect(first()).toBe("/console/s1");
    expect(widget("s1")).toContain("ahead");
    sessions[1]!.title = "revised";
    await act(async () =>
      emit({ type: "session.changed", event_id: "rename", session_id: "s1" }),
    );
    expect(
      document.querySelector('a[data-row][href="/console/s1"]')?.textContent,
    ).toContain("revised");
    expect(widget("s1")).toContain("revised");
    expect(document.querySelector('[data-tab="revised"]')).not.toBeNull();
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
    strips.mockRestore();
    MotionGlobalConfig.skipAnimations = skip;
    setKernelFetch();
    jest.useRealTimers();
  }
}, 30000);
