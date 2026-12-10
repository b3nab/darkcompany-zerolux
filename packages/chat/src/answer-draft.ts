import { useEffect, useRef, useState } from "react";
import type { Approval, Question } from "./chat";
import { kernelUrl } from "./client";
import { currentDrafts, draftOf, saveDraft, useFollowedDraft } from "./drafts";
import { questionsOf } from "./requests";

const PREFIX = "answer:";
// By the place the request is asked in: one store may keep the drafts of several kernels
// and of each one's workspaces.
const key = (kernel: string, approvalId: string) =>
  `${PREFIX}${kernel}:${approvalId}`;

/**
 * What a person has written or chosen in a request's form and not sent yet, kept with the
 * request as a chat keeps its draft: another screen, a reload or a restart of the app finds
 * it as it was. `initial` makes the form's state, from what was kept when something was;
 * `keep` says what of it is written down: a secret never is, and lasts as long as the view.
 * What is written for the request elsewhere while the form shows, as by the voice line or
 * its form in another view, comes into it at once: `initial` is given what the form `held`,
 * to keep what was never written down. It is let go when the request is no longer asked,
 * wherever it was answered.
 */
export function useAnswerDraft<T>(
  approvalId: string,
  initial: (kept?: T, held?: T) => T,
  keep: (value: T) => T = (value) => value,
  kernel = kernelUrl(),
): [T, (next: (was: T) => T) => void] {
  const name = key(kernel, approvalId);
  const [value, setValue] = useState<T>(() =>
    initial(answerDraftOf<T>(kernel, approvalId)),
  );
  // Only what the person changed is written down: a form just opened keeps nothing.
  const changed = useRef(false);
  const kept = useRef(keep);
  kept.current = keep;
  // What this form wrote last: anything else kept for the request was written elsewhere.
  const wrote = useRef<string>(undefined);
  useEffect(() => {
    if (!changed.current) return;
    wrote.current = JSON.stringify(kept.current(value));
    saveDraft(name, wrote.current);
  }, [name, value]);
  const made = useRef(initial);
  made.current = initial;
  // A draft let go leaves a form still shown as it is.
  useFollowedDraft(name, (text) => {
    if (text && text !== wrote.current)
      setValue((held) =>
        made.current(answerDraftOf<T>(kernel, approvalId), held),
      );
  });
  return [
    value,
    (next) => {
      changed.current = true;
      setValue(next);
    },
  ];
}

/** What is picked and written in a question request's form, by question. */
export interface QuestionDraft {
  picks: Record<string, string[]>;
  texts: Record<string, string>;
}

/**
 * The form as it opens: each question's default, under what was kept of it. A secret answer is
 * never among what was kept: the one the form `held` stays.
 */
export const questionDraft = (
  questions: Question[],
  kept?: Partial<QuestionDraft>,
  held?: QuestionDraft,
): QuestionDraft => ({
  picks: kept?.picks ?? {},
  texts: {
    ...Object.fromEntries(
      questions.map((q) => [
        q.id,
        (q.secret && held?.texts[q.id]) || (q.default ?? ""),
      ]),
    ),
    ...kept?.texts,
  },
});

/** What of the form is written down: a secret answer never is. */
export function keptQuestionDraft(
  questions: Question[],
  now: QuestionDraft,
): QuestionDraft {
  const secret = new Set(questions.filter((q) => q.secret).map((q) => q.id));
  return {
    ...now,
    texts: Object.fromEntries(
      Object.entries(now.texts).filter(([id]) => !secret.has(id)),
    ),
  };
}

/** A question request's form, kept with the request by the one rule for every client. */
export function useQuestionDraft(approval: Approval, kernel = kernelUrl()) {
  const questions = questionsOf(approval);
  return useAnswerDraft<QuestionDraft>(
    approval.id,
    (kept, held) => questionDraft(questions, kept, held),
    (now) => keptQuestionDraft(questions, now),
    kernel,
  );
}

/** The reason being written to deny a permission, kept with the request as a form is. */
export const useDenyReason = (approval: Approval, kernel = kernelUrl()) =>
  useAnswerDraft<string>(
    approval.id,
    (kept, held) => (typeof kept === "string" ? kept : (held ?? "")),
    undefined,
    kernel,
  );

/** What is kept for a request's form, as its form or the voice line wrote it. */
export function answerDraftOf<T>(kernel: string, approvalId: string) {
  const kept = draftOf(key(kernel, approvalId));
  try {
    return kept ? (JSON.parse(kept) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps what is written for a request's form, as the form itself keeps it. */
export const saveAnswerDraft = (
  kernel: string,
  approvalId: string,
  value: unknown,
) => saveDraft(key(kernel, approvalId), JSON.stringify(value));

/** A request answered, declined or withdrawn keeps nothing of what was written for it. */
export const forgetAnswerDraft = (kernel: string, approvalId: string) =>
  saveDraft(key(kernel, approvalId), "");

/**
 * Of the requests of one place, only those still asked keep what was written in their
 * forms: one answered, withdrawn or over, here or on another device, keeps nothing. What
 * is kept for another kernel or workspace is not this place's to let go.
 */
export function keepAnswerDraftsOf(kernel: string, asked: Iterable<string>) {
  const still = new Set(asked);
  for (const name of Object.keys(currentDrafts())) {
    if (!name.startsWith(PREFIX)) continue;
    // A request's id has no colon in it: what comes before the last one is its place.
    const at = name.lastIndexOf(":");
    if (
      name.slice(PREFIX.length, at) === kernel &&
      !still.has(name.slice(at + 1))
    )
      saveDraft(name, "");
  }
}
