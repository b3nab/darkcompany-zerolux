import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Chat } from "@zerolux/chat";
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
  HTMLTextAreaElement: browser.HTMLTextAreaElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  Event: browser.Event,
  KeyboardEvent: browser.KeyboardEvent,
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
const { MemoryRouter, useLocation } = await import("react-router");
const { setKernelFetch } = await import("@zerolux/chat");
const { AgentThread, chapterShown } = await import("./AgentThread");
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

const aspen: Actor = {
  id: "aspen",
  name: "aspen",
  kind: "agent",
  owner_id: "owner",
  invited_by: null,
  harness: "pi",
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  archived: false,
  created_at: 1,
};

test("the chapter shown is the one asked for, else where the thread goes on, else its last", () => {
  const chapter = (session_id: string) => ({
    session_id,
    folder: "/tmp/aspen",
    harness: "pi" as const,
    status: "stopped" as const,
    stopped: true,
    started_at: 1,
    last_at: 2,
    title: session_id,
  });
  const thread = { chapters: [chapter("one"), chapter("two")], current: "one" };
  expect(chapterShown(thread, "two")).toBe("two");
  expect(chapterShown(thread)).toBe("one");
  expect(chapterShown({ ...thread, current: null })).toBe("two");
  expect(chapterShown(undefined)).toBeUndefined();
});

test("an agent with no session yet takes its first words, and its page then shows the session that took them", async () => {
  // Its thread, as the kernel reads it: no chapter.
  setKernelFetch(async () => Response.json({ chapters: [], current: null }));
  const written: unknown[] = [];
  const chat = {
    sessions: [],
    sentInputs: () => [],
    inputAgent: async (...call: unknown[]) => {
      written.push(call);
      return { session: { id: "taken" }, created: true };
    },
  } as unknown as Chat;
  const here = { at: "" };
  function Where() {
    const location = useLocation();
    here.at = location.pathname + location.search;
    return null;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={["/agents/aspen"]}>
        <Where />
        <AgentThread
          agent={aspen}
          chat={chat}
          actors={[aspen]}
          busy={false}
          perform={async () => true}
        />
      </MemoryRouter>,
    ),
  );
  await act(async () => {});
  const box = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(box, "First words");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
      .click(),
  );
  expect(written).toEqual([["aspen", "First words"]]);
  expect(here.at).toBe("/agents/aspen?session=taken");
});
