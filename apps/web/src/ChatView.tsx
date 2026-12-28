import { useTypeInto } from "./type-into";
import { WithMenu } from "./native-menus";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SubmitEvent } from "react";
import { Link, NavLink, useNavigate } from "react-router";
import { cn } from "cn";
import {
  CheckIcon,
  CornerLeftUpIcon,
  ChevronLeftIcon,
  ClockIcon,
  EllipsisIcon,
  MessagesSquareIcon,
  PanelRightIcon,
  PaperclipIcon,
  PauseIcon,
  PhoneIcon,
  PlayIcon,
  SquarePenIcon,
  UserPlusIcon,
} from "lucide-react";
import type { Actor } from "./api";
import {
  agentMembers,
  agentsForChat,
  chatFilters,
  chatPreview,
  clockTime,
  dayLabel,
  deliveryLabels,
  directChat,
  draftOf,
  errorMessage,
  harnessLabels,
  isThread,
  linkedFiles,
  listChats,
  listTime,
  liveMeeting,
  newId,
  parentsOf,
  presenceLine,
  receipt,
  receiptLabels,
  saveDraft,
  sessionAccess,
  threadsOf,
  useFollowedDraft,
  useKeptText,
  unreadIn,
  useArrivals,
  useChatWork,
  useMeetings,
  useMessages,
  useModelLabels,
  useSharedFiles,
  useUiPieces,
  useVoice,
  withFiles,
  workingLabel,
  workingSessions,
} from "@zerolux/chat";
import type {
  Chat,
  ChatFilter,
  ChatSession,
  ChatTurn,
  Conversation,
  Meeting,
  Message,
  Perform,
  Receipt,
  Storage,
  StoredFile,
} from "@zerolux/chat";
import { ApprovalCard, openApprovals } from "./Approvals";
import { draftFiles, heldRecordings, useKeptFiles } from "./draft-files";
import { TabActions, useInTab } from "./strip";
import { HeadEnd, HeadStart } from "./panes";
import type { KeptFiles } from "./draft-files";
import { MessageActions } from "./extension-view";
import { Composer, ComposerChip } from "@/components/composer";
import { FileCard } from "@/components/file";
import { Listen } from "@/components/listen";
import { useListen } from "./voice-line";
import { useReadingPlace } from "./reading";
import { LoadingEarlier } from "@/components/loading-earlier";
import { ToLatest } from "@/components/to-latest";
import { ARRIVE } from "@/components/session-blocks";
import { useMe } from "./AuthGate";
import { ChatAbout } from "@/components/chat-about";
import { LiveWork, WorkLine } from "@/components/chat-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { MessageText } from "@/components/message-text";
import { ActorMark, Eyebrow } from "@/components/presence";
import { SidePanel } from "@/components/side-panel";
import { XL, useMedia } from "./media";

// Messages from one author a few minutes apart read as one turn.
const TURN = 5 * 60 * 1000;

