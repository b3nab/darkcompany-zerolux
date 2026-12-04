/**
 * The window's tabs, as an editor keeps its files: each page opened stays in one, in one group
 * or in two side by side. A page opened by passing, one click on a row, gives its tab to the
 * next one opened the same way; kept, it stays until closed.
 */
export interface Tab {
  /** Where it is, with what its address says besides the page. */
  path: string;
  kept: boolean;
}

export interface Tabs {
  /** One group, or two side by side. */
  groups: Tab[][];
  /** Each group's tab in front. */
  active: number[];
  /** The group whose tab in front is the window's address. */
  focus: number;
}

export const noTabs: Tabs = { groups: [[]], active: [0], focus: 0 };

/** The page an address is of: two addresses of one page are one tab. */
export const pageOf = (path: string) =>
  path.replace(/[?#].*$/, "").replace(/(.)\/+$/, "$1");

const find = (tabs: Tabs, path: string) => {
  const page = pageOf(path);
  for (const [group, list] of tabs.groups.entries()) {
    const at = list.findIndex((tab) => pageOf(tab.path) === page);
    if (at >= 0) return { group, at };
  }
  return undefined;
};

/** The window's address: its focused group's tab in front; none with no tab open. */
export const address = (tabs: Tabs): string | undefined =>
  tabs.groups[tabs.focus]?.[tabs.active[tabs.focus] ?? 0]?.path;

/** The tab in front of each group. */
export const shown = (tabs: Tabs): (Tab | undefined)[] =>
  tabs.groups.map((group, at) => group[tabs.active[at] ?? 0]);

const set = <T>(list: T[], at: number, value: T) =>
  list.map((one, index) => (index === at ? value : one));

/**
 * The window goes to `path`. Its page's tab comes in front where it is, taking the address
 * as it is now; a page not open takes the place of the focused group's passing tab, or a new
 * one after its tabs. `keep` keeps it.
 */
export function opened(tabs: Tabs, path: string, keep = false): Tabs {
  const there = find(tabs, path);
  if (there) {
    const { group, at } = there;
    const was = tabs.groups[group]![at]!;
    return {
      groups: set(
        tabs.groups,
        group,
        set(tabs.groups[group]!, at, { path, kept: was.kept || keep }),
      ),
      active: set(tabs.active, group, at),
      focus: group,
    };
  }
  const group = tabs.focus;
  const list = tabs.groups[group] ?? [];
  const passing = list.findIndex((tab) => !tab.kept);
  const tab = { path, kept: keep };
  return {
    ...tabs,
    groups: set(
      tabs.groups,
      group,
      passing >= 0 ? set(list, passing, tab) : [...list, tab],
    ),
    active: set(tabs.active, group, passing >= 0 ? passing : list.length),
  };
}

/** A tab kept: the next page opened by passing leaves it. */
export function kept(tabs: Tabs, group: number, at: number): Tabs {
  const tab = tabs.groups[group]?.[at];
  if (!tab || tab.kept) return tabs;
  return {
    ...tabs,
    groups: set(
      tabs.groups,
      group,
      set(tabs.groups[group]!, at, { ...tab, kept: true }),
    ),
  };
}

/** A group's tab in front, and the group the window's address follows. */
export function focused(tabs: Tabs, group: number, at?: number): Tabs {
  if (!tabs.groups[group]) return tabs;
  return {
    ...tabs,
    active: at === undefined ? tabs.active : set(tabs.active, group, at),
    focus: group,
  };
}

// A group left empty beside another goes; the one that stays has the focus.
function settled(tabs: Tabs): Tabs {
  if (tabs.groups.length < 2) return tabs;
  const empty = tabs.groups.findIndex((group) => group.length === 0);
  if (empty < 0) return tabs;
  const stays = 1 - empty;
  return {
    groups: [tabs.groups[stays]!],
    active: [tabs.active[stays] ?? 0],
    focus: 0,
  };
}

// A group without one of its tabs: the one after it comes in front, or the one before the last.
function without(tabs: Tabs, group: number, at: number): Tabs {
  const list = tabs.groups[group]!;
  const left = list.filter((_, index) => index !== at);
  const front = tabs.active[group] ?? 0;
  return {
    ...tabs,
    groups: set(tabs.groups, group, left),
    active: set(
      tabs.active,
      group,
      Math.max(0, Math.min(front > at ? front - 1 : front, left.length - 1)),
    ),
  };
}

/** A tab closed. */
export function closed(tabs: Tabs, group: number, at: number): Tabs {
  return tabs.groups[group]?.[at] ? settled(without(tabs, group, at)) : tabs;
}

/** Every other tab of a group closed. */
export function closedOthers(tabs: Tabs, group: number, at: number): Tabs {
  const tab = tabs.groups[group]?.[at];
  if (!tab) return tabs;
  return {
    ...tabs,
    groups: set(tabs.groups, group, [tab]),
    active: set(tabs.active, group, 0),
    focus: group,
  };
}

/**
 * A tab moved to the other side, which opens for it: it is kept there, in front and focused.
 * The side it leaves empty goes, and the two are one group again.
 */
export function moved(tabs: Tabs, group: number, at: number): Tabs {
  const tab = tabs.groups[group]?.[at];
  if (!tab) return tabs;
  const two: Tabs =
    tabs.groups.length < 2
      ? { ...tabs, groups: [...tabs.groups, []], active: [...tabs.active, 0] }
      : tabs;
  const to = 1 - group;
  const left = without(two, group, at);
  const there = [...left.groups[to]!, { ...tab, kept: true }];
  return settled({
    groups: set(left.groups, to, there),
    active: set(left.active, to, there.length - 1),
    focus: to,
  });
}

/** The tabs without those whose address `stays` refuses, as ones kept from before it changed. */
export function only(tabs: Tabs, stays: (path: string) => boolean): Tabs {
  let next = tabs;
  for (let group = tabs.groups.length - 1; group >= 0; group--)
    for (let at = tabs.groups[group]!.length - 1; at >= 0; at--)
      if (!stays(tabs.groups[group]![at]!.path))
        next = without(next, group, at);
  return settled(next);
}

/** Whether a value read from storage is the window's tabs. */
export function isTabs(value: unknown): value is Tabs {
  const tabs = value as Tabs | null;
  return (
    !!tabs &&
    Array.isArray(tabs.groups) &&
    tabs.groups.length >= 1 &&
    tabs.groups.length <= 2 &&
    tabs.groups.every(
      (group) =>
        Array.isArray(group) &&
        group.every(
          (tab) =>
            typeof tab?.path === "string" && typeof tab.kept === "boolean",
        ),
    ) &&
    Array.isArray(tabs.active) &&
    tabs.active.length === tabs.groups.length &&
    tabs.active.every((at) => Number.isInteger(at) && at >= 0) &&
    (tabs.focus === 0 || tabs.focus === 1) &&
    tabs.focus < tabs.groups.length
  );
}
