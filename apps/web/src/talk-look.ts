import { useSyncExternalStore } from "react";

/**
 * The ways a talk can look, one chosen for the whole app: a presence over the box, a scene of
 * its own, a light beside the box with the page lit by what is said, or a companion one puts
 * anywhere.
 */
export type TalkLook = "presence" | "stage" | "page" | "companion";
const KEY = "zerolux-talk-look";
const LOOKS: TalkLook[] = ["presence", "stage", "page", "companion"];
const look = (): TalkLook => {
  const kept = localStorage.getItem(KEY) as TalkLook;
  return LOOKS.includes(kept) ? kept : "presence";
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
    () => "presence" as const,
  );
/** A presence grows to a scene, and a scene goes back to it. */
export function setTalkLook(next: TalkLook) {
  localStorage.setItem(KEY, next);
  dispatchEvent(new Event("talk-look"));
}

/** What a talk is drawn as, in either of its places. */
export type TalkFigure =
  | "orb"
  | "glass"
  | "board"
  | "words"
  | "track"
  | "signal";
const FIGURE = "zerolux-talk-figure";
const FIGURES: TalkFigure[] = [
  "orb",
  "glass",
  "board",
  "words",
  "track",
  "signal",
];
const figure = (): TalkFigure => {
  const kept = localStorage.getItem(FIGURE) as TalkFigure;
  return FIGURES.includes(kept) ? kept : "orb";
};
export const useTalkFigure = () =>
  useSyncExternalStore(
    (listen) => {
      addEventListener("storage", listen);
      addEventListener("talk-look", listen);
      return () => {
        removeEventListener("storage", listen);
        removeEventListener("talk-look", listen);
      };
    },
    figure,
    () => "orb" as const,
  );