/** Every chat, the newest activity first, with its unread message count. */
export function ChatList({
  chat,
  actors,
  perform,
}: {
  chat: Chat;
  actors: Actor[];
  perform: Perform;
}) {
  const modelLabel = useModelLabels();
  const navigate = useNavigate();
  const { me } = useMe(actors);
  const [filter, setFilter] = useState<ChatFilter>("all");
  const name = (id: string) =>
    actors.find((a) => a.id === id)?.name ?? "Former member";
  // A meeting's conversation is a chat: while the meeting is live, its row leads into the room.
  const live = useMeetings(
    chat.conversations.some((c) => c.kind === "meeting"),
  ).meetings;
  const shown = listChats(
    chat.conversations,
    filter,
    live.map((m) => m.chat_id),
  );

  return (
    <section aria-label="Chats" className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between px-4 pt-4 pb-3">
        <h2 className="text-lg font-semibold tracking-tight">Chats</h2>
        <Link
          to="/chats/new"
          aria-label="New chat"
          title="New chat"
          className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        >
          <SquarePenIcon />
        </Link>
      </header>
      <div
        role="group"
        aria-label="Show"
        className="mx-3 mb-2 flex w-fit gap-0.5 rounded-sm border bg-background p-0.5"
      >
        {(Object.keys(chatFilters) as ChatFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className="h-6 rounded-[3px] px-2.5 text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-secondary aria-pressed:text-foreground aria-pressed:shadow-[0_0_0_1px_var(--color-input)]"
          >
            {chatFilters[f]}
          </button>
        ))}
      </div>
      <nav
        aria-label="Your chats"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3"
      >
        {shown.map((c) => {
          const agent =
            c.kind === "dm" ? agentMembers(c, actors)[0] : undefined;
          const unread = unreadIn(c);
          const last = c.last_message;
          const preview = chatPreview(
            c,
            chat.conversations,
            chat.sessions,
            name,
            me?.id,
          );
          const meeting = liveMeeting(live, c.id);
          return (
            <WithMenu
              key={c.id}
              entries={[
                {
                  title: "Open",
                  icon: "message-square",
                  onPress: () => navigate(`/chats/${c.id}`),
                },
                ...(meeting
                  ? [
                      {
                        title: "Join",
                        icon: "phone",
                        onPress: () => navigate(`/meetings?room=${meeting.id}`),
                      },
                    ]
                  : c.kind === "meeting"
                    ? []
                    : [
                        {
                          title: "Meet",
                          icon: "phone",
                          onPress: () => navigate(`/meetings?chat=${c.id}`),
                        },
                      ]),
                { divider: true },
                {
                  title: c.paused ? "Resume" : "Pause",
                  icon: c.paused ? "play" : "pause",
                  onPress: () => void perform(() => chat.pause(c, !c.paused)),
                },
              ]}
              render={
                <NavLink
                  to={
                    meeting ? `/meetings?room=${meeting.id}` : `/chats/${c.id}`
                  }
                  data-live={meeting ? true : undefined}
                  className="flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-accent aria-[current=page]:bg-accent"
                />
              }
            >
              <ChatMark conversation={c} actors={actors} live={!!meeting} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-baseline gap-2">
                  <span className="truncate text-sm font-medium">
                    {c.title}
                  </span>
                  {meeting ? (
                    <LiveBadge className="ml-auto" />
                  ) : (
                    last && (
                      <time
                        dateTime={new Date(last.created_at).toISOString()}
                        className="ml-auto shrink-0 font-mono text-[11px] text-faint"
                      >
                        {listTime(last.created_at)}
                      </time>
                    )
                  )}
                </span>
                {/* An agent's chat says what it runs on: its model, then the harness. */}
                {agent?.harness && (
                  <span className="truncate text-[11.5px] text-faint">
                    {[
                      agent.model && modelLabel(agent.harness, agent.model),
                      harnessLabels[agent.harness],
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
                <span className="flex items-center gap-2">
                  <span
                    data-working={preview.working || undefined}
                    className="truncate text-[13px] text-muted-foreground data-working:text-agent-foreground"
                  >
                    {meeting ? inTheRoom(meeting) : preview.text}
                  </span>
                  {unread > 0 && (
                    <span
                      role="img"
                      aria-label={`${unread} new message${unread === 1 ? "" : "s"}`}
                      className="ml-auto grid h-4.5 min-w-4.5 shrink-0 place-items-center rounded-full bg-foreground px-1.5 font-mono text-[11px] font-medium text-background"
                    >
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </span>
              </span>
            </WithMenu>
          );
        })}
        {shown.length === 0 &&
          (filter === "all" ? (
            <FirstChat chat={chat} />
          ) : (
            <p className="px-2 py-6 text-sm text-faint">No group chats yet.</p>
          ))}
      </nav>
    </section>
  );
}

/** How many agents can enter a chat: those with a session of theirs, stopped or not. */
const hiredAgents = (sessions: ChatSession[]) =>
  new Set(
    sessions.flatMap((s) =>
      s.actor_id && s.archived_at === null ? [s.actor_id] : [],
    ),
  ).size;

/** With no chat yet, the way to the first one: an agent hired, then a chat with it. */
function FirstChat({ chat }: { chat: Chat }) {
  const hired = hiredAgents(chat.sessions) > 0;
  return (
    <div className="flex flex-col items-start gap-2 px-2 py-4">
      <p className="text-sm text-faint">No chats yet.</p>
      <Link
        to="/org/hire"
        className={buttonVariants({
          variant: hired ? "outline" : "default",
          size: "sm",
        })}
      >
        {hired ? "Hire another agent" : "Hire an agent"}
      </Link>
      {hired ? (
        <Link to="/chats/new" className={buttonVariants({ size: "sm" })}>
          New chat
        </Link>
      ) : (
        <Button size="sm" variant="outline" disabled>
          New chat
        </Button>
      )}
    </div>
  );
}

/** Who is in a live meeting's room, as its chat row and header say it. */
const inTheRoom = (meeting: Meeting) =>
  `${meeting.participants.length} in the room`;

/** A meeting that is on now. */
export function LiveBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-xs bg-destructive px-1.5 py-0.5 text-[12.5px] leading-none r text-background",
        className,
      )}
    >
      Live
    </span>
  );
}

/**
 * A chat's mark: the agent of a direct chat, a meeting's phone, a group's initial on a wider
 * tile. A live meeting's is lit.
 */
export function ChatMark({
  conversation,
  actors,
  live,
  className,
}: {
  conversation: Conversation;
  actors: Actor[];
  live?: boolean;
  className?: string;
}) {
  const agent =
    conversation.kind === "dm"
      ? agentMembers(conversation, actors)[0]
      : undefined;
  if (agent)
    return (
      <ActorMark
        kind="agent"
        name={agent.name}
        className={cn("size-10", className)}
      />
    );
  return (
    <span
      aria-hidden
      data-live={live || undefined}
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-[10px] border border-input bg-secondary text-[15px] font-semibold data-live:border-human/40 data-live:bg-human/15",
        className,
      )}
    >
      {conversation.kind === "thread" ? (
        <MessagesSquareIcon className="size-4 text-faint" />
      ) : conversation.kind === "meeting" ? (
        <PhoneIcon
          className={cn(
            "size-4",
            live ? "text-human-foreground" : "text-faint",
          )}
        />
      ) : (
        conversation.title.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

export function ChatView({
  chat,
  conversation,
  actors,
  ownerId,
  busy,
  perform,
  hire,
  storage,
  bare,
}: {
  chat: Chat;
  conversation: Conversation;
  actors: Actor[];
  ownerId: string;
  busy: boolean;
  perform: Perform;
  hire: () => void;
  storage: Storage;
  /** Only its messages and box, in a place that says what it is: a meeting's room. */
  bare?: boolean;
}) {
  const inTab = useInTab();
  const [adding, setAdding] = useState(false);
  // A meeting's conversation leads into its room while it is on.
  const meeting = liveMeeting(
    useMeetings(conversation.kind === "meeting").meetings,
    conversation.id,
  );
  // Speech to text.
  const voice = useVoice();
  // What Storage knows of the files this chat's messages link to: name, kind and size.
  const shared = useSharedFiles(conversation.id);
  // What extensions do with a message, in its menu.
  const messageActions = useUiPieces("message");
  // Its agents' messages, heard in their voice or the standard one.
  const listen = useListen(`chat:${conversation.id}`);
  // Beside the chat on a wide screen; over it, on request, on a narrower one.
  const navigate = useNavigate();
  const [about, setAbout] = useState(false);
  const [aboutSheet, setAboutSheet] = useState(false);
  const wide = useMedia(XL);
  // This chat's own messages, whichever chat another group of tabs shows beside it.
  const { messages, loadEarlier } = useMessages(chat, conversation);
  // At the bottom new messages are followed; reading further up, the place is kept, and
  // earlier messages come as the top nears.
  const reading = useReadingPlace<HTMLOListElement>(true, {
    more: (messages[0]?.seq ?? 1) > 1,
    load: loadEarlier,
  });
  // What comes while the chat is open slides in; earlier messages above are simply there.
  const arrivals = useArrivals(messages.map((m) => ({ key: m.id })));
  const last = messages.at(-1)?.seq;
  const unsent = chat.unsent.filter(
    (m) => m.conversation_id === conversation.id,
  );
  // Who is working on this chat now: shown as a bubble under the last message.
  const turnsHere = workingSessions(conversation, chat.sessions);
  const busyHere = turnsHere.map((s) => s.actor_id);
  const { me } = useMe(actors);
  // What each agent did for this chat, read back as far as the messages shown: only from
  // the sessions one may read, since another person's are private unless shared.
  const work = useChatWork(
    conversation.id,
    chat.sessions
      .filter(
        (s) =>
          conversation.members.some((m) => m.session_id === s.id) &&
          sessionAccess(s, me?.id).read,
      )
      .map((s) => s.id),
    chat.outputs,
    messages[0]?.created_at,
  );
  const workError = work.find((w) => w.error)?.error;
  // A turn still running rides the working bubble; each other one sits under the message
  // that opened it.
  const liveTurn = (sessionId: string) => {
    const turn = work.find((w) => w.sessionId === sessionId)?.turns.at(-1);
    return turn && !turn.ended ? turn : undefined;
  };
  const finished = new Map<
    string,
    { actorId: string; sessionId: string; turn: ChatTurn }[]
  >();
  for (const { sessionId, turns } of work) {
    const actorId = chat.sessions.find((s) => s.id === sessionId)?.actor_id;
    const live = turnsHere.some((s) => s.id === sessionId)
      ? liveTurn(sessionId)
      : undefined;
    for (const turn of turns)
      if (actorId && turn !== live)
        finished.set(turn.delivery, [
          ...(finished.get(turn.delivery) ?? []),
          { actorId, sessionId, turn },
        ]);
  }
  // Opened work stays open as a running turn finishes and moves under its message.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpened((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const asks = openApprovals(chat.approvals).filter(
    (a) => a.conversation_id === conversation.id,
  );
  useLayoutEffect(reading.settle, [
    reading.settle,
    last,
    unsent.length,
    busyHere.length,
    asks.length,
  ]);

  const chatTitle = (id: string | null) =>
    chat.conversations.find((c) => c.id === id)?.title;
  const agents = agentMembers(conversation, actors);
  const actor = (id: string) => actors.find((a) => a.id === id);
  // Sessions in a chat work for its agents; a session without one reads as the owner's.
  const name = (id: string | null) =>
    id ? (actor(id)?.name ?? "Former member") : "Your session";
  const working = conversation.members.some(
    (m) =>
      chat.sessions.find((s) => s.id === m.session_id)?.activity === "working",
  );
  // Agents coordinate in threads under a chat or a thread; the owner reads them, the answer
  // comes here.
  const thread = isThread(conversation);
  const parents = parentsOf(conversation, chat.conversations);
  const parent = parents.at(-1);
  const threads = threadsOf(conversation, chat.conversations);
  const threadOn = (messageId: string) =>
    threads.find((t) => t.root_message_id === messageId);
  const open = threads.filter((t) => !t.closed_at);
  const aboutPanel = (
    <ChatAbout
      conversation={conversation}
      actors={actors}
      sessions={chat.sessions}
      approvals={chat.approvals}
      className="h-full border-l-0"
    />
  );

  const body = (
    <section
      aria-label={conversation.title}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {!bare && inTab && (
        <TabActions>
          {thread && parent && (
            <Link
              to={`/chats/${parent.id}`}
              className="flex h-7 max-w-44 items-center gap-1 rounded-md px-1.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <CornerLeftUpIcon className="size-3.5 shrink-0" />
              <span className="truncate">{parent.title}</span>
            </Link>
          )}
          {meeting ? (
            <Link
              to={`/meetings?room=${meeting.id}`}
              className={buttonVariants({ size: "sm" })}
            >
              <PhoneIcon />
              Join
            </Link>
          ) : (
            !thread &&
            conversation.kind !== "meeting" && (
              <Link
                to={`/meetings?chat=${conversation.id}`}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "max-sm:hidden",
                )}
              >
                <PhoneIcon />
                Meet
              </Link>
            )
          )}
          {thread && !conversation.closed_at && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void perform(() => chat.close(conversation))}
            >
              Close thread
            </Button>
          )}
          {threads.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Threads, ${open.length} open`}
                    title="Threads"
                    className="h-7 gap-1 px-1.5 text-muted-foreground"
                  />
                }
              >
                <MessagesSquareIcon />
                {open.length > 0 && open.length}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {threads.map((t) => (
                  <DropdownMenuItem
                    key={t.id}
                    onClick={() => navigate(`/chats/${t.id}`)}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{t.title}</span>
                      <span className="truncate text-[11.5px] text-faint">
                        {t.closed_at
                          ? "Closed"
                          : t.members.map((m) => name(m.actor_id)).join(", ")}
                      </span>
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="About this chat"
            aria-pressed={about}
            className="xl:aria-pressed:bg-accent"
            onClick={() => (wide ? setAbout(!about) : setAboutSheet(true))}
          >
            <PanelRightIcon />
          </Button>
          {!thread && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Chat actions"
                  />
                }
              >
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {conversation.kind === "group" && (
                  <DropdownMenuItem onClick={() => setAdding(true)}>
                    <UserPlusIcon />
                    Add an agent
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={busy}
                  onClick={() =>
                    void perform(() =>
                      chat.pause(conversation, !conversation.paused),
                    )
                  }
                >
                  {conversation.paused ? <PlayIcon /> : <PauseIcon />}
                  {conversation.paused
                    ? "Let the agents go on"
                    : "Pause the agents"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </TabActions>
      )}
      {!bare && !inTab && (
        <header className="flex h-12 shrink-0 items-center gap-2.5 px-3 md:px-4">
          <HeadStart />
          <Link
            to={parent ? `/chats/${parent.id}` : "/chats"}
            aria-label={parent ? `Back to ${parent.title}` : "All chats"}
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon-sm" }),
              !thread && "md:hidden",
            )}
          >
            <ChevronLeftIcon />
          </Link>
          <ChatMark
            conversation={conversation}
            actors={actors}
            className="size-6 rounded-full text-[10.5px] max-sm:hidden"
          />
          <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
            <h2 className="shrink-0 truncate text-[14px] font-semibold">
              {conversation.title}
            </h2>
            <p
              data-working={working || undefined}
              className="min-w-0 truncate text-[12.5px] text-faint"
            >
              {thread &&
                `Thread in «${parents.map((c) => c.title).join(" › ") || "a chat"}»${conversation.closed_at ? " · closed" : ""} · `}
              {presenceLine(conversation, chat.sessions, name)}
            </p>
          </div>
          {meeting ? (
            <Link
              to={`/meetings?room=${meeting.id}`}
              className={buttonVariants({ size: "sm" })}
            >
              <PhoneIcon />
              Join
            </Link>
          ) : (
            !thread &&
            conversation.kind !== "meeting" && (
              <Link
                to={`/meetings?chat=${conversation.id}`}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "max-sm:hidden",
                )}
              >
                <PhoneIcon />
                Meet
              </Link>
            )
          )}
          {thread && !conversation.closed_at && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void perform(() => chat.close(conversation))}
            >
              Close thread
            </Button>
          )}
          {threads.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Threads, ${open.length} open`}
                    title="Threads"
                    className="h-7 gap-1 px-1.5 text-muted-foreground"
                  />
                }
              >
                <MessagesSquareIcon />
                {open.length > 0 && open.length}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {threads.map((t) => (
                  <DropdownMenuItem
                    key={t.id}
                    onClick={() => navigate(`/chats/${t.id}`)}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{t.title}</span>
                      <span className="truncate text-[11.5px] text-faint">
                        {t.closed_at
                          ? "Closed"
                          : t.members.map((m) => name(m.actor_id)).join(", ")}
                      </span>
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="About this chat"
            aria-pressed={about}
            className="xl:aria-pressed:bg-accent"
            onClick={() => (wide ? setAbout(!about) : setAboutSheet(true))}
          >
            <PanelRightIcon />
          </Button>
          {!thread && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Chat actions"
                  />
                }
              >
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {conversation.kind === "group" && (
                  <DropdownMenuItem onClick={() => setAdding(true)}>
                    <UserPlusIcon />
                    Add an agent
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={busy}
                  onClick={() =>
                    void perform(() =>
                      chat.pause(conversation, !conversation.paused),
                    )
                  }
                >
                  {conversation.paused ? <PlayIcon /> : <PauseIcon />}
                  {conversation.paused
                    ? "Let the agents go on"
                    : "Pause the agents"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <HeadEnd />
        </header>
      )}
      {adding && (
        <div className="border-b px-3 py-3 md:px-5">
          <AddAgent
            chat={chat}
            conversation={conversation}
            actors={actors}
            busy={busy}
            perform={perform}
            hire={hire}
            done={() => setAdding(false)}
          />
        </div>
      )}
      {conversation.paused && (
        <p className="border-b bg-attention/10 px-3 py-2 text-sm text-attention md:px-5">
          {thread
            ? `Paused with «${parents[0]?.title ?? "its chat"}»`
            : "Paused"}
        </p>
      )}
      <div
        ref={reading.scroller}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto px-3 py-4 [overflow-anchor:none]",
          !bare && "md:px-6",
        )}
        onScroll={reading.onScroll}
      >
        <LoadingEarlier
          loading={reading.loadingEarlier}
          label="Loading earlier messages"
        />
        <div ref={reading.top} />
        <ol
          ref={reading.list}
          className="mx-auto flex max-w-3xl flex-col gap-1"
        >
          {messages.map((m, i) => {
            const previous = messages[i - 1];
            const day = dayLabel(m.created_at);
            const newDay = !previous || dayLabel(previous.created_at) !== day;
            return (
              <Fragment key={m.seq}>
                {newDay && <DayLabel>{day}</DayLabel>}
                <MessageRow
                  actions={
                    messageActions.length > 0 && (
                      <MessageActions
                        pieces={messageActions}
                        context={{
                          conversation_id: conversation.id,
                          message_id: m.id,
                        }}
                      />
                    )
                  }
                  message={m}
                  arrived={arrivals.has(m.id)}
                  shared={shared}
                  files={storage.available}
                  mine={m.author_id === ownerId}
                  continued={
                    !newDay &&
                    previous.author_id === m.author_id &&
                    m.created_at - previous.created_at < TURN
                  }
                  author={actor(m.author_id)}
                  name={name}
                  listen={
                    actor(m.author_id)?.kind === "agent"
                      ? listen?.(m.id, m.text, m.author_id)
                      : undefined
                  }
                >
                  {threadOn(m.id) && (
                    <ThreadLink thread={threadOn(m.id)!} name={name} />
                  )}
                </MessageRow>
                {m.deliveries.flatMap((d) =>
                  (finished.get(d.id) ?? []).map(
                    ({ actorId, sessionId, turn }) => {
                      const key = `${actorId}:${turn.delivery}`;
                      return (
                        <WorkLine
                          key={key}
                          name={name(actorId)}
                          chatTitle={chatTitle}
                          turn={turn}
                          record={{ sessionId }}
                          open={opened.has(key)}
                          toggle={() => toggle(key)}
                        />
                      );
                    },
                  ),
                )}
              </Fragment>
            );
          })}
          {unsent.map((m) => (
            <li
              key={m.id}
              data-mine
              data-unsent
              className="mt-1 max-w-[min(40rem,85%)] self-end rounded-md rounded-br-xs border border-dashed border-human/40 px-3.5 py-2"
            >
              {/* As typed: it is formatted once ZeroLux has it. Rendering it now could load
                    the renderer while ZeroLux is unreachable, and a failed load stays failed. */}
              <p className="text-sm break-words whitespace-pre-wrap">
                {m.text}
              </p>
              <span className="flex items-center justify-end gap-1 font-mono text-[11px] text-faint">
                Not sent yet
                <ClockIcon aria-hidden className="size-3" />
              </span>
            </li>
          ))}
          {asks.map((a) => (
            <li key={a.id} className="mt-3">
              <ApprovalCard
                approval={a}
                chat={chat}
                actors={actors}
                busy={busy}
                perform={perform}
              />
            </li>
          ))}
          {turnsHere.length > 0 && (
            <li
              data-activity
              // Holds its hidden status: positioned against the page, it would make the
              // whole page as tall as the chat, and the window would scroll with it.
              className="relative mt-2 flex flex-col gap-1.5"
            >
              <span role="status" className="sr-only">
                {workingLabel(busyHere.map(name))}
              </span>
              {turnsHere.map((s) => {
                const turn = liveTurn(s.id);
                const key = `${s.actor_id}:${turn?.delivery}`;
                return (
                  <LiveWork
                    key={s.id}
                    name={name(s.actor_id)}
                    chatTitle={chatTitle}
                    turn={turn}
                    record={{ sessionId: s.id }}
                    open={opened.has(key)}
                    toggle={() => toggle(key)}
                    busy={busy}
                    interrupt={
                      sessionAccess(s, me?.id).write
                        ? () =>
                            void perform(async () => {
                              await chat.interrupt(s.id);
                            })
                        : undefined
                    }
                  />
                );
              })}
            </li>
          )}
          {workError && (
            <li className="mt-2 font-mono text-[11px] text-faint">
              Agents' work: {workError}
            </li>
          )}
          {messages.length === 0 && conversation.last_seq === 0 && (
            <DayLabel>No messages yet</DayLabel>
          )}
        </ol>
        <ToLatest
          shown={reading.away}
          label="Back to the latest messages"
          onClick={reading.toLatest}
        />
      </div>
      {thread ? (
        conversation.closed_at && (
          <p className="border-t px-3 py-3 text-xs text-muted-foreground md:px-5">
            This thread is closed.
          </p>
        )
      ) : (
        <ChatComposer
          key={conversation.id}
          chat={chat}
          conversation={conversation}
          agents={agents}
          busy={busy}
          perform={perform}
          storage={storage}
          transcription={voice.available}
          sent={reading.follow}
        />
      )}
    </section>
  );
  if (bare) return body;
  return (
    <>
      <SidePanel
        id="chat-about"
        wide={wide}
        panel={wide && about && aboutPanel}
        size={288}
        min={240}
        max={480}
        className="flex min-h-0 flex-1"
      >
        {body}
      </SidePanel>
      <Sheet open={aboutSheet} onOpenChange={setAboutSheet}>
        <SheetContent side="right" className="w-80 gap-0 p-0">
          <SheetTitle className="sr-only">About this chat</SheetTitle>
          {aboutPanel}
        </SheetContent>
      </Sheet>
    </>
  );
}

/** A message's words, and a card for each file it shares on a line of its own. */
function MessageBody({
  text,
  shared,
  files,
}: {
  text: string;
  shared: Map<string, StoredFile>;
  files: boolean;
}) {
  const linked = linkedFiles(text);
  return (
    <>
      {linked.text && <MessageText text={linked.text} />}
      {linked.files.length > 0 && (
        <div className="mt-1.5 flex flex-col gap-1.5">
          {linked.files.map((link, i) => (
            <FileCard
              key={`${link.id}:${i}`}
              link={link}
              file={shared.get(link.id)}
              available={files}
            />
          ))}
        </div>
      )}
    </>
  );
}

/** One message: yours on the right; anyone else's with their mark and name, once per turn. */
function MessageRow({
  message: m,
  shared,
  files,
  mine,
  continued,
  author,
  name,
  listen,
  actions,
  arrived,
  children,
}: {
  message: Message;
  /** The files its chat shares, for its links' cards. */
  shared: Map<string, StoredFile>;
  /** Storage is there to download them. */
  files: boolean;
  mine: boolean;
  continued: boolean;
  author?: Actor;
  name: (actorId: string) => string;
  /** It is read aloud, in its author's voice where it has one. */
  listen?: { reading: boolean; error?: unknown; toggle: () => void };
  /** What extensions do with it, in its menu. */
  actions?: React.ReactNode;
  /** It came while the chat was open: it slides in. */
  arrived?: boolean;
  children?: React.ReactNode;
}) {
  const agent = author?.kind !== "human";
  const body = <MessageBody text={m.text} shared={shared} files={files} />;
  if (mine)
    return (
      <li
        data-mine
        className={cn(
          "group/message relative max-w-[min(40rem,85%)] self-end rounded-2xl rounded-br-md bg-accent px-4 py-2.5 [--reading:15px]",
          !continued && "mt-3",
        )}
      >
        {body}
        <div className="absolute top-full right-1 z-10 flex items-center gap-2 bg-background px-1 opacity-0 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100 pointer-coarse:static pointer-coarse:bg-transparent pointer-coarse:opacity-100">
          {actions}
          <Stamp message={m} name={name} className="justify-end" />
        </div>
        {children}
      </li>
    );
  return (
    <li
      className={cn(
        "group/message relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3",
        !continued && "mt-3",
        arrived && ARRIVE,
      )}
    >
      {continued ? (
        <span />
      ) : (
        <ActorMark
          kind={agent ? "agent" : "human"}
          name={author?.name ?? "?"}
          className="size-8"
        />
      )}
      <div className="min-w-0">
        {!continued && (
          <div className="flex items-baseline gap-2">
            <strong className={cn("text-[14px] font-semibold")}>
              {name(m.author_id)}
            </strong>
            <span className="opacity-0 transition-opacity group-hover/message:opacity-100 pointer-coarse:opacity-100">
              <Stamp message={m} name={name} />
            </span>
          </div>
        )}
        {body}
        <div className="absolute -top-2 right-0 flex items-center gap-1 rounded-md bg-background px-1 opacity-0 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100 pointer-coarse:static pointer-coarse:opacity-100">
          {continued && <Stamp message={m} name={name} />}
          {listen && <Listen {...listen} />}
          {actions}
        </div>
        {children}
      </div>
    </li>
  );
}

/** When it was sent and its mark; hovering the mark tells who has it and who read it. */
function Stamp({
  message: m,
  name,
  className,
}: {
  message: Message;
  name: (actorId: string) => string;
  className?: string;
}) {
  const mark = receipt(m.deliveries);
  // As in chat apps: no tap opens it; the details ride on the mark.
  const detail =
    mark &&
    [
      receiptLabels[mark],
      ...m.deliveries.map(
        (d) =>
          `${name(d.actor_id)}: ${deliveryLabels[d.status]}${d.last_error ? ` (${d.last_error})` : ""}`,
      ),
    ].join("\n");
  return (
    <span
      className={cn(
        "flex items-center gap-1 font-mono text-[11px] text-faint",
        className,
      )}
    >
      <time dateTime={new Date(m.created_at).toISOString()}>
        {clockTime(m.created_at)}
      </time>
      {mark && <Marks mark={mark} detail={detail!} />}
    </span>
  );
}

/** Enter sends; Shift Enter adds a line; nothing goes while an input method composes a word. */
export const sendsOnEnter = (key: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
}) => key.key === "Enter" && !key.shiftKey && !key.isComposing;

