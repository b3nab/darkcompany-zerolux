import { Fragment, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import {
  ArchiveIcon,
  CheckIcon,
  ChevronRightIcon,
  Columns2Icon,
  EllipsisIcon,
  FolderIcon,
  ListFilterIcon,
  PhoneIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  agentMembers,
  chatPreview,
  consoleRows,
  dayGroup,
  folderName,
  foldStarted,
  harnessLabels,
  liveMeeting,
  permissionShown,
  rowLine,
  rowTime,
  sessionAccess,
  sessionMenu,
  sessionName,
  startedAbove,
  unreadIn,
  useMeetings,
} from "@zerolux/chat";
import type {
  Approval,
  Chat,
  Conversation,
  DiscoveredSession,
  Host,
  Perform,
  SessionMenuEntry,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { useMe } from "./AuthGate";
import { RowMark } from "./Console";
import { MenuEntries, WithMenu } from "./native-menus";
import { MD, useMedia } from "./media";
import { stored } from "./stored";
import { workIn } from "./new-work";
import { setDensity, useDensity } from "@/components/density";
import { ActorMark } from "@/components/presence";
import { Working } from "@/components/working";
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@/components/ui/preview-card";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** What the list shows: everything one talks with, or one kind of it. */
const kinds = {
  all: "Everything",
  sessions: "Sessions",
  chats: "Chats",
} as const;
type Kind = keyof typeof kinds;
type View = { kind: Kind; folders: boolean };
const view = stored<View>(
  "zerolux-list",
  { kind: "all", folders: false },
  (kept): kept is View =>
    typeof kept === "object" &&
    kept !== null &&
    (kept as View).kind in kinds &&
    typeof (kept as View).folders === "boolean",
);
/** The sessions whose own started ones show under them. */
const unfolded = stored<string[]>(
  "zerolux-list-open",
  [],
  (kept): kept is string[] =>
    Array.isArray(kept) && kept.every((one) => typeof one === "string"),
);

type Group = "pinned" | "you" | "working" | ReturnType<typeof dayGroup>;
const groups: Record<Group, string> = {
  pinned: "Pinned",
  you: "For you",
  working: "Working",
  today: "Today",
  yesterday: "Yesterday",
  week: "Last 7 days",
  older: "Older",
};
const order = Object.keys(groups) as Group[];

interface Row {
  key: string;
  to: string;
  group: Group;
  at: number;
  depth: number;
  mark: React.ReactNode;
  title: string;
  /** What it says or asks: only what waits for the person says it. */
  line?: string;
  tone?: "asks" | "failed";
  asks?: Approval;
  /** At its end, in place of its time. */
  end?: React.ReactNode;
  strong?: boolean;
  about: string;
  folder?: string;
  menu?: (from: boolean) => SessionMenuEntry[];
  started?: { count: number; open: boolean; state: React.ReactNode };
}

/**
 * Everything one talks with, in one list: sessions with and without an agent, people, groups and
 * meetings. What waits for the person comes first and says why; what works comes next; the
 * rest is by when it last moved, a line each.
 */
export function List({
  chat,
  actors,
  natives,
  hosts,
  perform,
  beside,
}: {
  chat: Chat;
  actors: Actor[];
  natives: DiscoveredSession[];
  hosts?: Host[];
  perform: Perform;
  /** Opens a page beside the one shown. */
  beside: (path: string) => void;
}) {
  const { me } = useMe(actors);
  const { kind, folders } = view.use();
  const [archived, setArchived] = useState(false);
  const opened = unfolded.use();
  const density = useDensity();
  const narrow = !useMedia(MD);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const live = useMeetings(true).meetings;
  const name = (id: string) =>
    actors.find((a) => a.id === id)?.name ?? "Former member";
  const actor = (id?: string | null) => actors.find((a) => a.id === id);

  const mine = chat.sessions.filter((s) => !!s.archived_at === archived);
  const listed =
    kind === "chats"
      ? []
      : consoleRows({
          sessions: mine,
          approvals: chat.approvals,
          chat,
          natives: archived ? [] : natives,
          live: !archived,
        });
  const shown = /\/console\/(native\/)?([^/]+)\/?$/.exec(pathname);
  const front =
    shown && (shown[1] ? "native:" : "") + decodeURIComponent(shown[2]!);
  const above = front ? startedAbove(listed, front).join(" ") : "";
  useEffect(() => {
    const closed = above
      .split(" ")
      .filter((key) => key && !unfolded.current().includes(key));
    if (closed.length) unfolded.set([...unfolded.current(), ...closed]);
  }, [above]);

  const sessions = foldStarted(listed, new Set(opened)).map((one): Row => {
    const { session } = one;
    const started = one.started && {
      ...one.started,
      state: one.started.state !== "idle" && !one.started.open && (
        <RowMark state={one.started.state} />
      ),
    };
    if (!session) {
      const native = one.kind === "native" ? one.native : undefined;
      return {
        key: one.key,
        to: `/console/native/${encodeURIComponent(native!.id)}`,
        group: dayGroup(one.at),
        at: one.at ?? 0,
        depth: 0,
        mark: (
          <HarnessMark
            harness={native!.harness}
            className="size-5 text-faint opacity-60"
          />
        ),
        title: native!.title || "Untitled session",
        about: `${harnessLabels[native!.harness]} in your terminal\n${native!.workspace}`,
        folder: native!.workspace,
      };
    }
    const agent = actor(session.actor_id);
    const asks = chat.approvals.find(
      (a) => a.session_id === session.id && a.status === "pending",
    );
    return {
      key: one.key,
      to: `/console/${session.id}`,
      group: session.pinned_at
        ? "pinned"
        : one.state === "asks" ||
            one.state === "unseen" ||
            // A failure is news until it is looked at.
            (one.state === "failed" && (session.seen_at ?? 0) < one.at!)
          ? "you"
          : one.state === "running"
            ? "working"
            : dayGroup(one.at),
      at: one.at ?? 0,
      depth: one.depth,
      mark: agent ? (
        <ActorMark
          kind="agent"
          name={agent.name}
          className="size-5 text-[10px]"
        />
      ) : (
        <HarnessMark harness={session.harness} className="size-5" />
      ),
      title: session.title || sessionName(session, actors),
      line: rowLine(session, one.state, asks),
      asks,
      tone:
        one.state === "asks"
          ? "asks"
          : one.state === "failed"
            ? "failed"
            : undefined,
      strong: one.state !== "idle" && one.state !== "running",
      end:
        one.state === "running" ? (
          <Working />
        ) : (
          one.state !== "idle" && <RowMark state={one.state} />
        ),
      about: [
        agent?.name,
        harnessLabels[session.harness],
        hosts?.find((h) => h.id === session.host_id && !h.here)?.name,
        session.owner_id !== me?.id && `by ${name(session.owner_id)}`,
        session.workspace,
      ]
        .filter(Boolean)
        .join("\n"),
      folder: session.workspace,
      started,
      menu: (from) =>
        sessionMenu(session, sessionAccess(session, me?.id), {
          open: from ? () => navigate(`/console/${session.id}`) : undefined,
          rename: () => navigate(`/console/${session.id}?rename`),
          update: (changes) =>
            void perform(() => chat.updateSession(session.id, changes)),
          fork: () =>
            void perform(async () => {
              const { session: forked } = await chat.forkSession(
                session.id,
                {},
              );
              navigate(`/console/${forked.id}`);
            }),
          density,
          setDensity,
        }),
    };
  });

  const chats =
    kind === "sessions" || archived || folders
      ? []
      : chat.conversations
          .filter(
            (c) =>
              c.kind !== "thread" &&
              (c.kind !== "meeting" || live.some((m) => m.chat_id === c.id)),
          )
          .map((c): Row => {
            const meeting = liveMeeting(live, c.id);
            const unread = unreadIn(c);
            const other =
              c.kind === "dm"
                ? actor(c.members.find((m) => m.actor_id !== me?.id)?.actor_id)
                : undefined;
            const at = c.last_message?.created_at ?? 0;
            return {
              key: `chat:${c.id}`,
              to: meeting ? `/meetings?room=${meeting.id}` : `/chats/${c.id}`,
              group: meeting || unread > 0 ? "you" : dayGroup(at || undefined),
              at: meeting ? Math.max(at, meeting.started_at) : at,
              depth: 0,
              mark: (
                <ChatFace conversation={c} other={other} live={!!meeting} />
              ),
              title: c.title,
              line: meeting
                ? `${meeting.participants.map(name).join(", ")} in the room`
                : chatPreview(
                    c,
                    chat.conversations,
                    chat.sessions,
                    name,
                    me?.id,
                  ).text,
              strong: unread > 0 || !!meeting,
              end: meeting ? (
                <span className="rounded-full bg-human/20 px-2 text-[11px] font-medium text-human-foreground">
                  Join
                </span>
              ) : unread > 0 ? (
                <span
                  role="img"
                  aria-label={`${unread} new`}
                  className="grid h-4.5 min-w-4.5 place-items-center rounded-full bg-foreground px-1.5 font-mono text-[10.5px] font-medium text-background"
                >
                  {unread > 99 ? "99+" : unread}
                </span>
              ) : (
                c.paused && (
                  <span className="text-[11px] text-faint">Paused</span>
                )
              ),
              about: c.members.map((m) => name(m.actor_id)).join(", "),
              menu: () => [
                {
                  title: meeting ? "Join" : "Meet",
                  icon: "phone",
                  onPress: () =>
                    navigate(
                      meeting
                        ? `/meetings?room=${meeting.id}`
                        : `/meetings?chat=${c.id}`,
                    ),
                },
                ...(agentMembers(c, actors).length
                  ? [
                      {
                        title: c.paused
                          ? "Let the agents go on"
                          : "Pause the agents",
                        icon: c.paused ? "play" : "pause",
                        onPress: () =>
                          void perform(() => chat.pause(c, !c.paused)),
                      },
                    ]
                  : []),
              ],
            };
          });

  // The row on the screen keeps its place until another is opened: it does not run from under
  // the pointer as it is read.
  const held = useRef<{ key: string; group: Group }>(undefined);
  const rows = [...sessions, ...chats];
  const here = rows.find((row) => pathname + "" === row.to.split("?")[0]);
  if (here && (held.current?.key !== here.key || here.group === "you"))
    held.current = { key: here.key, group: here.group };
  if (!here) held.current = undefined;
  const tops = rows
    .map((row) =>
      row.key === held.current?.key &&
      held.current.group === "you" &&
      row.group !== "pinned"
        ? { ...row, group: "you" as const }
        : row,
    )
    .filter((row) => row.depth === 0);
  const under = (top: Row) => {
    const from = rows.findIndex((row) => row.key === top.key);
    const list: Row[] = [];
    for (let i = from + 1; rows[i] && rows[i]!.depth > 0; i++)
      list.push(rows[i]!);
    return list;
  };
  const urgent = (row: Row) => (row.tone === "asks" ? 0 : row.tone ? 1 : 2);
  const sections: {
    key: string;
    label: string;
    folder?: string;
    rows: Row[];
  }[] =
    folders && kind !== "chats"
      ? [...new Set(tops.map((row) => row.folder!))].map((folder) => ({
          key: folder,
          label: folderName(folder),
          folder,
          rows: tops.filter((row) => row.folder === folder),
        }))
      : order
          .map((group) => ({
            key: group,
            label: groups[group],
            rows: tops
              .filter((row) => row.group === group)
              .sort((a, b) =>
                group === "you"
                  ? urgent(a) - urgent(b) || b.at - a.at
                  : b.at - a.at,
              ),
          }))
          .filter((section) => section.rows.length);

  const row = (one: Row) => (
    <Fragment key={one.key}>
      <div
        className="group/row relative"
        style={one.depth ? { marginLeft: `${one.depth * 1.1}rem` } : undefined}
      >
        <PreviewCard>
          <WithMenu
            entries={[
              {
                title: "Open beside",
                icon: "columns-2",
                onPress: () => beside(one.to),
              },
              ...(one.menu
                ? [{ divider: true } as const, ...one.menu(false)]
                : []),
            ]}
            render={
              <PreviewCardTrigger
                delay={420}
                closeDelay={80}
                render={
                  <NavLink
                    to={one.to}
                    onClick={(event) => {
                      if (!event.altKey) return;
                      event.preventDefault();
                      beside(one.to);
                    }}
                    className={cn(
                      "flex h-8 items-center gap-2.5 rounded-lg px-2 text-[13.5px] text-muted-foreground transition-colors hover:bg-accent aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-[0_1px_2px_rgb(0_0_0/.06)] aria-[current=page]:ring-1 aria-[current=page]:ring-border/70",
                      one.strong && "font-medium text-foreground",
                    )}
                  />
                }
              />
            }
          >
            <span className="flex shrink-0">{one.mark}</span>
            <span className="min-w-0 flex-1 truncate">{one.title}</span>
            <span className="flex min-w-2 shrink-0 items-center justify-end group-focus-within/row:invisible group-hover/row:invisible">
              {one.end}
            </span>
          </WithMenu>
          <PreviewCardContent
            side="right"
            align="start"
            sideOffset={12}
            className="w-88 p-0"
          >
            <Peek row={one} chat={chat} perform={perform} />
          </PreviewCardContent>
        </PreviewCard>
        <span className="absolute top-1 right-1 flex opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Open beside"
            title="Open beside"
            onClick={() => beside(one.to)}
          >
            <Columns2Icon />
          </Button>
          {one.menu && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="ghost" size="icon-xs" aria-label="Actions" />
                }
              >
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <MenuEntries entries={one.menu(false)} />
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </span>
      </div>
      {one.started && (
        <button
          type="button"
          aria-expanded={one.started.open}
          onClick={() =>
            unfolded.set(
              one.started!.open
                ? unfolded.current().filter((key) => key !== one.key)
                : [...unfolded.current(), one.key],
            )
          }
          className="ml-9 flex h-6 items-center gap-1.5 rounded-md px-1.5 text-[12px] text-faint transition-colors hover:text-foreground"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-3 transition-transform",
              one.started.open && "rotate-90",
            )}
          />
          {one.started.count} started by it
          {one.started.state}
        </button>
      )}
    </Fragment>
  );

  return (
    <section
      aria-label="List"
      className="relative flex min-h-0 flex-1 flex-col"
    >
      <header className="pointer-events-none absolute top-0 right-2 z-10 flex h-7 items-center [&>*]:pointer-events-auto">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label="What the list shows"
                title="What the list shows"
                className="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-accent"
              />
            }
          >
            {archived
              ? "Archived"
              : folders
                ? "By folder"
                : kind !== "all" && kinds[kind]}
            <ListFilterIcon aria-hidden className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {(Object.keys(kinds) as Kind[]).map((one) => (
              <DropdownMenuItem
                key={one}
                onClick={() => {
                  setArchived(false);
                  view.set({
                    folders: one === "sessions" && folders,
                    kind: one,
                  });
                }}
              >
                {kinds[one]}
                {kind === one && !archived && <CheckIcon className="ml-auto" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() =>
                view.set({
                  kind: folders ? kind : "sessions",
                  folders: !folders,
                })
              }
            >
              <FolderIcon />
              By folder
              {folders && <CheckIcon className="ml-auto" />}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                view.set({ kind: "sessions", folders: false });
                setArchived(!archived);
              }}
            >
              <ArchiveIcon />
              Archived
              {archived && <CheckIcon className="ml-auto" />}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <nav
        aria-label="Conversations"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3 [scrollbar-color:transparent_transparent] [scrollbar-width:thin] hover:[scrollbar-color:var(--color-input)_transparent]"
      >
        {sections.map((section, i) => (
          <section
            key={section.key}
            aria-label={section.label}
            className="flex flex-col"
          >
            <h2
              title={section.folder}
              className={cn(
                "flex h-7 items-end gap-1.5 px-2 pb-1 text-[12px] text-faint",
                i > 0 && "mt-2",
              )}
            >
              {section.folder && (
                <FolderIcon aria-hidden className="size-3.5" />
              )}
              {section.label}
              {section.key === "you" && section.rows.length > 1 && (
                <Link
                  to={narrow ? "/approvals" : "/"}
                  title="Go through them, one at a time"
                  className="ml-auto mr-6 rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  Go through
                </Link>
              )}
              {section.folder && (
                <Link
                  to="/?new"
                  aria-label={`New session in ${section.label}`}
                  title="New session here"
                  onClick={() => workIn(section.folder!)}
                  className="ml-auto grid size-5 place-items-center rounded-md hover:bg-accent hover:text-foreground"
                >
                  <PlusIcon className="size-3.5" />
                </Link>
              )}
            </h2>
            {section.rows.map((top) => (
              <Fragment key={top.key}>
                {row(top)}
                {under(top).map(row)}
              </Fragment>
            ))}
          </section>
        ))}
        {!sections.length && (
          <p className="px-2 py-3 text-[13px] text-faint">
            {archived ? "Nothing archived." : "Nothing here yet."}
          </p>
        )}
      </nav>
    </section>
  );
}

