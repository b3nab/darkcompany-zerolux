import {
  Activity,
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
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
import type { Browse } from "./browse";
import { desktopConnection, windowDragProps } from "./desktop";
import { WithMenu } from "./native-menus";
import { settingsAt, teamAt } from "./shell";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Button } from "@/components/ui/button";
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@/components/ui/preview-card";

const key = (workspace: string) => `zerolux-browse:${workspace}`;
const kept = (workspace: string): Browse | undefined => {
  try {
    const value = JSON.parse(localStorage.getItem(key(workspace)) ?? "null");
    return isBrowse(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

/** The window's tabs, which follow its address, and it them; kept for the next time. */
export function useBrowse(workspace: string) {
  const { pathname, search } = useLocation();
  const popped = useNavigationType() === "POP";
  const navigate = useNavigate();
  const path = pathname + search;
  // On its way to where it is now: no page of a tab's.
  const passing =
    teamAt(pathname) !== undefined ||
    (settingsAt(pathname) ?? pathname) !== pathname;
  const [state, setState] = useState<Browse>(() => {
    const before = kept(workspace);
    if (passing) return before ?? startWith("/");
    return before ? visit(before, path) : startWith(path);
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
  useEffect(() => {
    leaving.current = undefined;
    setState((was) =>
      JSON.stringify(was) === JSON.stringify(browse) ? was : browse,
    );
    try {
      localStorage.setItem(key(workspace), JSON.stringify(browse));
    } catch {
      // Not kept: the window opens at its address next time.
    }
  }, [browse, workspace]);
  const now = useRef(browse);
  now.current = browse;
  const go = useCallback(
    (change: (b: Browse) => Browse) => {
      const next = change(now.current);
      const to = addressOf(next);
      const from = addressOf(now.current);
      now.current = next;
      if (to !== from) leaving.current = from;
      setState(next);
      if (to !== from) void navigate(to);
    },
    [navigate],
  );
  return { browse, go };
}
export type Tabs = ReturnType<typeof useBrowse>;

/** Where a page puts its actions: at the end of its tabs, while it is the one in front. */
const Slot = createContext<{ el: HTMLElement | null; front: boolean } | null>(
  null,
);
export const useInTab = () => useContext(Slot) !== null;
export function TabActions({ children }: { children: ReactNode }) {
  const slot = useContext(Slot);
  return slot?.el && slot.front ? createPortal(children, slot.el) : null;
}

/** How a tab names its page. */
export interface TabLabel {
  title: string;
  mark: ReactNode;
  /** What it is up to, at the tab's end. */
  state?: ReactNode;
  /** What it says now, while the pointer rests on it. */
  peek?: ReactNode;
}

/** The keys as this window takes them: a browser keeps ⌘T and ⌘W for its own tabs. */
export const tabKeys = () =>
  desktopConnection() || window.name.includes(":mac")
    ? { mod: "⌘", open: "⌘T", close: "⌘W", reopen: "⇧⌘T" }
    : { mod: "⌥", open: "⌥T", close: "⌥W", reopen: "⌥⇧T" };

export function useTabKeys({ go }: Tabs, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const keys = (e: KeyboardEvent) => {
      const desktop = !!desktopConnection();
      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        return go((b) => turn(b, e.shiftKey ? -1 : 1));
      }
      if (desktop ? !e.metaKey : !e.altKey || e.metaKey || e.ctrlKey) return;
      const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
      const run =
        e.code === "KeyT"
          ? e.shiftKey
            ? reopen
            : (b: Browse) => add(b, "/")
          : e.code === "KeyW"
            ? (b: Browse) => close(b, b.focus, b.front[b.focus]!)
            : e.code === "BracketLeft"
              ? (b: Browse) => step(b, -1)
              : e.code === "BracketRight"
                ? (b: Browse) => step(b, 1)
                : digit
                  ? (b: Browse) => {
                      const list = b.groups[b.focus]!;
                      const tab =
                        digit === "9" ? list.at(-1) : list[Number(digit) - 1];
                      return tab ? show(b, b.focus, tab.id) : b;
                    }
                  : undefined;
      if (!run) return;
      e.preventDefault();
      e.stopPropagation();
      go(run);
    };
    addEventListener("keydown", keys, true);
    return () => removeEventListener("keydown", keys, true);
  }, [go, enabled]);
}

/** A link pressed with ⌘, or with the middle button, opens in a tab behind the one in front. */
export function useLinksInTabs({ go }: Tabs, base: string) {
  return useCallback(
    (event: React.MouseEvent) => {
      if (!(event.metaKey || event.ctrlKey || event.button === 1)) return;
      const href = (event.target as Element)
        .closest("a[href]")
        ?.getAttribute("href");
      if (!href?.startsWith(`${base}/`)) return;
      event.preventDefault();
      event.stopPropagation();
      go((b) => add(b, href.slice(base.length) || "/", !event.shiftKey));
    },
    [go, base],
  );
}

function Strip({
  tabs: { browse, go },
  group,
  label,
  lead,
  slot,
  aim,
}: {
  tabs: Tabs;
  group: number;
  label: (path: string) => TabLabel;
  lead?: ReactNode;
  slot: (el: HTMLElement | null) => void;
  /** Told while a tab is held over the page: letting it go there puts it beside. */
  aim: (over: boolean) => void;
}) {
  const list = browse.groups[group]!;
  const front = browse.front[group]!;
  const tab = frontOf(browse, group)!;
  const at = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  const keys = tabKeys();
  useEffect(() => {
    at.current
      ?.querySelector("[data-selected]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [front, list.length]);
  return (
    <div
      {...windowDragProps()}
      className="relative flex h-11 shrink-0 items-end gap-1 bg-sidebar pl-1.5 shadow-[inset_0_-1px_0_var(--color-border)]"
    >
      {lead}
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
        className="flex min-w-0 items-end overflow-x-auto pl-1 [scrollbar-width:none]"
      >
        {list.map((one, i) => {
          const { title, mark, state, peek } = label(pathOf(one));
          const selected = one.id === front;
          const shut = () => go((b) => close(b, group, one.id));
          return (
            <Reorder.Item
              key={one.id}
              as="div"
              value={one.id}
              data-tab={title}
              data-selected={selected || undefined}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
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
                    { divider: true },
                    { title: "Close", icon: "x", onPress: shut },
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
                          aria-selected={selected}
                          aria-label={title}
                          title={
                            i < 9 ? `${title}  ${keys.mod}${i + 1}` : title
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
                    aria-label={`Close ${title}`}
                    title={selected ? `Close  ${keys.close}` : "Close"}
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
          title={`New tab  ${keys.open}`}
          onClick={() => go((b) => add(show(b, group, front), "/"))}
        >
          <PlusIcon />
        </Button>
      </span>
      <div
        ref={slot}
        className="ml-auto flex h-full shrink-0 items-center gap-1 pr-2.5 pl-2"
      />
    </div>
  );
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
  const [slots, setSlots] = useState<(HTMLElement | null)[]>([null, null]);
  const refs = useMemo(
    () =>
      [0, 1].map(
        (group) => (el: HTMLElement | null) =>
          setSlots((was) =>
            was[group] === el ? was : was.map((x, i) => (i === group ? el : x)),
          ),
      ),
    [],
  );
  const [aimed, aim] = useState(false);
  const recent = useRef<string[]>([]);
  recent.current = [
    ...browse.front,
    ...recent.current.filter((one) => !browse.front.includes(one)),
  ].slice(0, ALIVE);
  return (
    <ResizablePanelGroup
      id="tabs"
      className="pointer-events-none min-h-0 flex-1"
    >
      {browse.groups.map((list, group) => (
        <Fragment key={group}>
          {group > 0 && <ResizableHandle className="pointer-events-auto" />}
          <ResizablePanel
            id={`tabs-${group}`}
            minSize={340}
            className="relative flex min-h-0 min-w-0 flex-col"
            onPointerDownCapture={() =>
              browse.focus !== group &&
              go((b) => show(b, group, b.front[group]!))
            }
          >
            <div className="pointer-events-auto">
              <Strip
                tabs={tabs}
                group={group}
                label={label}
                lead={group === 0 && lead}
                slot={refs[group]!}
                aim={aim}
              />
            </div>
            {list
              .filter((tab) => recent.current.includes(tab.id) || inRoom(tab))
              .map((tab) => {
                const front = tab.id === browse.front[group];
                return (
                  // One in a room goes on behind the others, as a call does.
                  <Activity
                    key={tab.id}
                    mode={front || inRoom(tab) ? "visible" : "hidden"}
                  >
                    <Slot.Provider value={{ el: slots[group]!, front }}>
                      <div
                        role="tabpanel"
                        inert={!front}
                        className={cn(
                          "flex min-h-0 flex-1 flex-col",
                          !front && "hidden",
                        )}
                      >
                        {page(pathOf(tab), group)}
                      </div>
                    </Slot.Provider>
                  </Activity>
                );
              })}
            {aimed && browse.groups.length === 1 && (
              <span className="absolute top-12 right-2 bottom-2 z-40 w-1/2 rounded-lg border-2 border-dashed border-foreground/30 bg-foreground/5" />
            )}
          </ResizablePanel>
        </Fragment>
      ))}
    </ResizablePanelGroup>
  );
}
export { beside };
