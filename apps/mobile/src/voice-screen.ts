import type { ScreenRecord } from "@zerolux/chat";

/** The Voice sheet's address. */
const SHEET = "/voice";

/** A session a screen shows, and the address that screen is at. */
export interface ShownSession {
  at: string;
  record: ScreenRecord;
}

/** The address of the screen in front, or of the one the Voice sheet is over. */
export const pathUnder = (pathname: string, was: string) =>
  pathname === SHEET ? was : pathname;

const plain = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/**
 * The session on the screen, for the voice line: the one shown by the screen at the address in
 * front, the latest opened when several are at it. The screens say what they show, so an
 * agent's thread gives the chapter it shows, which its address does not tell.
 */
export function screenAt(under: string, shown: readonly ShownSession[]) {
  for (let i = shown.length - 1; i >= 0; i--)
    if (plain(shown[i]!.at) === plain(under)) return shown[i]!.record;
  return undefined;
}
