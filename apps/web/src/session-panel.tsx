import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";
import { XIcon } from "lucide-react";
import type { SessionTab } from "@zerolux/chat";
import type { MenuEntry } from "@zerolux/ui";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { lucideIcon } from "./lucide-icon";

/** The keys that open and close a session's panel, as the desktop's menu writes them. */
export const PANEL_KEYS = "CmdOrCtrl+J";

/** What a tab counts, in its tone; nothing when it counts nothing. */
export function TabCount({ tab }: { tab: Pick<SessionTab, "count" | "tone"> }) {
  if (!tab.count) return null;
  return (
    <span
      className={cn(
        "font-mono text-[11px]",
        tab.tone === "agent" && "text-agent-foreground",
        tab.tone === "muted" && "text-muted-foreground",
        tab.tone === "attention" && "text-attention",
      )}
    >
      {tab.count}
    </span>
  );
}

/** The room "+N" takes at the end of the row, before it is drawn and can be measured. */
const MORE_ROOM = 44;

/**
 * A session's one panel: its tabs on top, then the tab shown. Only the tabs that fit whole are
 * in the row; the others are reached from "+N" at its end, with their counts. `extra` is a
 * tab for now, as the work of a subagent opened from its call.
 */
export function SessionPanel({
  tabs,
  shown,
  choose,
  close,
  extra,
  children,
}: {
  tabs: SessionTab[];
  shown: string;
  choose: (key: string) => void;
  close: () => void;
  extra?: { key: string; title: string };
  children: ReactNode;
}) {
  const all = extra
    ? [
        ...tabs,
        {
          key: extra.key,
          title: extra.title,
          icon: "bot",
          count: 0,
          tone: "muted" as const,
        },
      ]
    : tabs;
  const list = useRef<HTMLDivElement>(null);
  const widths = useRef(new Map<string, number>());
  const keys = all.map((tab) => tab.key);
  // The tabs the row has room for whole, by key, among the tabs these were then.
  const [fit, setFit] = useState<{ of: string; row: string[] }>();
  const of = keys.join("\n");
  // Only whole tabs are drawn: those in their order while they fit, and always the one shown.
  // A tab is measured while it is drawn; all are, until they have been measured once.
  const measure = () => {
    const row = list.current;
    if (!row) return;
    for (const tab of row.querySelectorAll<HTMLElement>("[data-tab]"))
      widths.current.set(tab.dataset.tab!, tab.offsetWidth);
    const width = (key: string) => widths.current.get(key) ?? 0;
    // What the row has when nothing is left over: "+N" then gives its own room back.
    const spare =
      row.parentElement?.querySelector<HTMLElement>("[data-more-tabs]")
        ?.offsetWidth ?? 0;
    const room = row.clientWidth + spare;
    let next = keys;
    if (keys.reduce((sum, key) => sum + width(key), 0) > room) {
      let left = room - (spare || MORE_ROOM) - width(shown);
      let whole = true;
      next = keys.filter((key) => {
        if (key === shown) return true;
        whole &&= width(key) <= left;
        if (whole) left -= width(key);
        return whole;
      });
    }
    setFit((was) =>
      was?.of === of && was.row.join("\n") === next.join("\n")
        ? was
        : { of, row: next },
    );
  };
  // What is drawn is measured, at each draw and whenever the row's width changes.
  const again = useRef(measure);
  again.current = measure;
  useLayoutEffect(() => again.current());
  useLayoutEffect(() => {
    const row = list.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => again.current());
    watch.observe(row);
    return () => watch.disconnect();
  }, []);
  const row = fit?.of === of ? fit.row : keys;
  const drawn = all.filter((tab) => tab.key === shown || row.includes(tab.key));
  const more = all.filter((tab) => !drawn.includes(tab));
  return (
    <section
      aria-label="Panel"
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <Tabs
        value={shown}
        onValueChange={(key) => choose(String(key))}
        className="flex h-10 shrink-0 items-stretch gap-0 border-b pr-1 data-horizontal:flex-row"
      >
        <TabsList
          ref={list}
          variant="line"
          aria-label="Panels"
          className="relative h-full! w-auto min-w-0 flex-1 justify-start gap-0 overflow-hidden rounded-none p-0"
        >
          {drawn.map((tab) => {
            const Icon = lucideIcon(tab.icon);
            return (
              <TabsTrigger
                key={tab.key}
                value={tab.key}
                data-tab={tab.key}
                className="h-full flex-none rounded-none px-2.5 text-[13px] font-normal group-data-horizontal/tabs:after:bottom-0"
              >
                <Icon data-icon="inline-start" />
                {tab.title}
                <TabCount tab={tab} />
              </TabsTrigger>
            );
          })}
        </TabsList>
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="More panels"
                  data-more-tabs
                  className="self-center font-mono text-[11px] text-muted-foreground"
                />
              }
            >
              +{more.length}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              {more.map((tab) => {
                const Icon = lucideIcon(tab.icon);
                return (
                  <DropdownMenuItem
                    key={tab.key}
                    data-tab-choice={tab.key}
                    onClick={() => choose(tab.key)}
                  >
                    <Icon />
                    <span className="flex-1">{tab.title}</span>
                    <TabCount tab={tab} />
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close panel"
          onClick={close}
          className="self-center"
        >
          <XIcon />
        </Button>
      </Tabs>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

/** Where each session's panel was last left: it opens there again, Files the first time. */
const lastTabs = new Map<string, string>();
export const lastTab = (session: string, tabs: SessionTab[]) => {
  const last = lastTabs.get(session);
  return tabs.find((tab) => tab.key === last) ?? tabs[0]!;
};
export const keepTab = (session: string, key: string) =>
  void lastTabs.set(session, key);

/**
 * An element's width as it is laid out, kept current: `ref` goes on the element. Unknown
 * without a layout (a server render, a test).
 */
export function useMeasured<T extends HTMLElement>() {
  const [width, setWidth] = useState<number>();
  const ref = useCallback((element: T | null) => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const read = () => setWidth(element.clientWidth || undefined);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * How many of the tabs that count something show beside a session's name, by the header's
 * width: four when wide, two when narrower, and none, only a dot on Panel, when narrow.
 */
export const signalRoom = (width: number | undefined) =>
  width === undefined || width >= 1024 ? 4 : width >= 760 ? 2 : 0;

/**
 * Whether a session's panel sits beside its work, in a pane at least 1024px wide, or over it,
 * inside the pane. Unknown without a layout: beside.
 */
export const panelBeside = (width: number | undefined) =>
  width === undefined || width >= 1024;

/**
 * A panel over its work takes the whole of a pane under 700px, where what it left of the work
 * would be a strip cut off; in a wider one it is as wide as a sheet, at the pane's end.
 */
export const panelWhole = (width: number | undefined) =>
  width !== undefined && width < 700;

/** What the app does with a session shown: its panel, its tabs and its menu, for keys and ⌘K. */
export interface SessionControls {
  tabs: SessionTab[];
  menu: MenuEntry[];
  show: (key: string) => void;
  togglePanel: () => void;
}

const offered = new Map<string, SessionControls>();
const listeners = new Set<() => void>();

/**
 * A session's view offers what can be done with it, while it shows: one object for as long as
 * it does, reading the view as it is now, so those who follow it are told only when it comes
 * and goes. The app that follows it draws the view too: told at every draw, each would draw the
 * other again, endlessly.
 */
export function useOfferControls(id: string, controls: SessionControls) {
  const latest = useRef(controls);
  latest.current = controls;
  useEffect(() => {
    const now: SessionControls = {
      get tabs() {
        return latest.current.tabs;
      },
      get menu() {
        return latest.current.menu;
      },
      show: (key) => latest.current.show(key),
      togglePanel: () => latest.current.togglePanel(),
    };
    offered.set(id, now);
    listeners.forEach((listener) => listener());
    return () => {
      if (offered.get(id) === now) offered.delete(id);
      listeners.forEach((listener) => listener());
    };
  }, [id]);
}

/** What can be done with the session in front, kept current. */
export function useSessionControls(id: string | undefined) {
  return useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => void listeners.delete(changed);
    },
    () => (id ? offered.get(id) : undefined),
    () => undefined,
  );
}

/**
 * The keys of a session's panel: ⌘J (Ctrl+J) opens and closes it, ⌥⌘1…9 (Ctrl+Alt+1…9)
 * shows its tabs by their place. Ctrl with Alt is also how Windows tells AltGr: there a
 * digit's key that writes something else, as @ or {, is typing, and not these keys.
 */
export function sessionShortcut(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
  >,
): "panel" | number | undefined {
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey) return;
  const at = /^Digit([1-9])$/.exec(event.code)?.[1];
  if (event.altKey)
    return at && (event.metaKey || event.key === at) ? Number(at) : undefined;
  return event.key.toLowerCase() === "j" ? "panel" : undefined;
}

/**
 * The panel keys for the session in front. In the desktop app ⌘J is its menu's, which runs
 * `togglePanel` itself.
 */
export function useSessionKeys(front: string | undefined, desktop: boolean) {
  const shown = useRef(front);
  shown.current = front;
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const controls = shown.current && offered.get(shown.current);
      const key = controls && sessionShortcut(event);
      if (!controls || key === undefined || (desktop && key === "panel"))
        return;
      const tab = typeof key === "number" ? controls.tabs[key - 1] : undefined;
      if (typeof key === "number" && !tab) return;
      event.preventDefault();
      if (tab) controls.show(tab.key);
      else controls.togglePanel();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [desktop]);
}

/** The panel of the session in front, opened or closed: the desktop menu's ⌘J. */
export const togglePanelOf = (front: string | undefined) =>
  front ? offered.get(front)?.togglePanel() : undefined;
