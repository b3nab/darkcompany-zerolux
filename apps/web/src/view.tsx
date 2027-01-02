import type { ReactNode } from "react";
import { ChevronDownIcon, XIcon } from "lucide-react";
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
  side?: "left" | "bottom";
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
export function ViewRail({ items }: { items: Beside[] }) {
  if (!items.length) return null;
  return (
    <nav
      aria-label="Beside"
      data-view-rail
      // With no room for the names, icons alone: by the width of both, `view`, which its own
      // does not change.
      className="flex w-16 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-l bg-sidebar py-2 no-scrollbar @max-[46.25rem]/view:w-11"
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
                "h-13 w-14 @max-[46.25rem]/view:size-9",
              )}
            >
              <Icon
                aria-hidden
                className="size-5 @max-[46.25rem]/view:size-4.5"
                strokeWidth={1.6}
              />
              <span className="max-w-full truncate @max-[46.25rem]/view:hidden">
                {title}
              </span>
              {!!count && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-1 right-2 rounded-full bg-sidebar px-0.5 text-[11.5px] font-semibold tabular-nums @max-[46.25rem]/view:top-0 @max-[46.25rem]/view:right-0",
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

/** What stands beside a view, opened from its edge: its name, and the way to put it away. */
export function BesidePanel({
  title,
  detail,
  close,
  keys,
  children,
}: {
  title: string;
  detail?: ReactNode;
  close: () => void;
  /** What closes it from the keyboard. */
  keys?: string;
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
        <Hint text="Close" keys={keys}>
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
