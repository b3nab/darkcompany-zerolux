import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import type { ReactNode } from "react";
import { Window } from "happy-dom";
import type { Approval, Chat, ChatSession, Conversation } from "@zerolux/chat";
import type { Actor } from "./api";
import type { Shell } from "./shell";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  sessionStorage: browser.sessionStorage,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  HTMLAnchorElement: browser.HTMLAnchorElement,
  HTMLIFrameElement: browser.HTMLIFrameElement,
  Event: browser.Event,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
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
const { MemoryRouter, useLocation, useNavigate } = await import("react-router");
const { TabGroups, useShell } = await import("./shell");
const { AgentsList } = await import("./SectionLists");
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

/** A window at an address, with its shell: where it is, and the way to go elsewhere. */
async function open(workspace: string, at: string, wide = true) {
  const here = {} as {
    shell: Shell;
    path: string;
    go: (to: string, replace?: boolean) => Promise<void>;
  };
  function Probe() {
    here.shell = useShell(workspace, wide);
    const location = useLocation();
    here.path = location.pathname + location.search;
    const navigate = useNavigate();
    here.go = (to, replace) =>
      act(async () => void (await navigate(to, { replace })));
    return null;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[at]}>
        <Probe />
      </MemoryRouter>,
    ),
  );
  // What the window kept before is found a moment after it opens.
  await act(async () => {});
  return here;
}
const pages = (shell: Shell) =>
  shell.tabs!.groups.map((group) =>
    group.map((tab) => tab.path + (tab.kept ? "" : "*")),
  );

test("the tab in front is the window's address; closed, the address is its neighbour's and its page stays closed", async () => {
  const window = await open("aspen", "/console/a");
  expect(pages(window.shell)).toEqual([["/console/a*"]]);
  // The next row opened by passing takes the same tab; kept, it stays.
  await window.go("/console/b");
  await act(async () => window.shell.keepLink("/console/b"));
  await window.go("/");
  expect(pages(window.shell)).toEqual([["/console/b", "/*"]]);

  await act(async () => window.shell.close(0, 1));
  expect(window.path).toBe("/console/b");
  expect(pages(window.shell)).toEqual([["/console/b"]]);

  // A tab moved aside is the address while it has the focus; the other side's, once shown.
  await window.go("/org");
  await act(async () => window.shell.move(0, 1));
  expect(pages(window.shell)).toEqual([["/console/b"], ["/org"]]);
  expect(window.path).toBe("/org");
  await act(async () => window.shell.show(0));
  expect(window.path).toBe("/console/b");
});

test("a row's double click keeps its own page's tab, also before the window is there", async () => {
  const window = await open("olive", "/console/a");
  await act(async () => window.shell.keepLink("/console/a"));
  await window.go("/console/b");
  expect(pages(window.shell)).toEqual([["/console/a", "/console/b*"]]);

  // The second click comes before the tab in front is the row's: the row's is the one kept,
  // in the place of the one passing by, and the window goes there.
  await act(async () => window.shell.keepLink("/console/c"));
  expect(pages(window.shell)).toEqual([["/console/a", "/console/c"]]);
  expect(window.path).toBe("/console/c");

  // A list's row that goes to a list alone keeps nothing.
  await act(async () => window.shell.keepLink("/chats"));
  expect(pages(window.shell)).toEqual([["/console/a", "/console/c"]]);
});

/** A window whose one tab, opened in passing, shows `page`. */
async function passing(workspace: string, page: () => ReactNode) {
  const here = {} as { shell: Shell };
  function Window() {
    here.shell = useShell(workspace, true);
    return (
      here.shell.tabs && (
        <TabGroups
          shell={here.shell}
          tabs={here.shell.tabs}
          label={(path) => ({ title: path })}
          page={page}
        />
      )
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={["/console/a"]}>
        <Window />
      </MemoryRouter>,
    ),
  );
  expect(pages(here.shell)).toEqual([["/console/a*"]]);
  return here;
}

