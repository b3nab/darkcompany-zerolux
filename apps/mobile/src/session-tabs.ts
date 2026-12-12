import type { Href } from "expo-router";
import type { SessionTab } from "@zerolux/chat";
import type { MenuEntry } from "@zerolux/ui";

/**
 * Where a tab of a session's panel opens on the phone: its own screen, or About's sheet. As a
 * chapter of its agent's thread (`thread`), Produced shows the agent's work too.
 */
export function tabPlace(
  tab: SessionTab,
  session: string,
  thread: boolean,
): Href | "about" {
  if (tab.piece)
    return {
      pathname: "/piece",
      params: {
        extension: tab.piece.extension,
        name: tab.piece.name,
        space: "session",
        session,
      },
    };
  switch (tab.key) {
    case "files":
      return `/files/${session}`;
    case "terminal":
      return `/terminal/${session}`;
    case "background":
      return `/background/${session}`;
    case "produced":
      return {
        pathname: "/produced/[id]",
        params: { id: session, ...(thread && { thread: "1" }) },
      };
    default:
      return "about";
  }
}

/** What all of a session's tabs count, on its menu's button. */
export const tabsTotal = (tabs: SessionTab[]) =>
  tabs.reduce((total, tab) => total + tab.count, 0);

/**
 * A session's one menu: its panels first, each with what it holds, then all that can be done
 * with it, as its own menu has it, Stop last.
 */
export const sessionMenuEntries = (
  tabs: SessionTab[],
  open: (tab: SessionTab) => void,
  actions: MenuEntry[],
): MenuEntry[] => [
  ...tabs.map((tab) => ({
    title: tab.count ? `${tab.title} · ${tab.count}` : tab.title,
    icon: tab.icon,
    onPress: () => open(tab),
  })),
  { divider: true },
  ...actions,
];
