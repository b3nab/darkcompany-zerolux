import { useMemo } from "react";
import type { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router";
import {
  BlocksIcon,
  BotIcon,
  ChartNoAxesColumnIcon,
  EllipsisIcon,
  HouseIcon,
  KeyboardIcon,
  LogOutIcon,
  MessageSquareIcon,
  PanelLeftIcon,
  PhoneIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SquareTerminalIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "cn";
import { useUiPieces } from "@zerolux/chat";
import type { Actor, Workspace } from "./api";
import { keyLabel } from "./app-menu";
import { useAuthentication } from "./AuthGate";
import { desktopConnection, windowDragProps } from "./desktop";
import { pieceIcon } from "./extension-view";
import { WorkspaceMenu } from "./Sidebar";
import type { Kernel } from "./Sidebar";
import { SETTINGS, pagePath, pageSection } from "./shell";
import { UpdateButton } from "./Updates";
import { ActorMark } from "@/components/presence";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuGroup,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface PlaceAt {
  to: string;
  label: string;
  icon: LucideIcon;
}
/** The workspace's places besides what one talks with: the home, its people, its extensions' pages. */
export function usePlaces(enabled: boolean): PlaceAt[] {
  const pages = useUiPieces("page", undefined, enabled);
  return useMemo(
    () => [
      { to: "/", label: "Home", icon: HouseIcon },
      { to: "/org", label: "People", icon: UsersIcon },
      ...pages.map((piece) => ({
        to: pagePath(pageSection(piece.extension, piece.name)),
        label: piece.title,
        icon: pieceIcon(piece),
      })),
    ],
    [pages],
  );
}

const SHOWN = 6;
const place =
  "relative flex h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md text-[10.5px] tracking-[-0.01em] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:text-foreground aria-[current=page]:[&>svg]:stroke-[2.2] aria-expanded:bg-accent [&>svg]:size-4.25";

/** The window's one side: where one is, what one looks for, the places, and the list. */
export function Side({
  workspace,
  places,
  waiting,
  inset,
  close,
  search,
  make,
  footer,
  dock,
  children,
}: {
  workspace: Workspace;
  places: PlaceAt[];
  /** How many requests wait for the person: on the home. */
  waiting: number;
  /** The system's window buttons lie over its first row. */
  inset: boolean;
  close: () => void;
  search: () => void;
  make: ReactNode;
  footer: ReactNode;
  /** On a phone the side is the first screen: where work begins stands at its foot, and the
   * person at its head. */
  dock?: ReactNode;
  children: ReactNode;
}) {
  const shown = places.length > SHOWN ? places.slice(0, SHOWN - 1) : places;
  const more = places.slice(shown.length);
  const navigate = useNavigate();
  return (
    <aside className="flex min-h-0 flex-1 flex-col">
      <div
        {...windowDragProps()}
        className={cn(
          "flex h-12 shrink-0 items-center gap-1 pr-2 pl-2",
          inset && "pl-20",
        )}
      >
        <span className="min-w-0 flex-1">
          <WorkspaceMenu workspace={workspace} />
        </span>
        {dock && footer}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Hide the list"
          title="Hide the list"
          onClick={close}
          className="text-faint max-md:hidden"
        >
          <PanelLeftIcon />
        </Button>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 px-2.5 pb-1.5">
        <button
          type="button"
          onClick={search}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-accent px-2.5 text-[13px] text-faint transition-colors hover:text-muted-foreground"
        >
          <SearchIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">Search</span>
          <kbd className="ml-auto font-sans text-[11.5px]">
            {keyLabel("CmdOrCtrl+K")}
          </kbd>
        </button>
        {make}
      </div>
      <nav aria-label="Places" className="flex shrink-0 px-1.5 pb-1">
        {shown.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === "/"} className={place}>
            <Icon aria-hidden />
            <span className="max-w-full truncate">{label}</span>
            {to === "/" && waiting > 0 && (
              <span
                role="img"
                aria-label={`${waiting} waiting for you`}
                className="absolute top-0.5 left-1/2 ml-1 grid h-4 min-w-4 place-items-center rounded-full bg-attention px-1 text-[10px] font-semibold text-background tabular-nums"
              >
                {waiting}
              </span>
            )}
          </NavLink>
        ))}
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<button type="button" className={place} />}
            >
              <EllipsisIcon aria-hidden />
              More
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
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
      {children}
      {dock ? <div className="shrink-0 px-3 pt-1 pb-3">{dock}</div> : footer}
    </aside>
  );
}

