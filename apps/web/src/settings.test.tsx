import { afterAll, afterEach, expect, test } from "bun:test";
import { act } from "react";
import { Window } from "happy-dom";
import type { Host, HostNetwork, Workspace } from "@zerolux/chat";
import type { Actor } from "./api";

// `bun run test` uses --parallel: every file has its own globals and module registry.
const browser = new Window({ url: "https://fixture.example.test" });
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  sessionStorage: browser.sessionStorage,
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
const { MemoryRouter, Route, Routes, useLocation } =
  await import("react-router");
const { setKernelFetch } = await import("@zerolux/chat");
const { SettingsView } = await import("./Settings");
const { AuthenticationContext } = await import("./AuthGate");
// The kernel here: a workspace with no extension, and whatever a test gives it of the
// network of its own computer; nothing else is there.
let network: HostNetwork | undefined;
const kernel: Parameters<typeof setKernelFetch>[0] = async (url) => {
  const path = new URL(url, "https://fixture.example.test").pathname;
  if (path.endsWith("/extensions")) return Response.json({ extensions: [] });
  if (path.endsWith("/network") && network) return Response.json(network);
  return Response.json({ error: "fixture" }, { status: 404 });
};
setKernelFetch(kernel);
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  network = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  setKernelFetch();
  await browser.happyDOM.abort();
  for (const [key, descriptor] of previous)
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
});

const actor = (id: string): Actor => ({
  id,
  name: id,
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
});
const people = [actor("owner"), actor("maple")];
const workspace: Workspace = {
  workspace: { id: "workspace", name: "General", created_at: 1 },
  actors: people,
  onboarding_required: false,
};
const host = (id: string, fields: Partial<Host>): Host => ({
  id,
  name: id,
  person_id: "owner",
  open: false,
  created_at: 1,
  seen_at: 1,
  here: false,
  joined: true,
  online: true,
  ...fields,
});

/** The settings at an address, with the computers given and what is asked of them. */
async function open(
  at: string,
  {
    owns = true,
    wide = true,
    hosts = [] as Host[],
    /** The signed-in account's own calls, where the page needs one. */
    account = undefined as Record<string, unknown> | undefined,
  } = {},
) {
  const asked: unknown[] = [];
  const here = { path: "", asked };
  function Where() {
    here.path = useLocation().pathname;
    return null;
  }
  const computers = {
    hosts,
    error: "",
    reload: async () => {},
    change: async (...call: unknown[]) => void asked.push(["change", ...call]),
    link: async (name?: string) => {
      asked.push(["link", name]);
      return { host: host("cedar", { joined: false }), code: "fixture-code" };
    },
    remove: async (...call: unknown[]) => void asked.push(["remove", ...call]),
  };
  const signedIn = account && {
    identity: { user: { email: "owner@example.test" } },
    account,
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <AuthenticationContext.Provider value={(signedIn as never) ?? null}>
        <MemoryRouter initialEntries={[at]}>
          <Where />
          <Routes>
            <Route
              path="/settings/*"
              element={
                <SettingsView
                  workspace={workspace}
                  me={people[0]!}
                  owns={owns}
                  actors={people}
                  computers={computers}
                  back="/console/a"
                  wide={wide}
                  busy={false}
                  perform={async (operation) => {
                    await operation();
                    return true;
                  }}
                />
              }
            />
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter>
      </AuthenticationContext.Provider>,
    ),
  );
  return here;
}
const links = () =>
  [...document.querySelectorAll('nav[aria-label="Settings"] a[href]')].map(
    (link) => link.getAttribute("href"),
  );
const click = (button: Element | null | undefined) =>
  act(async () => (button as HTMLElement).click());
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (one) => one.textContent === name,
  );