/**
 * Where you write to a chat: Enter sends, Shift Enter adds a line. Files go through "+";
 * dictation through the kernel's voice.
 */
export function ChatComposer({
  chat,
  conversation,
  agents,
  busy,
  perform,
  storage,
  transcription,
  sent,
  kept,
}: {
  chat: Chat;
  conversation: Conversation;
  agents: Actor[];
  busy: boolean;
  perform: Perform;
  storage: Storage;
  /** The workspace turns speech into text. */
  transcription: boolean;
  sent: () => void;
  /** Where the files of the message being written are kept: this browser, by the chat. */
  kept?: KeptFiles;
}) {
  // The unsent text waits in its chat while you are elsewhere.
  const [text, setText] = useState(() => draftOf(conversation.id));
  // Same ID while the draft is unchanged, so retrying a failed send is idempotent.
  const draft = useRef(newId());
  const box = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  useEffect(() => {
    saveDraft(conversation.id, text);
  }, [conversation.id, text]);
  // What you type anywhere in the chat lands in its box.
  useTypeInto(box, conversation.id);
  // What the box holds, ahead of the render that shows it.
  const words = useRef(text);
  const write = (next: string) => {
    words.current = next;
    setText(next);
    draft.current = newId();
  };
  // Words put back from elsewhere, as a message refused on its way again, show here.
  useFollowedDraft(conversation.id, (kept) => {
    if (kept !== words.current) write(kept);
  });
  // Files wait in the card, an image as itself, and go when the message does. They are kept
  // with the words not sent yet: a reload, or another chat in between, finds them here.
  const [picked, setPicked] = useState<{ file: File; url?: string }[]>([]);
  const attach = (added: File[]) =>
    setPicked((all) => [
      ...all,
      ...added.map((file) => ({
        file,
        url: file.type.startsWith("image/")
          ? URL.createObjectURL(file)
          : undefined,
      })),
    ]);
  const [place] = useState(() => kept ?? draftFiles(conversation.id));
  const safe = useKeptFiles(place, picked, attach);
  const shown = useRef(picked);
  shown.current = picked;
  useEffect(
    () => () =>
      shown.current.forEach(({ url }) => url && URL.revokeObjectURL(url)),
    [],
  );
  const drop = (file: File) =>
    setPicked((all) =>
      all.filter((one) => {
        if (one.file !== file) return true;
        if (one.url) URL.revokeObjectURL(one.url);
        return false;
      }),
    );

  // Why Storage did not take this message's files, said by the box until it is sent again.
  const [refused, setRefused] = useState("");

  async function submit() {
    if (!text.trim() && !picked.length) return;
    sent();
    setRefused("");
    const going = picked;
    // The draft that went, once it has.
    let gone = "";
    await perform(async () => {
      // Files are kept by Storage, shared in this chat, and go as links in the message. Each
      // leaves the card as soon as Storage has it, its link kept with the words: one it does
      // not take is said once, by the box, and sent again it goes without those before it.
      const taken =
        !going.length ||
        (await storage
          .upload(
            going.map(({ file }) => file),
            { conversation_id: conversation.id },
            (stored, index) => {
              drop(going[index]!.file);
              write(withFiles(words.current, [stored]));
            },
          )
          .catch((error: unknown) => void setRefused(errorMessage(error))));
      if (!taken) return;
      const id = draft.current;
      await chat.send(conversation, { id, text: words.current.trim() });
      gone = id;
    });
    // Only the draft that was sent is cleared: what you typed meanwhile is a new draft.
    if (gone && draft.current === gone) write("");
  }

  return (
    <>
      <input
        ref={files}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const added = [...(event.target.files ?? [])];
          event.target.value = "";
          attach(added);
        }}
      />
      <Composer
        label="Message"
        placeholder={
          conversation.kind === "dm"
            ? `Write to ${agents[0]?.name ?? conversation.title}`
            : `Write to ${conversation.title}`
        }
        text={text}
        setText={write}
        extra={picked.length > 0}
        extraKept={safe}
        open
        busy={busy}
        box={box}
        textarea={{
          onKeyDown: (event) => {
            if (!sendsOnEnter(event.nativeEvent)) return;
            event.preventDefault();
            void submit();
          },
        }}
        chips={
          picked.length > 0 &&
          picked.map(({ file, url }) => (
            <ComposerChip
              key={url ?? `${file.name}:${file.size}:${file.lastModified}`}
              name={file.name}
              remove={() => drop(file)}
            >
              {url ? (
                <img
                  src={url}
                  alt={file.name}
                  className="size-14 rounded-md border object-cover"
                />
              ) : (
                <span className="flex h-14 max-w-48 items-center gap-2 rounded-md border px-3 text-xs">
                  <PaperclipIcon className="size-3.5 shrink-0 text-faint" />
                  <span className="truncate">{file.name}</span>
                </span>
              )}
            </ComposerChip>
          ))
        }
        add={
          storage.available
            ? [
                {
                  label: "Files",
                  icon: <PaperclipIcon />,
                  take: () => files.current?.click(),
                },
              ]
            : undefined
        }
        error={refused}
        send={() => void submit()}
        voice={{ transcription, hold: heldRecordings(conversation.id) }}
      />
    </>
  );
}

