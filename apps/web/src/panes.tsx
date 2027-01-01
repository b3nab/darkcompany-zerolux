import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { cn } from "cn";
import { TabActions, useInTab } from "./strip";
import { ViewDock, ViewHead, viewPlace } from "./view";
import { buttonVariants } from "@/components/ui/button";

/** What the window puts at the ends of a page's head: the list's button, and closing the pane. */
const Edges = createContext<{ start?: ReactNode; end?: ReactNode }>({});
export const HeadStart = () => <>{useContext(Edges).start}</>;
export const HeadEnd = () => <>{useContext(Edges).end}</>;

/** A page's head: what it is, and its actions. In a tab, which names it, only the actions. */
export function PageHead({
  title,
  children,
  className,
  column,
  beside,
}: {
  title: ReactNode;
  children?: ReactNode;
  className?: string;
  /** As wide as the page's own column, to stand over it. */
  column?: string;
  /** Next to its name: which of its sides one looks at. */
  beside?: ReactNode;
}) {
  const where = viewPlace.use();
  const inTab = useInTab();
  if (inTab && where === "now")
    return (
      <TabActions>
        {beside}
        {children}
      </TabActions>
    );
  if (inTab && !children) return null;
  if (inTab)
    return (
      <>
        <ViewHead
          title={String(title)}
          detail={beside}
          actions={children}
          className={column}
        />
        <ViewDock
          over
          actions={
            <>
              {beside}
              {children}
            </>
          }
        />
      </>
    );
  return (
    <header
      className={cn(
        "flex h-12 shrink-0 items-center gap-2 px-3 md:px-4",
        className,
      )}
    >
      <HeadStart />
      <h1 className="min-w-0 truncate text-[14px] font-semibold">{title}</h1>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {beside}
        {children}
        <HeadEnd />
      </div>
    </header>
  );
}

/** A page alone in a narrow window: its head leads back to the list, unless it has its own way. */
export function NarrowPage({
  own,
  next,
  children,
}: {
  own: boolean;
  next?: { to: string; count: number };
  children: ReactNode;
}) {
  return (
    <Edges.Provider
      value={{
        start: !own && (
          <Link
            to="/"
            aria-label="Back"
            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          >
            <ChevronLeftIcon />
          </Link>
        ),
        end: next && own && (
          <Link
            to={next.to}
            aria-label={`${next.count} waiting: the next one`}
            className="flex h-7 items-center gap-0.5 rounded-lg bg-attention/12 pr-1 pl-2 text-[12.5px] font-medium text-attention"
          >
            {next.count}
            <ChevronRightIcon className="size-3.5" />
          </Link>
        ),
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col bg-(--sheet) [--color-background:var(--sheet)]">
        {children}
      </div>
    </Edges.Provider>
  );
}
