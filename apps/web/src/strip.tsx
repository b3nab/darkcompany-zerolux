import {
  Activity,
  Fragment,
  memo,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { ArrowLeftIcon, ArrowRightIcon, PlusIcon, XIcon } from "lucide-react";
import { Reorder } from "motion/react";
import { cn } from "cn";
import {
  across,
  add,
  addressOf,
  arrange,
  beside,
  close,
  closeOthers,
  home,
  isHome,
  over,
  START,
  frontOf,
  inRoom,
  isBrowse,
  pathOf,
  pin,
  reopen,
  show,
  startWith,
  step,
  turn,
  visit,
} from "./browse";
import type { Browse, Tab } from "./browse";
import { Attach } from "./attach";
import { appKeys, keyLabel, tabNumbers } from "./app-menu";
import { desktopConnection, windowDragProps } from "./desktop";
import { WithMenu } from "./native-menus";
import { useReducedMotion } from "./motion";
import { movedAt, settingsAt } from "./routes";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Button } from "@/components/ui/button";
import { WindowControls } from "@/components/window-controls";
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@/components/ui/preview-card";

// A browser restores its own page session. Desktop windows have a place even across
// restarts, including when two of them reopen on exactly the same page.
function windowTabs(workspace: string) {
  const shared = `zerolux-browse:${workspace}`;
  const place = desktopConnection()?.windowId;
  const key = place ? `${shared}:${place}` : shared;
  const storage = () => (place ? localStorage : sessionStorage);
  let previous: string | null = null;
  let kept: Browse | undefined;
  try {
    const own = storage().getItem(key);
    // The first window back takes the tabs from before windows kept them separately.
    if (own === null) previous = localStorage.getItem(shared);
    const value = JSON.parse(own ?? previous ?? "null");
    if (isBrowse(value)) kept = value;
  } catch {
    // Unreadable state does not prevent keeping the next change.
  }
  return {
    kept,
    keep(browse: Browse) {
      try {
        storage().setItem(key, JSON.stringify(browse));
        if (previous !== null && localStorage.getItem(shared) === previous)
          localStorage.removeItem(shared);
        previous = null;
      } catch {
        // Leave the previous copy intact if the browser refuses the write.
      }
    },
  };
}

