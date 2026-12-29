import { useEffect, useSyncExternalStore } from "react";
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
      [...homes].map(([kernel, { read, items }]) => [kernel, { read, items }]),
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
  if (typeof saved === "object" && saved)
    for (const [kernel, kept] of Object.entries(
      saved as Record<string, Partial<KeptHome> | null>,
    )) {
      const home = entry(kernel);
      // Changed here before the client had read what it kept, that one stays.
      if (home.known || home.items || !kept?.read) continue;
      if (typeof kept.read.revision !== "number") continue;
      home.read = kept.read;
      home.items = Array.isArray(kept.items) ? kept.items : null;
      home.known = home.items !== null;
    }
  save = (all) => {
    try {
      store(all);
    } catch {
      // Kept until the client closes.
    }
  };
  listeners.forEach((listener) => listener());
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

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
    if (own && other) kept.set(id, same(own, old) ? other : own);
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
  const ids = lead.map((one) => one.id);
  follow.forEach(({ id }, i) => {
    if (ids.includes(id)) return;
    const after = follow
      .slice(0, i)
      .filter((one) => ids.includes(one.id))
      .at(-1)?.id;
    ids.splice(after ? ids.indexOf(after) + 1 : 0, 0, id);
  });
  return ids.flatMap((id) => kept.get(id) ?? []);
}

const pending = (home: Entry) => !same(home.items, home.read.items);

/**
 * Gives the kernel what changed here, and reads the home first where `reading`: one exchange at
 * a time, and once more when asked meanwhile.
 */
function settle(kernel: string, reading: boolean): Promise<void> {
  const home = entry(kernel);
  if (home.running) {
    home.again = true;
    home.reading ||= reading;
    return home.running;
  }
  clearTimeout(home.timer);
  home.reading = reading;
  const exchange = async () => {
    do {
      home.again = false;
      if (home.reading || !home.known) {
        home.reading = false;
        const answer = await request<Home>(kernel, "/home");
        const was = home.read;
        if (!pending(home)) home.items = answer.items;
        else if (answer.revision !== was.revision)
          home.items = mergeHomes(
            was.items ?? [],
            home.items ?? [],
            answer.items ?? [],
          );
        home.read = answer;
        home.known = true;
        changed();
      }
      while (pending(home)) {
        const items = home.items;
        try {
          const { revision } = await request<Home>(
            kernel,
            "/home",
            { revision: home.read.revision, items: items ?? [] },
            undefined,
            "PUT",
          );
          home.read = { revision, items };
          changed();
        } catch (error) {
          // Another device changed it first: that one is read, and this change made on it.
          if (!(error instanceof ApiError) || error.status !== 409) throw error;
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
      if (pending(home))
        home.timer = setTimeout(() => void settle(kernel, true), RETRY);
    })
    .finally(() => (home.running = undefined));
  return home.running;
}

/** Changes a home, from what its person sees of it: `first` until they have changed it. */
export function changeHome(
  first: HomeItem[],
  change: (items: HomeItem[]) => HomeItem[],
  kernel = kernelUrl(),
) {
  const home = entry(kernel);
  home.items = change(home.items ?? first);
  changed();
  // What is typed or dragged goes together.
  clearTimeout(home.timer);
  home.timer = setTimeout(() => void settle(kernel, false), SOON);
}

/** The kernel says the home changed, or notices may have been missed. */
export function homeNotice(kernel: string, revision?: number) {
  const home = homes.get(kernel);
  if (!home || home.read.revision === revision) return;
  void settle(kernel, true);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** A person's home, `first` until they change it; `known` once it was read here. */
export function useHome(first: HomeItem[], kernel = kernelUrl()) {
  const items = useSyncExternalStore(
    subscribe,
    () => entry(kernel).items,
    () => entry(kernel).items,
  );
  const known = useSyncExternalStore(
    subscribe,
    () => entry(kernel).known,
    () => entry(kernel).known,
  );
  useEffect(() => void settle(kernel, true), [kernel]);
  return { items: items ?? first, known };
}

/** The home of whoever is signed in, in an app that begins with `first`. */
export function homeWith(first: HomeItem[]) {
  const set = (change: (items: HomeItem[]) => HomeItem[]) =>
    changeHome(first, change);
  return {
    current: () => entry(kernelUrl()).items ?? first,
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
