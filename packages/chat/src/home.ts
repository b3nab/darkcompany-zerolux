import { useEffect, useSyncExternalStore } from "react";
import { requestCredential } from "./credentials";
import { newId } from "./chat";
import { ApiError, kernelUrl, request } from "./client";

/**
 * How much room a widget takes: small, tall, medium, large or wide. A screen without room for
 * one of these draws the nearest it has, and leaves the choice as it is.
 */
export type HomeSize = "s" | "t" | "m" | "l" | "w";
/** A widget one has put on their home. */
export interface HomeItem {
  id: string;
  kind: string;
  size: HomeSize;
  /** The session or chat it follows. */
  of?: string;
  /** What one wrote in it. */
  text?: string;
}
/** A home as its kernel keeps it: `items` is null until its person changes it. */
export interface Home {
  revision: number;
  items: HomeItem[] | null;
}

/**
 * A home on this device: as last read, and as its person has it here, which its kernel may
 * not have taken yet.
 */
export interface KeptHome {
  read: Home;
  items: HomeItem[] | null;
  /** The defaults edited before a customized home arrived. */
  first?: HomeItem[];
  /** A write whose reply is still unknown when a later edit is kept. */
  sent?: HomeItem[];
}
interface Entry extends KeptHome {
  known: boolean;
  running?: Promise<void>;
  again: boolean;
  reading: boolean;
  timer?: ReturnType<typeof setTimeout>;
}
/** How soon a change goes to its kernel. */
const SOON = 250;
/** How soon a change its kernel did not take is offered again. */
const RETRY = 10_000;

// A workspace has a different home for each person, including writes still on this device.
function homeKey(kernel: string) {
  const account = requestCredential(kernel)?.account;
  return account ? `${kernel}\n${account}` : kernel;
}

const homes = new Map<string, Entry>();
const listeners = new Set<() => void>();
let save: ((all: Record<string, KeptHome>) => void) | undefined;

const entry = (kernel: string) => {
  let home = homes.get(kernel);
  if (!home) {
    home = {
      read: { revision: 0, items: null },
      items: null,
      known: false,
      again: false,
      reading: false,
    };
    homes.set(kernel, home);
  }
  return home;
};
const changed = () => {
  save?.(
    Object.fromEntries(
      [...homes].map(([kernel, { read, items, first, sent }]) => [
        kernel,
        { read, items, first, sent },
      ]),
    ),
  );
  listeners.forEach((listener) => listener());
};

/**
 * Starts from the homes a client kept, and keeps every change through `store`: one opens at
 * once as it was, and what was written with its kernel out of reach is there until it is taken.
 */
export function keepHomesIn(
  saved: unknown,
  store: (all: Record<string, KeptHome>) => void,
) {
  const previous =
    typeof saved === "object" && saved && !Array.isArray(saved) ? saved : {};
  let needsSave = [...homes.values()].some(pending);
  for (const [kernel, kept] of Object.entries(
    previous as Record<string, Partial<KeptHome> | null>,
  )) {
    if (!kept?.read || typeof kept.read.revision !== "number") continue;
    if (kept.read.items !== null && !Array.isArray(kept.read.items)) continue;
    const restored: KeptHome = {
      read: kept.read,
      items: Array.isArray(kept.items) ? kept.items : kept.read.items,
      first: Array.isArray(kept.first) ? kept.first : undefined,
      sent: Array.isArray(kept.sent) ? kept.sent : undefined,
    };
    const home = entry(kernel);
    // On a phone a read or a new edit can finish before storage opens.
    if (home.known) {
      const recovered = reread(restored, home.read);
      if (same(recovered, home.read.items)) continue;
      home.items = onTop(home, recovered);
      if (pending(home)) schedule(kernel, home);
      needsSave = true;
    } else {
      home.items = onTop(home, restored.items);
      home.read = restored.read;
      home.sent = restored.sent;
      home.known = home.items !== null;
    }
    if (!home.read.items) home.first ??= restored.first;
  }
  save = (all) => {
    try {
      store({ ...previous, ...all });
    } catch {
      // Kept until the client closes.
    }
  };
  if (needsSave) changed();
  else listeners.forEach((listener) => listener());
}

