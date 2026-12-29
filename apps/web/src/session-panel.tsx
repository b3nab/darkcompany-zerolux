import {
  useCallback,
  useEffect,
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { lucideIcon } from "./lucide-icon";
import { macKeys } from "./desktop";

/** What a tab counts, in its tone; nothing when it counts nothing. */
export function TabCount({ tab }: { tab: Pick<SessionTab, "count" | "tone"> }) {
  if (!tab.count) return null;
  return (
    <span
      data-slot="count"
      className={cn(
        "text-[12px] tabular-nums",
        tab.tone === "agent" && "text-agent-foreground",
        tab.tone === "muted" && "text-muted-foreground",
      )}
    >
      {tab.count}
    </span>
  );
}

/**
 * The selected tab shows its title beside its icon. A subagent opened from a call
 * adds a temporary tab to the row.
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
  return (
    <section
      aria-label="Panel"
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <Tabs
        value={shown}
        onValueChange={(key) => choose(String(key))}
        className="flex h-10 shrink-0 items-stretch gap-0 border-b pr-1 pl-1 data-horizontal:flex-row"
      >
        <TabsList
          variant="line"
          aria-label="Panels"
          className="relative h-full! w-auto min-w-0 flex-1 justify-start gap-0 overflow-hidden rounded-none p-0"
        >
          {all.map((tab) => {
            const Icon = lucideIcon(tab.icon);
            return (
              <TabsTrigger
                key={tab.key}
                value={tab.key}
                data-tab={tab.key}
                aria-label={
                  tab.count ? `${tab.title}, ${tab.count}` : tab.title
                }
                title={tab.title}
                className="h-full flex-none gap-1.5 rounded-none px-2.5 text-[13px] font-normal group-data-horizontal/tabs:after:bottom-0"
              >
                <Icon />
                {tab.key === shown && tab.title}
                <TabCount tab={tab} />
              </TabsTrigger>
            );
          })}
        </TabsList>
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

/** Where each session's panel was last left, falling back to the first available tab. */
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
 * The keys of a session's panel: ⌥⌘1…9 (Ctrl+Alt+1…9)
 * shows its tabs by their place. Ctrl with Alt is also how Windows tells AltGr: there a
 * digit's key that writes something else, as @ or {, is typing, and not these keys.
 */
export function sessionShortcut(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
  >,
  mac = macKeys(),
): number | undefined {
  if (
    !event.altKey ||
    event.metaKey !== mac ||
    event.ctrlKey === mac ||
    event.shiftKey
  )
    return;
  const at = /^Digit([1-9])$/.exec(event.code)?.[1];
  return at && (mac || event.key === at) ? Number(at) : undefined;
}

/** Panel tabs for the session in front. Opening and closing the panel belongs to the menu. */
export function useSessionKeys(front: string | undefined) {
  const shown = useRef(front);
  shown.current = front;
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const controls = shown.current && offered.get(shown.current);
      const key = sessionShortcut(event);
      if (!controls || key === undefined) return;
      const tab = controls.tabs[key - 1];
      if (!tab) return;
      event.preventDefault();
      controls.show(tab.key);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
}

/** The panel of the session in front, opened or closed: the desktop menu's ⌘J. */
export const togglePanelOf = (front: string | undefined) =>
  front ? offered.get(front)?.togglePanel() : undefined;
