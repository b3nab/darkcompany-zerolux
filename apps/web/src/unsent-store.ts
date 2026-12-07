import { keepUnsentIn, unsentWritten } from "@zerolux/chat";
import type { Unsent, UnsentMessage } from "@zerolux/chat";

/**
 * What a person wrote that their kernel did not take stays in this browser, with its
 * images, until the kernel takes it or they let it go: a reload, or the app closed and
 * opened again, finds it where it was. In the browser's database, which holds images whole.
 */
const NAME = "zerolux-unsent";
const STORE = "inputs";
const KEY = "all";

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Reads what was kept, and keeps every change from now on. */
export async function keepUnsent() {
  if (typeof indexedDB === "undefined") return;
  try {
    const database = await open();
    const saved = await done(
      database.transaction(STORE).objectStore(STORE).get(KEY),
    );
    keepUnsentIn(saved, (all: (Unsent | UnsentMessage)[]) => {
      // Said when it is known: a write that did not go through keeps nothing.
      const writing = database.transaction(STORE, "readwrite");
      writing.oncomplete = () => unsentWritten(true);
      writing.onerror = writing.onabort = () => unsentWritten(false);
      writing.objectStore(STORE).put(all, KEY);
    });
  } catch {
    // Unreadable or no storage: what is not sent lasts until the page reloads.
  }
}