/** Everything one can begin. */
export function MakeMenu({
  starts,
  begin,
}: {
  starts: boolean;
  begin: () => void;
}) {
  const navigate = useNavigate();
  const one = (icon: ReactNode, label: string, to: string, keys?: string) => (
    <DropdownMenuItem onClick={() => navigate(to)}>
      {icon}
      {label}
      {keys && <DropdownMenuShortcut>{keyLabel(keys)}</DropdownMenuShortcut>}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="New"
            title="New"
            className="size-8 shrink-0 rounded-lg bg-foreground text-background hover:bg-foreground/85 hover:text-background aria-expanded:bg-foreground aria-expanded:text-background"
          />
        }
      >
        <PlusIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {starts && (
          <DropdownMenuItem onClick={begin}>
            <SquareTerminalIcon />
            Session
            <DropdownMenuShortcut>
              {keyLabel(desktopConnection() ? "CmdOrCtrl+N" : "CmdOrCtrl+I")}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        {one(<MessageSquareIcon />, "Chat", "/chats/new", "CmdOrCtrl+Shift+N")}
        {one(<PhoneIcon />, "Meeting", "/meetings?new")}
        <DropdownMenuSeparator />
        {starts && one(<BotIcon />, "Agent", "/org/hire")}
        {one(<UserPlusIcon />, "Person", "/org?invite")}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const light: Record<Kernel["tone"], string> = {
  connected: "bg-success",
  connecting: "animate-pulse bg-faint",
  attention: "bg-destructive",
};

/** The person: the settings, plans, help and signing out; and whether their computer answers. */
export function Foot({
  me,
  owns,
  kernel,
  computer,
  voice,
  shortcuts,
}: {
  me: Actor;
  owns: boolean;
  kernel: Kernel;
  computer?: { id: string; name: string; access: boolean };
  voice: ReactNode;
  shortcuts: () => void;
}) {
  const navigate = useNavigate();
  const authentication = useAuthentication();
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 px-2 max-md:px-0">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-left transition-colors hover:bg-accent aria-expanded:bg-accent"
            />
          }
        >
          <span className="relative">
            <ActorMark
              kind="human"
              name={me.name}
              className="size-6 text-[10px]"
            />
            <span
              aria-hidden
              className={cn(
                "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-sidebar",
                light[kernel.tone],
              )}
            />
          </span>
          <span className="flex min-w-0 flex-col max-md:hidden">
            <span className="truncate text-[13px] leading-4 font-medium">
              {me.name}
            </span>
            {kernel.tone !== "connected" && (
              <span
                role="status"
                className="truncate text-[11.5px] leading-4 text-faint"
              >
                {kernel.label}
              </span>
            )}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex flex-col gap-0.5 font-normal">
              <span className="text-[13px] font-medium text-foreground">
                {me.name}
              </span>
              <span className="text-[11.5px]">
                {owns ? "Owner" : "Member"} · {kernel.label}
                {kernel.version && ` · v${kernel.version}`}
              </span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate(SETTINGS)}>
            <SettingsIcon />
            Settings
            <DropdownMenuShortcut>
              {keyLabel("CmdOrCtrl+,")}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate("/usage")}>
            <ChartNoAxesColumnIcon />
            Plans and usage
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate("/extensions")}>
            <BlocksIcon />
            Extensions
          </DropdownMenuItem>
          {computer && (
            <DropdownMenuItem
              onClick={() => navigate(`${SETTINGS}/computers/${computer.id}`)}
            >
              <span
                aria-hidden
                className={cn(
                  "mx-1 size-2 rounded-full",
                  computer.access ? "bg-success" : "bg-faint/50",
                )}
              />
              <span className="truncate">
                {computer.name}, network {computer.access ? "on" : "off"}
              </span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={shortcuts}>
            <KeyboardIcon />
            Keyboard shortcuts
          </DropdownMenuItem>
          {authentication && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={authentication.busy}
                onClick={() => void authentication.signOut()}
              >
                <LogOutIcon />
                Sign out
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <UpdateButton />
      {voice}
    </div>
  );
}