test("what is first written in a page passing by stays written, and its tab is kept", async () => {
  const { useState } = await import("react");
  function Field() {
    const [text, setText] = useState("");
    return (
      <input value={text} onChange={(event) => setText(event.target.value)} />
    );
  }
  const window = await passing("olive-written", () => <Field />);
  // As a key or a paste writes: the field has the text, then says so. A browser draws what is
  // pending between one listener of the event and the next, as is done here: a page drawn again
  // before its field has heard would take the text away.
  const field = document.querySelector("input")!;
  const { flushSync } = await import("react-dom");
  field.parentElement!.addEventListener(
    "input",
    () => flushSync(() => {}),
    true,
  );
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(field, "fixture input");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await act(async () => {});
  expect(field.value).toBe("fixture input");
  expect(pages(window.shell)).toEqual([["/console/a"]]);
});

test("a page written in by other means than a field's own input keeps its tab too: what is pasted, dropped, or said to it", async () => {
  const { useWritten } = await import("./written");
  // As a composer does when a dictation writes its text.
  function Dictated() {
    return (
      <button type="button" onClick={useWritten()}>
        fixture
      </button>
    );
  }
  for (const [workspace, write] of [
    [
      "maple-pasted",
      (page: Element) =>
        page.dispatchEvent(new Event("paste", { bubbles: true })),
    ],
    [
      "maple-dropped",
      (page: Element) =>
        page.dispatchEvent(new Event("drop", { bubbles: true })),
    ],
    ["maple-said", (page: Element) => (page as HTMLElement).click()],
  ] as const) {
    const window = await passing(workspace, () => <Dictated />);
    await act(
      async () => void write(document.querySelector("[role=tabpanel] button")!),
    );
    expect(pages(window.shell)).toEqual([["/console/a"]]);
    await act(async () => root?.unmount());
    document.body.replaceChildren();
  }
});

test("a list's address holds its list and opens no tab; on a wide window the address is the tab's again", async () => {
  const window = await open("birch", "/console/a");
  await act(async () => window.shell.keepLink("/console/a"));
  // What the address asks besides is left for its list to hear.
  await window.go("/chats?filter=you");
  expect(window.shell.pinned).toBe("chat");
  expect(window.path).toBe("/chats?filter=you");
  expect(pages(window.shell)).toEqual([["/console/a"]]);
  await window.go("/chats", true);
  expect(window.path).toBe("/console/a");
  expect(window.shell.pinned).toBe("chat");

  // A phone shows the list at its address, and stays there.
  await act(async () => root?.unmount());
  const phone = await open("birch-phone", "/console/a", false);
  await phone.go("/chats");
  expect(phone.path).toBe("/chats");
});

test("the settings are no tab: the window's tabs stay as they are under them, and a tab kept at an address that is theirs now is gone", async () => {
  const { settingsAt } = await import("./shell");
  expect(settingsAt("/settings/profile")).toBe("/settings/profile");
  expect(settingsAt("/admin")).toBe("/settings/general");
  expect(settingsAt("/console/a")).toBeUndefined();

  const window = await open("aspen-settings", "/console/a");
  await act(async () => window.shell.keepLink("/console/a"));
  await window.go("/settings/profile");
  expect(window.path).toBe("/settings/profile");
  expect(pages(window.shell)).toEqual([["/console/a"]]);
  // A row there leading to one of their pages keeps no tab.
  await act(async () => window.shell.keepLink("/settings/appearance"));
  expect(pages(window.shell)).toEqual([["/console/a"]]);
  await act(async () => root?.unmount());

  // Loaded again in the settings, a window that only opened on a page finds it under them.
  const loaded = await open("cedar-settings", "/console/a");
  expect(pages(loaded.shell)).toEqual([["/console/a*"]]);
  await act(async () => root?.unmount());
  const reloaded = await open("cedar-settings", "/settings/profile");
  expect(pages(reloaded.shell)).toEqual([["/console/a*"]]);
  await act(async () => root?.unmount());

  const { claimWindow } = await import("./window-tabs");
  const { opened, noTabs } = await import("./tabs");
  (await claimWindow("birch-settings", "/profile")).keep({
    tabs: opened(opened(noTabs, "/console/a", true), "/profile", true),
    pinned: "console",
  });
  // The window comes back in the settings, where no tab is its own: it takes the tabs left last.
  sessionStorage.clear();
  const again = await open("birch-settings", "/settings/profile");
  expect(pages(again.shell)).toEqual([["/console/a"]]);
});