// The kernel can serialize a widget's fields in a different order.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)),
    )
  );
}

/** Apply only fields changed here, e.g. a resize leaves the other device's writing alone. */
function edited<T extends object>(before: T, mine: T, theirs: T): T {
  const next = { ...theirs };
  for (const key of Object.keys({ ...before, ...mine }) as (keyof T)[]) {
    if (same(before[key], mine[key])) continue;
    if (Object.hasOwn(mine, key)) next[key] = mine[key];
    else delete next[key];
  }
  return next;
}

/**
 * Two homes changed apart from the same one, as one: each thing as whoever touched it left it,
 * what either put there, and without what one took away, unless the other wrote in it since.
 */
export function mergeHomes(
  before: HomeItem[],
  mine: HomeItem[],
  theirs: HomeItem[],
): HomeItem[] {
  const at = (list: HomeItem[]) => new Map(list.map((one) => [one.id, one]));
  const [was, here, there] = [at(before), at(mine), at(theirs)];
  const kept = new Map<string, HomeItem>();
  for (const id of new Set([...here.keys(), ...there.keys()])) {
    const [old, own, other] = [was.get(id), here.get(id), there.get(id)];
    if (own && other) kept.set(id, old ? edited(old, own, other) : own);
    else if (own && (!old || !same(own, old))) kept.set(id, own);
    else if (other && (!old || !same(other, old))) kept.set(id, other);
  }
  // In the order of whoever moved something, each thing of the other's after what it followed.
  const order = (list: HomeItem[]) =>
    list.map((one) => one.id).filter((id) => was.has(id));
  const moved = !same(
    order(mine),
    before.map((one) => one.id).filter((id) => here.has(id)),
  );
  const [lead, follow] = moved ? [mine, theirs] : [theirs, mine];
  const ids = lead.map((one) => one.id).filter((id) => kept.has(id));
  follow.forEach(({ id }, i) => {
    if (!kept.has(id) || ids.includes(id)) return;
    const after = follow
      .slice(0, i)
      .filter((one) => ids.includes(one.id))
      .at(-1)?.id;
    ids.splice(after ? ids.indexOf(after) + 1 : i ? ids.length : 0, 0, id);
  });
  return ids.flatMap((id) => kept.get(id) ?? []);
}

const pending = (home: KeptHome) => !same(home.items, home.read.items);

function onTop(home: KeptHome, items: HomeItem[] | null) {
  if (!pending(home)) return items;
  if (!items) return home.items;
  return mergeHomes(
    home.read.items ?? home.first ?? [],
    home.items ?? [],
    items,
  );
}

/** If a write took effect but the reply was lost, any later edits, including undo, stand. */
function reread(home: KeptHome, answer: Home) {
  return home.sent &&
    answer.revision === home.read.revision + 1 &&
    same(answer.items, home.sent)
    ? home.items
    : onTop(home, answer.items);
}

/**
 * Gives the kernel what changed here, and reads the home first where `reading`: one exchange at
 * a time, and once more when asked meanwhile.
 */
