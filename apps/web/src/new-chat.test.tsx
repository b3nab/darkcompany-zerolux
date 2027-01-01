import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import type { ReactNode } from "react";
import { Window } from "happy-dom";
import type { Chat, ChatSession, Conversation } from "@zerolux/chat";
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
  HTMLInputElement: browser.HTMLInputElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  Event: browser.Event,
  MutationObserver: browser.MutationObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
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
const { AddAgent, NewConversation } = await import("./ChatView");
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

const actor = (id: string, kind: Actor["kind"]) =>
  ({ id, name: id, kind, archived: false }) as Actor;
const actors = [
  actor("owner", "human"),
  actor("maple", "human"),
  actor("aspen", "agent"),
];
// Its only session is one its person stopped.
const sessions = [
  { id: "s-aspen", actor_id: "aspen", status: "stopped", archived_at: null },
] as ChatSession[];
const group = {
  id: "c-group",
  kind: "group",
  title: "General",
  members: [{ actor_id: "owner", session_id: null }],
} as Conversation;

async function show(node: ReactNode) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<MemoryRouter>{node}</MemoryRouter>));
}
const press = (selector: string) =>
  act(async () => document.querySelector<HTMLElement>(selector)!.click());

test("a chat takes its agents by who they are, a stopped one too: which session each enters with is the kernel's to say", async () => {
  const asked: unknown[] = [];
  const chat = {
    sessions,
    conversations: [],
    create: async (...given: unknown[]) => {
      asked.push(["create", ...given]);
      return { ...group, id: "c-new" };
    },
    addMember: async (conversation: Conversation, ...given: unknown[]) => {
      asked.push(["add", conversation.id, ...given]);
    },
  } as unknown as Chat;
  const perform = async (work: () => Promise<unknown>) => {
    await work();
    return true;
  };

  await show(
    <NewConversation
      chat={chat}
      actors={actors}
      ownerId="owner"
      busy={false}
      perform={perform}
      open={() => {}}
      hire={() => {}}
    />,
  );
  await press('[data-member="aspen"]');
  await press('button[type="submit"]');
  // With a person too it is a group, named by who is in it until it is given a name.
  await press('[data-member="maple"]');
  await press('button[type="submit"]');
  await act(async () => root!.unmount());
  document.body.replaceChildren();

  await show(
    <AddAgent
      chat={chat}
      conversation={group}
      actors={actors}
      busy={false}
      perform={perform}
      hire={() => {}}
      done={() => {}}
    />,
  );
  await press("li button");

  expect(asked).toEqual([
    ["create", "dm", "aspen", [{ actor_id: "aspen" }]],
    [
      "create",
      "group",
      "maple, aspen",
      [{ actor_id: "maple" }, { actor_id: "aspen" }],
    ],
    ["add", "c-group", "aspen"],
  ]);
});
