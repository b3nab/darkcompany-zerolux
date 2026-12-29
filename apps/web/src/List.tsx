import { Fragment, useEffect, useRef, useState } from "react";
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
  agentMembers,
  chatPreview,
  consoleRows,
  dayGroup,
  folderName,
  foldStarted,
  harnessLabels,
  liveMeeting,
  memberTone,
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
import { MotionConfig, motion } from "motion/react";
import { Cursor, Grid, Hours, NowAt, Track } from "./line";
import { Say, Whole } from "./Say";
import StatusMark from "./bits/StatusMark";
import SwipeRow from "./bits/SwipeRow";
import RubberSegment from "./bits/RubberSegment";
import { MenuEntries, WithMenu } from "./native-menus";
import { MD, useMedia } from "./media";
import { stored } from "./stored";
import { putOnHome } from "./HomeBoard";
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
/** The sessions whose own started ones show under them. */
const unfolded = stored<string[]>(
  "zerolux-list-open",
  [],
  (kept): kept is string[] =>
    Array.isArray(kept) && kept.every((one) => typeof one === "string"),
);

type Group = "pinned" | "you" | "working" | ReturnType<typeof dayGroup>;
const groups: Record<Group, string> = {
  you: "For you",
  pinned: "Pinned",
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
  running?: boolean;
  session?: ChatSession;
  conversation?: Conversation;
  room?: string;
  people?: number;
  /** When it left the session that started it. */
  branch?: number;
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
  busy = false,
  beside,
  wide = false,
  drawn = false,
  alone = false,
  rooms = [],
  brief = false,
}: {
  chat: Chat;
  actors: Actor[];
  natives: DiscoveredSession[];
  hosts?: Host[];
  perform: Perform;
  busy?: boolean;
  /** Unrolled over the whole window: each row goes on with its day and what it says now. */
  wide?: boolean;
  /** The rest of the rows is there, as while it rolls back up. */
  drawn?: boolean;
  /** On a page of its own, away from the window's side. */
  alone?: boolean;
  /** Only what waits and what works: the side has the rest. */
  brief?: boolean;
  /** The rooms one is in now, in a tab. */
  rooms?: string[];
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
        line: "Open in your terminal",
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
      title: session.title || sessionName(session, actors),
      line:
        session.last_error === "signed_out"
          ? `${harnessLabels[session.harness]} is signed out on this computer.`
          : rowLine(session, one.state, asks),
      asks,
      session,
      running: one.state === "running",
      branch: one.depth > 0 ? session.created_at : undefined,
      tone:
        one.state === "asks"
          ? "asks"
          : one.state === "failed"
            ? "failed"
            : undefined,
      strong:
        one.state !== "idle" &&
        one.state !== "running" &&
        !(one.state === "failed" && (session.seen_at ?? 0) >= one.at!),
      end: one.state !== "idle" && <Mark state={one.state} />,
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
              conversation: c,
              room: meeting?.id,
              people: meeting?.participants.length,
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
          .filter(
            (section) =>
              section.rows.length &&
              (!brief || section.key === "you" || section.key === "working"),
          );

  const { lines, now } = useDayLines(chat);
  const [whole, setWhole] = useState<string>();
  const board = useRef<HTMLElement>(null);
  const answered = whole && !tops.some((row) => row.key === whole);
  useEffect(() => {
    if (answered) setWhole(undefined);
  }, [answered]);
  // From the box or the page: the arrows walk the rows, a number answers the one in front.
  useEffect(() => {
    if (!wide) return;
    const keys = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const from = e.target as HTMLElement;
      const field = from.closest<HTMLTextAreaElement>("input,textarea");
      if (from.closest("[role=menu],[role=dialog]")) return;
      if (field && (field.value || e.key !== "ArrowUp")) return;
      const links = [
        ...(board.current?.querySelectorAll<HTMLElement>("a[data-row]") ?? []),
      ];
      const at = links.findIndex((one) =>
        one.closest("[data-line]")?.contains(document.activeElement),
      );
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next =
          links[field ? 0 : Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1))];
        next?.focus();
        next?.scrollIntoView({ block: "nearest" });
      } else if (/^[1-3]$/.test(e.key) && at >= 0) {
        const act =
          links[at]!.closest("[data-line]")?.querySelectorAll<HTMLElement>(
            "[data-do]",
          )[Number(e.key) - 1];
        // Before the box takes it as something written.
        if (act) e.preventDefault();
        act?.click();
      }
    };
    addEventListener("keydown", keys, true);
    return () => removeEventListener("keydown", keys, true);
  }, [wide]);

  const trackOf = (one: Row, thin = false) => (
    <Track
      thin={thin}
      strokes={
        one.room
          ? [
              {
                kind: "meeting",
                from: live.find((m) => m.id === one.room)!.started_at,
                to: null,
              },
            ]
          : one.session && lines.sessions[one.session.id]
      }
      said={
        one.conversation && !one.room
          ? lines.chats[one.conversation.id]
          : undefined
      }
      unread={one.conversation ? unreadIn(one.conversation) : 0}
      people={one.people}
      branch={thin ? undefined : one.branch}
    />
  );
  const items = sections.flatMap((section) => [
    { head: section },
    ...section.rows
      .flatMap((top) => [top, ...under(top)])
      .map((one) => ({ one })),
  ]);
  // Rows glide to where they go; so many at once would only be a blur.
  const glides = items.length < 70;
  const row = (one: Row) => (
    <>
      <div
        data-line
        className={cn(
          "group/row relative flex h-8.5 items-center",
          wide && "hover:bg-accent focus-within:bg-accent",
          wide && whole === one.key && "bg-accent",
        )}
      >
        <div
          className="relative w-(--list) shrink-0 px-2.5"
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
                  onPress: () => beside(one.to),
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
                  ? [{ divider: true } as const, ...one.menu(false)]
                  : []),
              ]}
              render={
                <PreviewCardTrigger
                  delay={wide ? 100_000 : 420}
                  closeDelay={80}
                  render={
                    <NavLink
                      data-row
                      to={one.to}
                      onClick={(event) => {
                        if (!event.altKey) return;
                        event.preventDefault();
                        beside(one.to);
                      }}
                      className={cn(
                        "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] text-muted-foreground outline-offset-[-2px] aria-[current=page]:bg-foreground/9 aria-[current=page]:text-foreground",
                        !wide && "transition-colors hover:bg-accent",
                        one.strong && "font-semibold text-foreground",
                        wide && one.running && "text-foreground",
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
          <span className="absolute top-1/2 right-3 flex -translate-y-1/2 rounded-md opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Open beside"
              title="Open beside"
              onClick={() => beside(one.to)}
              className={cn(wide && "hidden")}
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
                  <MenuEntries entries={one.menu(false)} />
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </span>
        </div>
        {drawn && (
          <>
            <div className="relative h-full w-(--lane) shrink-0">
              {trackOf(one)}
            </div>
            <Say
              one={one}
              chat={chat}
              actors={actors}
              busy={busy}
              perform={perform}
              open={whole === one.key}
              setOpen={(open) => setWhole(open ? one.key : undefined)}
            />
          </>
        )}
      </div>
      {wide && whole === one.key && (
        <div className="bg-accent pt-1 pr-20 pb-4 pl-[calc(var(--list)+var(--lane)+1.75rem)]">
          <Whole
            one={one}
            chat={chat}
            actors={actors}
            busy={busy}
            perform={perform}
            close={() => setWhole(undefined)}
          />
        </div>
      )}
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
      value={kind}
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
            view.set({ kind: folders ? kind : "sessions", folders: !folders })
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
  );
  const headOf = (section: (typeof sections)[number], first: boolean) => (
    <h2
      title={section.folder}
      className={cn(
        "flex h-8 w-(--list) items-end gap-1.5 px-5 pb-1.5 text-[12.5px] text-faint",
        !first && "mt-2",
        section.key === "you" && "text-attention",
      )}
    >
      {section.folder && <FolderIcon aria-hidden className="size-3.5" />}
      {section.label}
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
  );
  const nothing =
    !sections.length &&
    (!chat.known ? (
      <Coming rows={7} className="px-1.5 pt-1" />
    ) : wide && kind === "all" && !archived ? null : (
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
            className="relative min-h-0 flex-1 overflow-y-auto pb-4 [--list:100%]"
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
                  chat={chat}
                  perform={perform}
                  track={trackOf(item.one, true)}
                />
              ),
            )}
            {nothing}
          </nav>
        </section>
      </NowAt>
    );
  return (
    <NowAt value={now}>
      <MotionConfig reducedMotion="user">
        <motion.section
          ref={board}
          layoutScroll
          aria-label="List"
          className="absolute inset-0 overflow-x-hidden overflow-y-auto [scrollbar-color:transparent_transparent] hover:[scrollbar-color:var(--color-input)_transparent]"
        >
          <nav
            aria-label="Conversations"
            className={cn(
              "relative min-h-full w-(--board)",
              "pb-(--tail,4rem)",
            )}
          >
            {drawn && items.length > 0 && (
              <div className="absolute inset-y-0 left-(--list) w-(--lane) overflow-x-clip">
                <Grid />
                {wide && <Cursor />}
              </div>
            )}
            <div className="sticky top-0 z-10 flex h-10 items-end">
              <span
                className={cn(
                  "flex h-full w-(--list) shrink-0 items-center justify-between gap-1 pr-2 pl-2.5",
                  alone ? "bg-background" : "bg-sidebar",
                )}
              >
                {!brief && kindsBar}
                {!brief && pick}
              </span>
              {drawn && (
                <span
                  className={cn(
                    "flex h-full min-w-0 flex-1 bg-background",
                    // The window's side ends here too, under this head.
                    !alone && "shadow-[inset_1px_0_0_var(--color-border)]",
                  )}
                >
                  <span className="h-full w-(--lane) shrink-0">
                    {items.length > 0 && <Hours />}
                  </span>
                </span>
              )}
            </div>
            {items.map((item, i) => (
              <motion.div
                key={"head" in item ? `head:${item.head!.key}` : item.one.key}
                layout={glides && drawn ? "position" : false}
                transition={{ duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }}
                className="relative"
              >
                {"head" in item ? headOf(item.head!, i === 0) : row(item.one)}
              </motion.div>
            ))}
            {nothing}
          </nav>
        </motion.section>
      </MotionConfig>
    </NowAt>
  );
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

/** Who is here now, at the head of the board. */
export function WhoIsIn({
  chat,
  actors,
  me = "",
}: {
  chat: Chat;
  actors: Actor[];
  me?: string;
}) {
  return (
    <Link
      to="/org"
      aria-label="Who is in"
      title="Who is in"
      className="flex items-center gap-1 rounded-md p-1 transition-colors hover:bg-accent"
    >
      {actors.slice(0, 8).map((a) => {
        const tone = memberTone(a, me, chat);
        return (
          <ActorMark
            key={a.id}
            kind={a.kind}
            name={a.name}
            className={cn(
              "size-5.5 text-[10.5px]",
              (tone === "off" || tone === "idle") && "opacity-35 grayscale",
            )}
          />
        );
      })}
    </Link>
  );
}

/** A row under a thumb: two lines, its day as the rule beneath it, and what a swipe does. */
function PhoneRow({
  one,
  chat,
  perform,
  track,
}: {
  one: Row;
  chat: Chat;
  perform: Perform;
  track: React.ReactNode;
}) {
  const { session, conversation } = one;
  const actions = one.asks
    ? []
    : one.group === "you" && !one.room
      ? [
          {
            id: "done",
            label: "Done",
            icon: <CheckIcon className="size-5" />,
            onSelect: () =>
              session
                ? chat.markSeen(session.id, session.output_at ?? Date.now())
                : chat.markRead(conversation!.id, conversation!.last_seq),
          },
        ]
      : session && !one.running
        ? [
            {
              id: "archive",
              label: session.archived_at ? "Restore" : "Archive",
              icon: <ArchiveIcon className="size-5" />,
              onSelect: () =>
                void perform(() =>
                  chat.updateSession(session.id, {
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
                {one.at > 0 && rowTime(one.at)}
              </span>
            )}
          </span>
          <span
            className={cn(
              "truncate text-[13.5px] text-muted-foreground",
              one.tone === "failed" && "text-destructive",
              one.tone === "asks" && "text-attention",
            )}
          >
            {one.line}
          </span>
        </span>
        <span
          aria-hidden
          className="absolute inset-x-4 bottom-1 h-px bg-border [&>svg]:h-px"
        >
          {track}
        </span>
      </Link>
    </SwipeRow>
  );
}

/** What a row says, and since when; a command it asks for is allowed or refused from here. */
export function Peek({
  row,
  chat,
  perform,
}: {
  row: Pick<Row, "mark" | "title" | "about" | "at" | "line" | "tone" | "asks">;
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
