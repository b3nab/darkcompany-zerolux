import { useMemo, useState } from "react";
import { ExtensionView, pieceIcon } from "./extension-view";
import { Coming } from "@/components/coming";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import {
  ActivityIcon,
  ArrowUpIcon,
  BellRingIcon,
  BotIcon,
  CalendarDaysIcon,
  CheckIcon,
  CircleIcon,
  GaugeIcon,
  GitBranchIcon,
  ListTodoIcon,
  LoaderIcon,
  MailIcon,
  MessageSquareIcon,
  PhoneIcon,
  SquareIcon,
  StickyNoteIcon,
  UsersIcon,
  ZapIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "cn";
import {
  failureOf,
  folderName,
  memberTone,
  plainLine,
  headline,
  limitTitle,
  planTitle,
  providerNames,
  useSubscriptions,
  requestLine,
  rowTime,
  runAction,
  sessionName,
  useMeetings,
  useMessages,
  useSessionPreview,
  useDayLines,
  useUiPieces,
  useExtensionRead,
  useKeptText,
  newId,
  listChats,
} from "@zerolux/chat";
import type {
  Chat,
  ChatSession,
  Perform,
  Stroke,
  HomeItem,
  HomeSize,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { sendsOnEnter } from "./ChatView";
import { waitingFor } from "./Deck";
import { ChatFace, Mark } from "./List";
import { Hours, NowAt, Grid, Track } from "./line";
import { inkOf, limitKey, LimitLine, PlanMark } from "./Plan";
import { Acts, Going } from "./Say";
import type { Spoken } from "./Say";
import { useLatestSession } from "./session-output";
import { MessageText } from "@/components/message-text";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";

/** How much room a widget takes: columns and rows of the home. */
export const sizes = {
  s: [1, 1],
  t: [1, 2],
  m: [2, 1],
  l: [2, 2],
  w: [4, 1],
} as const satisfies Record<HomeSize, [number, number]>;
export type Size = HomeSize;
export const sizeNames: Record<Size, string> = {
  s: "Small",
  t: "Tall",
  m: "Medium",
  l: "Large",
  w: "Wide",
};

/** A widget one has put on the home. */
export type Item = HomeItem;
/** What the widgets draw from. */
export interface Home {
  chat: Chat;
  actors: Actor[];
  me: Actor;
  busy: boolean;
  perform: Perform;
  /** Puts words in the box at the foot, ready to go. */
  say: (words: string) => void;
  /** Keeps what one wrote in a widget. */
  write: (id: string, text: string) => void;
}
export interface Kind {
  id: string;
  title: string;
  about: string;
  icon: LucideIcon;
  /** The extension it comes from: it is there while the extension is. */
  from?: string;
  sizes: Size[];
  /** It follows one of these, chosen as it is added. */
  of?: "session" | "chat";
  /** Where its title leads. */
  to?: string;
  title_?: (item: Item, home: Home) => string;
  body: (item: Item, home: Home) => ReactNode;
}

const row =
  "group/row flex min-h-12 items-center gap-3 rounded-lg px-2.5 transition-colors hover:bg-accent";
const Nothing = ({ children }: { children: ReactNode }) => (
  <p className="grid flex-1 place-items-center px-4 pb-6 text-center text-[13.5px] text-faint">
    {children}
  </p>
);
const Rows = ({ children }: { children: ReactNode }) => (
  <ul className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pb-1.5">
    {children}
  </ul>
);
/** What stands in a widget until what it reads is there, or why it is not. */
const Unread = ({ failed }: { failed?: string }) =>
  failed ? <Nothing>{failed}</Nothing> : <Coming rows={2} className="px-1.5" />;

/* ---------- what waits, what works ---------- */
function waitingRows(home: Home): Spoken[] {
  const { chat, actors, me } = home;
  return waitingFor(chat, me.id).map((one): Spoken => {
    if (one.kind === "chat") {
      const last = one.conversation.last_message;
      const who = actors.find((a) => a.id === last?.author_id)?.name;
      return {
        key: one.key,
        to: one.to,
        title: one.conversation.title,
        at: last?.created_at ?? 0,
        conversation: one.conversation,
        line:
          one.conversation.kind === "dm"
            ? plainLine(last?.text ?? "")
            : `${who}: ${plainLine(last?.text ?? "")}`,
      };
    }
    const { session } = one;
    const asks = one.kind === "request" ? one.approval : undefined;
    const failed = one.kind === "ended" && one.failed;
    return {
      key: one.key,
      to: one.to,
      title: session.title || sessionName(session, actors),
      at: asks?.created_at ?? session.output_at ?? session.created_at,
      session,
      asks,
      tone: asks ? "asks" : failed ? "failed" : undefined,
      line: asks
        ? requestLine(asks)
        : failed
          ? (failureOf(session) ?? "It stopped on an error.")
          : plainLine(session.summary ?? ""),
    };
  });
}

const markOf = (one: Spoken, { actors, me }: Home) => {
  const agent = actors.find((a) => a.id === one.session?.actor_id);
  if (one.session)
    return agent ? (
      <ActorMark
        kind="agent"
        name={agent.name}
        className="size-7 text-[12px]"
      />
    ) : (
      <HarnessMark
        harness={one.session.harness}
        className="size-7 rounded-lg bg-accent"
      />
    );
  const other =
    one.conversation?.kind === "dm"
      ? actors.find(
          (a) =>
            a.id !== me.id &&
            one.conversation!.members.some((m) => m.actor_id === a.id),
        )
      : undefined;
  return (
    <ChatFace
      conversation={one.conversation!}
      other={other}
      live={!!one.room}
      className="size-7 text-[12px] [&>svg]:size-4"
    />
  );
};

function ForYou({ home }: { home: Home }) {
  const navigate = useNavigate();
  const { meetings, loaded, error } = useMeetings(true);
  const { chat, busy, perform } = home;
  const rooms = meetings.flatMap((meeting): Spoken[] => {
    const conversation = chat.conversations.find(
      (c) => c.id === meeting.chat_id,
    );
    return conversation
      ? [
          {
            key: meeting.id,
            to: `/meetings?room=${meeting.id}`,
            title: meeting.title,
            at: meeting.started_at,
            room: meeting.id,
            conversation,
            line: `${meeting.participants.map((id) => home.actors.find((a) => a.id === id)?.name).join(", ")} in the room`,
          },
        ]
      : [];
  });
  const rows = [...rooms, ...waitingRows(home)].sort(
    (a, b) =>
      Number(!!b.asks) - Number(!!a.asks) ||
      Number(!!b.room) - Number(!!a.room) ||
      Number(b.tone === "failed") - Number(a.tone === "failed"),
  );
  if (!rows.length && !loaded && !error) return <Coming rows={2} />;
  if (!rows.length) return <Nothing>Nothing waits for you.</Nothing>;
  return (
    <Rows>
      {rows.map((one) => {
        const acts = (
          <Acts
            one={one}
            chat={chat}
            busy={busy}
            perform={perform}
            more={() => navigate(one.to)}
          />
        );
        const answers =
          one.asks || one.room || one.session?.last_error === "signed_out";
        const seen = () =>
          one.session
            ? chat.markSeen(one.session.id, one.session.output_at ?? Date.now())
            : chat.markRead(one.conversation!.id, one.conversation!.last_seq);
        return (
          <li key={one.key} data-wait={one.title} className={cn(row, "py-1.5")}>
            <Link
              to={one.to}
              className="flex min-w-0 flex-1 items-center gap-3"
            >
              {markOf(one, home)}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-baseline gap-2">
                  <span className="truncate text-[14px] font-medium">
                    {one.title}
                  </span>
                  <span className="ml-auto shrink-0 text-[12px] text-faint tabular-nums">
                    {one.at > 0 && rowTime(one.at)}
                  </span>
                </span>
                <span
                  className={cn(
                    "truncate text-[13px] text-muted-foreground",
                    one.tone === "failed" && "text-destructive",
                    one.asks && "text-attention",
                  )}
                >
                  {one.line}
                </span>
              </span>
            </Link>
            {answers ? (
              <span className="flex shrink-0 items-center gap-1">{acts}</span>
            ) : (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Done"
                title="Done"
                onClick={seen}
                className="-mr-1 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
              >
                <CheckIcon />
              </Button>
            )}
          </li>
        );
      })}
    </Rows>
  );
}

function AtWork({ home }: { home: Home }) {
  const { chat, actors, perform } = home;
  const asking = new Set(
    chat.approvals
      .filter((a) => a.status === "pending")
      .map((a) => a.session_id),
  );
  const working = chat.sessions
    .filter(
      (s) => !s.archived_at && s.activity === "working" && !asking.has(s.id),
    )
    .sort((a, b) => a.created_at - b.created_at);
  if (!working.length) return <Nothing>Nobody is working now.</Nothing>;
  return (
    <Rows>
      {working.map((session) => {
        const agent = actors.find((a) => a.id === session.actor_id);
        return (
          <li key={session.id} className={cn(row, "py-1.5")}>
            <Link
              to={`/console/${session.id}`}
              className="flex min-w-0 flex-1 items-center gap-3"
            >
              {agent ? (
                <ActorMark
                  kind="agent"
                  name={agent.name}
                  className="size-7 text-[12px]"
                />
              ) : (
                <HarnessMark
                  harness={session.harness}
                  className="size-7 rounded-lg bg-accent"
                />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] font-medium">
                  {session.title || sessionName(session, actors)}
                </span>
                <span className="flex min-w-0 text-[13px] text-muted-foreground">
                  <Going session={session} chat={chat} />
                </span>
              </span>
            </Link>
            <span className="grid w-7 shrink-0 place-items-center">
              <span className="col-start-1 row-start-1 flex group-focus-within/row:invisible group-hover/row:invisible">
                <Mark state="running" />
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Interrupt"
                title="Interrupt"
                onClick={() =>
                  void perform(
                    async () => void (await chat.interrupt(session.id)),
                  )
                }
                className="col-start-1 row-start-1 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
              >
                <SquareIcon />
              </Button>
            </span>
          </li>
        );
      })}
    </Rows>
  );
}

/* ---------- one of them, followed ---------- */
/** A line to write from here: what is typed is the same box's as on its own page. */
function Answer({
  box,
  to,
  send,
}: {
  box: string;
  to: string;
  send: (text: string) => Promise<unknown>;
}) {
  const [text, setText] = useKeptText(box);
  const go = () => {
    if (!text.trim()) return;
    // Not taken, a message comes back to its box and an input waits in its session.
    void send(text.trim()).catch(() => {});
    setText("");
  };
  return (
    <div className="mx-3 mb-3 flex shrink-0 items-center rounded-lg bg-accent pr-1 pl-3 has-focus-visible:ring-2 has-focus-visible:ring-ring/50">
      <input
        aria-label={`Write to ${to}`}
        placeholder={`Write to ${to}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (sendsOnEnter(e.nativeEvent)) go();
        }}
        className="h-8.5 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-faint"
      />
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Send"
        disabled={!text.trim()}
        onClick={go}
      >
        <ArrowUpIcon />
      </Button>
    </div>
  );
}

function FollowedSession({
  session,
  home,
}: {
  session: ChatSession;
  home: Home;
}) {
  const { chat, actors } = home;
  session = useLatestSession(session);
  const { live, step } = useSessionPreview(session.id, chat.live);
  const words = live?.text.trim() || session.summary || "";
  return (
    <>
      <Link
        to={`/console/${session.id}`}
        className="flex min-h-0 flex-1 flex-col justify-end gap-1.5 overflow-hidden px-4 pb-3 [mask-image:linear-gradient(transparent,#000_30%)]"
      >
        <span
          className={cn(
            "text-[13.5px] leading-5.5 [overflow-wrap:anywhere]",
            live?.kind === "output" &&
              "font-mono text-[12px] leading-4.5 whitespace-pre-wrap text-muted-foreground",
          )}
        >
          {live?.kind === "output" ? (
            words.slice(-700)
          ) : (
            <MessageText text={words.slice(-900)} />
          )}
        </span>
        {session.activity === "working" && step && (
          <span className="truncate font-mono text-[12px] text-faint">
            {step}
          </span>
        )}
      </Link>
      {chat.notSent(session.id) && (
        <Link
          to={`/console/${session.id}`}
          className="mx-4 mb-1.5 text-[12px] text-destructive"
        >
          Not sent
        </Link>
      )}
      <Answer
        box={session.id}
        to={sessionName(session, actors)}
        send={(text) => chat.input(session.id, text)}
      />
    </>
  );
}

function FollowedChat({ id, home }: { id: string; home: Home }) {
  const conversation = home.chat.conversations.find((c) => c.id === id)!;
  const { messages } = useMessages(home.chat, conversation);
  return (
    <>
      <Link
        to={`/chats/${id}`}
        className="flex min-h-0 flex-1 flex-col justify-end gap-2.5 overflow-hidden px-4 pb-3 [mask-image:linear-gradient(transparent,#000_30%)]"
      >
        {messages.slice(-5).map((message) => {
          const who = home.actors.find((a) => a.id === message.author_id);
          return (
            <span key={message.id} className="flex gap-2.5">
              <ActorMark
                kind={who?.kind ?? "human"}
                name={who?.name ?? "?"}
                className="mt-0.5 size-5.5 text-[10.5px]"
              />
              <span className="line-clamp-2 min-w-0 flex-1 text-[13.5px] leading-5">
                <span className="mr-1.5 font-medium">{who?.name}</span>
                <span className="text-muted-foreground">
                  {plainLine(message.text)}
                </span>
              </span>
            </span>
          );
        })}
      </Link>
      <Answer
        box={conversation.id}
        to={conversation.title}
        send={(text) => home.chat.send(conversation, { id: newId(), text })}
      />
    </>
  );
}

/* ---------- the team and the day ---------- */
function Team({ home, size }: { home: Home; size: Size }) {
  const { chat, actors, me } = home;
  const says = {
    working: "Working",
    asks: "Asks",
    failed: "Stopped",
    on: "Here",
    idle: "Free",
    off: "Away",
  } as Record<string, string>;
  return (
    <div
      className={cn(
        "grid flex-1 content-start gap-x-1 gap-y-1 overflow-hidden px-2 pb-2",
        size === "s" ? "grid-cols-4" : "grid-cols-7",
      )}
    >
      {actors.slice(0, size === "s" ? 8 : 14).map((a) => {
        const tone = memberTone(a, me.id, chat);
        return (
          <Link
            key={a.id}
            to={`/org?actor=${a.id}`}
            title={`${a.name}, ${says[tone] ?? ""}`}
            className="flex min-w-0 flex-col items-center gap-1 rounded-lg py-1.5 hover:bg-accent"
          >
            <span className="relative">
              <ActorMark
                kind={a.kind}
                name={a.name}
                className={cn(
                  "size-9 text-[14px]",
                  (tone === "off" || tone === "idle") && "opacity-45",
                )}
              />
              {["working", "asks", "failed", "on"].includes(tone) && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-agent ring-2 ring-card",
                    tone === "asks" && "bg-human",
                    tone === "failed" && "bg-destructive",
                  )}
                />
              )}
            </span>
            <span className="max-w-full truncate text-[12.5px]">{a.name}</span>
          </Link>
        );
      })}
    </div>
  );
}

function Today({ home, wide }: { home: Home; wide: boolean }) {
  const { chat, actors } = home;
  const { lines, known, now } = useDayLines(chat);
  if (!known) return <Coming rows={2} className="px-1.5" />;
  const lanes = actors
    .map((actor) => ({
      actor,
      strokes: chat.sessions
        .filter((s) =>
          s.actor_id
            ? s.actor_id === actor.id
            : actor.kind === "human" && s.owner_id === actor.id,
        )
        .flatMap((s): Stroke[] => lines.sessions[s.id] ?? [])
        .sort((a, b) => a.from - b.from),
    }))
    .filter(({ strokes }) => strokes.length)
    .slice(0, 5);
  if (!lanes.length) return <Nothing>Nothing happened yet today.</Nothing>;
  return (
    <NowAt value={now}>
      <Link
        to="/org?view=activity"
        aria-label="Activity"
        className="relative flex min-h-0 flex-1 flex-col pr-8 pb-3 pl-4"
      >
        <span className="absolute top-6 right-8 bottom-3 left-23 overflow-x-clip">
          <Grid />
        </span>
        <span className="relative ml-19 h-6 shrink-0 [&_time]:bg-card">
          <Hours />
        </span>
        {lanes.map(({ actor, strokes }) => (
          <span key={actor.id} className="flex min-h-5 flex-1 items-center">
            <span className="w-19 shrink-0 truncate text-[13px] text-muted-foreground">
              {actor.name}
            </span>
            <span className={cn("relative h-full flex-1", wide && "min-w-0")}>
              <Track strokes={strokes} />
            </span>
          </span>
        ))}
      </Link>
    </NowAt>
  );
}

interface Event_ {
  id: string;
  title: string;
  start: string;
  end: string;
  all_day: boolean;
}
function Calendar({ size }: { size: Size }) {
  const now = Date.now();
  // From this hour: a time that moved with each drawing would read again each time.
  const hour = new Date(now).setMinutes(0, 0, 0);
  const { data, failed } = useExtensionRead<{ events: Event_[] }>(
    "zerolux.mail",
    "events",
    {
      from: new Date(hour).toISOString(),
      to: new Date(hour + 7 * 86_400_000).toISOString(),
    },
  );
  const events = (data?.events ?? [])
    .filter((one) => Date.parse(one.end) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, size === "s" || size === "m" ? 3 : 8);
  if (!data) return <Unread failed={failed} />;
  if (!events.length) return <Nothing>Nothing this week.</Nothing>;
  const day = (at: string) =>
    new Date(at).toDateString() === new Date().toDateString()
      ? undefined
      : new Date(at).toLocaleDateString(undefined, { weekday: "short" });
  return (
    <Rows>
      {events.map((one, i) => (
        <li key={one.id}>
          <Link
            to="/x/zerolux.mail/calendar"
            className={cn(row, "min-h-11 gap-2.5")}
          >
            <span
              aria-hidden
              className={cn(
                "h-7 w-[3px] shrink-0 rounded-full bg-foreground/20",
                i === 0 && "bg-agent",
              )}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[13.5px]">{one.title}</span>
              <span className="text-[12px] text-faint tabular-nums">
                {[
                  day(one.start),
                  one.all_day
                    ? "All day"
                    : new Date(one.start).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      }),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </Rows>
  );
}

interface Task_ {
  id: string;
  key: string;
  title: string;
  status: string;
  assignee: string | null;
  due: string | null;
}
function Tasks({ home }: { home: Home }) {
  const { data, failed, again } = useExtensionRead<{ tasks: Task_[] }>(
    "zerolux.projects",
    "tasks",
    {},
  );
  const [gone, setGone] = useState<string[]>([]);
  const order = ["in_progress", "in_review", "todo"];
  const tasks = (data?.tasks ?? [])
    .filter((one) => order.includes(one.status))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  if (!data) return <Unread failed={failed} />;
  if (!tasks.length) return <Nothing>Nothing to do.</Nothing>;
  return (
    <Rows>
      {tasks.map((one) => {
        const who = home.actors.find((a) => a.id === one.assignee);
        const done = gone.includes(one.id);
        return (
          <li key={one.id} className={cn(row, "min-h-9.5 gap-2.5")}>
            <button
              type="button"
              aria-label={`${one.title}: done`}
              title="Done"
              onClick={() => {
                setGone((gone) => [...gone, one.id]);
                void runAction("zerolux.projects", "update_task", {
                  id: one.id,
                  status: "done",
                }).then(
                  () => setTimeout(again, 700),
                  // Still to do: it was not taken.
                  () => setGone((gone) => gone.filter((id) => id !== one.id)),
                );
              }}
              className="grid size-5 shrink-0 place-items-center rounded-full text-faint hover:text-foreground"
            >
              {done ? (
                <Mark state="unseen" />
              ) : one.status === "in_progress" ? (
                <LoaderIcon className="size-4 text-agent" />
              ) : (
                <CircleIcon className="size-4" />
              )}
            </button>
            <Link
              to="/x/zerolux.projects/projects"
              className={cn(
                "min-w-0 flex-1 truncate text-[13.5px] transition-colors",
                done && "text-faint line-through",
              )}
            >
              {one.title}
            </Link>
            {one.due && (
              <span className="shrink-0 text-[12px] text-faint tabular-nums">
                {new Date(one.due).toLocaleDateString(undefined, {
                  day: "numeric",
                  month: "short",
                })}
              </span>
            )}
            {who && (
              <ActorMark
                kind={who.kind}
                name={who.name}
                className="size-5 text-[10px]"
              />
            )}
          </li>
        );
      })}
    </Rows>
  );
}

interface Thread_ {
  id: string;
  subject: string;
  date: number;
  unread: boolean;
  participants: { name: string; email: string }[];
}
function Mail() {
  const { data, failed } = useExtensionRead<{ threads: Thread_[] }>(
    "zerolux.mail",
    "threads",
    { folder: "inbox" },
  );
  if (!data) return <Unread failed={failed} />;
  const { threads } = data;
  if (!threads.length) return <Nothing>No mail.</Nothing>;
  return (
    <Rows>
      {threads.slice(0, 8).map((one) => (
        <li key={one.id}>
          <Link
            to="/x/zerolux.mail/mail"
            className={cn(row, "min-h-9.5 gap-2.5 text-[13.5px]")}
          >
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                one.unread && "bg-human",
              )}
            />
            <span
              className={cn(
                "w-28 shrink-0 truncate text-muted-foreground",
                one.unread && "font-medium text-foreground",
              )}
            >
              {one.participants[0]?.name}
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-muted-foreground",
                one.unread && "text-foreground",
              )}
            >
              {one.subject}
            </span>
            <span className="shrink-0 text-[12px] text-faint tabular-nums">
              {rowTime(one.date)}
            </span>
          </Link>
        </li>
      ))}
    </Rows>
  );
}

function Changes({ item, home }: { item: Item; home: Home }) {
  const session = home.chat.sessions.find((s) => s.id === item.of);
  const { data, failed } = useExtensionRead<{
    branch?: { name: string } | string;
    changes?: { path: string; added?: number; removed?: number }[];
  }>("zerolux.git", "status", { session_id: item.of });
  const changes = data?.changes ?? [];
  const branch =
    typeof data?.branch === "string" ? data.branch : data?.branch?.name;
  if (!session) return <Nothing>The session is gone.</Nothing>;
  if (!data) return <Unread failed={failed} />;
  return (
    <>
      <p className="flex items-center gap-1.5 px-4 pb-1 text-[12.5px] text-faint">
        <GitBranchIcon className="size-3.5" />
        {[folderName(session.workspace), branch].filter(Boolean).join(", ")}
      </p>
      <Rows>
        {changes.map((one) => (
          <li key={one.path}>
            <Link
              to={`/console/${session.id}`}
              className={cn(row, "min-h-8 gap-2 text-[13px]")}
            >
              <span className="min-w-0 flex-1 truncate">
                {folderName(one.path)}
              </span>
              <span className="shrink-0 font-mono text-[11.5px]">
                <span className="text-success">+{one.added ?? 0}</span>{" "}
                <span className="text-destructive">−{one.removed ?? 0}</span>
              </span>
            </Link>
          </li>
        ))}
      </Rows>
    </>
  );
}

/* ---------- one's own ---------- */
const starts = [
  "What changed since yesterday, and what waits for me?",
  "Look at the open tasks and tell me which one to start with",
  "Run the tests and repair what fails",
];
function Starts({ item, home }: { item: Item; home: Home }) {
  const mine: string[] = item.text ? JSON.parse(item.text) : starts;
  const [adding, setAdding] = useState<string>();
  const keep = (next: string[]) => home.write(item.id, JSON.stringify(next));
  return (
    <Rows>
      {mine.map((words) => (
        <li key={words} className={cn(row, "min-h-9.5 pr-1")}>
          <button
            type="button"
            onClick={() => home.say(words)}
            className="min-w-0 flex-1 truncate text-left text-[13.5px]"
          >
            {words}
          </button>
          <button
            type="button"
            aria-label={`Forget ${words}`}
            onClick={() => keep(mine.filter((one) => one !== words))}
            className="px-1.5 text-[12.5px] text-faint opacity-0 group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100"
          >
            Forget
          </button>
        </li>
      ))}
      <li>
        {adding === undefined ? (
          <button
            type="button"
            onClick={() => setAdding("")}
            className={cn(row, "min-h-9.5 w-full text-[13.5px] text-faint")}
          >
            Add one of your own
          </button>
        ) : (
          <input
            autoFocus
            aria-label="What to start with"
            placeholder="What should be done?"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onBlur={() => setAdding(undefined)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setAdding(undefined);
              if (!sendsOnEnter(e.nativeEvent) || !adding.trim()) return;
              keep([...mine, adding.trim()]);
              setAdding(undefined);
            }}
            className="h-9.5 w-full rounded-lg bg-accent px-2.5 text-[13.5px] placeholder:text-faint"
          />
        )}
      </li>
    </Rows>
  );
}

function Plans() {
  const { subscriptions: plans } = useSubscriptions();
  if (!plans) return <Coming rows={2} className="px-1.5" />;
  if (!plans.length) return <Nothing>No plan on this computer.</Nothing>;
  return (
    <ul className="flex flex-1 flex-col overflow-hidden px-2 pb-2">
      {plans.map((plan) => {
        const main = headline(plan);
        return (
          <li key={plan.id}>
            <Link
              to={`/usage?plan=${encodeURIComponent(plan.id)}`}
              className="flex flex-col gap-1.5 rounded-lg px-2 py-2 hover:bg-accent"
            >
              <span className="flex items-center gap-2 text-[13.5px]">
                <PlanMark plan={plan} className="size-5" />
                <span className="min-w-0 flex-1 truncate">
                  {providerNames[plan.provider]} {planTitle(plan)}
                </span>
                {main && (
                  <span className={cn("tabular-nums", inkOf(main))}>
                    {Math.round(main.percent)}%
                  </span>
                )}
              </span>
              <span className="flex flex-col gap-1 pl-7">
                {plan.limits.map((limit) => (
                  <LimitLine
                    key={limitKey(limit)}
                    limit={limit}
                    name={limitTitle(plan.provider, limit)}
                    now={Date.now()}
                    className="h-[3px]"
                  />
                ))}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Rooms({ home }: { home: Home }) {
  const { meetings, loaded, error } = useMeetings(true);
  const navigate = useNavigate();
  const [meeting] = meetings;
  // Nobody meets: the last one is the one to go back to.
  const last = listChats(home.chat.conversations, "groups").find(
    (c) => c.kind === "meeting",
  );
  const faces = meeting
    ? meeting.participants
    : last?.members.map((m) => m.actor_id).filter((id) => id !== home.me.id);
  return (
    <div className="flex flex-1 flex-col justify-between px-4 pb-4">
      {!loaded && !error ? (
        <Coming rows={1} />
      ) : meeting || last ? (
        <span className="flex flex-col gap-2">
          <span className="truncate text-[15px] font-medium">
            {(meeting ?? last)!.title}
          </span>
          <span className="flex gap-1">
            {faces?.map((id) => {
              const who = home.actors.find((a) => a.id === id);
              return (
                who && (
                  <ActorMark
                    key={id}
                    kind={who.kind}
                    name={who.name}
                    className="size-7 text-[12px]"
                  />
                )
              );
            })}
          </span>
        </span>
      ) : (
        <span className="text-[13.5px] text-faint">Nobody is meeting.</span>
      )}
      <Button
        variant={meeting ? "default" : "outline"}
        size="sm"
        className="self-start"
        onClick={() =>
          navigate(
            meeting
              ? `/meetings?room=${meeting.id}`
              : last
                ? `/meetings?chat=${last.id}`
                : "/meetings?new",
          )
        }
      >
        <PhoneIcon />
        {meeting ? "Join" : last ? "Call again" : "Start one"}
      </Button>
    </div>
  );
}

const sessionOf = (item: Item, home: Home) =>
  home.chat.sessions.find((s) => s.id === item.of);
const MAIL = "zerolux.mail";

/** Everything that can stand on the home, in the order it is offered. */
const own: Kind[] = [
  {
    id: "you",
    title: "For you",
    about: "What waits for you, answered from here",
    icon: BellRingIcon,
    sizes: ["l", "m", "t"],
    body: (_, home) => <ForYou home={home} />,
  },
  {
    id: "working",
    title: "Working now",
    about: "Who is at work, and on what",
    icon: BotIcon,
    sizes: ["m", "l", "t"],
    body: (_, home) => <AtWork home={home} />,
  },
  {
    id: "today",
    title: "Today",
    about: "What everyone did today, on one line of time",
    icon: ActivityIcon,
    sizes: ["m", "w"],
    to: "/org?view=activity",
    body: (item, home) => <Today home={home} wide={item.size === "w"} />,
  },
  {
    id: "team",
    title: "Team",
    about: "Who is here, people and agents",
    icon: UsersIcon,
    sizes: ["s", "m"],
    to: "/org",
    body: (item, home) => <Team home={home} size={item.size} />,
  },
  {
    id: "session",
    title: "A session",
    about: "Follow one as it works, and write to it",
    icon: BotIcon,
    sizes: ["m", "l", "t"],
    of: "session",
    title_: (item, home) => {
      const s = sessionOf(item, home);
      return s ? s.title || sessionName(s, home.actors) : "A session";
    },
    body: (item, home) => {
      const s = sessionOf(item, home);
      return s ? (
        <FollowedSession session={s} home={home} />
      ) : (
        <Nothing>The session is gone.</Nothing>
      );
    },
  },
  {
    id: "chat",
    title: "A chat",
    about: "Keep one in sight, and write in it",
    icon: MessageSquareIcon,
    sizes: ["m", "l", "t"],
    of: "chat",
    title_: (item, home) =>
      home.chat.conversations.find((c) => c.id === item.of)?.title ?? "A chat",
    body: (item, home) =>
      home.chat.conversations.some((c) => c.id === item.of) ? (
        <FollowedChat id={item.of!} home={home} />
      ) : (
        <Nothing>The chat is gone.</Nothing>
      ),
  },
  {
    id: "rooms",
    title: "Meetings",
    about: "Who is meeting now, and a room of your own",
    icon: PhoneIcon,
    sizes: ["s"],
    to: "/meetings",
    body: (_, home) => <Rooms home={home} />,
  },
  {
    id: "starts",
    title: "Start with",
    about: "What you often ask, ready to send",
    icon: ZapIcon,
    sizes: ["m", "s", "t"],
    body: (item, home) => <Starts item={item} home={home} />,
  },
  {
    id: "note",
    title: "Note",
    about: "Something to keep in mind",
    icon: StickyNoteIcon,
    sizes: ["s", "m", "t"],
    body: (item, home) => (
      <textarea
        aria-label="Note"
        placeholder="Write it down"
        value={item.text ?? ""}
        onChange={(e) => home.write(item.id, e.target.value)}
        className="min-h-0 flex-1 resize-none bg-transparent px-4 pb-4 text-[14px] leading-6 -outline-offset-2 placeholder:text-faint"
      />
    ),
  },
  {
    id: "plans",
    title: "Plans",
    about: "How much of each plan is used",
    icon: GaugeIcon,
    sizes: ["m", "s"],
    to: "/usage",
    body: () => <Plans />,
  },
  {
    id: "tasks",
    title: "Tasks",
    about: "What is being done and what comes next",
    icon: ListTodoIcon,
    from: "zerolux.projects",
    sizes: ["m", "l", "t"],
    to: "/x/zerolux.projects/projects",
    body: (_, home) => <Tasks home={home} />,
  },
  {
    id: "mail",
    title: "Inbox",
    about: "The latest mail, the unread first",
    icon: MailIcon,
    from: MAIL,
    sizes: ["m", "l"],
    to: "/x/zerolux.mail/mail",
    body: () => <Mail />,
  },
  {
    id: "calendar",
    title: "Calendar",
    about: "What comes next",
    icon: CalendarDaysIcon,
    from: MAIL,
    sizes: ["s", "t", "m"],
    to: "/x/zerolux.mail/calendar",
    body: (item) => <Calendar size={item.size} />,
  },
  {
    id: "changes",
    title: "Changes",
    about: "What a session changed in its folder",
    icon: GitBranchIcon,
    from: "zerolux.git",
    sizes: ["s", "m", "t"],
    of: "session",
    title_: (item, home) => sessionOf(item, home)?.title ?? "Changes",
    body: (item, home) => <Changes item={item} home={home} />,
  },
];
/** The widgets there are: the app's own, and those the extensions that are on bring. */
export function useKinds(): Kind[] {
  const pieces = useUiPieces("home");
  return useMemo(
    () => [
      ...own,
      ...pieces.map((piece): Kind => ({
        id: `${piece.extension}/${piece.name}`,
        title: piece.title,
        about: "",
        icon: pieceIcon(piece),
        sizes: ["m", "s", "t", "l", "w"],
        body: () => (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 [scrollbar-width:none]">
            <ExtensionView piece={piece} context={{}} />
          </div>
        ),
      })),
    ],
    [pieces],
  );
}
/** The home one starts with. */
export const first: Item[] = [
  { id: "you", kind: "you", size: "l" },
  { id: "working", kind: "working", size: "m" },
  { id: "calendar", kind: "calendar", size: "s" },
  { id: "team", kind: "team", size: "s" },
  { id: "today", kind: "today", size: "m" },
  { id: "tasks", kind: "tasks", size: "m" },
  { id: "mail", kind: "mail", size: "m" },
  { id: "starts", kind: "starts", size: "m" },
];
