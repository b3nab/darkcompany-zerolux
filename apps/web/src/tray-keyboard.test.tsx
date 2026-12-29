import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { act } from "react";
import { Window, type IKeyboardEventInit } from "happy-dom";

// Each file has its own globals and module registry under bun test --parallel.
const kernel = "https://fixture.example.test";
const browser = new Window({ url: kernel });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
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

let shown: () => void;
const tray = { ...(await import("./tray")) };
const opened = mock(async (_profile: string, _path?: string) => {});
const hidden = mock(async () => {});
mock.module("./tray", () => ({
  ...tray,
  trayWorkspaces: async () => [{ profile: "p", kernel, active: true }],
  trayReport: async () => {},
  trayResize: async () => {},
  trayNotify: async () => {},
  trayOpen: opened,
  trayHide: hidden,
  onTray: (event: string, handler: () => void) => {
    if (event === "zerolux-tray-shown") shown = handler;
    return () => {};
  },
}));
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: () => () => {},
}));

const { createRoot } = await import("react-dom/client");
const { kernelUrl, setKernelUrl, setKernelFetch } =
  await import("@zerolux/chat");
const { TrayPanel } = await import("./TrayPanel");
const previousKernel = kernelUrl();
let root: ReturnType<typeof createRoot>;

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  setKernelFetch();
  setKernelUrl(previousKernel);
  opened.mockClear();
  hidden.mockClear();
});
afterAll(async () => {
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

async function panel(
  firstKind = "permission",
  scopes = ["once", "session", "always"],
) {
  const sent: unknown[] = [];
  const requests = ["a", "b"].map((id, at) => ({
    id,
    kind: at === 0 ? firstKind : "permission",
    status: "pending",
    session_id: id,
    created_at: at,
    details: { scopes },
  }));
  setKernelFetch(async (url, init) => {
    if (init?.method === "POST") {
      sent.push([new URL(url).pathname, JSON.parse(String(init.body))]);
      return Response.json({});
    }
    return Response.json({
      capabilities: [],
      workspace: { id: "w", name: "Fixture" },
      actors: [{ kind: "human", id: "owner" }],
      sessions: requests.map(({ id }) => ({ id, owner_id: "owner" })),
      approvals: requests,
      subscriptions: [],
      extensions: [],
    });
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<TrayPanel />));
  const cards = document.querySelectorAll<HTMLElement>("[data-request]");
  expect(cards.length).toBe(2);
  return { sent, first: cards[0]!, second: cards[1]! };
}

async function press(key: string, options: IKeyboardEventInit = {}) {
  const event = new browser.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  await act(async () => {
    browser.document.activeElement!.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

test("Enter and Space leave the focused tray button in charge of its own action", async () => {
  const { sent, second } = await panel();
  const [open, once, session, always, deny] = second.querySelectorAll("button");
  const footer = document.querySelector("footer button") as HTMLButtonElement;
  for (const button of [deny!, session!, always!, once!, open!, footer]) {
    await act(async () => button.focus());
    expect(document.activeElement).toBe(button);
    expect(await press("Enter")).toBe(false);
    expect(await press("Enter", { repeat: true })).toBe(button !== footer);
    expect(await press(" ")).toBe(false);
    expect(await press("Backspace")).toBe(false);
    expect(await press("Delete")).toBe(false);
    // Synthetic keyboard events have no native activation in happy-dom.
    await act(async () => button.click());
  }
  const path = "/api/chat/approvals/b/decision";
  expect(sent).toEqual([
    [path, { decision: "deny" }],
    [path, { decision: "allow", scope: "session" }],
    [path, { decision: "allow", scope: "always" }],
    [path, { decision: "allow", scope: "once" }],
  ]);
  expect(opened.mock.calls).toEqual([["p", "/console/b"], ["p"]]);
});

test("opening the tray leaves a button chosen before the next frame in charge", async () => {
  const { sent, second } = await panel();
  const deny = second.querySelectorAll("button")[4]!;
  await act(async () => {
    shown();
    deny.focus();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(document.activeElement).toBe(deny);
  expect(await press("Enter")).toBe(false);
  await act(async () => deny.click());
  expect(sent).toEqual([
    ["/api/chat/approvals/b/decision", { decision: "deny" }],
  ]);
});

test("a late tray notification preserves the focused request, control or portal", async () => {
  const { sent, second } = await panel();
  const scope = second.querySelectorAll("button")[2]!;
  const trigger = document.querySelector<HTMLButtonElement>("header button")!;
  const field = document.body.appendChild(document.createElement("input"));
  for (const target of [scope, trigger, field, second]) {
    await act(async () => {
      target.focus();
      shown();
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(document.activeElement).toBe(target);
  }
  expect(sent).toEqual([]);
});

test("opening and navigating the tray binds plain shortcuts to the focused request", async () => {
  const { sent, first, second } = await panel();
  await act(async () => {
    shown();
    expect(document.activeElement).toBe(first);
  });
  expect(await press("ArrowDown")).toBe(true);
  expect(document.activeElement).toBe(second);
  for (const key of ["Enter", "Delete", "Backspace"])
    for (const flag of [
      "ctrlKey",
      "altKey",
      "metaKey",
      "shiftKey",
      "repeat",
      "isComposing",
    ])
      expect(await press(key, { [flag]: true })).toBe(false);
  second.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  await press("Enter");
  expect(sent).toEqual([]);
  expect(await press("Enter")).toBe(true);
  expect(await press("ArrowUp")).toBe(true);
  expect(document.activeElement).toBe(first);
  expect(await press("Delete")).toBe(true);
  expect(await press("Backspace")).toBe(true);
  expect(sent).toEqual([
    ["/api/chat/approvals/b/decision", { decision: "allow", scope: "once" }],
    ["/api/chat/approvals/a/decision", { decision: "deny" }],
    ["/api/chat/approvals/a/decision", { decision: "deny" }],
  ]);
  await press("Escape");
  expect(hidden).toHaveBeenCalledTimes(1);
});

test("shortcuts never answer a question or grant a scope that was not offered", async () => {
  const { sent, first, second } = await panel("question", ["session"]);
  first.focus();
  for (const key of ["Enter", "Delete", "Backspace"])
    expect(await press(key)).toBe(false);
  second.focus();
  expect(await press("Enter")).toBe(false);
  expect(sent).toEqual([]);
});
