import { afterEach, expect, test } from "bun:test";
import { testWindow } from "./test-window";
import { act, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { add, beside, home, pathOf, startWith } from "./browse";
import type { Browse } from "./browse";

const browser = testWindow();
const { createRoot } = await import("react-dom/client");
const { MotionGlobalConfig } = await import("motion/react");
const skipAnimations = MotionGlobalConfig.skipAnimations;
const { TabPanes, useLinksInTabs } = await import("./strip");
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  MotionGlobalConfig.skipAnimations = skipAnimations;
  root = undefined;
  delete window.zeroluxDesktop;
  document.body.replaceChildren();
});

test("only the outside of the last pane gets window controls, and drag regions are shallow", () => {
  for (const platform of ["windows", "linux", "macos", undefined] as const) {
    window.zeroluxDesktop = platform
      ? { platform, profileId: "test", instanceId: "test" }
      : undefined;
    const one = add(startWith("/"), "/console");
    for (const browse of [one, beside(one, "/org")]) {
      document.body.innerHTML = renderToStaticMarkup(
        <TabPanes
          tabs={{ browse, go: () => {} }}
          label={(path) => ({ title: path, mark: null })}
          page={() => null}
        />,
      );
      const panes = [...document.querySelectorAll("[data-panel]")];
      expect(panes.length).toBe(browse.groups.length);
      expect(
        document.querySelectorAll("[data-tauri-drag-region=true]").length,
      ).toBe(platform ? panes.length : 0);
      expect(
        document.querySelector(
          "[data-tauri-drag-region=deep], button[data-tauri-drag-region]",
        ),
      ).toBeNull();
      const controls = [...document.querySelectorAll('[role="group"]')];
      const drawn = platform === "windows" || platform === "linux";
      expect(controls.length).toBe(drawn ? 1 : 0);
      if (drawn) {
        expect(controls[0]!.closest("[data-panel]")).toBe(panes.at(-1)!);
        expect(controls[0]!.closest("[data-tauri-drag-region]")).toBeNull();
        expect(controls[0]!.querySelectorAll("button")).toHaveLength(3);
      }
    }
  }
});

test("the keyboard moves and closes tabs, returning to the field left in the page", async () => {
  MotionGlobalConfig.skipAnimations = true;
  const first = startWith("/org");
  let go!: (change: (b: Browse) => Browse) => void;
  function View() {
    const [browse, change] = useState(first);
    go = change;
    return (
      <TabPanes
        tabs={{ browse, go }}
        label={(title) => ({ title, mark: null })}
        page={(path) => <input data-path={path} />}
      />
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<View />));
  const selected = () =>
    document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;
  const pages = () =>
    [...document.querySelectorAll('[role="tab"]')].map((tab) => tab.id);
  const key = (key: string, shiftKey = false) =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          shiftKey,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  const field = document.querySelector("input")!;
  field.focus();
  field.value = "draft";
  field.setSelectionRange(2, 2);
  const a = selected().id;
  await act(async () => go((b) => add(b, "/console")));
  const b = selected().id;
  selected().focus();
  await key("Home");
  expect(document.activeElement?.id).toBe(a);
  expect(selected().id).toBe(a);
  await key("ArrowLeft");
  expect(document.activeElement?.id).toBe(b);
  await key("ArrowLeft", true);
  expect(pages()).toEqual([b, a]);
  await key("Delete");
  expect(pages()).toEqual([a]);
  expect(document.activeElement).toBe(field);
  expect(field.selectionStart).toBe(2);
  await act(async () => go((b) => add(b, "/console", true)));
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>(
        "[data-tab]:not([data-selected]) [data-shut]",
      )!
      .click(),
  );
  expect(document.activeElement).toBe(field);
  expect(field.selectionStart).toBe(2);
  await act(async () => go((b) => beside(b, "/chats")));
  const other = document.querySelector<HTMLInputElement>(
    '[data-path="/chats"]',
  )!;
  other.focus();
  await act(async () =>
    other
      .closest("[data-panel]")!
      .querySelector<HTMLButtonElement>("[data-shut]")!
      .click(),
  );
  expect(document.activeElement).toBe(field);
  expect(pages()).toEqual([a]);
  selected().focus();
  await key("Delete");
  expect(document.activeElement).toBe(selected());
});