/** The window's tabs, which follow its address, and it them; kept for the next time. */
export function useBrowse(workspace: string) {
  const { pathname, search } = useLocation();
  const popped = useNavigationType() === "POP";
  const navigate = useNavigate();
  const path = pathname + search;
  // On its way to where it is now: no page of a tab's.
  const passing =
    movedAt(pathname) !== undefined ||
    (settingsAt(pathname) ?? pathname) !== pathname;
  const [saved] = useState(() => windowTabs(workspace));
  const [state, setState] = useState<Browse>(() => {
    const before = saved.kept && home(saved.kept);
    if (passing) return before ?? home(startWith("/"));
    return before ? visit(before, path, true) : home(startWith(path));
  });
  const leaving = useRef<string>(undefined);
  const browse = useMemo(() => {
    if (passing || leaving.current === path) return state;
    const tab = frontOf(state)!;
    return popped && tab.at > 0 && tab.paths[tab.at - 1] === path
      ? step(state, -1)
      : visit(state, path);
    // Only where the window goes moves its tabs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, path, passing]);
  useLayoutEffect(() => {
    leaving.current = undefined;
    if (state !== browse) setState(browse);
    saved.keep(browse);
  }, [browse, saved]);
  const now = useRef(browse);
  now.current = browse;
  const go = useCallback(
    (change: (b: Browse) => Browse) => {
      const next = home(change(now.current));
      const to = addressOf(next);
      const from = addressOf(now.current);
      now.current = next;
      if (to !== from) leaving.current = from;
      setState(next);
      if (to !== from) void navigate(to);
    },
    [navigate],
  );
  return useMemo(() => ({ browse, go }), [browse, go]);
}
type Tabs = ReturnType<typeof useBrowse>;

/** Whether a page is in a tab, which names it: its head need not. */
const InTab = createContext(false);
export const useInTab = () => useContext(InTab);
/** Whether its tab is the one in use: in front, on the side last touched. */
const InUse = createContext(true);
export const useInUse = () => useContext(InUse);
/** In a tab, puts another page in the place of its own, which is over; none outside one. */
const Over = createContext<((path: string) => void) | undefined>(undefined);
export const useOver = () => useContext(Over);

/** How a tab names its page. */
export interface TabLabel {
  title: string;
  mark: ReactNode;
  /** What it is up to, at the tab's end. */
  state?: ReactNode;
  /** What it says now, while the pointer rests on it. */
  peek?: ReactNode;
}

/** The menu and the browser's keys act on the same group, the one in focus. */
export function tabCommand(id: string): ((b: Browse) => Browse) | undefined {
  switch (id) {
    case "new-tab":
      return (b) => add(b, START);
    case "close-tab":
      return (b) => close(b, b.focus, b.front[b.focus]!);
    case "reopen-tab":
      return reopen;
    case "back":
      return (b) => step(b, -1);
    case "forward":
      return (b) => step(b, 1);
    case "next-tab":
      return (b) => turn(b, 1);
    case "previous-tab":
      return (b) => turn(b, -1);
  }
  const place = /^tab-([1-9])$/.exec(id)?.[1];
  if (!place) return;
  return (b) => {
    const list = b.groups[b.focus]!;
    const tab = place === "9" ? list.at(-1) : list[Number(place) - 1];
    return tab ? show(b, b.focus, tab.id) : b;
  };
}

/** A link pressed with ⌘, or with the middle button, opens in a tab behind the one in front. */
export function useLinksInTabs({ go }: Tabs, base: string) {
  return useCallback(
    (event: React.MouseEvent) => {
      if (
        event.button !== 1 &&
        !(event.button === 0 && (event.metaKey || event.ctrlKey))
      )
        return;
      const href = (event.target as Element)
        .closest("a[href]:not([download]):not([target])")
        ?.getAttribute("href");
      if (!href?.startsWith(`${base}/`) || href.startsWith("//")) return;
      event.preventDefault();
      event.stopPropagation();
      go((b) => add(b, href.slice(base.length) || "/", !event.shiftKey));
    },
    [go, base],
  );
}

const Strip = memo(function Strip({
  tabs: { browse, go },
  group,
  label,
  aim,
}: {
  tabs: Tabs;
  group: number;
  label: (path: string) => TabLabel;
  /** Told while a tab is held over the page: letting it go there puts it beside. */
  aim: (over: boolean) => void;
}) {
  const list = browse.groups[group]!;
  const front = browse.front[group]!;
  const tab = frontOf(browse, group)!;
  const still = useReducedMotion();
  const at = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  function tabKey(event: React.KeyboardEvent, i: number) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const { key } = event;
    if (key === "Delete") {
      event.preventDefault();
      go((b) => close(b, group, list[i]!.id));
      return;
    }
    const by = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    if (!by && key !== "Home" && key !== "End") return;
    event.preventDefault();
    if (event.shiftKey && by) {
      if (!list[i + by]) return;
      const ids = list.map((t) => t.id);
      ids.splice(i, 1);
      ids.splice(i + by, 0, list[i]!.id);
      go((b) => arrange(b, group, ids));
      return;
    }
    const next =
      key === "Home"
        ? 0
        : key === "End"
          ? list.length - 1
          : (i + by + list.length) % list.length;
    const id = list[next]!.id;
    go((b) => show(b, group, id));
    document.getElementById(`tab-${id}`)?.focus();
  }
  useEffect(() => {
    at.current
      ?.querySelector("[data-selected]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [front, list.length]);
  return (
    <div
      {...windowDragProps()}
      className="no-scrollbar relative flex h-11 min-w-0 flex-1 items-end gap-1 overflow-x-auto pl-1.5"
    >
      <span className="flex h-full items-center">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back"
          title="Back"
          disabled={tab.at === 0}
          onClick={() => go((b) => step(show(b, group, front), -1))}
          className="disabled:opacity-30"
        >
          <ArrowLeftIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Forward"
          title="Forward"
          disabled={tab.at === tab.paths.length - 1}
          onClick={() => go((b) => step(show(b, group, front), 1))}
          className="disabled:opacity-30"
        >
          <ArrowRightIcon />
        </Button>
      </span>
      <Reorder.Group
        ref={at}
        as="div"
        axis="x"
        role="tablist"
        aria-label={
          browse.groups.length > 1
            ? group
              ? "Right tabs"
              : "Left tabs"
            : "Tabs"
        }
        values={list.map((one) => one.id)}
        onReorder={(ids: string[]) => go((b) => arrange(b, group, ids))}
        className="no-scrollbar flex min-w-16 items-end overflow-x-auto pl-1"
      >
        {list.map((one, i) => {
          const { title, mark, state, peek } = label(pathOf(one));
          const selected = one.id === front;
          const digit = i < 8 ? i + 1 : i === list.length - 1 ? 9 : undefined;
          const shut = () => go((b) => close(b, group, one.id));
          const first = isHome(one);
          return (
            <Reorder.Item
              key={one.id}
              as="div"
              value={one.id}
              tabIndex={-1}
              data-tab={title}
              data-selected={selected || undefined}
              initial={still ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: still ? 0 : 0.2,
                ease: [0.2, 0.8, 0.2, 1],
              }}
              dragListener={!first}
              dragMomentum={false}
              whileDrag={{ zIndex: 2 }}
              onDrag={(_, { point }) => {
                const over = point.y > 110;
                if (over !== held.current) aim((held.current = over));
              }}
              onDragEnd={() => {
                aim(false);
                if (held.current) go((b) => across(b, group, one.id));
                held.current = false;
              }}
              onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                shut();
              }}
              className={cn(
                "group/tab relative flex h-9 items-stretch rounded-t-lg text-[13px]",
                one.pinned ? "w-10 shrink-0" : "w-50 min-w-26 shrink",
                selected
                  ? "z-1 bg-background text-foreground shadow-[inset_1px_0_0_var(--color-border),inset_-1px_0_0_var(--color-border),inset_0_1px_0_var(--color-border)]"
                  : "text-muted-foreground after:absolute after:top-2.5 after:right-0 after:h-4 after:w-px after:bg-border last:after:hidden hover:text-foreground has-[+[data-selected]]:after:hidden",
              )}
            >
              <PreviewCard>
                <WithMenu
                  entries={[
                    // The home stays where it is.
                    ...(first
                      ? []
                      : [
                          {
                            title: one.pinned ? "Unpin" : "Pin",
                            icon: one.pinned ? "pin-off" : "pin",
                            onPress: () =>
                              go((b) => pin(b, group, one.id, !one.pinned)),
                          },
                          {
                            title:
                              browse.groups.length > 1
                                ? group
                                  ? "Move to the left"
                                  : "Move to the right"
                                : "Put beside",
                            icon: "columns-2",
                            onPress: () => go((b) => across(b, group, one.id)),
                          },
                          { divider: true } as const,
                          { title: "Close", icon: "x", onPress: shut },
                        ]),
                    ...(list.length > 1
                      ? [
                          {
                            title: "Close the others",
                            onPress: () =>
                              go((b) => closeOthers(b, group, one.id)),
                          },
                        ]
                      : []),
                    ...(browse.closed.length
                      ? [
                          {
                            title: "Open the last one closed",
                            icon: "undo-2",
                            onPress: () => go(reopen),
                          },
                        ]
                      : []),
                  ]}
                  render={
                    <PreviewCardTrigger
                      delay={selected || !peek ? 100_000 : 500}
                      closeDelay={60}
                      render={
                        <button
                          type="button"
                          role="tab"
                          id={`tab-${one.id}`}
                          tabIndex={selected ? 0 : -1}
                          aria-controls={
                            selected ? `page-${one.id}` : undefined
                          }
                          aria-keyshortcuts="Delete Shift+ArrowLeft Shift+ArrowRight"
                          aria-selected={selected}
                          aria-label={one.pinned ? `${title}, pinned` : title}
                          onKeyDown={(event) => tabKey(event, i)}
                          title={
                            digit && tabNumbers()
                              ? `${title}  ${keyLabel(appKeys(String(digit)))}`
                              : title
                          }
                          onClick={() => go((b) => show(b, group, one.id))}
                          className={cn(
                            "flex min-w-0 flex-1 items-center gap-2 rounded-t-lg outline-offset-[-2px]",
                            one.pinned ? "justify-center" : "pr-8 pl-3",
                          )}
                        />
                      }
                    />
                  }
                >
                  <span className="relative flex shrink-0 [&_svg]:size-4">
                    {mark}
                    {one.pinned && state && (
                      <span className="absolute -right-2 -bottom-1.5 scale-75 rounded-full bg-sidebar">
                        {state}
                      </span>
                    )}
                  </span>
                  {!one.pinned && (
                    <span className="min-w-0 truncate">{title}</span>
                  )}
                </WithMenu>
                {peek && (
                  <PreviewCardContent
                    side="bottom"
                    align="start"
                    sideOffset={6}
                    className="w-84 p-0"
                  >
                    {peek}
                  </PreviewCardContent>
                )}
              </PreviewCard>
              {!one.pinned && (
                <span className="absolute inset-y-0 right-1.5 grid w-6 place-items-center">
                  <span className="col-start-1 row-start-1 flex group-hover/tab:invisible group-has-[[data-shut]:focus-visible]/tab:invisible">
                    {state}
                  </span>
                  <button
                    type="button"
                    data-shut
                    tabIndex={selected ? 0 : -1}
                    aria-label={`Close ${title}`}
                    title={
                      selected ? `Close  ${keyLabel(appKeys("W"))}` : "Close"
                    }
                    onClick={shut}
                    className={cn(
                      "col-start-1 row-start-1 grid size-5.5 place-items-center rounded-sm text-faint opacity-0 group-hover/tab:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100",
                      selected && !state && "opacity-100",
                    )}
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </span>
              )}
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
      <span className="flex h-9 shrink-0 items-center">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="New tab"
          title={`New tab  ${keyLabel(appKeys("T"))}`}
          onClick={() => go((b) => add(show(b, group, front), START))}
        >
          <PlusIcon />
        </Button>
      </span>
    </div>
  );
});

function TabOver({
  tab,
  go,
  children,
}: {
  tab: string;
  go: Tabs["go"];
  children: ReactNode;
}) {
  const end = useCallback(
    (path: string) => go((b) => over(b, tab, path)),
    [go, tab],
  );
  return <Over.Provider value={end}>{children}</Over.Provider>;
}

/** The latest tabs shown stay as they were left; the older ones are drawn again. */
const ALIVE = 6;

/** The window's tabs and their pages: one group, or two side by side. */
export function TabPanes({
  tabs,
  label,
  page,
  lead,
}: {
  tabs: Tabs;
  label: (path: string) => TabLabel;
  page: (path: string, group: number) => ReactNode;
  /** Before the first group's tabs: the list's button, while it is closed. */
  lead?: ReactNode;
}) {
  const { browse, go } = tabs;
  const [aimed, aim] = useState(false);
  const previous = useRef(browse);
  const focused = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = browse;
    if (before === browse) return;
    const open = new Set(browse.groups.flat().map((tab) => tab.id));
    for (const [id, el] of focused.current)
      if (!open.has(id) || !el.isConnected) focused.current.delete(id);
    // Closing a tab behind the page being edited must leave the caret alone.
    const closedFront = !open.has(before.front[before.focus]!);
    const lostFocus =
      document.activeElement === document.body &&
      before.groups.flat().some((tab) => !open.has(tab.id));
    if (!closedFront && !lostFocus) return;
    const id = browse.front[browse.focus]!;
    const target = focused.current.get(id);
    if (target && !target.closest("[hidden],[inert]")) {
      target.focus({ preventScroll: true });
      if (document.activeElement === target) return;
    }
    document.getElementById(`tab-${id}`)?.focus();
  }, [browse]);
  const recent = useRef<string[]>([]);
  recent.current = [
    ...browse.front,
    ...recent.current.filter((one) => !browse.front.includes(one)),
  ].slice(0, ALIVE);
  const alive = (tab: Tab) => recent.current.includes(tab.id) || inRoom(tab);
  // Each page's own place, the same on either side.
  const nodes = useRef(new Map<string, HTMLElement>());
  const nodeOf = (id: string) => {
    let node = nodes.current.get(id);
    if (!node) {
      node = document.createElement("div");
      node.className = "contents";
      nodes.current.set(id, node);
    }
    return node;
  };
  useEffect(() => {
    const open = new Set(browse.groups.flat().map((tab) => tab.id));
    for (const id of nodes.current.keys())
      if (!open.has(id)) nodes.current.delete(id);
  }, [browse]);
  const touched = (group: number) =>
    browse.focus !== group && go((b) => show(b, group, b.front[group]!));
  // As plain markup there is no document to hold a page: it is drawn where it goes.
  const held = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const drawn = (tab: Tab, group: number) => {
    const front = tab.id === browse.front[group];
    return (
      // One in a room goes on behind the others, as a call does.
      <Activity mode={front || inRoom(tab) ? "visible" : "hidden"}>
        <InTab.Provider value>
          <InUse.Provider value={front && group === browse.focus}>
            <TabOver tab={tab.id} go={go}>
              <div
                role="tabpanel"
                id={`page-${tab.id}`}
                aria-labelledby={`tab-${tab.id}`}
                onFocusCapture={(event) => {
                  if (!event.currentTarget.contains(event.target)) return;
                  focused.current.set(tab.id, event.target);
                  if (front) touched(group);
                }}
                onPointerDownCapture={(event) =>
                  event.button === 0 &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  front &&
                  touched(group)
                }
                inert={!front}
                className={cn(
                  "flex min-h-0 flex-1 flex-col",
                  !front && "hidden",
                )}
              >
                {page(pathOf(tab), group)}
              </div>
            </TabOver>
          </InUse.Provider>
        </InTab.Provider>
      </Activity>
    );
  };
  return (
    <>
      <ResizablePanelGroup id="tabs" className="min-h-0 flex-1">
        {browse.groups.map((list, group) => (
          <Fragment key={group}>
            {group > 0 && <ResizableHandle aria-label="Pane widths" />}
            <ResizablePanel
              id={`tabs-${group}`}
              minSize={340}
              className="relative flex min-h-0 min-w-0 flex-col"
              onFocusCapture={(event) => {
                if (event.currentTarget.contains(event.target)) touched(group);
              }}
              onPointerDownCapture={(event) =>
                event.button === 0 &&
                !event.ctrlKey &&
                !event.metaKey &&
                touched(group)
              }
            >
              <div className="flex shrink-0 items-center bg-sidebar shadow-[inset_0_-1px_0_var(--color-border)]">
                {group === 0 && lead}
                <Strip tabs={tabs} group={group} label={label} aim={aim} />
                {group === browse.groups.length - 1 && <WindowControls />}
              </div>
              {list
                .filter(alive)
                .map((tab) =>
                  held ? (
                    <Attach key={tab.id} node={nodeOf(tab.id)} />
                  ) : (
                    <Fragment key={tab.id}>{drawn(tab, group)}</Fragment>
                  ),
                )}
              {aimed && browse.groups.length === 1 && (
                <span className="absolute top-12 right-2 bottom-2 z-40 w-1/2 rounded-lg border-2 border-dashed border-foreground/30 bg-foreground/5" />
              )}
            </ResizablePanel>
          </Fragment>
        ))}
      </ResizablePanelGroup>
      {/* Drawn here, and put in its side: taken to the other it goes on as it was, a call too. */}
      {held &&
        browse.groups.flatMap((list, group) =>
          list
            .filter(alive)
            .map((tab) =>
              createPortal(drawn(tab, group), nodeOf(tab.id), tab.id),
            ),
        )}
    </>
  );
}
export { beside };
