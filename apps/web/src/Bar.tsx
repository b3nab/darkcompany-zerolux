import { useEffect, useState } from "react";
import type { ReactNode, Ref } from "react";
import { Link, NavLink } from "react-router";
import { PanelLeftIcon, SearchIcon } from "lucide-react";
import { cn } from "cn";
import { headline, kernelUrl, readSubscriptions } from "@zerolux/chat";
import type { Subscription } from "@zerolux/chat";
import type { Workspace } from "./api";
import { keyLabel } from "./app-menu";
import { windowDragProps } from "./desktop";
import { WorkspaceMenu } from "./Sidebar";
import type { PlaceAt } from "./Side";
import Counter from "./bits/Counter";
import { Button } from "@/components/ui/button";

/** The head of the window's side: the workspace, what one looks for, and its places. */
export function BarHead({
  ref,
  workspace,
  places,
  waiting,
  inset,
  close,
  search,
}: {
  ref: Ref<HTMLDivElement>;
  workspace: Workspace;
  places: PlaceAt[];
  /** How many things wait for the person. */
  waiting: number;
  /** The system's window buttons lie over its start. */
  inset: boolean;
  close: () => void;
  search: () => void;
}) {
  return (
    <div ref={ref} className="flex min-h-54 flex-col pb-2">
      <div
        {...windowDragProps()}
        className={cn(
          "flex h-11 shrink-0 items-center justify-between gap-1 pr-2 pl-2.5",
          inset && "pl-19",
        )}
      >
        <span className="min-w-0">
          <WorkspaceMenu workspace={workspace} />
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Hide the sidebar"
          title={`Hide the sidebar  ${keyLabel("CmdOrCtrl+B")}`}
          onClick={close}
          className="text-faint"
        >
          <PanelLeftIcon />
        </Button>
      </div>
      <div className="px-2.5 pt-1 pb-2">
        <button
          type="button"
          onClick={search}
          className="flex h-8 w-full items-center gap-2.5 rounded-md bg-background px-2.5 text-[13px] text-faint ring-1 ring-border transition-colors hover:text-foreground hover:ring-input"
        >
          <SearchIcon aria-hidden className="size-4 shrink-0" />
          Search
          <kbd className="ml-auto font-sans text-[12px]">
            {keyLabel("CmdOrCtrl+K")}
          </kbd>
        </button>
      </div>
      <nav aria-label="Places" className="flex flex-col px-2.5">
        {places.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/"}
            className="flex h-7.5 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:bg-foreground/9 aria-[current=page]:text-foreground [&>svg]:size-4 [&>svg]:stroke-[1.6]"
          >
            <Icon aria-hidden />
            {label}
            {to === "/" && waiting > 0 && (
              <span
                role="img"
                aria-label={`${waiting} waiting for you`}
                className="ml-auto text-[12.5px] font-semibold text-attention tabular-nums"
              >
                <Counter value={waiting} fontSize="1em" fade={0} />
              </span>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

const names = { claude: "Claude", chatgpt: "ChatGPT" };

/** How much of each plan is used, where it is always in sight; pressed, all of it. */
export function Plans() {
  const [plans, setPlans] = useState<Subscription[]>([]);
  useEffect(() => {
    const read = () =>
      void readSubscriptions(kernelUrl(), false).then(setPlans, () => {});
    read();
    const timer = setInterval(read, 5 * 60_000);
    return () => clearInterval(timer);
  }, []);
  const shown = plans.flatMap((plan) => {
    const most = headline(plan)?.percent;
    return most === undefined || most === null
      ? []
      : [{ plan, most: Math.round(most) }];
  });
  if (!shown.length) return null;
  return (
    <Link
      to="/usage"
      aria-label="Plans and usage"
      title={shown
        .map(({ plan, most }) => `${names[plan.provider]}: ${most}% used`)
        .join("\n")}
      className="flex h-8 items-center gap-2.5 rounded-md px-2 text-[12px] text-faint tabular-nums transition-colors hover:bg-accent hover:text-foreground"
    >
      {shown.slice(0, 2).map(({ plan, most }) => (
        <span key={plan.id} className="flex w-9 flex-col gap-1">
          <span className="leading-none">{most}%</span>
          <span className="h-0.5 overflow-hidden rounded-full bg-foreground/12">
            <span
              style={{ width: `${most}%` }}
              className={cn(
                "block h-full rounded-full bg-foreground/55",
                most >= 90 && "bg-human",
              )}
            />
          </span>
        </span>
      ))}
    </Link>
  );
}

/** The foot of the window's side: the person, their voice, and what is left of their plans. */
export function BarFoot({ person }: { person: ReactNode }) {
  return (
    <div className="flex h-12 items-center gap-1 border-t bg-sidebar pr-2 pl-1">
      {person}
      <span className="ml-auto">
        <Plans />
      </span>
    </div>
  );
}
