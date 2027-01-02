import { pageOf } from "./routes";

/**
 * The window's tabs, as a browser has them: each goes where one goes in it, and back. Links
 * open in the tab they are in; one already open comes forward instead of opening twice. One
 * group, or two side by side. The home is the first of them, pinned, and always there.
 */
export interface Tab {
  id: string;
  /** Where it has been, and where it is now among them. */
  paths: string[];
  at: number;
  /** It stays on its page: what is opened from it opens in another. */
  pinned?: boolean;
}
export interface Browse {
  groups: Tab[][];
  /** Each group's tab in front, by its id. */
  front: string[];
  focus: number;
  /** The last ones closed, to open again. */
  closed: Tab[];
}

const put = <T>(list: T[], at: number, value: T) =>
  list.map((one, i) => (i === at ? value : one));
const id = () => Math.random().toString(36).slice(2, 10);
const newTab = (path: string, pinned?: boolean): Tab => ({
  id: id(),
  paths: [path],
  at: 0,
  ...(pinned && { pinned }),
});
/** What a new tab shows: what one starts there. */
export const START = "/new";
export const startWith = (path: string): Browse => {
  const tab = newTab(path);
  return { groups: [[tab]], front: [tab.id], focus: 0, closed: [] };
};

/** The page a tab is of: a room is a page of its own among the meetings. */
export const keyOf = (path: string) => {
  const room = /[?&]room=([^&]+)/.exec(path)?.[1];
  const page = pageOf(path);
  // Their inner pages are one page's.
  const whole = /^\/(settings|extensions)(?=\/|$)/.exec(page)?.[0];
  return (whole ?? page) + (room ? `#${room}` : "");
};
export const pathOf = (tab: Tab) => tab.paths[tab.at]!;
/** A tab in a room: going elsewhere in it would leave the meeting. */
export const inRoom = (tab: Tab) => keyOf(pathOf(tab)).startsWith("/meetings#");
const holds = (tab: Tab) => !!tab.pinned || inRoom(tab);

/** The home's own tab. */
export const isHome = (tab: Tab) => !!tab.pinned && keyOf(pathOf(tab)) === "/";
/** With the home first, where it stays; a tab that stood on it becomes it. */
export function home(b: Browse): Browse {
  const list = b.groups[0]!;
  if (isHome(list[0]!)) return b;
  const found =
    list.find(isHome) ?? list.find((tab) => keyOf(pathOf(tab)) === "/");
  const tab: Tab = { ...newTab("/", true), ...(found && { id: found.id }) };
  return {
    ...b,
    groups: put(b.groups, 0, [tab, ...list.filter((one) => one !== found)]),
  };
}

export const frontOf = (b: Browse, group = b.focus) =>
  b.groups[group]?.find((tab) => tab.id === b.front[group]);
export const addressOf = (b: Browse) => pathOf(frontOf(b)!);

const withTab = (b: Browse, group: number, tab: Tab): Browse => ({
  ...b,
  groups: put(
    b.groups,
    group,
    b.groups[group]!.map((one) => (one.id === tab.id ? tab : one)),
  ),
});

/** Comes forward. */
export const show = (b: Browse, group: number, tab: string): Browse => ({
  ...b,
  front: put(b.front, group, tab),
  focus: group,
});

/** A new tab after the one in front; `behind` leaves the one in front where it is. */
export function add(
  b: Browse,
  path: string,
  behind = false,
  group = b.focus,
): Browse {
  const tab = newTab(path);
  const list = b.groups[group]!;
  const after = list.findIndex((one) => one.id === b.front[group]);
  // After the pinned ones, which stand first.
  const pins = list.filter((one) => one.pinned).length;
  const at = Math.max(after + 1, pins);
  const next = {
    ...b,
    groups: put(b.groups, group, [
      ...list.slice(0, at),
      tab,
      ...list.slice(at),
    ]),
  };
  return behind ? next : show(next, group, tab.id);
}

