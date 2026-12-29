import { expect, mock, test } from "bun:test";
import { act } from "react";
import type { Host, Workspace } from "@zerolux/chat";
import { testWindow } from "./test-window";

const browser = testWindow();
browser.happyDOM.setInnerWidth(1440);
type Connector =
  typeof import("../../../packages/chat/src/realtime").connectRealtime;
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: ((handlers) => {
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

/** The app on a wide window, with these computers: whether it offers to begin work. */
async function begins(hosts: Host[]) {
  setKernelFetch(async (url) => {
    const { pathname } = new URL(url, "https://fixture.example.test");
    const path = pathname.replace(/^\/api\//, "");
    if (path === "workspace") return Response.json(workspace);
    if (path === "health") return Response.json(health);
    if (path === "hosts") return Response.json({ hosts });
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
    return !!document.querySelector('textarea[aria-label="What to do"]');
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
