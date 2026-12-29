import { useSyncExternalStore } from "react";
import { Directory, File, Paths } from "expo-file-system";
import { keepDraftsIn, keepHomesIn, keepUnsentIn, newId } from "@zerolux/chat";
import { keepAttachedIn } from "./attached";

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

/** What was saved under `name`, read at once: for what must be there before a screen shows. */
function savedNow(name: string): unknown {
  try {
    const saved = file(name);
    return saved.exists ? JSON.parse(saved.textSync()) : undefined;
  } catch {
    return undefined;
  }
}

/** Whether it was written: one that was not lasts until the app closes. */
export function writeSaved(name: string, value: unknown) {
  try {
    const saved = file(name);
    if (!saved.exists) saved.create();
    saved.writeSync(JSON.stringify(value));
    return true;
  } catch {
    return false;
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
  keepUnsentIn(savedNow("unsent"), (all) => {
    // Not written, it is not kept: leaving would lose it, and the app says so.
    if (!writeSaved("unsent", all))
      throw new Error("What was not sent could not be saved.");
  });
}

/** Each workspace's home as last seen here: it opens at once, with what its kernel lacks yet. */
export const restoreHomes = async () =>
  keepHomesIn(await readSaved("homes"), (all) => void writeSaved("homes", all));

/**
 * What you were writing in each chat and session, kept as you type: an update or a restart
 * of the app finds it where you left it. Read at once, before any screen shows a box.
 */
export function restoreDrafts() {
  const saved = savedNow("drafts");
  keepDraftsIn(
    saved && typeof saved === "object"
      ? (saved as Record<string, unknown>)
      : {},
    (all) => {
      // Not written, they are not kept: the app says so.
      if (!writeSaved("drafts", all))
        throw new Error("What is being written could not be saved.");
    },
  );
}

/**
 * The photos and files attached to what you were writing, kept beside the words: moved into
 * the app's own documents, there until the words go or you take them off. Read at once,
 * before any screen shows a box.
 */
export function restoreAttached() {
  const folder = new Directory(Paths.document, "attached");
  // One that could not be moved is kept by its own address, for as long as that lasts.
  const kept = (file: string) =>
    file.includes("://") ? new File(file) : new File(folder, file);
  keepAttachedIn(savedNow("attached"), (all) => writeSaved("attached", all), {
    keep(uri) {
      try {
        if (!folder.exists) folder.create({ intermediates: true });
        const picked = new File(uri);
        const name = `${newId()}${picked.extension}`;
        picked.moveSync(new File(folder, name));
        return name;
      } catch {
        return uri;
      }
    },
    at: (file) => kept(file).uri,
    has: (file) => kept(file).exists,
    remove(file) {
      try {
        kept(file).delete();
      } catch {
        // Already gone.
      }
    },
  });
}
