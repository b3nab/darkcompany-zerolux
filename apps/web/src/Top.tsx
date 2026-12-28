import type { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router";
import { ChevronDownIcon, SearchIcon } from "lucide-react";
import { cn } from "cn";
import type { Workspace } from "./api";
import { keyLabel } from "./app-menu";
import { windowDragProps } from "./desktop";
import { WorkspaceMenu } from "./Sidebar";
import type { PlaceAt } from "./Side";
import Counter from "./bits/Counter";
import { WindowControls } from "@/components/window-controls";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const SHOWN = 6;
const place =
  "relative flex h-full shrink-0 items-center gap-1.5 px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:text-foreground aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-2.5 aria-[current=page]:after:-bottom-px aria-[current=page]:after:h-0.5 aria-[current=page]:after:bg-foreground";

/** The window's head: the workspace, its places, what one looks for, what one begins, the person. */
export function Top({
  workspace,
  places,
  waiting,
  inset,
  search,
  make,
  person,
}: {
  workspace: Workspace;
  places: PlaceAt[];
  /** How many things wait for the person. */
  waiting: number;
  /** The system's window buttons lie over its start. */
  inset: boolean;
  search: () => void;
  make: ReactNode;
  person: ReactNode;
}) {
  const navigate = useNavigate();
  const shown = places.length > SHOWN ? places.slice(0, SHOWN - 1) : places;
  const more = places.slice(shown.length);
  return (
    <header
      {...windowDragProps()}
      className={cn(
        "flex h-12 shrink-0 items-center gap-1 border-b pr-2 pl-3",
        inset && "pl-20",
      )}
    >
      <span className="mr-3 max-w-56 min-w-0">
        <WorkspaceMenu workspace={workspace} />
      </span>
      <nav aria-label="Places" className="flex h-full min-w-0">
        {shown.map(({ to, label }) => (
          <NavLink key={to} to={to} end={to === "/"} className={place}>
            {label}
            {to === "/" && waiting > 0 && (
              <span
                role="img"
                aria-label={`${waiting} waiting for you`}
                className="font-semibold text-attention tabular-nums"
              >
                <Counter value={waiting} fontSize="1em" fade={0} />
              </span>
            )}
          </NavLink>
        ))}
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<button type="button" className={place} />}
            >
              More
              <ChevronDownIcon aria-hidden className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-44">
              {more.map(({ to, label, icon: Icon }) => (
                <DropdownMenuItem key={to} onClick={() => navigate(to)}>
                  <Icon />
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </nav>
      <button
        type="button"
        onClick={search}
        className="ml-auto flex h-8 w-52 min-w-9 shrink items-center gap-2 rounded-md px-2.5 text-[13px] text-faint ring-1 ring-border transition-colors hover:text-foreground hover:ring-input"
      >
        <SearchIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">Search</span>
        <kbd className="ml-auto font-sans text-[12px]">
          {keyLabel("CmdOrCtrl+K")}
        </kbd>
      </button>
      <span className="ml-1 flex shrink-0 items-center">{make}</span>
      {person}
      <WindowControls />
    </header>
  );
}
