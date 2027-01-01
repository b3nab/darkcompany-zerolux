import { Fragment, useCallback, useState } from "react";
import type { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router";
import {
  BlocksIcon,
  EllipsisIcon,
  MessagesSquareIcon,
  PhoneIcon,
  PlusIcon,
  SquareTerminalIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { column } from "./List";
import type { Listed } from "./List";
import { windowDragProps } from "./desktop";
import { MenuButton } from "./app-menu";
import { cn } from "cn";
import { useHere, WorkspaceMark } from "./instance";
import { WithMenu } from "./native-menus";
import type { PlaceAt } from "./Side";
import { useChoices } from "./WorkspaceMenu";
import { UpdateButton } from "./Updates";
import { stored } from "./stored";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The places one keeps out of the bar: they stay under More. */
const hiddenPlaces = stored<string[]>(
  "zerolux-bar-hidden",
  [],
  (kept): kept is string[] =>
    Array.isArray(kept) && kept.every((one) => typeof one === "string"),
);

/** Which places stand in the bar: those one keeps, as far as there is room; the rest are under More. */
function usePlacesShown(places: PlaceAt[], room: number) {
  const hidden = hiddenPlaces.use();
  const kept = places.filter(({ to }) => !hidden.includes(to));
  const away = places.filter(({ to }) => hidden.includes(to));
  // More takes a place of its own, once there is something under it.
  const fit =
    kept.length <= room - (away.length ? 1 : 0)
      ? kept.length
      : Math.max(1, room - 1);
  return { shown: kept.slice(0, fit), more: [...kept.slice(fit), ...away] };
}

/** What a place's own menu does with it. */
const placeMenu = (place: PlaceAt) =>
  place.to === "/"
    ? []
    : [
        {
          title: "Keep under More",
          icon: "eye-off",
          onPress: () =>
            hiddenPlaces.set([...hiddenPlaces.current(), place.to]),
        },
      ];

/** The places there is no room for, and those kept away. */
function MorePlaces({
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
  const hidden = hiddenPlaces.use();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={children} />
      <DropdownMenuContent side={side} align="start" className="w-56">
        {more.map(({ to, label, icon: Icon }) => (
          <Fragment key={to}>
            <DropdownMenuItem onClick={() => navigate(to)}>
              <Icon />
              {label}
            </DropdownMenuItem>
            {hidden.includes(to) && (
              <DropdownMenuItem
                onClick={() =>
                  hiddenPlaces.set(
                    hiddenPlaces.current().filter((one) => one !== to),
                  )
                }
              >
                <PlusIcon />
                Put {label} in the bar
              </DropdownMenuItem>
            )}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const item =
  "relative flex h-13 w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-lg text-[10.5px] tracking-[-0.01em] leading-none text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:bg-foreground/9 aria-[current=page]:text-foreground aria-expanded:bg-accent [&>svg]:size-5 [&>svg]:stroke-[1.6]";

/** What the column beside the pages can list, each with its own button. */
const lists: [Listed, string, LucideIcon][] = [
  ["sessions", "Sessions", SquareTerminalIcon],
  ["chats", "Chats", MessagesSquareIcon],
  ["meetings", "Meetings", PhoneIcon],
];

/**
 * A bar of its own for where one can go: the workspaces, their places and the person. It stays
 * when the list is hidden, and leaves the list the whole height.
 */
export function Rail({
  places,
  waiting,
  unread,
  live,
  open,
  showList,
  proposals,
  inset,
  foot,
}: {
  places: PlaceAt[];
  waiting: number;
  /** The chats with something new, and the meetings going on. */
  unread: number;
  live: number;
  /** The list stands beside the pages. */
  open: boolean;
  /** Shows the list, or puts it away when it is the one shown. */
  showList: (shown: boolean) => void;
  /** What agents and people propose, not looked at yet. */
  proposals: number;
  /** The system's window buttons lie over its start. */
  inset: boolean;
  foot: ReactNode;
}) {
  const here = useHere();
  // As many as the bar has room for, its last one kept for the extensions.
  const [room, setRoom] = useState(99);
  const measure = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const seen = new ResizeObserver(() =>
      setRoom(Math.floor((el.clientHeight + 2) / 54) - 1),
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // The lists stand first, whatever the room.
  const { shown, more } = usePlacesShown(places, room - lists.length);
  const listed = column.use();
  const choices = useChoices().flatMap((group) => group.choices);
  const placeButton = (place: PlaceAt) => {
    const { to, label, icon: Icon } = place;
    return (
      <WithMenu
        key={to}
        entries={placeMenu(place)}
        render={<NavLink to={to} end={to === "/"} className={item} />}
      >
        <Icon aria-hidden />
        <span className="max-w-full truncate">{label}</span>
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
  };
  return (
    <div
      className="relative z-20 flex w-(--rail) shrink-0 flex-col items-center border-r bg-sidebar pb-2"
      style={{ paddingTop: inset ? 44 : 8 }}
    >
      {inset && (
        <span
          {...windowDragProps()}
          className="absolute inset-x-0 top-0 h-11"
        />
      )}
      <MenuButton />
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
              onAuxClick={(event) => {
                if (!choice.here && event.button === 1) choice.open(true);
              }}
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
        ref={measure}
        aria-label="Places"
        className="flex min-h-0 w-full flex-1 flex-col items-center gap-0.5 overflow-hidden"
      >
        {shown.slice(0, 1).map(placeButton)}
        {lists.map(([id, label, Icon]) => {
          const on = open && listed === id;
          const count = id === "chats" ? unread : id === "meetings" ? live : 0;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              onClick={() => {
                column.set(id);
                showList(!on);
              }}
              className={cn(
                item,
                "aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:before:absolute aria-pressed:before:inset-y-2 aria-pressed:before:-left-1 aria-pressed:before:w-[3px] aria-pressed:before:rounded-r-full aria-pressed:before:bg-foreground",
              )}
            >
              <Icon aria-hidden />
              {label}
              {count > 0 && (
                <span
                  role="img"
                  aria-label={
                    id === "chats"
                      ? `${count} with something new`
                      : `${count} live`
                  }
                  className={cn(
                    "absolute top-1 right-2 rounded-full bg-sidebar px-0.5 text-[11.5px] font-semibold tabular-nums",
                    id === "chats" ? "text-attention" : "text-agent-foreground",
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
        <span aria-hidden className="my-1.5 h-px w-8 shrink-0 bg-border" />
        {shown.slice(1).map(placeButton)}
        {more.length > 0 && (
          <MorePlaces more={more} side="right">
            <button type="button" className={item}>
              <EllipsisIcon aria-hidden />
              More
            </button>
          </MorePlaces>
        )}
        <NavLink to="/extensions" className={item}>
          <BlocksIcon aria-hidden />
          <span className="max-w-full truncate">Extensions</span>
          {proposals > 0 && (
            <span
              role="img"
              aria-label={`${proposals} proposed`}
              className="absolute top-1 right-2 rounded-full bg-sidebar px-0.5 text-[11.5px] font-semibold text-attention tabular-nums"
            >
              {proposals}
            </span>
          )}
        </NavLink>
      </nav>
      <div className="flex flex-col items-center pt-2 empty:hidden">
        <UpdateButton place={item} />
      </div>
      <div className="flex flex-col items-center gap-1 [&_button>span:last-child:not(:first-child)]:hidden">
        {foot}
      </div>
    </div>
  );
}