/** Goes to a page: its tab if it has one, else in the tab in front, which can come back. */
export function visit(b: Browse, path: string, restoring = false): Browse {
  if (addressOf(b) === path) return b;
  const key = keyOf(path);
  const front = frontOf(b)!;
  const order = [b.focus, ...b.groups.keys()];
  for (const group of order) {
    const tab =
      group === b.focus && keyOf(pathOf(front)) === key
        ? front
        : b.groups[group]!.find((one) => keyOf(pathOf(one)) === key);
    if (tab)
      return show(
        withTab(b, group, { ...tab, paths: put(tab.paths, tab.at, path) }),
        group,
        tab.id,
      );
  }
  // Called from a chat, the call takes the place of the page that rang: back is that chat.
  if (/^\/meetings\?(.*&)?chat=/.test(pathOf(front)) && !front.pinned)
    return withTab(b, b.focus, {
      ...front,
      paths: put(front.paths, front.at, path),
    });
  if (restoring || holds(front) || key.startsWith("/meetings#"))
    return add(b, path);
  const paths = [...front.paths.slice(0, front.at + 1), path].slice(-30);
  return withTab(b, b.focus, { ...front, paths, at: paths.length - 1 });
}

/** Back or forward in the tab in front. */
export function step(b: Browse, by: 1 | -1): Browse {
  const tab = frontOf(b)!;
  const at = tab.at + by;
  return tab.paths[at] === undefined ? b : withTab(b, b.focus, { ...tab, at });
}

const settle = (b: Browse): Browse => {
  const empty = b.groups.findIndex((group) => !group.length);
  if (empty < 0) return b;
  if (b.groups.length < 2) return { ...startWith("/"), closed: b.closed };
  return {
    ...b,
    groups: b.groups.filter((_, i) => i !== empty),
    front: b.front.filter((_, i) => i !== empty),
    focus: 0,
  };
};
const without = (b: Browse, group: number, tab: string): Browse => {
  const list = b.groups[group]!;
  const at = list.findIndex((one) => one.id === tab);
  const left = list.filter((one) => one.id !== tab);
  return {
    ...b,
    groups: put(b.groups, group, left),
    front:
      b.front[group] === tab
        ? put(b.front, group, (left[at] ?? left[at - 1])?.id ?? "")
        : b.front,
  };
};
export function close(b: Browse, group: number, tab: string): Browse {
  const one = b.groups[group]!.find((t) => t.id === tab);
  if (!one || isHome(one)) return b;
  return settle({
    ...without(b, group, tab),
    // An empty new tab is nothing to come back to.
    closed:
      [START, "/"].includes(pathOf(one)) && one.paths.length === 1
        ? b.closed
        : [...b.closed, one].slice(-20),
  });
}
/**
 * What a tab was on is over, as a call one leaves: another page takes its place in it, or it
 * goes, where that page has a tab already.
 */
export function over(b: Browse, tab: string, path: string): Browse {
  const group = b.groups.findIndex((list) => list.some((t) => t.id === tab));
  const one = b.groups[group]?.find((t) => t.id === tab);
  if (!one) return b;
  const there = b.groups
    .flat()
    .find((t) => t !== one && keyOf(pathOf(t)) === keyOf(path));
  if (!there)
    return withTab(b, group, { ...one, paths: put(one.paths, one.at, path) });
  const ahead = b.focus === group && b.front[group] === tab;
  const left = settle(without(b, group, tab));
  const at = left.groups.findIndex((list) => list.includes(there));
  return ahead && at >= 0 ? show(left, at, there.id) : left;
}
/** Every other tab of the group, the pinned ones apart. */
export const closeOthers = (b: Browse, group: number, tab: string): Browse =>
  b.groups[group]!.filter((one) => one.id !== tab && !one.pinned).reduce(
    (now, one) => close(now, group, one.id),
    show(b, group, tab),
  );
