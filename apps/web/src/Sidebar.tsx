import { Fragment, useEffect, useRef } from "react";
import { Link, NavLink, useMatch, useNavigate } from "react-router";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { Announcements, Modifier, UniqueIdentifier } from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { cn } from "cn";
import {
  BlocksIcon,
  BotIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MessagesSquareIcon,
  NetworkIcon,
  PhoneIcon,
  PlusIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SquareTerminalIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  creationDateLabel,
  homeLabel,
  isThread,
  needsYou,
  unreadIn,
  workspaceAge,
  useUiPieces,
} from "@zerolux/chat";
import { multiWorkspace } from "@zerolux/chat";
import type { Chat } from "@zerolux/chat";
import { activeActors } from "./api";
import type { Actor, Workspace } from "./api";
import { keyLabel, reportSections, runMenuCommand } from "./app-menu";
import { useAuthentication } from "./AuthGate";
import {
  desktopConnection,
  desktopSwitch,
  macKeys,
  useDesktopWorkspaces,
} from "./desktop";
import { pageOf, useElsewhere, useHere, WorkspaceMark } from "./instance";
import { pieceIcon } from "./extension-view";
import { SETTINGS, pagePath, pageSection } from "./shell";
import { stored } from "./stored";
import { Mark } from "@/components/brand";
import { ActorMark } from "@/components/presence";
import type { Tone } from "@/components/presence";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type Kernel = {
  tone: Tone;
  label: string;
  host: string;
  detail?: string;
  version?: string;
};

/** A section of the bar: one of ZeroLux's own, with its list, or a page an extension brings. */
export type Section = {
  /** Where it goes, which names it in the order kept. */
  to: string;
  end?: boolean;
  icon: LucideIcon;
  label: string;
  count?: number;
  attention?: boolean;
  /** Its list in the first column: an extension's page has its Split's. */
  list?: string;
  /** Whether it has a page of its own besides its list. */
  page: boolean;
};

/**
 * The bar's sections: ZeroLux's own, each with its list, then the pages the workspace's
 * extensions bring, each with the list its Split shows.
 */
export function useSections(
  chat: Chat,
  me: string | undefined,
  enabled: boolean,
): Section[] {
  const pages = useUiPieces("page", undefined, enabled);
  const unread = chat.conversations.filter(
    (c) => !isThread(c) && unreadIn(c) > 0,
  ).length;
  return [
    {
      to: "/",
      end: true,
      icon: LayoutDashboardIcon,
      label: homeLabel(),
      list: "tonight",
      page: true,
    },
    {
      to: "/console",
      icon: SquareTerminalIcon,
      label: "Console",
      list: "console",
      page: false,
    },
    {
      to: "/agents",
      icon: BotIcon,
      label: "Agents",
      // What waits for you, an agent's or your own session's.
      count: needsYou(chat, me).length,
      attention: true,
      list: "agents",
      page: false,
    },
    {
      to: "/chats",
      icon: MessagesSquareIcon,
      label: "Chat",
      count: unread,
      list: "chat",
      page: false,
    },
    {
      to: "/meetings",
      icon: PhoneIcon,
      label: "Meetings",
      list: "meetings",
      page: true,
    },
    { to: "/team", icon: UsersIcon, label: "Team", list: "team", page: true },
    { to: "/org", icon: NetworkIcon, label: "Org", list: "org", page: true },
    ...pages.map((piece) => {
      const list = pageSection(piece.extension, piece.name);
      return {
        to: pagePath(list),
        icon: pieceIcon(piece),
        label: piece.title,
        list,
        page: true,
      };
    }),
    { to: "/extensions", icon: BlocksIcon, label: "Extensions", page: true },
  ];
}

/** What the bar does with the first column: the list held, and the one shown in passing. */
export type Lists = {
  pinned: string;
  peek?: string;
  setPeek: (section?: string) => void;
  pin: (section: string) => void;
};

/**
 * The workspace's bar, as in VS Code: one icon per section, and at the bottom the settings.
 * The pointer on a section's icon shows its list in the first column; a click holds it there,
 * and opens the section's page where it has one. In the menu a phone opens (`lists` absent),
 * every icon goes to its section.
 */
