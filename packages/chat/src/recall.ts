/**
 * Going through what a person sent to a session with Up and Down in its box, as the terminals
 * of the harnesses do: Up shows the one before, Down the one after, and past the latest the
 * box is empty again.
 */
export interface Recalling {
  /** How far back: 0 is the latest sent. Kept as more of the record is read. */
  at: number;
  /** The words shown now: changed by the person, they are theirs, and nothing is gone through. */
  shown: string;
}

/** Where the cursor is in the box's words. */
export interface Caret {
  text: string;
  start: number;
  end: number;
}

/**
 * What a person sent, oldest first, as words to go through: the same ones twice in a row are
 * one, as Claude Code keeps them.
 */
export const sentWords = (sent: string[]) =>
  sent
    .map((text) => text.trim())
    .filter((text, at, all) => text && text !== all[at - 1]);

/**
 * What Up or Down does in the box, given what was sent (oldest first): the words to show and
 * how far back they are, or nothing when the key is the box's own, to move the cursor.
 *
 * As Codex's terminal does, which loses no words: Up goes back from an empty box, and both
 * keys go on while the words shown are still the ones recalled, with the cursor at either end
 * of them. Words the person wrote, or changed, are never replaced: there the arrows move the
 * cursor. `oldest` says the earliest one known is shown: more of the record may hold earlier
 * ones.
 */
export function recall(
  sent: string[],
  caret: Caret,
  going: Recalling | undefined,
  key: "up" | "down",
): { text: string; going?: Recalling; oldest?: boolean } | undefined {
  const { text, start, end } = caret;
  const show = (at: number) => {
    const shown = sent[sent.length - 1 - at]!;
    return {
      text: shown,
      going: { at, shown },
      oldest: at === sent.length - 1,
    };
  };
  if (!sent.length) return undefined;
  if (!text) return key === "up" ? show(0) : undefined;
  if (!going || text !== going.shown) return undefined;
  if (start !== end || (start !== 0 && start !== text.length)) return undefined;
  if (key === "up") return show(Math.min(going.at + 1, sent.length - 1));
  return going.at === 0 ? { text: "" } : show(going.at - 1);
}
