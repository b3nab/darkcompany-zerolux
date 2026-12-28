import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ChevronLeftIcon, PanelLeftIcon, XIcon } from "lucide-react";
import { cn } from "cn";
import { settingsAt, teamAt } from "./shell";
import { pageOf } from "./tabs";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Button, buttonVariants } from "@/components/ui/button";
import { WindowControls } from "@/components/window-controls";

/**
 * The window's pages: one, or two side by side. The one touched last is the window's address,
 * and what is opened takes its place; a page already beside it comes to the front where it is.
 */
export interface Panes {
  paths: string[];
  focus: number;
}

export const open = (panes: Panes, path: string): Panes => {
  const at = panes.paths.findIndex((one) => pageOf(one) === pageOf(path));
  const focus = at < 0 ? panes.focus : at;
  return {
    paths: panes.paths.length
      ? panes.paths.map((one, i) => (i === focus ? path : one))
      : [path],
    focus,
  };
};
/** A page beside the one shown: on its right, in place of what was there. */
export const beside = (panes: Panes, path: string): Panes =>
  panes.paths.some((one) => pageOf(one) === pageOf(path))
    ? open(panes, path)
    : { paths: [panes.paths[0] ?? "/", path], focus: 1 };
export const without = (panes: Panes, at: number): Panes => ({
  paths: panes.paths.length > 1 ? panes.paths.filter((_, i) => i !== at) : ["/"],
  focus: 0,
});

const key = (workspace: string) => `zerolux-panes:${workspace}`;
const kept = (workspace: string): Panes | undefined => {
  try {
    const panes = JSON.parse(localStorage.getItem(key(workspace)) ?? "null");
    return Array.isArray(panes?.paths) && panes.paths.length ? panes : undefined;
  } catch {
    return undefined;
  }
};

export function usePanes(workspace: string) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const path = pathname + search;
  // The settings lie over the pages, which stay as they are under them.
  const apart =
    settingsAt(pathname) !== undefined || teamAt(pathname) !== undefined;
  const [state, setState] = useState<Panes>(() => {
    const before = kept(workspace);
    const from = before ?? { paths: [], focus: 0 };
    return apart ? (before ?? { paths: ["/"], focus: 0 }) : open(from, path);
  });
  const leaving = useRef<string>(undefined);
  const panes = useMemo(
    () => (apart || leaving.current === path ? state : open(state, path)),
    [apart, state, path],
  );
  useEffect(() => {
    leaving.current = undefined;
    setState((was) =>
      JSON.stringify(was) === JSON.stringify(panes) ? was : panes,
    );
    try {
      localStorage.setItem(key(workspace), JSON.stringify(panes));
    } catch {
      // Not kept: the window opens at its address next time.
    }
  }, [panes, workspace]);
  const go = (next: Panes) => {
    const to = next.paths[next.focus]!;
    if (to !== path) leaving.current = path;
    setState(next);
    if (to !== path) void navigate(to);
  };
  return {
    ...panes,
    beside: (to: string) => go(beside(panes, to)),
    close: (at: number) => go(without(panes, at)),
    touch: (at: number) => at !== panes.focus && go({ ...panes, focus: at }),
  };
}

/** What the window puts at the ends of a page's head: the list's button, and closing the pane. */
const Edges = createContext<{ start?: ReactNode; end?: ReactNode }>({});
export const HeadStart = () => <>{useContext(Edges).start}</>;
export const HeadEnd = () => <>{useContext(Edges).end}</>;

/** A page's head where it has none of its own: what it is, and its actions. */
export function PageHead({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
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
        {children}
        <HeadEnd />
      </div>
    </header>
  );
}

export function PaneGroup({
  panes,
  page,
  showList,
  inset,
}: {
  panes: ReturnType<typeof usePanes>;
  page: (path: string) => ReactNode;
  /** Shows the list again, while it is closed. */
  showList?: () => void;
  /** The system's window buttons lie over the first page's head while the list is closed. */
  inset?: boolean;
}) {
  const two = panes.paths.length > 1;
  return (
    <ResizablePanelGroup id="panes" className="min-h-0 flex-1">
      {panes.paths.map((path, at) => (
        <Fragment key={at}>
          {at > 0 && <ResizableHandle />}
          <ResizablePanel
            id={`pane-${at}`}
            minSize={340}
            className="flex min-h-0 min-w-0 flex-col"
            onPointerDownCapture={() => panes.touch(at)}
          >
            <Edges.Provider
              value={{
                start: at === 0 && showList && (
                  <span className={cn("flex", inset && "pl-18")}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Show the list"
                      title="Show the list"
                      onClick={showList}
                    >
                      <PanelLeftIcon />
                    </Button>
                  </span>
                ),
                end: (
                  <>
                    {two && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Close"
                        title="Close"
                        onClick={() => panes.close(at)}
                      >
                        <XIcon />
                      </Button>
                    )}
                    {at === panes.paths.length - 1 && <WindowControls />}
                  </>
                ),
              }}
            >
              {page(path)}
            </Edges.Provider>
          </ResizablePanel>
        </Fragment>
      ))}
    </ResizablePanelGroup>
  );
}

/** A page alone in a narrow window: its head leads back to the list, unless it has its own way. */
export function NarrowPage({ own, children }: { own: boolean; children: ReactNode }) {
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
      }}
    >
      {children}
    </Edges.Provider>
  );
}
