import { useEffect, useRef, useState } from "react";
import { newId } from "@zerolux/chat";
import type { HeldRecordings, VoiceUse } from "@zerolux/chat";

/**
 * Where the files attached to what is being written are kept, with the words themselves:
 * another view, a reload, or the app closed and opened again, finds them in the box.
 */
export interface KeptFiles {
  load(): Promise<File[]>;
  /** Whether they are kept now: not without a place to keep them, nor when it refuses. */
  save(files: File[]): Promise<boolean>;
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
      // Without storage they last as long as the view.
      if (none) return Promise.resolve(false);
      return open()
        .then(
          (database) =>
            new Promise<boolean>((resolve) => {
              const writing = database.transaction(STORE, "readwrite");
              const store = writing.objectStore(STORE);
              if (files.length) store.put(files, key);
              else store.delete(key);
              writing.oncomplete = () => resolve(true);
              writing.onabort = () => resolve(false);
            }),
        )
        .catch(() => false);
    },
  };
  places.set(key, place);
  return place;
}

const holds = new Map<string, HeldRecordings>();

/**
 * The recordings of a box not in words yet, kept in this browser beside its draft, each named
 * by what it was recorded for: a reload finds them, and they go.
 */
export function heldRecordings(key: string): HeldRecordings {
  const known = holds.get(key);
  if (known) return known;
  const place = draftFiles(`recordings:${key}`);
  // One change at a time, each on what the one before left.
  let last = Promise.resolve();
  const change = (next: (files: File[]) => File[]) =>
    (last = last
      .catch(() => undefined)
      .then(async () => {
        if (!(await place.save(next(await place.load()))))
          throw new Error("This browser did not keep the recording.");
      }));
  const use = (file: File): VoiceUse =>
    file.name.startsWith("message ") ? "message" : "dictation";
  const held: HeldRecordings = {
    all: async () =>
      (await place.load()).map((file) => ({
        id: file.name,
        audio: file,
        use: use(file),
      })),
    keep: (audio, use) =>
      change((files) => [
        ...files,
        new File([audio], `${use} ${newId()}`, { type: audio.type }),
      ]),
    drop: (id) => change((files) => files.filter((file) => file.name !== id)),
  };
  holds.set(key, held);
  return held;
}

/**
 * Keeps what is attached with its draft as it changes. What was kept before is read once
 * and given to `restore`; nothing is kept until then, so an empty box at the start erases
 * nothing. Answers whether what is attached now is kept: leaving the view loses none of it.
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
  const [written, setWritten] = useState<T[]>();
  useEffect(() => {
    if (!read || !kept) return;
    let live = true;
    void kept
      .save(attached.map(({ file }) => file))
      .then((through) => live && through && setWritten(attached));
    return () => {
      live = false;
    };
  }, [read, kept, attached]);
  return written === attached;
}
