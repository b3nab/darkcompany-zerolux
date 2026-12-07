import { useState } from "react";
import { draftOf, saveDraft } from "./drafts";

const key = (approvalId: string) => `answer:${approvalId}`;

/**
 * What a person has written or chosen in a request's form and not sent yet, kept with the
 * request as a chat keeps its draft: another screen, a reload or a restart of the app finds
 * it as it was. `clear` lets it go, once the request is answered or declined.
 */
export function useAnswerDraft<T>(
  approvalId: string,
  initial: () => T,
): [T, (next: (was: T) => T) => void, () => void] {
  const [value, setValue] = useState<T>(() => {
    const kept = draftOf(key(approvalId));
    if (!kept) return initial();
    try {
      return JSON.parse(kept) as T;
    } catch {
      return initial();
    }
  });
  return [
    value,
    (next) =>
      setValue((was) => {
        const now = next(was);
        saveDraft(key(approvalId), JSON.stringify(now));
        return now;
      }),
    () => saveDraft(key(approvalId), ""),
  ];
}
