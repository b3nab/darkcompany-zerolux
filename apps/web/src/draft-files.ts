import { useEffect, useRef, useState } from "react";

/**
 * Where the files attached to what is being written are kept, with the words themselves:
 * another view, a reload, or the app closed and opened again, finds them in the box.
 */
export interface KeptFiles {
  load(): Promise<File[]>;
  save(files: File[]): void;
}

/**
 * The files a person attached to what they are writing, kept in this browser beside the
 * words: its own database holds them whole. Without one they last as long as the view.
 */
const NAME = "zerolux-draft-files";
const STORE = "files";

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
const places = new Map<string, KeptFiles>();

/** The files of the draft kept under `key`: a session's, an agent's, or a chat's. */
export function draftFiles(key: string): KeptFiles {
  const known = places.get(key);
  if (known) return known;
  const none = typeof indexedDB === "undefined";
  const place: KeptFiles = {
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

/**
 * Keeps what is attached with its draft as it changes. What was kept before is read once
 * and given to `restore`; nothing is kept until then, so an empty box at the start erases
 * nothing.
 */
export function useKeptFiles<T extends { file: File }>(
  kept: KeptFiles | undefined,
  attached: T[],
  restore: (files: File[]) => void,
) {
  const [read, setRead] = useState(!kept);
  const give = useRef(restore);
  give.current = restore;
  useEffect(() => {
    if (!kept) return setRead(true);
    let live = true;
    setRead(false);
    kept.load().then(
      (files) => {
        if (!live) return;
        give.current(files);
        setRead(true);
      },
      () => live && setRead(true),
    );
    return () => {
      live = false;
    };
  }, [kept]);
  useEffect(() => {
    if (read && kept) kept.save(attached.map(({ file }) => file));
  }, [read, kept, attached]);
}
