import { useSyncExternalStore } from "react";
import { File, Paths } from "expo-file-system";
import { keepDraftsIn, keepUnsentIn } from "@zerolux/chat";

/**
 * What this phone keeps for you between launches, as small JSON files in the app's own
 * documents: what you were writing, which sessions you have seen, how much of their work you
 * want drawn.
 */
const file = (name: string) => new File(Paths.document, `${name}.json`);

export async function readSaved(name: string): Promise<unknown> {
  try {
    const saved = file(name);
    return saved.exists ? JSON.parse(await saved.text()) : undefined;
  } catch {
    return undefined;
  }
}

export function writeSaved(name: string, value: unknown) {
  try {
    const saved = file(name);
    if (!saved.exists) saved.create();
    saved.writeSync(JSON.stringify(value));
  } catch {
    // Not kept: it lasts until the app closes.
  }
}

/**
 * A preference this phone keeps: shared by every view that uses it, saved on each change.
 * It is `fallback` until `restore` reads the saved one at launch. `earlier` reads what was
 * kept in a shape it had before, so a choice made then stays.
 */
export function preference<T>(
  name: string,
  fallback: T,
  valid: (value: unknown) => value is T,
  earlier: (saved: unknown) => unknown = (saved) => saved,
) {
  let value = fallback;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const current = () => value;
  const change = (next: T) => {
    value = next;
    listeners.forEach((listener) => listener());
  };
  return {
    current,
    use: () => useSyncExternalStore(subscribe, current, current),
    set(next: T) {
      change(next);
      writeSaved(name, next);
    },
    async restore() {
      const saved = earlier(await readSaved(name));
      if (valid(saved)) change(saved);
    },
  };
}

/**
 * What you wrote to a session that its kernel did not take, as when it was out of reach:
 * kept with its images until the kernel takes it or you let it go, through the app's
 * closing too. Read at once, before any session shows.
 */
export function restoreUnsent() {
  let saved: unknown;
  try {
    const unsent = file("unsent");
    saved = unsent.exists ? JSON.parse(unsent.textSync()) : undefined;
  } catch {
    saved = undefined;
  }
  keepUnsentIn(saved, (all) => writeSaved("unsent", all));
}

/**
 * What you were writing in each chat and session, kept as you type: an update or a restart
 * of the app finds it where you left it. Read at once, before any screen shows a box.
 */
export function restoreDrafts() {
  let saved: unknown;
  try {
    const drafts = file("drafts");
    saved = drafts.exists ? JSON.parse(drafts.textSync()) : undefined;
  } catch {
    saved = undefined;
  }
  keepDraftsIn(
    saved && typeof saved === "object"
      ? (saved as Record<string, unknown>)
      : {},
    (all) => writeSaved("drafts", all),
  );
}