export function reopen(b: Browse): Browse {
  const last = b.closed.at(-1);
  if (!last) return b;
  const tab = { ...last, id: id() };
  const opened = show(
    {
      ...b,
      closed: b.closed.slice(0, -1),
      groups: put(b.groups, b.focus, [...b.groups[b.focus]!, tab]),
    },
    b.focus,
    tab.id,
  );
  return tab.pinned ? pin(opened, b.focus, tab.id, true) : opened;
}
/** Pinned ones stand first, in the order they were pinned. */
export function pin(
  b: Browse,
  group: number,
  tab: string,
  on: boolean,
): Browse {
  const list = b.groups[group]!;
  const one = { ...list.find((t) => t.id === tab)!, pinned: on || undefined };
  const rest = list.filter((t) => t.id !== tab);
  const pins = rest.filter((t) => t.pinned);
  return {
    ...b,
    groups: put(b.groups, group, [
      ...pins,
      one,
      ...rest.filter((t) => !t.pinned),
    ]),
  };
}
/** To the other side, which opens for it. */
export function across(b: Browse, group: number, tab: string): Browse {
  const one = b.groups[group]!.find((t) => t.id === tab)!;
  if (isHome(one)) return b;
  if (b.groups.length < 2 && b.groups[0]!.length < 2)
    // Alone, it leaves a new tab behind.
    return across(add(b, START, true), group, tab);
  const two: Browse =
    b.groups.length < 2
      ? { ...b, groups: [...b.groups, []], front: [...b.front, ""] }
      : b;
  const to = 1 - group;
  const moved = without(two, group, tab);
  return settle(
    show(
      {
        ...moved,
        groups: put(moved.groups, to, [
          ...moved.groups[to]!,
          { ...one, pinned: undefined },
        ]),
      },
      to,
      one.id,
    ),
  );
}
/** A page beside the one in front. */
export function beside(b: Browse, path: string): Browse {
  const open = b.groups.flatMap((list, group) =>
    list
      .filter((t) => keyOf(pathOf(t)) === keyOf(path))
      .map((t) => [group, t.id] as const),
  )[0];
  if (open && b.groups.length > 1) return show(b, open[0], open[1]);
  if (open) return across(b, open[0], open[1]);
  if (b.groups.length > 1) return visit({ ...b, focus: 1 }, path);
  // It opens behind the one in front, which stays where it is.
  const next = add(b, path, true);
  const had = new Set(b.groups[0]!.map((t) => t.id));
  return across(next, 0, next.groups[0]!.find((t) => !had.has(t.id))!.id);
}
export const arrange = (b: Browse, group: number, ids: string[]): Browse => {
  const list = b.groups[group]!;
  const next = ids.flatMap((one) => list.find((t) => t.id === one) ?? []);
  return {
    ...b,
    groups: put(b.groups, group, [
      ...next.filter((t) => t.pinned),
      ...next.filter((t) => !t.pinned),
    ]),
  };
};
/** The next tab of the group, around its ends. */
export function turn(b: Browse, by: 1 | -1): Browse {
  const list = b.groups[b.focus]!;
  const at = list.findIndex((t) => t.id === b.front[b.focus]);
  return show(b, b.focus, list[(at + by + list.length) % list.length]!.id);
}

const isTab = (tab: Tab) =>
  typeof tab?.id === "string" &&
  Array.isArray(tab.paths) &&
  tab.paths.every((path) => typeof path === "string") &&
  Number.isInteger(tab.at) &&
  tab.paths[tab.at] !== undefined;

export const isBrowse = (value: unknown): value is Browse => {
  const b = value as Browse | null;
  return (
    Array.isArray(b?.groups) &&
    b.groups.length > 0 &&
    b.groups.length < 3 &&
    Array.isArray(b.front) &&
    b.front.length === b.groups.length &&
    b.groups.every(
      (list, i) =>
        Array.isArray(list) &&
        list.length > 0 &&
        list.every(isTab) &&
        list.some((t) => t.id === b.front[i]),
    ) &&
    Number.isInteger(b.focus) &&
    !!b.groups[b.focus] &&
    Array.isArray(b.closed) &&
    b.closed.every(isTab)
  );
};
