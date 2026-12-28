import { useEffect, useState } from "react";
import type { ReactNode, Ref } from "react";
import { Link, NavLink } from "react-router";
import { EllipsisIcon, PanelLeftIcon, SearchIcon } from "lucide-react";
import { cn } from "cn";
import { headline, kernelUrl, readSubscriptions } from "@zerolux/chat";
import type { Subscription } from "@zerolux/chat";
import type { Workspace } from "./api";
import { keyLabel } from "./app-menu";
import { windowDragProps } from "./desktop";
import { WorkspaceMenu } from "./Sidebar";
import type { PlaceAt } from "./Side";
import { MorePlaces, PlanRing, usePlaceMenu, usePlacesShown } from "./Rail";
import { WithMenu } from "./native-menus";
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
  bare,
}: {
  /** Its places stand in a bar of their own. */
  bare?: boolean;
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
    <div
      ref={ref}
      className={cn("flex flex-col pb-2", !bare && "min-h-54")}
    >
      <div
        {...windowDragProps()}
        className={cn(
          "flex h-11 shrink-0 items-center justify-between gap-1 pr-2 pl-2.5",
          inset && (bare ? "pl-6" : "pl-19"),
        )}
      >
        <span className="min-w-0">
          <WorkspaceMenu workspace={workspace} bare={bare} />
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
      {!bare && <Places places={places} waiting={waiting} />}
    </div>
  );
}

const names = { claude: "Claude", chatgpt: "ChatGPT" };

const place =
  "flex h-7.5 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:bg-foreground/9 aria-[current=page]:text-foreground aria-expanded:bg-accent [&>svg]:size-4 [&>svg]:stroke-[1.6]";

/** Where one can go, by name; those kept away, and the extensions more come from, under More. */
function Places({ places, waiting }: { places: PlaceAt[]; waiting: number }) {
  const { shown, more } = usePlacesShown(places);
  const menu = usePlaceMenu();
  return (
    <nav aria-label="Places" className="flex flex-col px-2.5">
      {shown.map((one) => {
        const { to, label, icon: Icon } = one;
        return (
          <WithMenu
            key={to}
            entries={menu(one)}
            render={<NavLink to={to} end={to === "/"} className={place} />}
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
          </WithMenu>
        );
      })}
      <MorePlaces more={more} side="right">
        <button type="button" className={place}>
          <EllipsisIcon aria-hidden />
          More
        </button>
      </MorePlaces>
    </nav>
  );
}

/** How much of each plan is used, where it is always in sight; pressed, all of it. */
export function Plans({ ring }: { ring?: boolean }) {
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
  const says = shown
    .map(({ plan, most }) => `${names[plan.provider]}: ${most}% used`)
    .join("\n");
  if (ring)
    return (
      <PlanRing
        most={Math.max(...shown.map(({ most }) => most))}
        title={says}
      />
    );
  return (
    <Link
      to="/usage"
      aria-label="Plans and usage"
      title={says}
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
