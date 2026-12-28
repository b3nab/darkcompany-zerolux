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