/** A thread under a chat: its subject, who coordinates in it, and whether it is closed. */
function ThreadLink({
  thread,
  name,
}: {
  thread: Conversation;
  name: (actorId: string) => string;
}) {
  return (
    <Link
      to={`/chats/${thread.id}`}
      data-closed={thread.closed_at ? true : undefined}
      className="mt-1.5 inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border bg-background/60 px-2.5 py-1 text-xs transition-colors hover:bg-accent data-closed:text-muted-foreground"
    >
      <MessagesSquareIcon
        aria-hidden
        className="size-3.5 shrink-0 text-agent-foreground"
      />
      <span className="truncate font-medium">{thread.title}</span>
      <span className="shrink-0 text-muted-foreground">
        · {thread.members.map((m) => name(m.actor_id)).join(", ")}
        {thread.closed_at ? " · closed" : ""}
      </span>
    </Link>
  );
}

function DayLabel({ children }: { children: React.ReactNode }) {
  return (
    <li data-day className="my-4 text-center text-[12.5px] text-faint">
      {children}
    </li>
  );
}

/** One mark per message: ✓ saved, ✓✓ everyone has it, ✓✓ lit when everyone read it. */
function Marks({ mark, detail }: { mark: Receipt; detail: string }) {
  return (
    <span
      data-receipt={mark}
      title={detail}
      className="relative inline-flex text-faint data-[receipt=read]:text-agent-foreground"
    >
      <CheckIcon aria-hidden className="size-3.5" />
      {mark !== "sent" && <CheckIcon aria-hidden className="-ml-2 size-3.5" />}
      <span className="sr-only">{detail}</span>
    </span>
  );
}