test("an extension's page is addressed with what it opens on, and stays that page's tab whatever it opens on", async () => {
  const { pageAddress, pageSection, pageSectionAt } = await import("./shell");
  const { pageOf } = await import("./tabs");
  const plain = pageAddress("aspen.files", "files");
  const on = pageAddress("aspen.files", "files", {
    location: "place",
    path: "reports/q3 report.md",
  });
  expect(plain).not.toContain("?");
  const read = new URL(on, "https://fixture.example.test");
  expect(Object.fromEntries(read.searchParams)).toEqual({
    location: "place",
    path: "reports/q3 report.md",
  });
  // One page, so one tab, which takes the address it is opened with.
  expect(pageOf(on)).toBe(pageOf(plain));
  expect(pageSectionAt(pageOf(on))).toBe(pageSection("aspen.files", "files"));
});

test("where the team was leads to the organization: no tab is opened on the way, and a window that kept a tab or the list there finds the organization's", async () => {
  const { teamAt } = await import("./shell");
  expect(teamAt("/team")).toBe("/org");
  expect(teamAt("/team/hire")).toBe("/org/hire");
  expect(teamAt("/team/aspen")).toBe("/org?actor=aspen");
  expect(teamAt("/agents/aspen")).toBeUndefined();
  expect(teamAt("/org")).toBeUndefined();

  // An address of the team's, as a link kept elsewhere: it opens no tab of its own.
  const window = await open("aspen-team", "/console/a");
  await act(async () => window.shell.keepLink("/console/a"));
  await window.go("/team/aspen");
  expect(pages(window.shell)).toEqual([["/console/a"]]);
  await window.go(teamAt("/team/aspen")!, true);
  expect(pages(window.shell)).toEqual([["/console/a", "/org?actor=aspen*"]]);
  await act(async () => root?.unmount());

  // A window that kept the team's tab and list before they were one place.
  const { claimWindow } = await import("./window-tabs");
  const { opened, noTabs } = await import("./tabs");
  (await claimWindow("birch-team", "/console/a")).keep({
    tabs: opened(
      opened(opened(noTabs, "/team", true), "/team/aspen", true),
      "/console/a",
      true,
    ),
    pinned: "team",
  });
  sessionStorage.clear();
  const again = await open("birch-team", "/console/a");
  expect(pages(again.shell)).toEqual([["/console/a"]]);
  expect(again.shell.pinned).toBe("org");
});

test("a window opened again finds the tabs and the list it had", async () => {
  const window = await open("cedar", "/console/a");
  await act(async () => window.shell.keepLink("/console/a"));
  await window.go("/org");
  await act(async () => window.shell.move(0, 1));
  await act(async () => window.shell.pin("agents"));
  const had = pages(window.shell);
  await act(async () => root?.unmount());

  const again = await open("cedar", "/org");
  expect(pages(again.shell)).toEqual(had);
  expect(again.shell.pinned).toBe("agents");
});

test("a window opened at a list's address holds that list and shows the tabs it kept, also when what it kept is found after its first draws", async () => {
  const { claimWindow } = await import("./window-tabs");
  const { noTabs, opened } = await import("./tabs");
  // What the window kept the visit before: a session's tab, and another section's list.
  (await claimWindow("cedar-late", "/console/a")).keep({
    tabs: opened(noTabs, "/console/a", true),
    pinned: "tonight",
  });
  // The browser answers the window's claim late: when the test lets it.
  const waiting: (() => void)[] = [];
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request(_: string, __: unknown, held: (lock: unknown) => unknown) {
        waiting.push(() => void held({}));
        return new Promise(() => {});
      },
    },
  });
  try {
    const window = await open("cedar-late", "/agents");
    expect(window.shell.pinned).toBe("agents");
    await act(async () => waiting.splice(0).forEach((answer) => answer()));
    await act(async () => {});
    // The list its address asked for, beside the tab it had in front.
    expect(window.shell.pinned).toBe("agents");
    expect(pages(window.shell)).toEqual([["/console/a"]]);
    expect(window.path).toBe("/console/a");
  } finally {
    Reflect.deleteProperty(navigator, "locks");
  }
});