export function Sidebar({
  sections,
  lists,
  mark = true,
}: {
  sections: Section[];
  lists?: Lists;
  /** ZeroLux's mark above the sections, where the window's title bar does not span it. */
  mark?: boolean;
}) {
  return (
    <nav
      aria-label="Workspace"
      className="flex min-h-0 flex-1 flex-col items-center gap-1 pb-2"
    >
      {/* As tall as the page's header, so their lines meet. */}
      {mark ? (
        <Link
          to="/"
          aria-label="ZeroLux home"
          className="mb-1 grid h-12 w-full shrink-0 place-items-center border-b"
        >
          <Mark className="size-6" />
        </Link>
      ) : (
        <span className="h-1 shrink-0" />
      )}
      <Sections sections={sections} lists={lists} />
      <div className="mt-auto flex flex-col items-center gap-1 pt-4">
        <NavLink
          to={SETTINGS}
          aria-label="Settings"
          title="Settings"
          className={cn(item, "aria-[current=page]:text-foreground")}
        >
          <SettingsIcon aria-hidden />
        </NavLink>
      </div>
    </nav>
  );
}

const item =
  "relative grid size-9.5 shrink-0 place-items-center rounded-[9px] text-muted-foreground outline-none transition-[color,background-color,scale,box-shadow] hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&>svg]:size-4.5";

const order = stored<string[]>(
  "zerolux-bar-order",
  [],
  (value): value is string[] =>
    Array.isArray(value) && value.every((to) => typeof to === "string"),
);

/**
 * The sections in the order the person put them; one never placed, as a page of an extension
 * just installed, stays after the section it follows in `sections`.
 */
export function arranged(sections: string[], kept: string[]) {
  const placed = kept.filter((to) => sections.includes(to));
  sections.forEach((to, at) => {
    if (!placed.includes(to))
      placed.splice(at && placed.indexOf(sections[at - 1]!) + 1, 0, to);
  });
  return placed;
}

// Along the bar only.
const alongTheBar: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/**
 * The sections, each moved where the person wants it, as icons in the Dock: dragged, or
 * picked up with Space and moved with the arrows. Enter and a click still open them.
 */
