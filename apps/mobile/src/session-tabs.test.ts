import { expect, test } from "bun:test";
import { sessionMenu, sessionTabs } from "@zerolux/chat";
import type { ChatSession, UiPiece } from "@zerolux/chat";
import type { MenuEntry, MenuItem } from "@zerolux/ui";
import { sessionMenuEntries, tabPlace, tabsTotal } from "./session-tabs";

const piece: UiPiece = {
  extension: "aspen.git",
  space: "session",
  name: "changes",
  title: "Changes",
  view: { kind: "native", entry: "ui/native/changes.js" },
};
const tabs = sessionTabs({
  access: { read: true, write: true },
  pieces: [piece],
  counts: { "aspen.git/changes": 3 },
  running: 1,
  made: 4,
});

test("each panel of a session's menu opens the screen it had, About its sheet", () => {
  expect(tabs.map((tab) => tabPlace(tab, "s1", false))).toEqual([
    "/files/s1",
    "/terminal/s1",
    "/background/s1",
    { pathname: "/produced/[id]", params: { id: "s1" } },
    {
      pathname: "/piece",
      params: {
        extension: "aspen.git",
        name: "changes",
        space: "session",
        session: "s1",
      },
    },
    "about",
  ]);
  // In an agent's thread, Produced opens on the agent's work.
  expect(tabPlace(tabs[3]!, "s1", true)).toEqual({
    pathname: "/produced/[id]",
    params: { id: "s1", thread: "1" },
  });
});

test("the session's menu button carries what all its panels count", () => {
  expect(tabsTotal(tabs)).toBe(8);
  expect(
    tabsTotal(
      sessionTabs({
        access: { read: true, write: true },
        pieces: [],
        counts: {},
        running: 0,
        made: 0,
      }),
    ),
  ).toBe(0);
});

test("the session's one menu opens each panel first, then does all its actions did, Stop last", () => {
  const done: string[] = [];
  const actions = sessionMenu(
    {
      id: "s1",
      owner_id: "owner",
      shared: null,
      status: "connected",
      pinned_at: null,
      archived_at: null,
    } as ChatSession,
    { mine: true, write: true },
    {
      rename: () => done.push("rename"),
      update: (changes) => done.push(JSON.stringify(changes)),
      fork: () => done.push("fork"),
      ask: () => done.push("ask"),
      density: "normal",
      setDensity: (density) => done.push(`density:${density}`),
      stop: () => done.push("stop"),
    },
  ) as MenuEntry[];
  const entries = sessionMenuEntries(
    tabs,
    (tab) => done.push(`open:${tab.key}`),
    actions,
  );
  // Pressing every entry, each choice of a submenu included, says what the menu does.
  for (const entry of entries)
    if ("title" in entry)
      for (const one of (entry.items ?? [entry]) as MenuItem[]) one.onPress?.();
  expect(done).toEqual([
    "open:files",
    "open:terminal",
    "open:background",
    "open:produced",
    "open:ext:aspen.git/changes",
    "open:about",
    "rename",
    '{"pinned":true}',
    '{"archived":true}',
    '{"shared":null}',
    '{"shared":"read"}',
    '{"shared":"write"}',
    "fork",
    "ask",
    "density:compact",
    "density:normal",
    "density:detailed",
    "stop",
  ]);
  // The panels stand apart from the actions, which follow as their own menu had them.
  expect(entries.slice(tabs.length)).toEqual([{ divider: true }, ...actions]);
});