test("the settings' bar leads back and to each page there is, and its search to the pages asked for", async () => {
  const settings = await open("/settings/profile", {
    hosts: [host("aspen", { here: true })],
  });
  // No sign-in and no desktop app here: no devices to sign out, no app to set.
  expect(links()).toEqual([
    "/console/a",
    "/settings/profile",
    "/settings/appearance",
    "/settings/notifications",
    "/settings/voice-line",
    "/settings/general",
    "/settings/computers/aspen",
    "/settings/computers/add",
  ]);

  const search = document.querySelector<HTMLInputElement>(
    'input[type="search"]',
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(search, "theme");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(links()).toEqual(["/console/a", "/settings/appearance"]);
  // Enter goes to the first one found.
  await act(async () =>
    search.form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  expect(settings.path).toBe("/settings/appearance");
});

test("a new password is its person's to choose, however short: changing waits only for one, and for the two to agree", async () => {
  const changed: unknown[] = [];
  await open("/settings/profile", {
    account: {
      changePassword: async (...given: unknown[]) => void changed.push(given),
    },
  });
  await click(document.querySelector("button[aria-expanded]"));
  const write = (id: string, value: string) =>
    act(async () => {
      const field = document.getElementById(id)!;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const change = () =>
    document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(change().disabled).toBe(true);
  await write("password-current", "old");
  await write("password-new", "ab");
  await write("password-again", "ac");
  expect(change().disabled).toBe(true);
  await write("password-again", "ab");
  expect(change().disabled).toBe(false);
  await click(change());
  expect(changed).toEqual([["old", "ab", false]]);
});

test("the workspace's own settings are its owner's; an address with no page shows the profile", async () => {
  const settings = await open("/settings/general", { owns: false });
  expect(links()).not.toContain("/settings/general");
  expect(settings.path).toBe("/settings/profile");
});

test("the settings an extension brings are a page of the workspace's, for its owner alone", async () => {
  setKernelFetch(async (url) =>
    new URL(url, "https://fixture.example.test").pathname.endsWith(
      "/extensions",
    )
      ? Response.json({
          extensions: [
            {
              id: "cedar.notes",
              enabled: true,
              running: true,
              contributes: {
                ui: [
                  {
                    space: "settings",
                    name: "notes",
                    title: "Cedar notes",
                    view: { kind: "described", action: "settings" },
                  },
                ],
              },
            },
          ],
        })
      : Response.json({}),
  );
  try {
    await open("/settings/x/cedar.notes/notes");
    // Its extensions are read as the settings open.
    await act(async () => {});
    expect(links()).toContain("/settings/x/cedar.notes/notes");
    expect(document.querySelector("h1")?.textContent).toBe("Cedar notes");
    await act(async () => root?.unmount());

    const other = await open("/settings/x/cedar.notes/notes", { owns: false });
    await act(async () => {});
    expect(links()).not.toContain("/settings/x/cedar.notes/notes");
    expect(other.path).toBe("/settings/profile");
  } finally {
    setKernelFetch(kernel);
  }
});

test("on a phone the bar is the settings' first page, and each page leads back to it", async () => {
  const settings = await open("/settings", { wide: false });
  expect(settings.path).toBe("/settings");
  expect(links()).toContain("/settings/appearance");
  await act(async () => root?.unmount());

  await open("/settings/appearance", { wide: false });
  expect(links()).toEqual([]);
  expect(document.querySelector('a[href="/settings"]')).not.toBeNull();
});

test("the settings open again at the page they were left on", async () => {
  await open("/settings/notifications");
  await act(async () => root?.unmount());
  const settings = await open("/settings");
  expect(settings.path).toBe("/settings/notifications");
});

test("your computer is renamed, opened to people and removed from its page; another's is only shown", async () => {
  const hosts = [
    host("aspen", { here: true, person_id: "maple" }),
    host("birch", {}),
  ];
  const mine = await open("/settings/computers/birch", { hosts });
  await click(document.querySelector('[role="switch"]'));
  await click(button("Remove…"));
  await click(button("Remove"));
  expect(mine.asked).toEqual([
    ["change", "birch", { open: true }],
    ["remove", "birch"],
  ]);
  await act(async () => root?.unmount());

  // `here` is the kernel's own computer, whatever its name.
  const theirs = await open("/settings/computers/here", { hosts });
  expect(theirs.path).toBe("/settings/computers/aspen");
  expect(document.querySelector('[role="switch"]')).toBeNull();
  expect(button("Rename")).toBeUndefined();
  await act(async () => root?.unmount());

  // A computer the workspace does not have shows the kernel's own.
  const gone = await open("/settings/computers/olive", { hosts });
  expect(gone.path).toBe("/settings/computers/aspen");
});

test("a computer is added with a code made for it, and its command line stays closed until asked", async () => {
  const settings = await open("/settings/computers/add", {
    hosts: [host("aspen", { here: true })],
  });
  await click(document.querySelector('button[type="submit"]'));
  expect(settings.asked).toEqual([["link", undefined]]);
  expect(document.body.textContent).toContain("fixture-code");

  const fold = document.querySelector<HTMLElement>("button[aria-controls]")!;
  const panel = document.getElementById(fold.getAttribute("aria-controls")!)!;
  expect(panel.hasAttribute("inert")).toBe(true);
  await click(fold);
  expect(panel.hasAttribute("inert")).toBe(false);
  expect(panel.textContent).toContain("fixture-code");
});

test("with the kernel's network closed a computer cannot be added, only its network opened; open, the other computer is given the address that reaches it", async () => {
  const hosts = [host("birch", { here: true })];
  network = {
    access: false,
    interfaces: [{ name: "en0", addresses: ["192.0.2.10"] }],
    name: null,
    port: 4310,
    public_origin: null,
    public_livekit_url: null,
    changeable: true,
  };
  await open("/settings/computers/add", { hosts });
  await act(async () => {});
  expect(document.querySelector('button[type="submit"]')).toBeNull();
  expect(
    document.querySelector('a[href="/settings/computers/birch"]'),
  ).not.toBeNull();
  await act(async () => root?.unmount());
  document.body.replaceChildren();

  network = { ...network, access: true, name: "birch.local" };
  await open("/settings/computers/add", { hosts });
  // Its network is read again as the page opens.
  await act(async () => {});
  await act(async () => {});
  await click(document.querySelector('button[type="submit"]'));
  expect(document.body.textContent).toContain("http://birch.local:4310");
});
