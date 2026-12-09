/**
 * What is attached to words not sent yet, a photo or a file, kept with them under the
 * draft's own key: the screen closed, or the app, finds it in the box again. The phone keeps
 * each among the app's own files until the words go or their person takes it off.
 */
export interface Attached {
  /** Where it is kept now. */
  uri: string;
  name: string;
  type?: string;
}

/** Where they are kept: the app's own documents on a phone. */
export interface AttachedFiles {
  /** Takes the file at `uri` in beside the others, and gives its name there. */
  keep(uri: string): string;
  /** Where the one of that name is now: an update of the app may move them all. */
  at(file: string): string;
  has(file: string): boolean;
  remove(file: string): void;
}

interface Kept {
  file: string;
  name: string;
  type?: string;
}

const drafts = new Map<string, Kept[]>();
let save: (all: Record<string, Kept[]>) => void = () => {};
// Until a client says where they are kept, each stays where it was picked.
let files: AttachedFiles = {
  keep: (uri) => uri,
  at: (file) => file,
  has: () => true,
  remove() {},
};

const kept = (value: unknown): value is Kept => {
  const one = value as Partial<Kept> | null;
  return typeof one?.file === "string" && typeof one.name === "string";
};
const shown = ({ file, name, type }: Kept): Attached => ({
  uri: files.at(file),
  name,
  type,
});

/**
 * Starts from what a client saved, with the files themselves in `place`, and saves every
 * change through `store`. One the phone no longer has is not offered.
 */
export function keepAttachedIn(
  saved: unknown,
  store: (all: Record<string, Kept[]>) => void,
  place: AttachedFiles,
) {
  drafts.clear();
  for (const [key, list] of Object.entries(
    saved && typeof saved === "object" ? saved : {},
  )) {
    const there = Array.isArray(list)
      ? list.filter((one): one is Kept => kept(one) && place.has(one.file))
      : [];
    if (there.length) drafts.set(key, there);
  }
  save = store;
  files = place;
}

/** What is attached to the draft kept under `key`, oldest first. */
export const attachedTo = (key: string) => (drafts.get(key) ?? []).map(shown);

/** Attaches what was picked to the draft, and gives each as the phone keeps it. */
export function keepAttached(
  key: string,
  picked: { uri: string; name?: string; type?: string }[],
) {
  if (!picked.length) return [];
  const added = picked.map(({ uri, name, type }) => ({
    file: files.keep(uri),
    name: name ?? uri.slice(uri.lastIndexOf("/") + 1),
    type,
  }));
  drafts.set(key, [...(drafts.get(key) ?? []), ...added]);
  save(Object.fromEntries(drafts));
  return added.map(shown);
}

/** What is attached under one key goes on under another, after what that one has. */
export function moveAttached(from: string, to: string) {
  const moved = drafts.get(from);
  if (!moved || from === to) return;
  drafts.set(to, [...(drafts.get(to) ?? []), ...moved]);
  drafts.delete(from);
  save(Object.fromEntries(drafts));
}

/** The words went, or their person took these off: the draft and the phone let them go. */
export function dropAttached(key: string, uris: string[]) {
  const all = drafts.get(key) ?? [];
  const gone = all.filter((one) => uris.includes(files.at(one.file)));
  if (!gone.length) return;
  const left = all.filter((one) => !gone.includes(one));
  if (left.length) drafts.set(key, left);
  else drafts.delete(key);
  save(Object.fromEntries(drafts));
  for (const { file } of gone) files.remove(file);
}
