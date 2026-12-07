import type { KeptImages } from "@/components/session-images";

/**
 * The images a person attached to what they are writing, kept in this browser beside the
 * words: its own database holds them whole. Without one they last as long as the view.
 */
const NAME = "zerolux-draft-images";
const STORE = "images";

// One connection for the page's whole life, opened when first needed.
let opened: Promise<IDBDatabase> | undefined;
function open() {
  return (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    // Tried again the next time it is needed.
    opened = undefined;
    throw error;
  }));
}

// The same place for the same draft, however often it is asked for.
const places = new Map<string, KeptImages>();

/** The images of the draft kept under `key`: a session's, or an agent's. */
export function draftImages(key: string): KeptImages {
  const known = places.get(key);
  if (known) return known;
  const none = typeof indexedDB === "undefined";
  const place: KeptImages = {
    async load() {
      if (none) return [];
      try {
        const database = await open();
        const request = database.transaction(STORE).objectStore(STORE).get(key);
        const kept = await new Promise<unknown>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        return Array.isArray(kept)
          ? kept.filter((file): file is File => file instanceof File)
          : [];
      } catch {
        return [];
      }
    },
    save(files) {
      if (none) return;
      void open()
        .then((database) => {
          const store = database
            .transaction(STORE, "readwrite")
            .objectStore(STORE);
          if (files.length) store.put(files, key);
          else store.delete(key);
        })
        .catch(() => {
          // Without storage they last as long as the view.
        });
    },
  };
  places.set(key, place);
  return place;
}