test("middle and modified clicks open only this workspace's links, behind unless shifted", async () => {
  let browse: Browse = startWith("/");
  function View() {
    const open = useLinksInTabs(
      {
        browse,
        go: (change) => {
          browse = change(browse);
        },
      },
      "/w/a",
    );
    return (
      <div onClickCapture={open} onAuxClickCapture={open}>
        <a>
          <span />
        </a>
      </div>
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<View />));
  const link = document.querySelector("a")!;
  const click = (
    href: string,
    init: Pick<MouseEventInit, "button" | "ctrlKey" | "metaKey" | "shiftKey">,
  ) => {
    link.setAttribute("href", href);
    const event = new browser.MouseEvent(init.button ? "auxclick" : "click", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    link.firstElementChild!.dispatchEvent(event as unknown as Event);
    return event.defaultPrevented;
  };
  expect(click("/w/a/chats?new", { button: 1 })).toBe(true);
  expect(click("/w/a/org", { ctrlKey: true })).toBe(true);
  expect(browse.front[0]).toBe(browse.groups[0]![0]!.id);
  expect(click("/w/a/agents", { metaKey: true, shiftKey: true })).toBe(true);
  expect(browse.front[0]).toBe(browse.groups[0]![1]!.id);
  expect(click("/w/ab/org", { button: 1 })).toBe(false);
  expect(click("/w/a/org", { button: 2, ctrlKey: true })).toBe(false);
  link.setAttribute("download", "");
  expect(click("/w/a/file", { button: 1 })).toBe(false);
  expect(browse.groups[0]!.map(pathOf)).toEqual([
    "/",
    "/agents",
    "/org",
    "/chats?new",
  ]);
});

test("the address follows the active pane and returning restores only that workspace's tabs", async () => {
  const { MemoryRouter, useLocation } = await import("react-router");
  const { useBrowse } = await import("./strip");
  let tabs!: ReturnType<typeof useBrowse>;
  function View({ id }: { id: string }) {
    tabs = useBrowse(id);
    return <output>{useLocation().pathname}</output>;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const open = async (id: string, path: string) =>
    act(async () =>
      root!.render(
        <MemoryRouter key={id} initialEntries={[path]}>
          <View id={id} />
        </MemoryRouter>,
      ),
    );
  await open("a", "/org");
  await act(async () => tabs.go((b) => beside(b, "/chats/a")));
  expect(document.querySelector("output")!.textContent).toBe("/chats/a");
  const saved = tabs.browse;
  await open("b", "/console");
  expect(tabs.browse.groups.map((g) => g.map(pathOf))).toEqual([
    ["/", "/console"],
  ]);
  await open("a", "/chats/a");
  expect(tabs.browse).toEqual(saved);
});

test("desktop windows keep separate panes through a restart, even at the same address", async () => {
  const { MemoryRouter } = await import("react-router");
  const { useBrowse } = await import("./strip");
  const before = home(beside(add(startWith("/org"), "/console/a"), "/chats/a"));
  localStorage.setItem("zerolux-browse:studio", JSON.stringify(before));
  let tabs!: ReturnType<typeof useBrowse>;
  function View() {
    tabs = useBrowse("studio");
    return null;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  let generation = 0;
  const open = async (windowId: string, path = "/chats/a") => {
    window.zeroluxDesktop = { windowId, profileId: "p", instanceId: "i" };
    sessionStorage.clear();
    await act(async () =>
      root!.render(
        <MemoryRouter key={++generation} initialEntries={[path]}>
          <View />
        </MemoryRouter>,
      ),
    );
  };
  await open("p-1");
  expect(tabs.browse).toEqual(before);
  await open("p-2");
  await act(async () => tabs.go((b) => add(b, "/console/b", true)));
  const other = tabs.browse;
  expect(other.groups.map((g) => g.map(pathOf))).toEqual([
    ["/", "/chats/a", "/console/b"],
  ]);
  await open("p-1");
  expect(tabs.browse).toEqual(before);
  await open("p-2");
  expect(tabs.browse).toEqual(other);
  await open("p-1", "/console/c");
  expect(tabs.browse.groups.map((g) => g.map(pathOf))).toEqual([
    ["/", "/org", "/console/a"],
    ["/chats/a", "/console/c"],
  ]);
});

test("browser tabs are local to the page session and restore without replacing open pages", async () => {
  const { MemoryRouter } = await import("react-router");
  const { useBrowse } = await import("./strip");
  const windows = [
    window.sessionStorage,
    new (await import("happy-dom")).Window().sessionStorage,
  ];
  const saved = home(add(startWith("/console/a"), "/org"));
  localStorage.setItem("zerolux-browse:browser", JSON.stringify(saved));
  let tabs!: ReturnType<typeof useBrowse>;
  function View() {
    tabs = useBrowse("browser");
    return null;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  let generation = 0;
  const open = async (index: number) => {
    Object.defineProperty(globalThis, "sessionStorage", {
      value: windows[index],
      configurable: true,
    });
    await act(async () =>
      root!.render(
        <MemoryRouter key={++generation} initialEntries={["/org"]}>
          <View />
        </MemoryRouter>,
      ),
    );
  };
  try {
    await open(0);
    expect(tabs.browse).toEqual(saved);
    await open(1);
    expect(tabs.browse.groups[0]!.map(pathOf)).toEqual(["/", "/org"]);
    await act(async () => tabs.go((b) => add(b, "/console/b", true)));
    await open(0);
    expect(tabs.browse).toEqual(saved);
    await open(1);
    expect(tabs.browse.groups[0]!.map(pathOf)).toEqual([
      "/",
      "/org",
      "/console/b",
    ]);
  } finally {
    Object.defineProperty(globalThis, "sessionStorage", {
      value: windows[0],
      configurable: true,
    });
  }
});

test("a page in a tab keeps the way between its sides, also for who can do nothing in it", async () => {
  const { PageHead } = await import("./panes");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const shown = async (sides: boolean) => {
    await act(async () =>
      root!.render(
        <TabPanes
          tabs={{ browse: startWith("/org"), go: () => {} }}
          label={() => ({ title: "Fixture", mark: null })}
          page={() => (
            <PageHead
              title="Fixture"
              beside={sides ? <button data-sides /> : undefined}
            >
              {false}
            </PageHead>
          )}
        />,
      ),
    );
    return !!document.querySelector("[data-view-head]");
  };
  expect(await shown(true)).toBe(true);
  expect(document.querySelector("[data-sides]")).not.toBeNull();
  // With nothing to do and one side alone, its tab is enough.
  expect(await shown(false)).toBe(false);
});
