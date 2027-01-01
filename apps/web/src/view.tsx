import type { ReactNode } from "react";
import { ChevronDownIcon, EllipsisIcon, XIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { MenuEntry } from "@zerolux/ui";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { keyLabel } from "./app-menu";
import { MenuEntries } from "./native-menus";
import { stored } from "./stored";

/** DESIGN: where a view's buttons are, to compare them on the same views. */
export type ViewPlace = "now" | "edge" | "below";
export const viewPlace = stored<ViewPlace>(
  "zerolux-view-place",
  "edge",
  (v): v is ViewPlace => v === "now" || v === "edge" || v === "below",
);

/** What a view opens beside itself. */
export interface Beside {
  key: string;
  title: string;
  icon: LucideIcon;
  /** How many of what it shows there are. */
  count?: number;
  tone?: "agent" | "attention" | "muted";
  open: boolean;
  toggle: () => void;
  keys?: string;
}

/** A button of one's choosing, its name and its keys shown as the pointer rests on it. */
function Hint({
  text,
  keys,
  side = "bottom",
  children,
}: {
  text: string;
  keys?: string;
  side?: "left" | "bottom" | "top";
  children: React.ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger delay={350} render={children} />
      <TooltipContent side={side} sideOffset={6}>
        {text}
        {keys && <span className="opacity-60">{keyLabel(keys)}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * What a view opens beside itself, at its edge: always there and always in the same place,
 * with the panel open or closed. The bar on the left says where one can go, this one what
 * stands beside what one looks at.
 */
export function ViewRail({
  items,
  narrow,
}: {
  items: Beside[];
  /** No room for the names. */
  narrow?: boolean;
}) {
  if (viewPlace.use() !== "edge" || !items.length) return null;
  return (
    <nav
      aria-label="Beside"
      data-view-rail
      className={cn(
        "flex shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-l bg-sidebar py-2 no-scrollbar",
        narrow ? "w-11" : "w-16",
      )}
    >
      {items.map(
        ({ key, title, icon: Icon, count, tone, open, toggle, keys }) => (
          <Hint key={key} text={title} keys={keys} side="left">
            <button
              type="button"
              data-beside={key}
              aria-pressed={open}
              aria-label={count ? `${title}, ${count}` : title}
              onClick={toggle}
              className={cn(
                "relative flex shrink-0 flex-col items-center justify-center gap-1 rounded-lg text-[10.5px] leading-none tracking-[-0.01em] text-muted-foreground transition-[background-color,color,scale] duration-150 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-96",
                "aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:before:absolute aria-pressed:before:inset-y-2 aria-pressed:before:-right-1 aria-pressed:before:w-[3px] aria-pressed:before:rounded-l-full aria-pressed:before:bg-foreground",
                narrow ? "size-9" : "h-13 w-14",
              )}
            >
              <Icon
                aria-hidden
                className={narrow ? "size-4.5" : "size-5"}
                strokeWidth={1.6}
              />
              {!narrow && <span className="max-w-full truncate">{title}</span>}
              {!!count && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute rounded-full bg-sidebar px-0.5 text-[11.5px] font-semibold tabular-nums",
                    narrow ? "top-0 right-0" : "top-1 right-2",
                    tone === "agent" && "text-agent-foreground",
                    tone === "attention" && "text-attention",
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          </Hint>
        ),
      )}
    </nav>
  );
}

/** A view's own name: pressed, all one can do with what it shows. */
function Name({
  title,
  label,
  menu,
}: {
  title: string;
  label: string;
  menu?: MenuEntry[];
}) {
  const words = "min-w-0 truncate text-[15px] font-medium tracking-[-0.005em]";
  if (!menu?.length) return <h1 className={words}>{title}</h1>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`${title}, ${label}`}
            className="group/name -ml-2 flex h-8 min-w-0 items-center gap-1 rounded-md pr-1.5 pl-2 transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-accent"
          />
        }
      >
        <h1 className={words}>{title}</h1>
        <ChevronDownIcon
          aria-hidden
          className="size-3.5 shrink-0 text-faint transition-colors group-hover/name:text-foreground"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        <MenuEntries entries={menu} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A view's head: its name, what it is up to, and what one does in it, over its own column and
 * not at the window's corner. What it opens beside is at its edge (`ViewRail`).
 */
export function ViewHead({
  title,
  label = "actions",
  lead,
  detail,
  menu,
  editing,
  actions,
  className,
  pad = "px-3 md:px-6",
}: {
  title: string;
  /** What its menu is for, to a screen reader. */
  label?: string;
  /** Before its name: where it comes from. */
  lead?: ReactNode;
  detail?: ReactNode;
  menu?: MenuEntry[];
  /** Its name being written anew, in its place. */
  editing?: ReactNode;
  actions?: ReactNode;
  /** As wide as the view's own column. */
  className?: string;
  pad?: string;
}) {
  if (viewPlace.use() !== "edge") return null;
  return (
    <div
      data-view-head
      className="relative z-10 shrink-0 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-background after:to-transparent"
    >
      {/* The page under it may have a scrollbar: the same room here keeps both on one line. */}
      <div className={cn("overflow-hidden [scrollbar-gutter:stable]", pad)}>
        <header
          className={cn(
            "mx-auto flex h-13 w-full items-center gap-2",
            className ?? "max-w-3xl",
          )}
        >
          {lead}
          {editing || (
            <>
              <Name title={title} label={label} menu={menu} />
              {detail && (
                <div className="min-w-0 shrink-[4] truncate text-[13px] text-faint">
                  {detail}
                </div>
              )}
              {actions && (
                <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-3">
                  {actions}
                </div>
              )}
            </>
          )}
        </header>
      </div>
    </div>
  );
}

/** DESIGN, the other way: all of a view's buttons in one row at its foot, as a call has them. */
export function ViewDock({
  items = [],
  actions,
  menu,
  label = "actions",
  over,
}: {
  items?: Beside[];
  actions?: ReactNode;
  menu?: MenuEntry[];
  label?: string;
  /** It floats over a view with no box of its own to write in. */
  over?: boolean | "box";
}) {
  if (viewPlace.use() !== "below") return null;
  return (
    <div
      data-view-dock
      className={cn(
        "flex shrink-0 justify-center px-3",
        over ? "pointer-events-none absolute inset-x-0 z-20" : "pb-2",
        over === "box" ? "bottom-34" : over && "bottom-5",
      )}
    >
      <div
        className={cn(
          "pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1 no-scrollbar",
          over
            ? "bg-popover shadow-[0_8px_30px_-12px_rgb(0_0_0/.35)] ring-1 ring-border"
            : "bg-foreground/5",
        )}
      >
        {items.map(
          ({ key, title, icon: Icon, count, tone, open, toggle, keys }) => (
            <Hint key={key} text={title} keys={keys} side="top">
              <button
                type="button"
                data-beside={key}
                aria-pressed={open}
                aria-label={count ? `${title}, ${count}` : title}
                onClick={toggle}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] text-muted-foreground transition-[background-color,color,scale] duration-150 outline-none hover:bg-foreground/7 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-97 aria-pressed:bg-foreground/12 aria-pressed:text-foreground"
              >
                <Icon aria-hidden className="size-4" strokeWidth={1.7} />
                {title}
                {!!count && (
                  <span
                    className={cn(
                      "font-medium tabular-nums",
                      tone === "agent" && "text-agent-foreground",
                      tone === "attention" && "text-attention",
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            </Hint>
          ),
        )}
        {actions}
        {!!menu?.length && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label={label}
                  className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-foreground/7 hover:text-foreground aria-expanded:bg-foreground/12"
                />
              }
            >
              <EllipsisIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end" className="min-w-52">
              <MenuEntries entries={menu} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

/** What stands beside a view, opened from its edge: its name, and the way to put it away. */
export function BesidePanel({
  title,
  detail,
  close,
  children,
}: {
  title: string;
  detail?: ReactNode;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Panel"
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <header className="flex h-13 shrink-0 items-center gap-2 pr-2.5 pl-4">
        <h2 className="truncate text-[15px] font-medium">{title}</h2>
        {detail && (
          <span className="truncate text-[13px] text-faint">{detail}</span>
        )}
        <Hint text="Close" keys="CmdOrCtrl+J">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close panel"
            onClick={close}
            className="ml-auto"
          >
            <XIcon />
          </Button>
        </Hint>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}
