import { useEffect, useRef, useState } from "react";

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

/**
 * Text written in a field that is not a box, kept as drafts are under `key`: another screen,
 * a reload or a restart finds it. Holding `initial`, or emptied, it keeps nothing. Never for a
 * secret.
 */
export function useKeptText(key: string, initial = "") {
  const [text, setText] = useState(() => draftOf(key) || initial);
  // It follows a change made elsewhere; its own writes stay as typed, emptied too.
  useFollowedDraft(key, (kept) =>
    setText((now) =>
      kept === (now === initial ? "" : now) ? now : kept || initial,
    ),
  );
  const write = (next: string) => {
    setText(next);
    saveDraft(key, next === initial ? "" : next);
  };
  return [text, write] as const;
}

/**
 * The one item of a list being edited and its text, kept as drafts are under `place`: another
 * screen, a reload or a restart finds it open with its words. Closed, it keeps nothing.
 */
export function useKeptEdit(
  place: string,
  items: readonly { id: string; text: string }[],
) {
  const name = (id: string) => `edit:${place}:${id}`;
  const open = () => {
    for (const item of items) {
      const text = draftOf(name(item.id));
      if (text) return { id: item.id, text };
    }
  };
  const [editing, setEditing] = useState<
    { id: string; text: string } | undefined
  >(open);
  // A list read after the view opened may hold the one being edited.
  const listed = items.map((item) => item.id).join(" ");
  useEffect(() => {
    setEditing((now) => now ?? open());
    // `open` reads the items as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed]);
  const edit = (next?: { id: string; text: string }) => {
    if (editing && editing.id !== next?.id) saveDraft(name(editing.id), "");
    if (next) {
      const was = items.find((item) => item.id === next.id)?.text;
      saveDraft(name(next.id), next.text === was ? "" : next.text);
    }
    setEditing(next);
  };
  return [editing, edit] as const;
}
