import { afterEach, expect, test } from "bun:test";
import { testWindow } from "./test-window";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { add, beside, pathOf, startWith } from "./browse";
import type { Browse } from "./browse";

const browser = testWindow();
const { createRoot } = await import("react-dom/client");
const { TabPanes, useLinksInTabs } = await import("./strip");
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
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
  expect(tabs.browse.groups.map((g) => g.map(pathOf))).toEqual([["/console"]]);
  await open("a", "/chats/a");
  expect(tabs.browse).toEqual(saved);
});
