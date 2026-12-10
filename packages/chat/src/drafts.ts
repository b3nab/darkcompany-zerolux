import { useEffect, useRef } from "react";

/**
 * What you typed in each chat and have not sent yet: it waits there while you are elsewhere,
 * as in a messaging app. A client can also keep it across restarts with `keepDraftsIn`.
 */
const drafts = new Map<string, string>();

/** A copy of this client's unsent text, including changes storage could not persist. */
export const currentDrafts = (): Record<string, string> =>
  Object.fromEntries(drafts);
let save: ((all: Record<string, string>) => void) | undefined;
// The client keeps them through its own closing, and its last write went through.
let written = false;

/**
 * Whether what is being written is kept through a restart of the app: with no place to keep
 * it, or once a write fails until one goes through again, leaving loses it.
 */
export const draftsKept = () => written || !drafts.size;

/**
 * Starts from the drafts a client saved, and saves every change through `store`, which throws
 * when it could not.
 */
export function keepDraftsIn(
  saved: Record<string, unknown>,
  store: (all: Record<string, string>) => void,
) {
  for (const [id, text] of Object.entries(saved))
    if (typeof text === "string" && text) drafts.set(id, text);
  save = (all) => {
    try {
      store(all);
      written = true;
    } catch {
      written = false;
    }
  };
  written = true;
}

/** The unsent text of a chat. */
export const draftOf = (conversationId: string) =>
  drafts.get(conversationId) ?? "";

/**
 * Words that did not go, as a message its kernel refused, come back to their chat's box,
 * before what was typed since; words the box already holds are not added twice.
 */
export function returnToDraft(conversationId: string, text: string) {
  const typed = draftOf(conversationId);
  if (!text.trim() || typed.includes(text.trim())) return;
  saveDraft(conversationId, typed.trim() ? `${text.trim()}\n\n${typed}` : text);
}

/**
 * What a box holds once `sent` went from it: what was typed after it meanwhile, or the box
 * as it is when it no longer starts with those words.
 */
export function typedSince(box: string, sent: string) {
  if (box === sent) return "";
  return box.startsWith(sent) ? box.slice(sent.length).trimStart() : box;
}

const followers = new Set<(id: string) => void>();

/** Keeps the unsent text of a chat; an empty one is forgotten. */
export function saveDraft(conversationId: string, text: string) {
  if (text === draftOf(conversationId)) return;
  if (text) drafts.set(conversationId, text);
  else drafts.delete(conversationId);
  save?.(Object.fromEntries(drafts));
  followers.forEach((follow) => follow(conversationId));
}

/**
 * A box shown follows its draft when it changes from elsewhere, as when the voice line puts
 * back words it did not send.
 */
export function useFollowedDraft(id: string, show: (text: string) => void) {
  const shown = useRef(show);
  shown.current = show;
  useEffect(() => {
    const follow = (changed: string) => {
      if (changed === id) shown.current(draftOf(id));
    };
    followers.add(follow);
    return () => void followers.delete(follow);
  }, [id]);
}
