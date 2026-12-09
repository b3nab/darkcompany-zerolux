import {
  Fragment,
  createContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { matchPath, useHref, useLocation, useNavigate } from "react-router";
import { cn } from "cn";
import { Columns2Icon, PlusIcon, XIcon } from "lucide-react";
import {
  address,
  closed,
  closedOthers,
  focused,
  kept,
  moved,
  noTabs,
  only,
  opened,
  pageOf,
} from "./tabs";
import type { Tab, Tabs } from "./tabs";
import { claimWindow } from "./window-tabs";
import type { WindowState } from "./window-tabs";
import { Written } from "./written";
import { WithMenu } from "./native-menus";
import { Button } from "@/components/ui/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";

/**
 * The addresses that are a section's list alone, with no page of its own: going to one holds
 * that list in the first column and leaves the tabs as they are.
 */
export const LISTS: Record<string, string> = {
  "/console": "console",
  "/agents": "agents",
  "/chats": "chat",
};

export const SETTINGS = "/settings";
/** The organization: the workspace's people and their agents. */
export const ORG = "/org";

// Where the settings' pages were before they were one.
const MOVED: Record<string, string> = {
  "/profile": `${SETTINGS}/profile`,
  "/admin": `${SETTINGS}/general`,
  "/marketplaces": `${SETTINGS}/marketplaces`,
};

// Where people and agents were, in two places, before the organization was the one place.
const TEAM = "/team";

/** Where an address of the team's pages leads now; none for any other address. */
export const teamAt = (path: string): string | undefined => {
  const page = pageOf(path);
  if (page === TEAM) return ORG;
  if (page === `${TEAM}/hire`) return `${ORG}/hire`;
  return page.startsWith(`${TEAM}/`)
    ? `${ORG}?actor=${encodeURIComponent(page.slice(TEAM.length + 1))}`
    : undefined;
};

/**
 * The settings' address an address is, or leads to: they take the window in place of its tabs,
 * which stay as they are, and are no tab themselves.
 */
export const settingsAt = (pathname: string): string | undefined =>
  pathname === SETTINGS || pathname.startsWith(`${SETTINGS}/`)
    ? pathname
    : MOVED[pageOf(pathname)];

/** The section of a page an extension brings, whose list is its Split's. */
export const pageSection = (extension: string, name: string) =>
  `x:${encodeURIComponent(extension)}/${encodeURIComponent(name)}`;

/** Whether a section is a page an extension brings. */
export const isPageSection = (section?: string) => !!section?.startsWith("x:");

/** Where an extension's page is, by its section. */
export const pagePath = (section: string) => `/x/${section.slice(2)}`;

/** Where an extension's page is, with what it opens on in its address. */
export const pageAddress = (
  extension: string,
  name: string,
  params: Record<string, string> = {},
) => {
  const search = new URLSearchParams(params).toString();
  return pagePath(pageSection(extension, name)) + (search ? `?${search}` : "");
};

/** The section of an extension's page an address is, if it is one. */
export const pageSectionAt = (pathname: string) => {
  const at = matchPath("/x/:extension/:name", pathname)?.params;
  return at && pageSection(at.extension!, at.name!);
};

/** The section an address is in, whose list a window opened there holds first. */
export const sectionOf = (pathname: string) =>
  pathname === "/"
    ? "tonight"
    : (pageSectionAt(pathname) ??
      (
        [
          ["/console", "console"],
          ["/agents", "agents"],
          ["/chats", "chat"],
          ["/meetings", "meetings"],
          [TEAM, "org"],
          [ORG, "org"],
        ] as const
      ).find(([at]) => pathname === at || pathname.startsWith(`${at}/`))?.[1]);

// One claim for each workspace of a page, however often its window asks.
const claims = new Map<string, ReturnType<typeof claimWindow>>();

/**
 * The window's tabs and the list it holds, following its address: a page gone to opens in its
 * tab, and the tab in front of the focused group is the address. `peek` is the section whose
 * list shows while the pointer is on its icon.
 */
export function useShell(workspace: string, wide: boolean) {
  const location = useLocation();
  const navigate = useNavigate();
  // What a link's address has before the window's own, as the workspace's page.
  const base = useHref("/").replace(/\/$/, "");
  const path = location.pathname + location.search;
  // What the window showed before is taken up once found: until then, the page it opens at,
  // with its section's list.
  const [state, setState] = useState<WindowState | undefined>(() => ({
    tabs: noTabs,
    pinned: sectionOf(location.pathname) ?? "tonight",
  }));
  const [peek, setPeek] = useState<string>();
  // The workspace whose window has looked for what it kept, found or not.
  const [read, setRead] = useState<string>();
  const keep = useRef<(state: WindowState) => void>(undefined);
  // The settings take the window in place of its tabs; an address that leads elsewhere is
  // on its way there, and no tab's either.
  const apart =
    settingsAt(location.pathname) !== undefined ||
    teamAt(location.pathname) !== undefined;
  const at = useRef<string>(undefined);
  at.current = apart ? undefined : path;
  const shown = useRef(state);
  shown.current = state;
  useEffect(() => {
    let live = true;
    if (!claims.has(workspace))
      claims.set(workspace, claimWindow(workspace, at.current));
    void claims.get(workspace)!.then((claimed) => {
      if (!live) return;
      keep.current = claimed.keep;
      const kept = claimed.read();
      if (kept)
        setState({
          // A tab kept at an address that is no tab's any more is gone.
          tabs: only(
            kept.tabs,
            (path) =>
              settingsAt(pageOf(path)) === undefined &&
              teamAt(path) === undefined,
          ),
          // An extension's page opened holds its own list, kept or not; the team's list
          // is the organization's.
          pinned:
            pageSectionAt(pageOf(at.current ?? "")) ??
            (kept.pinned === "team" ? "org" : kept.pinned),
        });
      // A window with nothing kept yet keeps what it shows, changed since or not.
      else if (shown.current) claimed.keep(shown.current);
      setRead(workspace);
    });
    return () => {
      live = false;
    };
  }, [workspace]);

  const list = LISTS[pageOf(location.pathname)];
  // The address being left for another, as when its tab closes: its page is not opened again
  // while the window is still on its way.
  const leaving = useRef<string>(undefined);
  useEffect(() => {
    leaving.current = undefined;
  }, [path]);
  const tabs = useMemo(() => {
    if (!state) return undefined;
    if (apart || leaving.current === path) return state.tabs;
    // A list's address opens no tab; in a window with none yet, the home is the page beside it.
    const next = !list
      ? opened(state.tabs, path)
      : state.tabs.groups.some((group) => group.length)
        ? state.tabs
        : opened(state.tabs, "/");
    return JSON.stringify(next) === JSON.stringify(state.tabs)
      ? state.tabs
      : next;
  }, [state, path, list, apart]);
  useEffect(() => {
    if (!state || !tabs) return;
    const pinned = list ?? state.pinned;
    if (tabs !== state.tabs || pinned !== state.pinned)
      setState({ tabs, pinned });
  }, [state, tabs, list]);
  // Once the tabs follow the address: an extension's page gone to, by its tab, its address or
  // a menu, holds its list, as its icon does; held elsewhere since, the list stays there.
  const page = apart ? undefined : pageSectionAt(pageOf(location.pathname));
  useEffect(() => {
    if (page) setState((was) => was && { ...was, pinned: page });
  }, [page]);
  useEffect(() => {
    if (state) keep.current?.(state);
  }, [state]);
  // On a wide window a list's address is no place to stay: once its list is held, and what
  // the address asked besides is heard, the address is again the tab's in front. Not before
  // the window has looked for what it kept: found after, it would come to an address that
  // asks for no list, and the list asked for would be lost to the one kept.
  useEffect(() => {
    if (
      read !== workspace ||
      !wide ||
      !state ||
      !list ||
      location.search ||
      state.pinned !== list
    )
      return;
    const to = address(state.tabs);
    if (to) void navigate(to, { replace: true });
    // navigate changes with the address it leaves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, workspace, wide, state, list, location.search]);

  const go = (next: Tabs) => {
    const to = address(next) ?? "/";
    if (to !== path) leaving.current = path;
    setState((was) => was && { ...was, tabs: next });
    if (to !== path) void navigate(to);
  };
  return {
    tabs,
    // A list's address holds its list at once.
    pinned: list ?? state?.pinned ?? "tonight",
    peek,
    setPeek,
    /** A section's list held in the first column. */
    pin: (section: string) => {
      setPeek(undefined);
      setState((was) => was && { ...was, pinned: section });
    },
    show: (group: number, at?: number) => tabs && go(focused(tabs, group, at)),
    close: (group: number, at: number) => tabs && go(closed(tabs, group, at)),
    closeOthers: (group: number, at: number) =>
      tabs && go(closedOthers(tabs, group, at)),
    move: (group: number, at: number) => tabs && go(moved(tabs, group, at)),
    keep: (group: number, at: number) =>
      tabs && setState((was) => was && { ...was, tabs: kept(tabs, group, at) }),
    /**
     * The tab of a link's page, kept: its row was opened with a double click. A page not open
     * yet, as while the window is still on its way there, opens kept.
     */
    keepLink: (href: string) => {
      if (!href.startsWith(`${base}/`)) return;
      const to = href.slice(base.length).replace(/#.*$/, "");
      if (LISTS[pageOf(to)] || settingsAt(pageOf(to)) !== undefined) return;
      setState((was) => was && { ...was, tabs: opened(was.tabs, to, true) });
      if (to === path) return;
      leaving.current = path;
      void navigate(to, { replace: true });
    },
  };
}

export type Shell = ReturnType<typeof useShell>;

/** How a tab names its page: its title, and its mark, a session's state or the page's icon. */
export interface TabLabel {
  title: string;
  mark?: ReactNode;
}

function TabBar({
  shell,
  tabs,
  group,
  label,
  start,
}: {
  shell: Shell;
  tabs: Tabs;
  group: number;
  label: (path: string) => TabLabel;
  /** Starts a session: the bar's own action. */
  start?: () => void;
}) {
  const list = tabs.groups[group]!;
  const front = tabs.active[group] ?? 0;
  const split = tabs.groups.length > 1;
  const frontRef = useRef<HTMLDivElement>(null);
  // The tab in front is in view, however many are open.
  useEffect(() => {
    frontRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [front, list.length]);
  return (
    <div className="flex h-9 shrink-0 items-stretch border-b bg-sidebar">
      <div
        role="tablist"
        aria-label={split ? (group ? "Right tabs" : "Left tabs") : "Tabs"}
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none]"
      >
        {list.map((tab, at) => {
          const { title, mark } = label(tab.path);
          const selected = at === front;
          return (
            <WithMenu
              key={pageOf(tab.path)}
              entries={[
                ...(tab.kept
                  ? []
                  : [
                      {
                        title: "Keep",
                        icon: "pin",
                        onPress: () => shell.keep(group, at),
                      },
                    ]),
                {
                  title: split
                    ? group
                      ? "Move to the left"
                      : "Move to the right"
                    : "Split right",
                  icon: "columns-2",
                  onPress: () => shell.move(group, at),
                },
                { divider: true },
                {
                  title: "Close",
                  icon: "x",
                  onPress: () => shell.close(group, at),
                },
                ...(list.length > 1
                  ? [
                      {
                        title: "Close others",
                        icon: "x",
                        onPress: () => shell.closeOthers(group, at),
                      },
                    ]
                  : []),
              ]}
              render={
                <div
                  ref={selected ? frontRef : undefined}
                  data-selected={selected || undefined}
                  data-focused={(selected && tabs.focus === group) || undefined}
                  className="group/tab relative flex max-w-52 min-w-24 shrink-0 items-center border-r text-[13px] text-muted-foreground data-selected:bg-background data-selected:text-foreground data-focused:before:absolute data-focused:before:inset-x-0 data-focused:before:top-0 data-focused:before:h-0.5 data-focused:before:bg-foreground"
                  // The middle button closes it, as in a browser.
                  onAuxClick={(event) => {
                    if (event.button !== 1) return;
                    event.preventDefault();
                    shell.close(group, at);
                  }}
                />
              }
            >
              <button
                type="button"
                role="tab"
                aria-selected={selected}
                title={title}
                onClick={() => shell.show(group, at)}
                onDoubleClick={() => shell.keep(group, at)}
                className="flex h-full min-w-0 flex-1 items-center gap-2 pr-1 pl-3 outline-none focus-visible:bg-accent"
              >
                {mark}
                <span className={cn("truncate", !tab.kept && "italic")}>
                  {title}
                </span>
              </button>
              <button
                type="button"
                aria-label={`Close ${title}`}
                onClick={() => shell.close(group, at)}
                className="mr-1.5 grid size-5 shrink-0 place-items-center rounded-sm text-faint opacity-0 outline-none group-hover/tab:opacity-100 group-data-selected/tab:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"
              >
                <XIcon className="size-3" />
              </button>
            </WithMenu>
          );
        })}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 px-1.5">
        {start && group === 0 && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="New session"
            title="New session"
            onClick={start}
          >
            <PlusIcon />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={
            split ? (group ? "Move to the left" : "Move to the right") : "Split"
          }
          title={
            split ? (group ? "Move to the left" : "Move to the right") : "Split"
          }
          aria-pressed={split}
          disabled={!list[front] || (!split && list.length < 2)}
          onClick={() => shell.move(group, front)}
        >
          <Columns2Icon />
        </Button>
      </div>
    </div>
  );
}

/**
 * Told when a page drawn elsewhere and shown in a tab is touched, which the tab's own panel
 * does not hear: its group takes the focus.
 */
export const Touched = createContext<() => void>(() => {});

/**
 * The window's pages in their tabs: one group, or two side by side, each showing its tab in
 * front. Touching a group's page gives it the focus, and the window's address.
 */
export function TabGroups({
  shell,
  tabs,
  label,
  page,
  start,
}: {
  shell: Shell;
  tabs: Tabs;
  label: (path: string) => TabLabel;
  /** A tab's page, drawn for its own address. */
  page: (tab: Tab, group: number) => ReactNode;
  start?: () => void;
}) {
  return (
    <ResizablePanelGroup id="tabs" className="min-h-0 flex-1">
      {tabs.groups.map((list, group) => {
        const front = list[tabs.active[group] ?? 0];
        // A page written in is no longer passing by: its tab is kept.
        const written = () => {
          if (front && !front.kept) shell.keep(group, tabs.active[group] ?? 0);
        };
        const touched = () => {
          if (tabs.focus !== group) shell.show(group);
        };
        return (
          <Fragment key={group}>
            {group > 0 && <ResizableHandle />}
            <ResizablePanel
              id={`tabs-${group}`}
              minSize={320}
              className="flex min-h-0 min-w-0 flex-col"
            >
              <TabBar
                shell={shell}
                tabs={tabs}
                group={group}
                label={label}
                start={start}
              />
              <div
                role="tabpanel"
                className="flex min-h-0 flex-1 flex-col"
                onPointerDownCapture={touched}
                // Heard after the field itself, with its change: drawn again before the field
                // has heard, the page would take away what was written.
                onInput={written}
                onPaste={written}
                onDrop={written}
              >
                <Touched.Provider value={touched}>
                  <Written.Provider value={written}>
                    {front && page(front, group)}
                  </Written.Provider>
                </Touched.Provider>
              </div>
            </ResizablePanel>
          </Fragment>
        );
      })}
    </ResizablePanelGroup>
  );
}
