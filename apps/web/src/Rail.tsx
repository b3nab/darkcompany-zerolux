import type { ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router";
import { BlocksIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { cn } from "cn";
import { windowDragProps } from "./desktop";
import { useHere, WorkspaceMark } from "./instance";
import { WithMenu } from "./native-menus";
import type { PlaceAt } from "./Side";
import { useChoices } from "./Sidebar";
import { stored } from "./stored";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The places by name in the side, or as icons of a bar of their own. */
export const barLook = stored<"names" | "icons">(
  "zerolux-bar",
  "names",
  (kept): kept is "names" | "icons" => kept === "names" || kept === "icons",
);
/** The places one keeps out of the bar: they stay under More. */
export const hiddenPlaces = stored<string[]>(
  "zerolux-bar-hidden",
  [],
  (kept): kept is string[] =>
    Array.isArray(kept) && kept.every((one) => typeof one === "string"),
);

/** Which places stand in the bar, and which are kept under More. */
export function usePlacesShown(places: PlaceAt[]) {
  const hidden = hiddenPlaces.use();
  return {
    shown: places.filter(({ to }) => !hidden.includes(to)),
    more: places.filter(({ to }) => hidden.includes(to)),
  };
}

/** What a place's own menu does with it. */
export function usePlaceMenu() {
  const navigate = useNavigate();
  const look = barLook.use();
  return (place: PlaceAt) => [
    ...(place.to === "/"
      ? []
      : [
          {
            title: "Keep under More",
            icon: "eye-off",
            onPress: () =>
              hiddenPlaces.set([...hiddenPlaces.current(), place.to]),
          },
          { divider: true } as const,
        ]),
    {
      title: look === "icons" ? "Show with names" : "Show as icons",
      icon: look === "icons" ? "panel-left" : "square-dashed",
      onPress: () => barLook.set(look === "icons" ? "names" : "icons"),
    },
    {
      title: "Extensions",
      icon: "blocks",
      onPress: () => navigate("/extensions"),
    },
  ];
}

/** The places kept away, and where more come from. */
export function MorePlaces({
  more,
  children,
  side,
}: {
  more: PlaceAt[];
  /** The button that opens it. */
  children: React.ReactElement;
  side: "right" | "bottom";
}) {
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={children} />
      <DropdownMenuContent side={side} align="start" className="w-56">
        {more.map(({ to, label, icon: Icon }) => (
          <DropdownMenuItem key={to} onClick={() => navigate(to)}>
            <Icon />
            {label}
            <button
              type="button"
              aria-label={`Put ${label} in the bar`}
              onClick={(event) => {
                event.stopPropagation();
                hiddenPlaces.set(
                  hiddenPlaces.current().filter((one) => one !== to),
                );
              }}
              className="ml-auto rounded-sm px-1.5 text-[12.5px] text-muted-foreground hover:text-foreground"
            >
              Show
            </button>
          </DropdownMenuItem>
        ))}
        {more.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onClick={() => navigate("/extensions")}>
          <BlocksIcon />
          Extensions
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const item =
  "relative flex h-13 w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-lg text-[11px] leading-none text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:bg-foreground/9 aria-[current=page]:text-foreground aria-expanded:bg-accent [&>svg]:size-5 [&>svg]:stroke-[1.6]";

/**
 * A bar of its own for where one can go: the workspaces, their places and the person. It stays
 * when the list is hidden, and leaves the list the whole height.
 */
export function Rail({
  places,
  waiting,
  inset,
  foot,
}: {
  places: PlaceAt[];
  waiting: number;
  /** The system's window buttons lie over its start. */
  inset: boolean;
  foot: ReactNode;
}) {
  const here = useHere();
  const { shown, more } = usePlacesShown(places);
  const menu = usePlaceMenu();
  const choices = useChoices().flatMap((group) => group.choices);
  return (
    <div
      className="z-20 flex w-(--rail) shrink-0 flex-col items-center border-r bg-sidebar pb-2"
      style={{ paddingTop: inset ? 44 : 8 }}
    >
      {inset && (
        <span
          {...windowDragProps()}
          className="absolute inset-x-0 top-0 h-11"
        />
      )}
      {choices.length > 1 && (
        <div
          role="group"
          aria-label="Workspaces"
          className="mb-1.5 flex flex-col items-center gap-1 border-b pb-2.5"
        >
          {choices.slice(0, 5).map((choice) => (
            <button
              key={choice.key}
              type="button"
              title={choice.name}
              aria-label={choice.name}
              aria-current={choice.here || undefined}
              onClick={(event) =>
                !choice.here && choice.open(event.metaKey || event.ctrlKey)
              }
              className="group/ws relative grid size-10 place-items-center rounded-xl aria-[current]:ring-2 aria-[current]:ring-foreground/70"
            >
              <WorkspaceMark
                name={choice.name}
                className="size-8 rounded-lg text-[14px] opacity-75 group-hover/ws:opacity-100 group-aria-[current]/ws:opacity-100"
              />
              {choice.unread && !choice.here && (
                <span className="absolute top-0.5 right-0.5 size-2 rounded-full bg-human ring-2 ring-sidebar" />
              )}
            </button>
          ))}
          {here && (
            <button
              type="button"
              title="New workspace"
              aria-label="New workspace"
              onClick={() => here.create()}
              className="grid size-7 place-items-center rounded-lg text-faint hover:bg-accent hover:text-foreground [&>svg]:size-4"
            >
              <PlusIcon />
            </button>
          )}
        </div>
      )}
      <nav
        aria-label="Places"
        className="flex min-h-0 flex-1 flex-col items-center gap-0.5 overflow-y-auto [scrollbar-width:none]"
      >
        {shown.map((place) => {
          const { to, label, icon: Icon } = place;
          return (
            <WithMenu
              key={to}
              entries={menu(place)}
              render={<NavLink to={to} end={to === "/"} className={item} />}
            >
              <Icon aria-hidden />
              <span className="max-w-full truncate px-0.5">{label}</span>
              {to === "/" && waiting > 0 && (
                <span
                  role="img"
                  aria-label={`${waiting} waiting for you`}
                  className="absolute top-1 right-2 rounded-full bg-sidebar px-0.5 text-[11.5px] font-semibold text-attention tabular-nums"
                >
                  {waiting}
                </span>
              )}
            </WithMenu>
          );
        })}
        <MorePlaces more={more} side="right">
          <button type="button" className={item}>
            <EllipsisIcon aria-hidden />
            More
          </button>
        </MorePlaces>
      </nav>
      <div className="flex flex-col items-center gap-1 pt-2 [&_button>span:last-child:not(:first-child)]:hidden">
        {foot}
      </div>
    </div>
  );
}

/** How near the fullest plan is to its end, as a ring. */
export function PlanRing({ most, title }: { most: number; title: string }) {
  return (
    <Link
      to="/usage"
      title={title}
      aria-label="Plans and usage"
      className="flex h-11 w-14 flex-col items-center justify-center gap-1 rounded-lg text-[11px] leading-none text-faint tabular-nums hover:bg-accent hover:text-foreground"
    >
      <svg viewBox="0 0 16 16" aria-hidden className="size-4.5 -rotate-90">
        <circle
          cx="8"
          cy="8"
          r="6.5"
          fill="none"
          strokeWidth="2"
          className="stroke-foreground/12"
        />
        <circle
          cx="8"
          cy="8"
          r="6.5"
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${most} 100`}
          className={cn(most >= 90 ? "stroke-human" : "stroke-foreground/60")}
        />
      </svg>
      {most}%
    </Link>
  );
}