/** What a row says, and since when; a command it asks for is allowed or refused from here. */
function Peek({
  row,
  chat,
  perform,
}: {
  row: Row;
  chat: Chat;
  perform: Perform;
}) {
  const shown =
    row.asks?.kind === "permission" ? permissionShown(row.asks) : undefined;
  return (
    <div className="flex flex-col gap-2.5 p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="pt-px">{row.mark}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[14px] leading-5 font-medium">{row.title}</span>
          <span className="truncate text-[12.5px] text-faint">
            {[
              ...row.about
                .split("\n")
                .map((one) => (one.startsWith("/") ? folderName(one) : one)),
              row.at > 0 && rowTime(row.at),
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
        </span>
      </div>
      {shown?.command ? (
        <pre className="max-h-32 overflow-hidden rounded-lg bg-accent px-3 py-2 font-mono text-[12px] whitespace-pre-wrap">
          {shown.command}
        </pre>
      ) : (
        row.line && (
          <p
            className={cn(
              "line-clamp-6 text-[13.5px] leading-5.5 text-muted-foreground",
              row.tone === "failed" && "text-destructive",
              row.tone === "asks" && "text-foreground",
            )}
          >
            {row.line}
          </p>
        )
      )}
      {shown && row.asks && (
        <div className="flex gap-1.5">
          <Button
            size="sm"
            onClick={() =>
              void perform(() =>
                chat.decide(row.asks!.id, "allow", { scope: "once" }),
              )
            }
          >
            Allow once
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void perform(() => chat.decide(row.asks!.id, "deny", {}))
            }
          >
            Deny
          </Button>
        </div>
      )}
    </div>
  );
}

/** Whose chat it is: the other one's face, a group's, or a room with people in it now. */
export function ChatFace({
  conversation,
  other,
  live,
  className,
}: {
  conversation: Conversation;
  other?: Actor;
  live?: boolean;
  className?: string;
}) {
  if (other && !live)
    return (
      <ActorMark
        kind={other.kind}
        name={other.name}
        className={cn("size-5 text-[10px]", className)}
      />
    );
  const Icon = live || conversation.kind === "meeting" ? PhoneIcon : UsersIcon;
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-full bg-accent text-muted-foreground [&>svg]:size-3",
        live && "bg-human/20 text-human-foreground",
        className,
      )}
    >
      <Icon />
    </span>
  );
}
