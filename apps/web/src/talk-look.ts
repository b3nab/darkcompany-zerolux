import { useSyncExternalStore } from "react";

/**
 * The ways a talk can look, one chosen for the whole app: in the box's own line, as a presence,
 * in the page itself, or in a card of its own.
 */
export type TalkLook = "line" | "presence" | "page" | "card";
const KEY = "zerolux-talk-look";
const LOOKS: TalkLook[] = ["line", "presence", "page", "card"];
const look = (): TalkLook => {
  const kept = localStorage.getItem(KEY) as TalkLook;
  return LOOKS.includes(kept) ? kept : "line";
};
export const useTalkLook = () =>
  useSyncExternalStore(
    (listen) => {
      addEventListener("storage", listen);
      addEventListener("talk-look", listen);
      return () => {
        removeEventListener("storage", listen);
        removeEventListener("talk-look", listen);
      };
    },
    look,
    () => "line" as const,
  );
