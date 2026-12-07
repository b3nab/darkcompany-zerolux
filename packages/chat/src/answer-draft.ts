import { useEffect, useRef, useState } from "react";
import { currentDrafts, draftOf, saveDraft } from "./drafts";

const PREFIX = "answer:";
const key = (approvalId: string) => PREFIX + approvalId;

/**
 * What a person has written or chosen in a request's form and not sent yet, kept with the
 * request as a chat keeps its draft: another screen, a reload or a restart of the app finds
 * it as it was. `initial` makes the form's state, from what was kept when something was;
 * `keep` says what of it is written down: a secret never is, and lasts as long as the view.
 * It is let go when the request is no longer asked, wherever it was answered.
 */
export function useAnswerDraft<T>(
  approvalId: string,
  initial: (kept?: T) => T,
  keep: (value: T) => T = (value) => value,
): [T, (next: (was: T) => T) => void] {
  const [value, setValue] = useState<T>(() => {
    const kept = draftOf(key(approvalId));
    if (!kept) return initial();
    try {
      return initial(JSON.parse(kept) as T);
    } catch {
      return initial();
    }
  });
  // Only what the person changed is written down: a form just opened keeps nothing.
  const changed = useRef(false);
  const kept = useRef(keep);
  kept.current = keep;
  useEffect(() => {
    if (changed.current)
      saveDraft(key(approvalId), JSON.stringify(kept.current(value)));
  }, [approvalId, value]);
  return [
    value,
    (next) => {
      changed.current = true;
      setValue(next);
    },
  ];
}

/** A request answered, declined or withdrawn keeps nothing of what was written for it. */
export const forgetAnswerDraft = (approvalId: string) =>
  saveDraft(key(approvalId), "");

/**
 * Only the requests still asked keep what was written in their forms: one answered,
 * withdrawn or over, here or on another device, keeps nothing.
 */
export function keepAnswerDraftsOf(asked: Iterable<string>) {
  const still = new Set(asked);
  for (const name of Object.keys(currentDrafts()))
    if (name.startsWith(PREFIX) && !still.has(name.slice(PREFIX.length)))
      saveDraft(name, "");
}
