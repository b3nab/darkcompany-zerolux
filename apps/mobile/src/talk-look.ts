/** How a talk looks: a presence over the box, a scene, a light beside the box, or a companion. */
export type TalkLook = "presence" | "stage" | "page" | "companion";
export const useTalkLook = (): TalkLook => "presence";
/** A presence grows to a scene, and a scene goes back to it. */
export const setTalkLook = (_next: TalkLook) => {};

/** What a talk is drawn as, in either of its places. */
export type TalkFigure =
  | "orb"
  | "glass"
  | "board"
  | "words"
  | "track"
  | "signal";
export const useTalkFigure = (): TalkFigure => "orb";

/** Marks in the conversation what is being read; the talk alone says it where it cannot. */
export const useReadMark = (_session: string) => {};
