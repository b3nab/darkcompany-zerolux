import type { Href } from "expo-router";
import type { SessionTab } from "@zerolux/chat";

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

/** What all of a session's tabs count, on its Panels button. */
export const tabsTotal = (tabs: SessionTab[]) =>
  tabs.reduce((total, tab) => total + tab.count, 0);