function settle(key: string, reading: boolean): Promise<void> {
  const kernel = key.split("\n", 1)[0]!;
  const home = entry(key);
  if (home.running) {
    home.again = true;
    home.reading ||= reading;
    return home.running;
  }
  clearTimeout(home.timer);
  home.reading = reading;
  const exchange = async () => {
    do {
      if (key !== homeKey(kernel)) return;
      home.again = false;
      if (home.reading || !home.known || home.sent) {
        home.reading = false;
        const answer = await request<Home>(kernel, "/home");
        home.items = reread(home, answer);
        home.sent = undefined;
        if (answer.items) home.first = undefined;
        home.read = answer;
        home.known = true;
        changed();
      }
      while (pending(home) && key === homeKey(kernel)) {
        const items = home.items ?? [];
        home.sent = items;
        try {
          const { revision } = await request<Home>(
            kernel,
            "/home",
            { revision: home.read.revision, items },
            undefined,
            "PUT",
          );
          home.read = { revision, items };
          home.first = home.sent = undefined;
          changed();
        } catch (error) {
          // Another device changed it first: that one is read, and this change made on it.
          if (!(error instanceof ApiError) || error.status !== 409) throw error;
          home.sent = undefined;
          home.again = home.reading = true;
          break;
        }
      }
    } while (home.again);
  };
  home.running = exchange()
    .catch((error: unknown) => {
      // A kernel from before the homes keeps none: it stays on this device.
      if (error instanceof ApiError && error.status === 404) {
        home.known = true;
        return changed();
      }
      if (pending(home) || home.sent || home.again)
        home.timer = setTimeout(() => void settle(key, true), RETRY);
    })
    .finally(() => (home.running = undefined));
  return home.running;
}

// What is typed or dragged goes together.
function schedule(key: string, home: Entry) {
  clearTimeout(home.timer);
  home.timer = setTimeout(() => void settle(key, false), SOON);
}

/** Changes a home, from what its person sees of it: `first` until they have changed it. */
export function changeHome(
  first: HomeItem[],
  change: (items: HomeItem[]) => HomeItem[],
  kernel = kernelUrl(),
) {
  const key = homeKey(kernel);
  const home = entry(key);
  if (!home.items) home.first = first;
  home.items = change(home.items ?? first);
  changed();
  schedule(key, home);
}

/** The kernel says the home changed, or notices may have been missed. */
export function homeNotice(kernel: string, revision?: number) {
  const key = homeKey(kernel);
  const home = homes.get(key);
  if (!home || home.read.revision === revision) return;
  void settle(key, true);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** A person's home, `first` until they change it; `known` once it was read here. */
export function useHome(first: HomeItem[], kernel = kernelUrl()) {
  const key = homeKey(kernel);
  const items = useSyncExternalStore(
    subscribe,
    () => entry(key).items,
    () => entry(key).items,
  );
  const known = useSyncExternalStore(
    subscribe,
    () => entry(key).known,
    () => entry(key).known,
  );
  useEffect(() => void settle(key, true), [key]);
  return { items: items ?? first, known };
}

/** The home of whoever is signed in, in an app that begins with `first`. */
export function homeWith(first: HomeItem[]) {
  const set = (change: (items: HomeItem[]) => HomeItem[]) =>
    changeHome(first, change);
  return {
    current: () => entry(homeKey(kernelUrl())).items ?? first,
    use: () => useHome(first).items,
    /** What one wrote or chose in a widget. */
    change: (id: string, to: Partial<Pick<HomeItem, "size" | "text">>) =>
      set((items) =>
        items.map((one) => (one.id === id ? { ...one, ...to } : one)),
      ),
    take: (id: string) => set((items) => items.filter((one) => one.id !== id)),
    /** To the place of the one at `to`; the others make room. */
    move(id: string, to: number) {
      const items = this.current();
      const from = items.findIndex((one) => one.id === id);
      if (from < 0 || to < 0 || to >= items.length || from === to) return;
      set((now) => {
        const next = now.filter((one) => one.id !== id);
        next.splice(to, 0, now[from]!);
        return next;
      });
    },
    /** Puts one more on it, at its end, and says its id. */
    put(kind: string, size: HomeSize, of?: string) {
      const id = `${kind}-${newId()}`;
      set((items) => [...items, { id, kind, size, ...(of && { of }) }]);
      return id;
    },
    startOver: () => set(() => first),
  };
}