test("a window the app opens again, as after a restart, takes the tabs left on the page it opens at", async () => {
  const { claimWindow } = await import("./window-tabs");
  const { moved, noTabs, opened } = await import("./tabs");
  const left = moved(opened(opened(noTabs, "/console/a", true), "/org"), 0, 1);
  (await claimWindow("maple", "/org")).keep({ tabs: left, pinned: "org" });
  // The window is gone, and with it what told its own state from the others'.
  sessionStorage.clear();
  expect((await claimWindow("maple", "/chats/x")).read()).toBeUndefined();
  sessionStorage.clear();
  const again = (await claimWindow("maple", "/org")).read();
  expect(again?.tabs).toEqual(left);
  expect(again?.pinned).toBe("org");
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
const session = (id: string, agent: string, fields: Partial<ChatSession>) =>
  ({
    id,
    actor_id: agent,
    owner_id: "owner",
    harness: "pi",
    status: "connected",
    activity: "idle",
    title: id,
    created_at: 1,
    ...fields,
  }) as ChatSession;

test("the Agents list opens each agent's thread at the chapter where it asks or works, and a permission is decided in it", async () => {
  const decided: unknown[] = [];
  const chat = {
    conversations: [] as Conversation[],
    sessions: [
      session("asks", "aspen", {}),
      session("works", "birch", { activity: "working" }),
    ],
    approvals: [
      {
        id: "request",
        actor_id: "aspen",
        session_id: "asks",
        conversation_id: null,
        kind: "permission",
        summary: "aspen wants to use Bash",
        details: { tool: "Bash", input: { command: "true" } },
        delivery_id: null,
        decision: null,
        scope: null,
        reason: null,
        answer: null,
        native_request_id: "native",
        status: "pending",
        created_at: 1,
      } satisfies Approval,
    ],
    decide: async (...call: unknown[]) => void decided.push(call),
  } as unknown as Chat;
  const actors = [
    actor("owner", "human"),
    actor("aspen", "agent"),
    actor("birch", "agent"),
    actor("cedar", "agent"),
  ];
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <AgentsList
          chat={chat}
          actors={actors}
          me={actors[0]!}
          busy={false}
          perform={async (operation) => {
            await operation();
            return true;
          }}
        />
      </MemoryRouter>,
    ),
  );
  // The one that asks first, then the one at work, then the one with no session yet.
  expect(
    [...document.querySelectorAll("a[href]")]
      .map((row) => row.getAttribute("href"))
      .filter((to) => to !== "/org/hire"),
  ).toEqual([
    "/agents/aspen?session=asks",
    "/agents/birch?session=works",
    "/agents/cedar",
  ]);

  await act(async () => document.querySelector("button")!.click());
  expect(decided).toEqual([["request", "allow"]]);
});

test("an extension's page gone to holds its list: by its address, a reload or its tab", async () => {
  const notes = "x:aspen.notes/notes";
  const files = "x:birch.files/files";
  const window = await open("olive-pages", "/x/aspen.notes/notes");
  expect(window.shell.pinned).toBe(notes);
  await act(async () => window.shell.keepLink("/x/aspen.notes/notes"));
  await window.go("/x/birch.files/files");
  expect(window.shell.pinned).toBe(files);
  // Another list held while there stays held.
  await act(async () => window.shell.pin("tonight"));
  expect(window.shell.pinned).toBe("tonight");
  // Its tab shown again holds its list again.
  await act(async () => window.shell.show(0, 0));
  expect(window.path).toBe("/x/aspen.notes/notes");
  expect(window.shell.pinned).toBe(notes);
  // Opened again on it, the window holds its list, not the one kept.
  await act(async () => window.shell.pin("tonight"));
  await act(async () => root?.unmount());
  const again = await open("olive-pages", "/x/birch.files/files");
  expect(again.shell.pinned).toBe(files);
});
