import { afterAll, afterEach, expect, test } from "bun:test";
import { act, useEffect, useRef } from "react";
import { Window } from "happy-dom";
import type { Chat, ChatSession } from "@zerolux/chat";
import type { Actor } from "./api";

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
const { MemoryRouter } = await import("react-router");
const { setKernelFetch } = await import("@zerolux/chat");
const { ConsoleList } = await import("./Console");
const { VoiceLineProvider, useReadAloud } = await import("./voice-line");
// A kernel with nothing besides what the list is given: no models, no accounts.
setKernelFetch(async () => Response.json({ models: [] }));
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  setKernelFetch();
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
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

async function list(voice?: {
  screen?: string;
  choose?: [string, "off" | "requests_and_ends" | "everything"];
}) {
  const chat = {
    sessions,
    approvals: [],
    conversations: [],
    outputs: {},
  } as unknown as Chat;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const view = (
    <ConsoleList
      chat={chat}
      actors={actors}
      busy={false}
      perform={async () => true}
    />
  );
  await act(async () =>
    root!.render(
      <MemoryRouter>
        {voice ? (
          <VoiceLineProvider
            chat={chat}
            workspace="w"
            person="owner"
            actors={actors}
            screen={voice.screen ? { sessionId: voice.screen } : undefined}
          >
            {view}
            {voice.choose && (
              <Choose session={voice.choose[0]} mode={voice.choose[1]} />
            )}
          </VoiceLineProvider>
        ) : (
          view
        )}
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
/** A Read aloud choice made for a session, as its menu makes it. */
function Choose({
  session,
  mode,
}: {
  session: string;
  mode: "off" | "requests_and_ends" | "everything";
}) {
  const read = useReadAloud({ sessionId: session });
  const made = useRef(false);
  useEffect(() => {
    if (read && !made.current) {
      made.current = true;
      read.set(mode);
    }
  });
  return null;
}
const marks = () =>
  Object.fromEntries(
    [...document.querySelectorAll("nav a[href^='/console/']")].map((row) => [
      row.getAttribute("href"),
      row.querySelector("[data-read-aloud]")?.getAttribute("data-read-aloud"),
    ]),
  );
const rows = (within: ParentNode = document) =>
  [...within.querySelectorAll('nav a[href^="/console/"], a[href^="/console/"]')]
    .map((row) => row.getAttribute("href"))
    .filter((href, at, all) => all.indexOf(href) === at);
const click = (control: Element | null | undefined) =>
  act(async () => (control as HTMLElement).click());
// The choice beside the search, and the two ways to list.
const archived = () => document.querySelector("label + button");
const ways = () => [
  ...document.querySelectorAll("nav")[0]!.previousElementSibling!.children,
];

test("a session whose harness stopped is listed with the others, by its last work; those put away show only when asked", async () => {
  await list();
  expect(rows()).toEqual(["/console/running", "/console/stopped"]);
  await click(archived());
  expect(rows()).toEqual(["/console/put-away"]);
  await click(archived());
  expect(rows()).toEqual(["/console/running", "/console/stopped"]);
});

test("listed by folder, each folder holds its sessions and starts a new one there", async () => {
  await list();
  await click(ways()[1]);
  const folders = [...document.querySelectorAll("nav section")];
  expect(folders.map((folder) => rows(folder))).toEqual([
    ["/console/running"],
    ["/console/stopped"],
  ]);
  // The folder's own New session opens on that folder.
  await click(folders[1]!.querySelector("h3 button"));
  expect(document.body.textContent).toContain("/tmp/birch");

  // The way chosen is kept for the next time the list shows.
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  await list();
  expect(document.querySelectorAll("nav section")).toHaveLength(2);
  await click(ways()[0]);
  expect(document.querySelectorAll("nav section")).toHaveLength(0);
});

test("each row marks what the voice line reads of it, and a choice made stays after a restart", async () => {
  await list({ screen: "running" });
  // The session on the screen reads everything; one's other sessions their requests and ends.
  expect(marks()).toEqual({
    "/console/running": "everything",
    "/console/stopped": "requests_and_ends",
  });
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  await list({ screen: "running", choose: ["stopped", "off"] });
  expect(marks()["/console/stopped"]).toBeUndefined();
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  // After a restart, on another screen, the choice stays and the defaults follow the screen.
  await list({ screen: "stopped" });
  expect(marks()).toEqual({
    "/console/running": "requests_and_ends",
    "/console/stopped": undefined,
  });
});
