import {
  createContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { XIcon } from "lucide-react";
import type { SessionTab } from "@zerolux/chat";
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

/** A panel shown as a tab: its tab names it and closes it. */
export const InTabs = createContext(false);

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

/**
 * A session's one panel: its tabs on top, then the tab shown. Tabs that do not fit are reached
 * from "+N" at the end of the row, with their counts. `extra` is a tab for now, as the work of
 * a subagent opened from its call.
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
  // The tabs scrolled out of the row, by key.
  const [out, setOut] = useState<string[]>([]);
  const keys = all.map((tab) => tab.key).join(" ");
  useLayoutEffect(() => {
    const row = list.current;
    if (!row) return;
    const measure = () => {
      const left = row.scrollLeft;
      const right = left + row.clientWidth;
      const hidden = [...row.querySelectorAll<HTMLElement>("[data-tab]")]
        .filter(
          (tab) =>
            tab.offsetLeft < left - 1 ||
            tab.offsetLeft + tab.offsetWidth > right + 1,
        )
        .map((tab) => tab.dataset.tab!);
      setOut((was) => (was.join(" ") === hidden.join(" ") ? was : hidden));
    };
    measure();
    row.addEventListener("scroll", measure);
    if (typeof ResizeObserver === "undefined")
      return () => row.removeEventListener("scroll", measure);
    const watch = new ResizeObserver(measure);
    watch.observe(row);
    return () => {
      row.removeEventListener("scroll", measure);
      watch.disconnect();
    };
  }, [keys]);
  // The tab shown is always in view.
  useLayoutEffect(() => {
    [...(list.current?.querySelectorAll<HTMLElement>("[data-tab]") ?? [])]
      .find((tab) => tab.dataset.tab === shown)
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [shown, keys]);
  const more = all.filter((tab) => out.includes(tab.key));
  return (
    <section
      aria-label="Panel"
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <Tabs
        value={shown}
        onValueChange={(key) => choose(String(key))}
        className="flex h-10 shrink-0 flex-row items-stretch gap-0 border-b pr-1"
      >
        <TabsList
          ref={list}
          variant="line"
          aria-label="Panels"
          className="relative h-full! w-auto min-w-0 flex-1 justify-start gap-0 overflow-x-auto rounded-none p-0 [scrollbar-width:none]"
        >
          {all.map((tab) => {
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
      <div className="flex min-h-0 flex-1 flex-col">
        <InTabs.Provider value>{children}</InTabs.Provider>
      </div>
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
