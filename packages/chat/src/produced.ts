import { useEffect } from "react";
import { dayLabel } from "./chat";
import { kernelUrl, request } from "./client";
import { runAction } from "./extensions";
import { sharedRead, useSharedRead } from "./shared-read";
import { STORAGE } from "./storage";

/** A file an agent's own tools wrote or changed, as its session's record tells. */
export interface ProducedFile {
  /** Whole, on the kernel's computer. */
  path: string;
  /** `written`: written whole, the record not saying whether it was there before. */
  change: "added" | "modified" | "deleted" | "written";
  /** When it was last changed, in ms; null when the record does not say. */
  at: number | null;
  session_id: string;
  /** The folder its session works in: its path reads from there. */
  folder: string;
}

/**
 * What a session produced, or an agent across its sessions, each file once as its latest
 * session left it: the newest first. Only what the harness's own writing tools did: a file a
 * shell command made is not there.
 */
export interface Produced {
  files: ProducedFile[];
  /** False when the harness says a tool made others work without recording all they did. */
  complete: boolean;
}

/** Whose work: a session's, or an agent's. */
export type ProducedOf = { session: string } | { actor: string };

const pathOf = (of: ProducedOf) =>
  "session" in of
    ? `/sessions/${encodeURIComponent(of.session)}/produced`
    : `/actors/${encodeURIComponent(of.actor)}/produced`;

// One reader for each kernel, for its whole life: shared reads go by the reader.
const readers = new Map<string, (path: string) => Promise<Produced>>();
function readerOf(kernel: string) {
  let read = readers.get(kernel);
  if (!read) {
    read = (path) => request<Produced>(kernel, path);
    readers.set(kernel, read);
  }
  return read;
}

/**
 * What a session or an agent produced, read again whenever `revision` changes, as when a
 * session's record grows. Nothing without one to read.
 */
export function useProduced(
  of: ProducedOf | undefined,
  revision: unknown,
  kernel = kernelUrl(),
) {
  const read = readerOf(kernel);
  const path = of ? pathOf(of) : "";
  const { read: produced } = useSharedRead(read, path, !!of);
  useEffect(() => {
    if (path) void sharedRead(read, path);
  }, [read, path, revision]);
  return { produced: produced?.items, error: produced?.error ?? "" };
}

/** A produced file's path as shown: from its session's folder when it is inside. */
export function producedPath(file: Pick<ProducedFile, "path" | "folder">) {
  const folder = file.folder.replace(/[\\/]+$/, "");
  return file.path.startsWith(folder) &&
    /^[\\/]/.test(file.path[folder.length] ?? "")
    ? file.path.slice(folder.length + 1)
    : file.path;
}

/** A change in a letter, as lists of changed files show it. */
export const producedLetters: Record<ProducedFile["change"], string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  written: "W",
};
export const producedLabels: Record<ProducedFile["change"], string> = {
  added: "Added",
  modified: "Modified",
  deleted: "Deleted",
  written: "Written",
};

/** Where one of Storage's folders holds a file: the place, and the file's path in it. */
export interface StoredPlace {
  /** The file, by its whole path, as asked. */
  file: string;
  location: string;
  name: string;
  path: string;
}

/** Which of these files sit in a folder of Storage's; the innermost when several hold one. */
export const storedPlaces = (paths: string[], kernel = kernelUrl()) =>
  runAction(STORAGE, "where", { paths }, kernel).then(
    (result) => (result as { found: StoredPlace[] }).found,
  );

/**
 * Produced files as their list shows them: by the day they were last changed, the newest day
 * first, those the record gives no time for last; and apart, those Storage holds, each with
 * its place.
 */
export function producedGroups(
  files: ProducedFile[],
  stored: StoredPlace[] = [],
  now = Date.now(),
) {
  const places = new Map(stored.map((place) => [place.file, place]));
  const days: { day: string; files: ProducedFile[] }[] = [];
  for (const file of files) {
    if (places.has(file.path)) continue;
    const day = file.at === null ? "" : dayLabel(file.at, now);
    const group = days.find((each) => each.day === day);
    if (group) group.files.push(file);
    else days.push({ day, files: [file] });
  }
  return {
    days: [
      ...days.filter((group) => group.day),
      ...days.filter((group) => !group.day),
    ],
    stored: files.flatMap((file) => {
      const place = places.get(file.path);
      return place ? [{ file, place }] : [];
    }),
  };
}
