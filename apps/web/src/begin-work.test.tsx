import { expect, mock, test } from "bun:test";
import { act } from "react";
import type { ChatSession, Host, Workspace } from "@zerolux/chat";
import { testWindow } from "./test-window";

const browser = testWindow();
browser.happyDOM.setInnerWidth(1440);
type Connector =
  typeof import("../../../packages/chat/src/realtime").connectRealtime;
let emit: Parameters<Connector>[0]["event"];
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
const { MotionGlobalConfig } = await import("motion/react");
const { setKernelFetch } = await import("@zerolux/chat");
const { App } = await import("./App");
const { last } = await import("./new-work");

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
const computer = (id: string, more: Partial<Host>): Host => ({
  id,
  name: id,
  person_id: "owner",
  open: false,
  created_at: 0,
  seen_at: 0,
  here: false,
  joined: true,
  online: true,
  ...more,
});
// The kernel's computer is someone else's and not open to this person.
const kernels = computer("kernels", {
  person_id: "maple",
  here: true,
  joined: false,
});

const box = () =>
  document.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="What to do"]',
  );

/** The app on a wide window, with these computers: whether it offers to begin work. */
async function begins(
  hosts: Host[],
  then?: (made: unknown[]) => Promise<void>,
  more: { known?: Promise<void>; sessions?: Partial<ChatSession>[] } = {},
) {
  const made: unknown[] = [];
  last.set({ with: "claude-code", folder: "" });
  setKernelFetch(async (url, init) => {
    const { pathname } = new URL(url, "https://fixture.example.test");
    const path = pathname.replace(/^\/api\//, "");
    if (path === "workspace") return Response.json(workspace);
    if (path === "health") return Response.json(health);
    if (path === "hosts") {
      await more.known;
      return Response.json({ hosts });
    }
    if (path === "sessions" && init?.method === "POST") {
      made.push(JSON.parse(String(init.body)));
      return Response.json({ actor: null, session: { id: "made" } });
    }
    if (path.endsWith("/live"))
      return Response.json({ items: [], seq: 0, queue: [] });
    if (path.endsWith("/events"))
      return Response.json({ first: 0, next: 0, end: 0, events: [] });
    if (path === "sessions" && more.sessions)
      return Response.json({ sessions: more.sessions });
    if (path === "home") return Response.json({ items: null, revision: 0 });
    if (path === "shift")
      return Response.json({ lines: { sessions: {}, chats: {} } });
    return Response.json({
      sessions: [],
      conversations: [],
      extensions: [],
      meetings: [],
      approvals: [],
      models: [],
      subscriptions: [],
      actions: [],
    });
  });
  const skip = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  const root = createRoot(
    document.body.appendChild(document.createElement("div")),
  );
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <App initialWorkspace={workspace} initialHealth={health} />
        </MemoryRouter>,
      ),
    );
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    await then?.(made);
    return !!box();
  } finally {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    MotionGlobalConfig.skipAnimations = skip;
    setKernelFetch();
  }
}

test("work begins from the home where one starts sessions: on the kernel's computer or on one's own", async () => {
  expect(
    await begins([computer("kernels", { here: true, joined: false })]),
  ).toBe(true);
  // One's own joined computer is enough where the kernel's is not open to one.
  expect(await begins([kernels, computer("studio", {})])).toBe(true);
  // Someone else's, or one's own that is away, is not.
  expect(await begins([kernels])).toBe(false);
  expect(await begins([kernels, computer("studio", { online: false })])).toBe(
    false,
  );
  expect(
    await begins([kernels, computer("studio", { person_id: "maple" })]),
  ).toBe(false);
});

const wait = (ms = 50) =>
  act(async () => new Promise<void>((done) => setTimeout(done, ms)));
const session = (id: string, workspace: string, output_at: number) => ({
  id,
  title: id,
  workspace,
  output_at,
  created_at: 1,
  owner_id: "owner",
  harness: "pi" as const,
  status: "connected" as const,
  activity: "working" as const,
  summary: id,
});
async function start(words: string) {
  const field = box()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      browser.HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await wait();
}

test("work begun before the computers are known goes to the one shown once they are", async () => {
  let known = () => {};
  const sessions = [session("old", "/work", 1)];
  await begins(
    [kernels, computer("studio", {})],
    async (made) => {
      known();
      await wait();
      await start("Fix the parser");
      expect(made).toMatchObject([{ host: "studio" }]);
    },
    { sessions, known: new Promise((done) => (known = done)) },
  );
});

test("a computer that comes back offers work again", async () => {
  const studio = computer("studio", { online: false });
  expect(
    await begins([kernels, studio], async () => {
      expect(box()).toBeNull();
      studio.online = true;
      await act(async () =>
        emit({ type: "network.changed", event_id: "n", host_id: "studio" }),
      );
      await wait();
    }),
  ).toBe(true);
});

test("work begins in the folder where a session wrote last", async () => {
  const sessions = [session("a", "/first", 20), session("b", "/second", 10)];
  await begins(
    [computer("kernels", { here: true, joined: false })],
    async (made) => {
      await act(async () =>
        emit({
          type: "session.output",
          event_id: "o",
          session_id: "b",
          end: 5,
          output_at: 30,
          summary: "b",
        }),
      );
      await start("Fix the parser");
      expect(made).toMatchObject([{ workspace: "/second" }]);
    },
    { sessions },
  );
});
