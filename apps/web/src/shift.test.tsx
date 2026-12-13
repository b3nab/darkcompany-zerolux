import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { ChatEvent, Shift as Kept } from "@zerolux/chat";
import type { Actor } from "./api";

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
  MouseEvent: browser.MouseEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  matchMedia: browser.matchMedia.bind(browser),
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

// The chat's connection joins and stays live; the test speaks for the kernel through it.
type Heard = { event: (event: ChatEvent) => void; sync: () => void };
let heard: Heard | undefined;
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: (handlers: Heard & { status: (status: "live") => void }) => {
    heard = handlers;
    handlers.status("live");
    handlers.sync();
    return () => {};
  },
}));

const { createRoot } = await import("react-dom/client");
const { setKernelFetch, setKernelUrl, shiftWindow, useChat } =
  await import("@zerolux/chat");
const { Shift } = await import("./Org");

const KERNEL = "https://fixture.example.test";
const OWNER = "0b7c2f1e-0000-4000-8000-000000000001";
const ASPEN = "0b7c2f1e-0000-4000-8000-0000000000a1";
const HOUR = 3_600_000;
setKernelUrl(KERNEL);
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  setKernelFetch();
  setKernelUrl("");
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const actor = (id: string, name: string, kind: Actor["kind"]): Actor => ({
  id,
  name,
  kind,
  owner_id: kind === "agent" ? OWNER : null,
  invited_by: null,
  harness: null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  created_at: 0,
  archived: false,
});
const owner = actor(OWNER, "Owner", "human");
const aspen = actor(ASPEN, "aspen", "agent");

/** A kernel whose shift is `lanes`, noting the windows read. */
function kernel(lanes: Kept["lanes"]) {
  const windows: string[] = [];
  setKernelFetch(async (url) => {
    const address = new URL(url);
    if (address.pathname === "/api/shift") {
      const from = Number(address.searchParams.get("from"));
      const to = Number(address.searchParams.get("to"));
      windows.push(`${from}-${to}`);
      return Response.json({ from, to, now: Date.now(), lanes });
    }
    return Response.json({ conversations: [], sessions: [], approvals: [] });
  });
  return windows;
}
const settle = () => act(async () => await new Promise((r) => setTimeout(r)));
const kinds = (id: string) =>
  [...document.querySelectorAll(`[data-actor="${id}"] [data-kind]`)].map(
    (segment) => segment.getAttribute("data-kind"),
  );

test("the lanes fill from the kernel's shift of the window, and are read again at its notice", async () => {
  const { start, end } = shiftWindow();
  const lanes: Kept["lanes"] = {
    [OWNER]: [{ kind: "unobserved", from: start, to: start + HOUR }],
    [ASPEN]: [
      { kind: "working", from: start + 2 * HOUR, to: start + 4 * HOUR },
    ],
  };
  const windows = kernel(lanes);
  function Page() {
    useChat(true, KERNEL);
    return (
      <Shift people={[owner]} agentsOf={() => [aspen]} select={() => {}} />
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<Page />));
  await settle();
  expect(windows.at(-1)).toBe(`${start}-${end}`);
  expect(kinds(OWNER)).toEqual(["unobserved"]);
  expect(kinds(ASPEN)).toEqual(["working"]);
  // Placed in the 16 hours: from the second to the fourth.
  const working = document.querySelector<HTMLElement>(
    `[data-actor="${ASPEN}"] [data-kind="working"]`,
  )!;
  expect(working.style.left).toBe("12.5%");
  // The agent failed, then asks for a person: the kernel says so, and the lane shows it, with
  // why it failed where it says.
  lanes[ASPEN]!.push(
    {
      kind: "failed",
      from: start + 4 * HOUR,
      to: start + 5 * HOUR,
      reason: "fixture-reason",
    },
    { kind: "asks", from: start + 5 * HOUR, to: null },
  );
  const read = windows.length;
  await act(async () =>
    heard!.event({
      event_id: crypto.randomUUID(),
      type: "shift.changed",
      session_id: "s-1",
    }),
  );
  await settle();
  expect(windows.length).toBe(read + 1);
  expect(kinds(ASPEN)).toEqual(["working", "failed", "asks"]);
  expect(
    document
      .querySelector(`[data-actor="${ASPEN}"] [data-kind="failed"]`)
      ?.getAttribute("title"),
  ).toContain("fixture-reason");
  // Notices may have been missed while the connection was down: read again.
  lanes[OWNER] = [];
  await act(async () => heard!.sync());
  await settle();
  expect(windows.length).toBe(read + 2);
  expect(kinds(OWNER)).toEqual([]);
});
