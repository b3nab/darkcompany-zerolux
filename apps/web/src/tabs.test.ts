import { expect, test } from "bun:test";
import {
  address,
  closed,
  closedOthers,
  focused,
  isTabs,
  kept,
  moved,
  noTabs,
  opened,
  shown,
} from "./tabs";
import type { Tabs } from "./tabs";

const paths = (tabs: Tabs) =>
  tabs.groups.map((group) => group.map((tab) => tab.path));

test("a page opened by passing gives its tab to the next; kept, it stays", () => {
  let tabs = opened(noTabs, "/console/a");
  tabs = opened(tabs, "/console/b");
  expect(paths(tabs)).toEqual([["/console/b"]]);
  // Kept by a double click on its row, or on its tab.
  tabs = opened(tabs, "/console/b", true);
  tabs = opened(tabs, "/console/c");
  tabs = kept(tabs, 0, 1);
  tabs = opened(tabs, "/chats/d");
  expect(paths(tabs)).toEqual([["/console/b", "/console/c", "/chats/d"]]);
  expect(address(tabs)).toBe("/chats/d");
});

test("a page already open comes in front where it is, with the address it is given now", () => {
  let tabs = opened(noTabs, "/console/a", true);
  tabs = opened(tabs, "/console/b", true);
  tabs = opened(tabs, "/console/a?at=12");
  expect(paths(tabs)).toEqual([["/console/a?at=12", "/console/b"]]);
  expect(address(tabs)).toBe("/console/a?at=12");
  // What its address said besides the page is taken away without another tab.
  tabs = opened(tabs, "/console/a");
  expect(paths(tabs)).toEqual([["/console/a", "/console/b"]]);
  expect(tabs.groups[0]![0]!.kept).toBe(true);
});

test("closing a tab brings its neighbour in front, and the address follows", () => {
  let tabs = noTabs;
  for (const path of ["/a", "/b", "/c"]) tabs = opened(tabs, path, true);
  tabs = focused(tabs, 0, 1);
  tabs = closed(tabs, 0, 1);
  expect(address(tabs)).toBe("/c");
  tabs = closed(tabs, 0, 1);
  expect(address(tabs)).toBe("/a");
  // One closed before the one in front leaves it in front.
  tabs = opened(opened(tabs, "/d", true), "/e", true);
  tabs = closed(tabs, 0, 0);
  expect(address(tabs)).toBe("/e");
  tabs = closedOthers(opened(tabs, "/f", true), 0, 0);
  expect(paths(tabs)).toEqual([["/d"]]);
  expect(address(closed(tabs, 0, 0))).toBeUndefined();
});

test("a tab moved aside opens a second group with its own tabs; emptied, the two are one again", () => {
  let tabs = noTabs;
  for (const path of ["/a", "/b", "/c"]) tabs = opened(tabs, path, true);
  tabs = moved(tabs, 0, 1);
  expect(paths(tabs)).toEqual([["/a", "/c"], ["/b"]]);
  expect(address(tabs)).toBe("/b");
  expect(shown(tabs).map((tab) => tab?.path)).toEqual(["/c", "/b"]);
  // A row opens in the group that has the focus; a page open on the other side is found there.
  tabs = opened(tabs, "/d");
  expect(paths(tabs)).toEqual([
    ["/a", "/c"],
    ["/b", "/d"],
  ]);
  tabs = opened(tabs, "/a");
  expect(tabs.focus).toBe(0);
  expect(address(tabs)).toBe("/a");
  // The passing tab moved is kept where it goes.
  tabs = moved(tabs, 1, 1);
  expect(paths(tabs)).toEqual([["/a", "/c", "/d"], ["/b"]]);
  expect(tabs.groups[0]![2]!.kept).toBe(true);
  // The last tab of a side closed, or moved away, leaves one group.
  expect(paths(closed(tabs, 1, 0))).toEqual([["/a", "/c", "/d"]]);
  tabs = moved(tabs, 1, 0);
  expect(paths(tabs)).toEqual([["/a", "/c", "/d", "/b"]]);
  expect(address(tabs)).toBe("/b");
  // The only tab of the left side moved: the right side is the window's one group.
  tabs = moved(moved(opened(noTabs, "/x", true), 0, 0), 0, 0);
  expect(paths(tabs)).toEqual([["/x"]]);
});

test("only the window's tabs are taken back from storage", () => {
  const tabs = moved(opened(opened(noTabs, "/a", true), "/b", true), 0, 1);
  expect(isTabs(JSON.parse(JSON.stringify(tabs)))).toBe(true);
  expect(isTabs(null)).toBe(false);
  expect(isTabs({ groups: [], active: [], focus: 0 })).toBe(false);
  expect(isTabs({ ...tabs, focus: 2 })).toBe(false);
  expect(isTabs({ ...tabs, groups: [[{ path: 1 }], []] })).toBe(false);
  expect(isTabs({ ...tabs, active: [0] })).toBe(false);
});
