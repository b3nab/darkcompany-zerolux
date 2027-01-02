/** How a talk looks: in the box's line, as a presence, in the page, or in a card. */
export type TalkLook = "line" | "presence" | "page" | "card";
export const useTalkLook = (): TalkLook => "line";

/** Marks in the conversation what is being read; the row alone says it where it cannot. */
export const useReadMark = (_session: string, _lights: boolean) => {};