function Sections({ sections, lists }: { sections: Section[]; lists?: Lists }) {
  const placed = arranged(
    sections.map((section) => section.to),
    order.use(),
  );
  const named = (id: UniqueIdentifier) =>
    sections.find((section) => section.to === id)?.label ?? "";
  // The desktop's menu opens them by their place, with ⌘1…9.
  useEffect(() =>
    reportSections(placed.map((to) => ({ path: to, label: named(to) }))),
  );
  const at = (id: UniqueIdentifier) =>
    `${placed.indexOf(String(id)) + 1} of ${placed.length}`;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${named(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${named(active.id)} is at ${at(over.id)}.` : undefined,
    onDragEnd: ({ active, over }) =>
      `${named(active.id)} dropped${over ? ` at ${at(over.id)}` : ""}.`,
    onDragCancel: ({ active }) => `${named(active.id)} put back.`,
  };
  const sensors = useSensors(
    // A few pixels first: a click opens the section.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Enter follows the link.
      keyboardCodes: { start: ["Space"], end: ["Space"], cancel: ["Escape"] },
    }),
  );
  // The click that ends a drag by the pointer does not open the section.
  const dragged = useRef(false);
  return (
    <div
      className="flex flex-col items-center gap-0.5"
      onPointerDownCapture={() => {
        dragged.current = false;
      }}
      onClickCapture={(event) => {
        if (dragged.current) event.preventDefault();
        dragged.current = false;
      }}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[alongTheBar]}
        accessibility={{ announcements }}
        onDragStart={({ activatorEvent }) => {
          dragged.current = activatorEvent instanceof PointerEvent;
        }}
        onDragEnd={({ active, over }) => {
          if (over && active.id !== over.id)
            order.set(
              arrayMove(
                placed,
                placed.indexOf(String(active.id)),
                placed.indexOf(String(over.id)),
              ),
            );
        }}
      >
        <SortableContext items={placed} strategy={verticalListSortingStrategy}>
          {placed.map((to) => (
            <Item
              key={to}
              section={sections.find((s) => s.to === to)!}
              lists={lists}
            />
          ))}
        </SortableContext>
      </DndContext>
    </div>
  );
}

function Item({ section, lists }: { section: Section; lists?: Lists }) {
  const { to, end, icon: Icon, label, count, attention, list, page } = section;
  const at = useMatch({ path: to, end: !!end }) !== null;
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: to });
  // With lists beside it, a section's icon is lit for the list held, not for the page open;
  // a page without a list, or the menu a phone opens, for the page.
  const held = lists && list ? lists.pinned === list : at;
  return (
    <Link
      ref={setNodeRef}
      to={to}
      {...listeners}
      // A link stays one: only how to move it is added.
      aria-describedby={attributes["aria-describedby"]}
      aria-label={label}
      aria-current={held ? "page" : undefined}
      title={label}
      draggable={false}
      data-dragging={isDragging || undefined}
      data-peek={(lists && list && lists.peek === list && !held) || undefined}
      style={{
        transform: transform
          ? `translate3d(0, ${transform.y}px, 0)`
          : undefined,
        transition,
      }}
      onPointerEnter={() => list && lists?.setPeek(list)}
      onFocus={() => list && lists?.setPeek(list)}
      onClick={(event) => {
        if (!lists || !list) return;
        lists.pin(list);
        // A section that is its list alone goes nowhere: the tabs stay as they are.
        if (!page) event.preventDefault();
      }}
      className={cn(
        item,
        "aria-[current=page]:bg-accent aria-[current=page]:text-foreground data-dragging:z-10 data-dragging:scale-110 data-dragging:bg-accent data-dragging:shadow-lg data-peek:text-foreground data-peek:outline data-peek:outline-1 data-peek:-outline-offset-1 data-peek:outline-faint data-peek:outline-dashed",
      )}
    >
      <Icon aria-hidden />
      {!!count && (
        <span
          data-attention={attention || undefined}
          className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-foreground px-1 font-mono text-[10px] font-medium text-background tabular-nums data-attention:bg-primary data-attention:text-primary-foreground data-attention:shadow-[0_0_10px_-2px_var(--color-human)]"
        >
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

/** A count of requests, as on the bar. */
function Count({ count }: { count: number }) {
  return (
    <span className="grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 font-mono text-[10px] font-medium text-primary-foreground tabular-nums">
      {count > 99 ? "99+" : count}
    </span>
  );
}

const unreadDot = "size-1.5 shrink-0 rounded-full bg-foreground";

/** A workspace, or another computer's ZeroLux, to go to from the menu, with what waits there. */
type Choice = {
  key: string;
  name: string;
  here: boolean;
  requests: number;
  unread?: boolean;
  /** Its page, for a new tab with ⌘ or Ctrl. */
  href?: string;
  /** Opens it instead of this one, or in a new window. */
  open: (newWindow: boolean) => void;
};

/**
 * Where to go: the account's workspaces on this kernel and, in the desktop app, the other
 * computers' ZeroLux it reaches.
 */
function useChoices(): { label: string; choices: Choice[] }[] {
  const here = useHere();
  const elsewhere = useElsewhere(here);
  const desktop = useDesktopWorkspaces();
  const others = desktop.filter((one) => !one.here);
  const own = desktop.find((one) => one.here);
  const groups: { label: string; choices: Choice[] }[] = [];
  if (here && (here.workspaces.length > 1 || others.length > 0))
    groups.push({
      label: own
        ? (own.computer ?? "This computer")
        : (globalThis.location?.host ?? ""),
      choices: here.workspaces.map((workspace) => ({
        key: workspace.id,
        name: workspace.name,
        here: workspace.id === here.workspace.id,
        requests: elsewhere[workspace.id]?.requests ?? 0,
        unread: (elsewhere[workspace.id]?.unread ?? 0) > 0,
        href: desktopConnection() ? undefined : `${pageOf(workspace)}/`,
        open: (newWindow) => here.open(workspace, newWindow),
      })),
    });
  if (others.length > 0)
    groups.push({
      label: "Other computers",
      choices: others.map((one) => ({
        key: one.profile,
        name: one.name,
        here: false,
        requests: one.requests,
        open: (newWindow) =>
          void desktopSwitch(one.profile, newWindow).catch(() => {}),
      })),
    });
  return groups;
}

/**
 * The workspace you are in, how old it is and how many work in it; and the others, each with
 * what waits in it, to go to here, or with ⌘ or Ctrl in a new window or tab.
 */
export function WorkspaceMenu({ workspace }: { workspace: Workspace }) {
  const navigate = useNavigate();
  const here = useHere();
  const groups = useChoices();
  const all = groups.flatMap((group) => group.choices);
  const members = activeActors(workspace.actors).length;
  const info = workspace.workspace;
  const { name } = info;
  const line = `${workspaceAge(info)} · ${members} member${members === 1 ? "" : "s"}`;
  const others = all.filter((choice) => !choice.here);
  const requests = others.reduce((sum, choice) => sum + choice.requests, 0);
  const unread = others.some((choice) => choice.unread);
  const key = macKeys() ? "⌃" : "Alt+";
  const desktop = !!desktopConnection();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            title={`${name} · ${line}${requests ? ` · ${requests} waiting elsewhere` : ""}`}
            className="flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 transition-colors hover:bg-accent aria-expanded:bg-accent"
          />
        }
      >
        <WorkspaceMark name={name} />
        <span className="truncate text-[13.5px] font-semibold">{name}</span>
        {requests > 0 ? (
          <Count count={requests} />
        ) : (
          unread && <span aria-hidden className={unreadDot} />
        )}
        <ChevronsUpDownIcon
          aria-hidden
          className="size-3.5 shrink-0 text-faint"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col gap-0.5">
            <span className="truncate text-[13.5px] font-semibold text-foreground">
              {name}
            </span>
            <span
              title={creationDateLabel(info)}
              className="truncate font-mono text-[11px] font-normal"
            >
              {line}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuItem onClick={() => navigate("/team")}>
            <UsersIcon />
            Team
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate("/team/hire")}>
            <UserPlusIcon />
            Hire an agent
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {groups.map((group) => (
          <Fragment key={group.label}>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="truncate font-mono text-[11px] font-normal">
                {group.label}
              </DropdownMenuLabel>
              {group.choices.map((choice) => {
                const at = all.indexOf(choice);
                return (
                  <DropdownMenuItem
                    key={choice.key}
                    render={
                      choice.href && !choice.here ? (
                        <a href={choice.href} />
                      ) : undefined
                    }
                    onClick={(event) => {
                      if (choice.here) return;
                      event.preventDefault();
                      choice.open(event.metaKey || event.ctrlKey);
                    }}
                  >
                    <WorkspaceMark name={choice.name} className="size-5" />
                    <span className="truncate">{choice.name}</span>
                    <span className="ml-auto flex items-center gap-1.5">
                      {choice.requests > 0 && !choice.here && (
                        <Count count={choice.requests} />
                      )}
                      {choice.unread && !choice.here && (
                        <span aria-label="Unread" className={unreadDot} />
                      )}
                      {choice.here && <CheckIcon aria-label="Open" />}
                      {at < 9 && (
                        <DropdownMenuShortcut>
                          {key}
                          {at + 1}
                        </DropdownMenuShortcut>
                      )}
                    </span>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          </Fragment>
        ))}
        {(desktop || (here && multiWorkspace(here.health))) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {here && multiWorkspace(here.health) && (
                <DropdownMenuItem onClick={() => here.create()}>
                  <PlusIcon />
                  New Workspace…
                </DropdownMenuItem>
              )}
              {desktop && (
                <DropdownMenuItem
                  onClick={() => runMenuCommand("manage-workspaces")}
                >
                  <SlidersHorizontalIcon />
                  Manage Workspaces…
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const light: Record<Tone, string> = {
  working: "bg-success shadow-[0_0_6px_var(--color-success)]",
  connected: "bg-success shadow-[0_0_6px_var(--color-success)]",
  connecting: "animate-pulse bg-faint",
  attention: "bg-destructive",
  stopped: "bg-faint",
};

/**
 * The window's status bar, as in VS Code's: whether ZeroLux answers and its version, with the
 * computer it runs on on hover; and at its end that computer by its name, with whether other
 * devices reach it, which leads to its settings.
 */
export function StatusBar({
  kernel,
  computer,
}: {
  kernel: Kernel;
  computer?: { id: string; name: string; access: boolean };
}) {
  return (
    <footer
      role="status"
      data-tone={kernel.tone}
      title={[kernel.host, kernel.detail].filter(Boolean).join(" · ")}
      className="col-span-full flex h-6 min-w-0 shrink-0 items-center gap-3 overflow-hidden border-t border-sidebar-border bg-sidebar px-3 text-[11.5px] text-muted-foreground"
    >
      <span className="flex shrink-0 items-center gap-1.5">
        <span
          aria-hidden
          className={cn("size-1.5 rounded-full", light[kernel.tone])}
        />
        {kernel.label}
      </span>
      {kernel.version && (
        <span className="min-w-0 truncate font-mono text-faint">
          v{kernel.version}
        </span>
      )}
      {computer && (
        <Link
          to={`${SETTINGS}/computers/${computer.id}`}
          className="ml-auto min-w-0 truncate outline-none hover:text-foreground focus-visible:underline"
        >
          {computer.name} · Network access {computer.access ? "on" : "off"}
        </Link>
      )}
    </footer>
  );
}

/** You: the settings, and signing out. */
export function UserMenu({ owner, owns }: { owner: Actor; owns: boolean }) {
  const navigate = useNavigate();
  const authentication = useAuthentication();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`${owner.name}, settings`}
            title={owner.name}
            className="ml-1 rounded-full transition-opacity hover:opacity-80"
          />
        }
      >
        <ActorMark kind="human" name={owner.name} className="size-7" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col gap-0.5">
            <span className="truncate text-[13px] font-medium text-foreground">
              {owner.name}
            </span>
            <span className="text-[11.5px] font-normal">
              {owns ? "Owner" : "Member"}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuItem onClick={() => navigate(SETTINGS)}>
            <SettingsIcon />
            Settings
            <DropdownMenuShortcut>
              {keyLabel("CmdOrCtrl+,")}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuGroup>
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
  );
}
