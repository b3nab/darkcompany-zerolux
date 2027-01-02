import { Fragment, memo, useEffect, useRef, useState } from "react";
import { TalkMark } from "./talk";
import { Coming } from "@/components/coming";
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
  useTalk,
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
  useDayLines,
} from "@zerolux/chat";
import type {
  Approval,
  Chat,
  ChatSession,
  Conversation,
  DiscoveredSession,
  Host,
  Perform,
  RowState,
  SessionMenuEntry,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { useMe } from "./AuthGate";
import { RowMark } from "./Console";
import { NowAt, Track, useNow } from "./line";
import StatusMark from "./bits/StatusMark";
import SwipeRow from "./bits/SwipeRow";
import RubberSegment from "./bits/RubberSegment";
import { MenuEntries, WithMenu } from "./native-menus";
import { MD, useMedia } from "./media";
import { useLatestSession, useSpokenSessions } from "./session-output";
import { stored } from "./stored";
import { putOnHome } from "./HomeBoard";
import { workIn } from "./new-work";
import { setDensity, useDensity } from "@/components/density";
import { ActorMark } from "@/components/presence";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** What the list shows: everything one talks with, or one kind of it. */
const kinds = {
  all: "All",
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
/** What the column beside the pages lists: one thing at a time, chosen from the bar. */
export type Listed = "sessions" | "chats" | "meetings";
export const column = stored<Listed>(
  "zerolux-column",
  "sessions",
  (kept): kept is Listed =>
    kept === "sessions" || kept === "chats" || kept === "meetings",
);
const titles: Record<Listed, string> = {
  sessions: "Sessions",
  chats: "Chats",
  meetings: "Meetings",
};
/** The sessions whose own started ones show under them. */
const unfolded = stored<string[]>(
  "zerolux-list-open",
  [],
  (kept): kept is string[] =>
    Array.isArray(kept) && kept.every((one) => typeof one === "string"),
);

type Group =
  | "live"
  | "pinned"
  | "you"
  | "working"
  | ReturnType<typeof dayGroup>;
const groups: Record<Group, string> = {
  live: "Live now",
  you: "For you",
  pinned: "Pinned",
  working: "Working",
  today: "Today",
  yesterday: "Yesterday",
  week: "Last 7 days",
  older: "Older",
};
const order = Object.keys(groups) as Group[];
const sigOf = (...shown: unknown[]) => JSON.stringify(shown);
/** As it was, or made again the same. */
const same = (a: unknown, b: unknown) => a === b || sigOf(a) === sigOf(b);
/** What a row acts with, read when it acts: a row not drawn again still acts on today's. */
type Acts = React.RefObject<{
  chat: Chat;
  perform: Perform;
  beside: (path: string) => void;
}>;

interface Row {
  key: string;
  /** All it shows and does, in a line: it is drawn again only when this changes. */
  sig: string;
  to: string;
  group: Group;
  at: number;
  depth: number;
  mark: React.ReactNode;
  title: string;
  line?: string;
  state?: RowState;
  asks?: Approval;
  /** At its end, in place of its time. */
  end?: React.ReactNode;
  strong?: boolean;
  about: string;
  folder?: string;
  menu?: SessionMenuEntry[];
  started?: { count: number; open: boolean; state: React.ReactNode };
  /** Visible descendants, kept in order as their top row moves. */
  under?: Row[];
  session?: ChatSession;
  conversation?: Conversation;
  room?: string;
  people?: number;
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
  rooms = [],
}: {
  chat: Chat;
  actors: Actor[];
  natives: DiscoveredSession[] | undefined;
  hosts?: Host[];
  perform: Perform;
  /** The rooms one is in now, in a tab. */
  rooms?: string[];
  /** Opens a page beside the one shown. */
  beside: (path: string) => void;
}) {
  const talkWith = useTalk()?.session;
  const { me } = useMe(actors);
  const narrow = !useMedia(MD);
  const kept = view.use();
  const shownNow = column.use();
  const kind = narrow ? kept.kind : shownNow;
  const folders = kept.folders && kind !== "chats" && kind !== "meetings";
  const [archivedOn, setArchived] = useState(false);
  const archived = archivedOn && kind !== "chats" && kind !== "meetings";
  const opened = unfolded.use();
  const density = useDensity();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { meetings: live, loaded, error } = useMeetings(true);
  const name = (id: string) =>
    actors.find((a) => a.id === id)?.name ?? "Former member";
  const actor = (id?: string | null) => actors.find((a) => a.id === id);
  const act = useRef({ chat, perform, beside });
  act.current = { chat, perform, beside };

  // When each last spoke is read where its words go: the window's own list of them does not
  // change with every word. A worker moving ahead of another draws this list again; more
  // words in the same position go straight to its preview.
  const mine = useSpokenSessions(chat.sessions).filter(
    (s) => !!s.archived_at === archived,
  );
  const listed =
    kind === "chats" || kind === "meetings"
      ? []
      : consoleRows({
          sessions: mine,
          approvals: chat.approvals,
          chat,
          natives: archived ? [] : (natives ?? []),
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
      const title = native!.title || "Untitled session";
      const about = `${harnessLabels[native!.harness]} in your terminal, ${folderName(native!.workspace)}`;
      return {
        key: one.key,
        sig: sigOf(one.key, native!.id, native!.harness, title, about, one.at),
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
        title,
        line: "Open in your terminal",
        about,
        folder: native!.workspace,
      };
    }
    const agent = actor(session.actor_id);
    const asks = chat.approvals.find(
      (a) => a.session_id === session.id && a.status === "pending",
    );
    const title = session.title || sessionName(session, actors);
    const strong =
      one.state !== "idle" &&
      one.state !== "running" &&
      !(one.state === "failed" && (session.seen_at ?? 0) >= one.at!);
    const about = [
      agent?.name,
      harnessLabels[session.harness],
      hosts?.find((h) => h.id === session.host_id && !h.here)?.name,
      session.owner_id !== me?.id && `by ${name(session.owner_id)}`,
      folderName(session.workspace),
    ]
      .filter(Boolean)
      .join(", ");
    return {
      key: one.key,
      // Its words and when it last spoke are its preview's own, read as they come.
      sig: sigOf(
        one.key,
        session.id,
        one.depth,
        title,
        strong,
        one.state,
        talkWith === session.id,
        about,
        asks,
        one.started,
        agent?.name ?? session.harness,
        !!session.pinned_at,
        !!session.archived_at,
        session.shared,
        session.owner_id === me?.id,
        density,
      ),
      to: `/console/${session.id}`,
      group:
        one.state === "asks" ||
        one.state === "unseen" ||
        // A failure is news until it is looked at.
        (one.state === "failed" && (session.seen_at ?? 0) < one.at!)
          ? "you"
          : session.pinned_at
            ? "pinned"
            : one.state === "running"
              ? "working"
              : dayGroup(one.at),
      at: asks?.created_at ?? one.at ?? 0,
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
      title,
      asks,
      session,
      state: one.state,
      strong,
      end: (talkWith === session.id || one.state !== "idle") && (
        <span className="flex items-center gap-1.5">
          <TalkMark session={session.id} />
          {one.state !== "idle" && <Mark state={one.state} />}
        </span>
      ),
      about,
      folder: session.workspace,
      started,
      menu: narrow
        ? undefined
        : sessionMenu(session, sessionAccess(session, me?.id), {
            rename: () => navigate(`/console/${session.id}?rename`),
            update: (changes) =>
              void act.current.perform(() =>
                act.current.chat.updateSession(session.id, changes),
              ),
            fork: () =>
              void act.current.perform(async () => {
                const { session: forked } = await act.current.chat.forkSession(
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

  const showChats = kind !== "sessions" && !archived && !folders;
  const chats =
    // Among the rest a meeting belongs only while its room is live; on its own, it stays.
    !showChats
      ? []
      : chat.conversations
          .filter(
            (c) =>
              c.kind !== "thread" &&
              (kind === "meetings"
                ? c.kind === "meeting"
                : c.kind !== "meeting" ||
                  (kind === "all" && live.some((m) => m.chat_id === c.id))),
          )
          .map((c): Row => {
            const meeting = liveMeeting(live, c.id);
            const unread = unreadIn(c);
            const other =
              c.kind === "dm"
                ? actor(c.members.find((m) => m.actor_id !== me?.id)?.actor_id)
                : undefined;
            const said = c.last_message?.created_at ?? 0;
            const at = meeting ? Math.max(said, meeting.started_at) : said;
            const line = meeting
              ? `${meeting.participants.map(name).join(", ")} in the room`
              : chatPreview(c, chat.conversations, chat.sessions, name, me?.id)
                  .text;
            const about = c.members.map((m) => name(m.actor_id)).join(", ");
            const agents = agentMembers(c, actors).length > 0;
            return {
              key: `chat:${c.id}`,
              sig: sigOf(
                c.id,
                c.kind,
                c.title,
                c.paused,
                c.last_seq,
                unread,
                at,
                line,
                about,
                other && [other.kind, other.name],
                meeting && [meeting.id, rooms.includes(meeting.id)],
                agents,
              ),
              to: meeting ? `/meetings?room=${meeting.id}` : `/chats/${c.id}`,
              group:
                meeting && kind === "meetings"
                  ? "live"
                  : meeting || unread > 0
                    ? "you"
                    : dayGroup(said || undefined),
              at,
              depth: 0,
              mark: (
                <ChatFace conversation={c} other={other} live={!!meeting} />
              ),
              title: c.title,
              conversation: c,
              room: meeting?.id,
              people: meeting?.participants.length,
              line,
              strong: unread > 0 || !!meeting,
              end: meeting ? (
                <span className="text-[12.5px] font-medium text-agent-foreground">
                  {rooms.includes(meeting.id) ? "In it" : "Join"}
                </span>
              ) : unread > 0 ? (
                <span
                  role="img"
                  aria-label={`${unread} new`}
                  className="text-[12.5px] font-semibold text-attention tabular-nums"
                >
                  {unread > 99 ? "99+" : unread}
                </span>
              ) : (
                c.paused && (
                  <span className="text-[11px] text-faint">Paused</span>
                )
              ),
              about,
              menu: narrow
                ? undefined
                : [
                    {
                      title: meeting
                        ? "Join"
                        : c.kind === "meeting"
                          ? "Call again"
                          : "Call",
                      icon: "phone",
                      onPress: () =>
                        navigate(
                          meeting
                            ? `/meetings?room=${meeting.id}`
                            : `/meetings?chat=${c.id}`,
                        ),
                    },
                    ...(agents
                      ? [
                          {
                            title: c.paused
                              ? "Let the agents go on"
                              : "Pause the agents",
                            icon: c.paused ? "play" : "pause",
                            onPress: () =>
                              void act.current.perform(() =>
                                act.current.chat.pause(c, !c.paused),
                              ),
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
  const tops: Row[] = [];
  const byFolder = folders ? new Map<string, Row[]>() : undefined;
  for (const row of rows) {
    if (row.depth) {
      (tops.at(-1)!.under ??= []).push(row);
      continue;
    }
    if (
      row.key === held.current?.key &&
      held.current.group === "you" &&
      row.group !== "pinned"
    )
      row.group = "you";
    tops.push(row);
    if (byFolder && row.folder !== undefined) {
      const inFolder = byFolder.get(row.folder);
      if (inFolder) inFolder.push(row);
      else byFolder.set(row.folder, [row]);
    }
  }
  const urgent = (row: Row) =>
    row.state === "asks" ? 0 : row.state === "failed" ? 1 : 2;
  const sections: {
    key: string;
    label: string;
    folder?: string;
    rows: Row[];
  }[] = byFolder
    ? [...byFolder].map(([folder, rows]) => ({
        key: folder,
        label: folderName(folder),
        folder,
        rows,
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

  const { lines, now } = useDayLines(chat, narrow);
  const trackOf = (one: Row): TrackOf => ({
    strokes: one.room
      ? [
          {
            kind: "meeting",
            from: live.find((m) => m.id === one.room)!.started_at,
            to: null,
          },
        ]
      : one.session && lines.sessions[one.session.id],
    said:
      one.conversation && !one.room
        ? lines.chats[one.conversation.id]
        : undefined,
    unread: one.conversation ? unreadIn(one.conversation) : 0,
    people: one.people,
  });
  const items = sections.flatMap((section) => [
    { head: section },
    ...section.rows
      .flatMap((top) => (top.under ? [top, ...top.under] : top))
      .map((one) => ({ one })),
  ]);
  const kindsBar = (
    <RubberSegment
      aria-label="What the list shows"
      size="sm"
      radius={7}
      inset={2}
      items={(Object.keys(kinds) as Kind[]).map((value) => ({
        value,
        label: kinds[value],
      }))}
      value={kept.kind}
      onChange={(value) => {
        setArchived(false);
        view.set({
          kind: value as Kind,
          folders: value === "sessions" && folders,
        });
      }}
      trackColor="color-mix(in oklab, var(--color-foreground) 7%, transparent)"
      thumbColor="var(--color-background)"
      textColor="var(--color-foreground)"
      activeTextColor="var(--color-foreground)"
      className="shadow-none!"
    />
  );
  const pick = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label="How it is listed"
            title="How it is listed"
            className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-accent"
          />
        }
      >
        {archived ? "Archived" : folders && "By folder"}
        <ListFilterIcon aria-hidden className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem
          onClick={() =>
            view.set({
              kind: narrow && !folders ? "sessions" : kept.kind,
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
            view.set({
              kind: narrow ? "sessions" : kept.kind,
              folders: false,
            });
            setArchived(!archived);
          }}
        >
          <ArchiveIcon />
          Archived
          {archived && <CheckIcon className="ml-auto" />}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const headOf = (section: (typeof sections)[number], first: boolean) => (
    <h2
      title={section.folder}
      className={cn(
        "flex h-8 w-full items-end gap-1.5 px-5 pb-1.5 text-[12.5px] text-faint",
        !first && "mt-2",
        section.key === "you" && "text-attention",
      )}
    >
      {section.folder && <FolderIcon aria-hidden className="size-3.5" />}
      {section.label}
      {section.folder && (
        <Link
          to="/new"
          aria-label={`New session in ${section.label}`}
          title="New session here"
          onClick={() =>
            workIn(
              section.folder!,
              section.rows.find((row) => row.session)?.session?.host_id,
            )
          }
          className="ml-auto grid size-5 place-items-center rounded-md hover:bg-accent hover:text-foreground"
        >
          <PlusIcon className="size-3.5" />
        </Link>
      )}
    </h2>
  );
  const readingRooms =
    showChats &&
    !loaded &&
    !error &&
    chat.conversations.some((c) => c.kind === "meeting");
  const readingSessions =
    !archived && kind !== "chats" && kind !== "meetings" && !natives;
  const nothing =
    !sections.length &&
    (!chat.known || readingSessions || readingRooms ? (
      <Coming rows={7} className="px-1.5 pt-1" />
    ) : (
      <p className="px-4 py-3 text-[13.5px] text-faint">
        {archived ? "Nothing archived." : "Nothing here yet."}
      </p>
    ));

  if (narrow)
    return (
      <NowAt value={now}>
        <section aria-label="List" className="flex min-h-0 flex-1 flex-col">
          <nav
            aria-label="Conversations"
            className="relative min-h-0 flex-1 overflow-y-auto pb-4"
          >
            <div className="flex items-center justify-between px-3 pt-2">
              {kindsBar}
              {pick}
            </div>
            {items.map((item, i) =>
              "head" in item ? (
                <Fragment key={`head:${item.head!.key}`}>
                  {headOf(item.head!, i === 0)}
                </Fragment>
              ) : (
                <PhoneRow
                  key={item.one.key}
                  one={item.one}
                  act={act}
                  track={trackOf(item.one)}
                />
              ),
            )}
            {nothing}
          </nav>
        </section>
      </NowAt>
    );
  return (
    <section
      aria-label="List"
      className="absolute inset-0 overflow-x-hidden overflow-y-auto [scrollbar-color:transparent_transparent] hover:[scrollbar-color:var(--color-input)_transparent]"
    >
      <nav
        aria-label="Conversations"
        // As wide as the column: a scrollbar that takes room moves nothing.
        className="relative min-h-full w-(--list,100%) pb-6"
      >
        <div className="sticky top-0 z-10 flex h-10 items-end">
          <span className="flex h-full w-full shrink-0 items-center justify-between gap-1 bg-sidebar pr-2 pl-5">
            <h1 className="text-[14px] font-medium">{titles[shownNow]}</h1>
            {shownNow === "sessions" && pick}
          </span>
        </div>
        {items.map((item, i) => (
          <div
            key={"head" in item ? `head:${item.head!.key}` : item.one.key}
            className="relative"
          >
            {"head" in item ? (
              headOf(item.head!, i === 0)
            ) : (
              <WideRow one={item.one} act={act} />
            )}
          </div>
        ))}
        {nothing}
      </nav>
    </section>
  );
}

/**
 * A row of the wide list: its line, its menu and its preview. The list is read again whenever
 * anything in it moves; a row is drawn again only when what it shows or does changed.
 */
const WideRow = memo(
  function WideRow({ one, act }: { one: Row; act: Acts }) {
    return (
      <>
        <div data-line className="group/row relative flex h-8.5 items-center">
          <div
            className="relative w-full shrink-0 px-2.5"
            style={
              one.depth
                ? { paddingLeft: `${0.5 + one.depth * 1.25}rem` }
                : undefined
            }
          >
            <PreviewCard>
              <WithMenu
                entries={[
                  {
                    title: "Open beside",
                    icon: "columns-2",
                    onPress: () => act.current.beside(one.to),
                  },
                  ...((one.session || one.conversation) && !one.room
                    ? [
                        {
                          title: "Put on the home",
                          icon: "layout-grid",
                          onPress: () =>
                            putOnHome(
                              one.session ? "session" : "chat",
                              (one.session ?? one.conversation)!.id,
                            ),
                        },
                      ]
                    : []),
                  ...(one.menu
                    ? [{ divider: true } as const, ...one.menu]
                    : []),
                ]}
                render={
                  <PreviewCardTrigger
                    delay={420}
                    closeDelay={80}
                    render={
                      <NavLink
                        data-row
                        to={one.to}
                        onClick={(event) => {
                          if (!event.altKey) return;
                          event.preventDefault();
                          act.current.beside(one.to);
                        }}
                        className={cn(
                          "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] text-muted-foreground outline-offset-[-2px] aria-[current=page]:bg-foreground/9 aria-[current=page]:text-foreground",
                          "transition-colors hover:bg-accent",
                          one.strong && "font-semibold text-foreground",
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
                <Peeked row={one} act={act} />
              </PreviewCardContent>
            </PreviewCard>
            <span className="absolute top-1/2 right-3 flex -translate-y-1/2 rounded-md opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Open beside"
                title="Open beside"
                onClick={() => act.current.beside(one.to)}
              >
                <Columns2Icon />
              </Button>
              {one.menu && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Actions"
                      />
                    }
                  >
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-52">
                    <MenuEntries entries={one.menu} />
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </span>
          </div>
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
            className="ml-10 flex h-6 items-center gap-1.5 rounded-md px-1.5 text-[12px] text-faint transition-colors hover:text-foreground"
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
      </>
    );
  },
  (before, now) => before.one.sig === now.one.sig,
);

/** A row's preview, with today's chat when it opens. */
function Peeked({ row, act }: { row: Row; act: Acts }) {
  const { chat, perform } = act.current;
  return <Peek row={row} chat={chat} perform={perform} />;
}

/** Where a session stands: a stop that is open, a run, an end. One mark turns into the next. */
export function Mark({ state }: { state: Exclude<RowState, "idle"> }) {
  return (
    <StatusMark
      size={15}
      strokeWidth={2.5}
      dashes={6}
      status={
        state === "running"
          ? "running"
          : state === "asks"
            ? "pending"
            : state === "failed"
              ? "failed"
              : "done"
      }
      color={state === "asks" ? "var(--color-human)" : "var(--color-agent)"}
      doneColor="var(--color-human)"
      errorColor="var(--color-destructive)"
      className={state === "asks" ? "[&_circle]:opacity-100!" : undefined}
    />
  );
}

type Preview = Pick<Row, "session" | "at" | "line" | "state" | "asks">;

/** Read the latest words only where they are visible, keeping a request's own time and words. */
function usePreview(row: Preview) {
  const session = useLatestSession(row.session);
  const line = !session
    ? row.line
    : !row.asks && session.last_error === "signed_out"
      ? `${harnessLabels[session.harness]} is signed out on this computer.`
      : rowLine(session, row.state ?? "idle", row.asks);
  const at = row.asks ? row.at : (session?.output_at ?? row.at);
  return { session, line, at };
}

type TrackOf = Parameters<typeof Track>[0];

/** How long ago, read again as the list's clock moves. */
function Since({ at }: { at: number }) {
  return rowTime(at, useNow() || undefined);
}

/** The same in a preview, which opens outside the list's clock: it keeps its own while open. */
function SinceOpen({ at }: { at: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return rowTime(at, now);
}

/**
 * A row under a thumb: two lines, its day as the rule beneath it, and what a swipe does. Like
 * a wide one, it is drawn again only when what it shows or does changed.
 */
const PhoneRow = memo(function PhoneRow({
  one,
  act,
  track,
}: {
  one: Row;
  act: Acts;
  track: TrackOf;
}) {
  const { session, line, at } = usePreview(one);
  const { conversation } = one;
  const actions =
    one.asks || (!session && !conversation)
      ? []
      : one.group === "you" && !one.room
        ? [
            {
              id: "done",
              label: "Done",
              icon: <CheckIcon className="size-5" />,
              onSelect: () =>
                session
                  ? act.current.chat.markSeen(
                      session.id,
                      session.output_at ?? Date.now(),
                    )
                  : act.current.chat.markRead(
                      conversation!.id,
                      conversation!.last_seq,
                    ),
            },
          ]
        : session && one.state !== "running"
          ? [
              {
                id: "archive",
                label: session.archived_at ? "Restore" : "Archive",
                icon: <ArchiveIcon className="size-5" />,
                onSelect: () =>
                  void act.current.perform(() =>
                    act.current.chat.updateSession(session.id, {
                      archived: !session.archived_at,
                    }),
                  ),
              },
            ]
          : [];
  return (
    <SwipeRow
      height={64}
      radius={0}
      actionWidth={84}
      actions={actions}
      disabled={false}
      actionColor="var(--color-foreground)"
      drawerColor="var(--color-foreground)"
      rowColor="var(--color-background)"
      textColor="var(--color-foreground)"
      label={one.title}
    >
      <Link
        to={one.to}
        draggable={false}
        style={
          one.depth ? { paddingLeft: `${1 + one.depth * 1.25}rem` } : undefined
        }
        className="relative flex min-w-0 flex-1 items-center gap-3 px-4"
      >
        <span className="flex shrink-0 self-start pt-3.5">{one.mark}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[15.5px]",
                one.strong && "font-semibold",
              )}
            >
              {one.title}
            </span>
            {one.end || (
              <span className="text-[12.5px] text-faint tabular-nums">
                {at > 0 && <Since at={at} />}
              </span>
            )}
          </span>
          <span
            className={cn(
              "truncate text-[13.5px] text-muted-foreground",
              one.state === "failed" && "text-destructive",
              one.state === "asks" && "text-attention",
            )}
          >
            {line}
          </span>
        </span>
        <span
          aria-hidden
          className="absolute inset-x-4 bottom-1 h-px bg-border [&>svg]:h-px"
        >
          <Track {...track} />
        </span>
      </Link>
    </SwipeRow>
  );
}, samePhoneRow);

function samePhoneRow(
  before: { one: Row; track: TrackOf },
  now: { one: Row; track: TrackOf },
) {
  return (
    before.one.sig === now.one.sig &&
    before.one.group === now.one.group &&
    before.track.unread === now.track.unread &&
    before.track.people === now.track.people &&
    same(before.track.strokes, now.track.strokes) &&
    same(before.track.said, now.track.said)
  );
}

/** What a row says, and since when; a command it asks for is allowed or refused from here. */
export function Peek({
  row,
  chat,
  perform,
}: {
  row: Preview & Pick<Row, "mark" | "title" | "about">;
  chat: Chat;
  perform: Perform;
}) {
  const { line, at } = usePreview(row);
  const shown =
    row.asks?.kind === "permission" ? permissionShown(row.asks) : undefined;
  return (
    <div className="flex flex-col gap-2.5 p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="pt-px">{row.mark}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[14px] leading-5 font-medium">{row.title}</span>
          <span className="truncate text-[12.5px] text-faint">
            {row.about}
            {at > 0 && (
              <>
                {row.about && ", "}
                <SinceOpen at={at} />
              </>
            )}
          </span>
        </span>
      </div>
      {shown?.command ? (
        <pre className="max-h-32 overflow-hidden rounded-lg bg-accent px-3 py-2 font-mono text-[12px] whitespace-pre-wrap">
          {shown.command}
        </pre>
      ) : (
        line && (
          <p
            className={cn(
              "line-clamp-6 text-[13.5px] leading-5.5 text-muted-foreground",
              row.state === "failed" && "text-destructive",
              row.state === "asks" && "text-foreground",
            )}
          >
            {line}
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