/** Adds a hired agent to a group; it reads the history, and later messages reach it. */
export function AddAgent({
  chat,
  conversation,
  actors,
  busy,
  perform,
  hire,
  done,
}: {
  chat: Chat;
  conversation: Conversation;
  actors: Actor[];
  busy: boolean;
  perform: Perform;
  hire: () => void;
  done: () => void;
}) {
  const memberIds = conversation.members.map((m) => m.actor_id);
  const candidates = agentsForChat(actors, chat.sessions).filter(
    (a) => !memberIds.includes(a.id),
  );
  if (candidates.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        Every hired agent is already in this chat.{" "}
        <Button variant="link" className="h-auto p-0" onClick={hire}>
          Hire another agent
        </Button>
      </p>
    );
  return (
    <ul className="flex flex-col divide-y">
      {candidates.map((agent) => (
        <li
          key={agent.id}
          className="flex flex-wrap items-center gap-3 py-2 first:pt-0 last:pb-0"
        >
          <strong className="min-w-0 flex-1 text-sm font-medium">
            {agent.name}
          </strong>
          <Button
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                await chat.addMember(conversation, agent.id);
                done();
              })
            }
          >
            Add
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function NewConversation({
  chat,
  actors,
  ownerId,
  busy,
  perform,
  open,
  hire,
}: {
  chat: Chat;
  actors: Actor[];
  ownerId: string;
  busy: boolean;
  perform: Perform;
  open: (conversation: Conversation) => void;
  hire: () => void;
}) {
  const [kind, setKind] = useState<Conversation["kind"]>("dm");
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useKeptText("new-chat:title", "Team");
  const agents = agentsForChat(actors, chat.sessions);
  const members = kind === "dm" ? picked.slice(0, 1) : picked;
  const ready =
    members.length > 0 && (kind === "dm" || title.trim().length > 0);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!ready) return;
    const existing =
      kind === "dm" && directChat(chat.conversations, ownerId, members[0]!);
    if (existing) return open(existing);
    await perform(async () => {
      const created = await chat.create(
        kind,
        kind === "dm"
          ? (actors.find((a) => a.id === members[0])?.name ?? "Chat")
          : title.trim(),
        // Each enters with the session it works in: the kernel knows which.
        members.map((actor_id) => ({ actor_id })),
      );
      setTitle("Team");
      open(created);
    });
  }

  if (agents.length === 0)
    return (
      <Card className="mx-auto w-full max-w-xl border-0 bg-transparent py-0 shadow-none ring-0">
        <CardContent>
          <Button onClick={hire}>Hire an agent</Button>
        </CardContent>
      </Card>
    );
  return (
    <Card className="mx-auto w-full max-w-xl border-0 bg-transparent py-0 shadow-none ring-0">
      <CardContent>
        <form className="flex flex-col gap-5" onSubmit={(e) => void submit(e)}>
          <div
            role="radiogroup"
            aria-label="Chat type"
            className="inline-flex w-fit gap-0.5 rounded-sm border bg-background p-0.5"
          >
            {(["dm", "group"] as const).map((k) => (
              <label
                key={k}
                className="relative cursor-pointer rounded-[3px] px-3 py-1 text-[12.5px] font-medium text-muted-foreground has-checked:bg-secondary has-checked:text-foreground has-checked:shadow-[0_0_0_1px_var(--color-input)] has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <input
                  type="radio"
                  name="kind"
                  className="sr-only"
                  checked={kind === k}
                  onChange={() => setKind(k)}
                />
                {k === "dm" ? "One agent" : "Group"}
              </label>
            ))}
          </div>
          {kind === "group" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="group-name">Group name</Label>
              <Input
                id="group-name"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Team"
                required
              />
            </div>
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">
              {kind === "dm" ? "Agent" : "Agents"}
            </legend>
            {agents.map((agent) => {
              const checked = members.includes(agent.id);
              return (
                <div
                  key={agent.id}
                  className="flex flex-col gap-2 rounded-sm border p-3 has-checked:border-human/50 has-checked:bg-human/5"
                >
                  <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                    <input
                      type={kind === "dm" ? "radio" : "checkbox"}
                      name="agent"
                      className="size-4 accent-primary"
                      checked={checked}
                      onChange={(e) =>
                        setPicked(
                          kind === "dm"
                            ? [agent.id]
                            : e.target.checked
                              ? [...picked, agent.id]
                              : picked.filter((id) => id !== agent.id),
                        )
                      }
                    />
                    <ActorMark
                      kind="agent"
                      name={agent.name}
                      className="size-6 text-[10px]"
                    />
                    <span className="font-mono">{agent.name}</span>
                  </label>
                </div>
              );
            })}
          </fieldset>
          <Button
            type="submit"
            size="lg"
            className="self-start"
            disabled={busy || !ready}
          >
            Start chat
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** Beside the chat list before one is open: the two steps to a first chat, or a pick. */
export function ChatHome({
  chat,
  hire,
  newChat,
}: {
  chat: Chat;
  hire: () => void;
  newChat: () => void;
}) {
  const hired = hiredAgents(chat.sessions);
  const chats = chat.conversations.filter((c) => !isThread(c));
  return (
    <section className="flex max-w-2xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Eyebrow>Chats</Eyebrow>
        <h1 className="text-4xl font-light tracking-tight">
          {chats.length ? "No chat selected" : "No chats yet"}
        </h1>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2">
        <Step
          done={hired > 0}
          title="Hire your agents"
          text={
            hired ? `${hired} agent${hired === 1 ? "" : "s"} hired.` : undefined
          }
        >
          <Button variant={hired ? "outline" : "default"} onClick={hire}>
            {hired ? "Hire another agent" : "Hire an agent"}
          </Button>
        </Step>
        <Step done={chats.length > 0} title="Start a chat">
          <Button
            variant={hired && !chats.length ? "default" : "outline"}
            disabled={!hired}
            onClick={newChat}
          >
            New chat
          </Button>
        </Step>
      </ol>
    </section>
  );
}

function Step({
  done,
  title,
  text,
  children,
}: {
  done: boolean;
  title: string;
  text?: string;
  children: React.ReactNode;
}) {
  return (
    <li
      data-done={done || undefined}
      className="flex flex-col items-start gap-2 rounded-md border bg-card p-4 data-done:border-success/40"
    >
      <strong className="flex items-center gap-2 text-sm font-semibold">
        {done && (
          <CheckIcon aria-label="Done" className="size-4 text-success" />
        )}
        {title}
      </strong>
      {text && <p className="text-sm text-muted-foreground">{text}</p>}
      {children}
    </li>
  );
}
