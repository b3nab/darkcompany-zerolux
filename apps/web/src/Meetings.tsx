import { useEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode, RefObject, SubmitEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { cn } from "cn";
import {
  CaptionsIcon,
  ChevronLeftIcon,
  ChevronUpIcon,
  CircleStopIcon,
  HandIcon,
  MessagesSquareIcon,
  MicIcon,
  MicOffIcon,
  PhoneIcon,
  PhoneOffIcon,
  ScreenShareIcon,
  PlusIcon,
  UserPlusIcon,
  VideoIcon,
  VideoOffIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  ago,
  errorMessage,
  listChats,
  liveMeeting,
  liveSessions,
  mayEnd,
  useMeetings,
  chatPreview,
  requestLine,
  sessionState,
  useRoom,
} from "@zerolux/chat";
import type {
  Chat,
  Conversation,
  Host,
  Meeting,
  Meetings as MeetingList,
  Perform,
  Storage,
} from "@zerolux/chat";
import { activeActors } from "./api";
import type { Actor, Workspace } from "./api";
import { callKeys, keyLabel, pressedHere } from "./app-menu";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Coming } from "@/components/coming";
import { HeadEnd, HeadStart, PageHead } from "./panes";
import { useInTab, useOver } from "./strip";
import { Guard } from "./guard";
import { Media, Stage, Subtitles } from "./Stage";
import { ActorMark } from "@/components/presence";
import { SidePanel } from "@/components/side-panel";
import { ChatView } from "./ChatView";
import { CannotAnswer, Why } from "./SignIn";
import { LG, useMedia } from "./media";

/**
 * Meetings on LiveKit: start one or join a live one, then the room itself with its own
 * conversation beside it. A meeting that ends leaves its conversation open.
 */
export function Meetings({
  workspace,
  chat,
  owner,
  owns,
  capabilities,
  busy,
  perform,
  hire,
  storage,
  hosts,
}: {
  workspace: Workspace;
  chat: Chat;
  owner: Actor;
  /** The person owns the workspace: they end any meeting. */
  owns: boolean;
  capabilities: string[];
  busy: boolean;
  perform: Perform;
  hire: () => void;
  storage: Storage;
  hosts?: Host[];
}) {
  const ready = capabilities.includes("meetings-v1");
  const meetings = useMeetings(ready);
  // The address names the room this client is in; leaving clears it.
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const roomId = (ready && params.get("room")) || undefined;
  const actor = (id: string) => workspace.actors.find((a) => a.id === id);
  // Out of a room, nothing of it stays: its tab, if it has one, goes to another page.
  const ends = useOver();
  const out = (path: string) =>
    ends ? ends(path) : navigate(path, { replace: true });
  const enter = (id?: string) => setParams(id ? { room: id } : {});
  /** What an agent of a meeting's conversation is up to, by the session it answers with. */
  const doing = (chatId: string | undefined, id: string) => {
    const session = chat.sessions.find(
      (s) =>
        s.id ===
        chat.conversations
          .find((c) => c.id === chatId)
          ?.members.find((m) => m.actor_id === id)?.session_id,
    );
    if (!session) return;
    const state = sessionState(session, chat.approvals);
    const asks = chat.approvals.find(
      (a) => a.session_id === session.id && a.status === "pending",
    );
    return {
      working: state === "working",
      silent:
        state === "failed"
          ? {
              word: "can't answer",
              why: (
                <CannotAnswer
                  session={session}
                  hostId={
                    session.owner_id === owner.id
                      ? (session.host_id ??
                        hosts?.find((host) => host.here)?.id)
                      : undefined
                  }
                />
              ),
            }
          : state === "asks" && asks
            ? {
                word: "waits for you",
                // Its request opens in a tab of its own: the call goes on.
                why: (
                  <>
                    <Why>{requestLine(asks)}</Why>
                    <Link
                      to={`/console/${session.id}`}
                      className={buttonVariants({ size: "sm" })}
                    >
                      Answer
                    </Link>
                  </>
                ),
              }
            : undefined,
    };
  };
  const from = chat.conversations.find((c) => c.id === params.get("chat"));
  if (!roomId)
    return from && ready ? (
      // Instead of the page that asked: going back is not calling again.
      <Calling
        from={from}
        meetings={meetings}
        enter={(id) => setParams({ room: id }, { replace: true })}
      />
    ) : (
      <>
        <PageHead title="Meetings">
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            aria-pressed={params.has("new")}
            onClick={() => setParams(params.has("new") ? {} : { new: "" })}
          >
            <PlusIcon />
            New meeting
          </Button>
        </PageHead>
        <Lobby
          conversations={chat.conversations}
          ready={ready}
          meetings={meetings}
          owner={owner}
          actor={actor}
          making={params.has("new")}
          make={(making) => setParams(making ? { new: "" } : {})}
          enter={enter}
          line={(c) =>
            chatPreview(
              c,
              chat.conversations,
              chat.sessions,
              (id) => actor(id)?.name ?? "someone",
              owner.id,
            ).text
          }
        />
      </>
    );
  return (
    <Room
      key={roomId}
      meetingId={roomId}
      meeting={meetings.meetings.find((m) => m.id === roomId)}
      meetings={meetings}
      people={activeActors(workspace.actors).filter(
        (a) => a.kind === "human" && a.id !== owner.id,
      )}
      agents={activeActors(workspace.actors).filter(
        (a) => a.kind === "agent" && liveSessions(chat.sessions, a.id).length,
      )}
      actor={actor}
      doing={doing}
      ends={(meeting) => mayEnd(meeting, owner.id, owns)}
      conversation={(id) => {
        const conversation = chat.conversations.find((c) => c.id === id);
        return (
          conversation && (
            <ChatView
              bare
              chat={chat}
              conversation={conversation}
              actors={workspace.actors}
              ownerId={owner.id}
              busy={busy}
              perform={perform}
              hire={hire}
              storage={storage}
            />
          )
        );
      }}
      leave={() => out("/meetings")}
      // Ended, the room closes and its conversation stays open; one never seen live, the
      // lobby.
      ended={(chatId) => out(chatId ? `/chats/${chatId}` : "/meetings")}
    />
  );
}

/** Rings as one comes to it from a chat: nothing else is asked. */
function Calling({
  from,
  meetings,
  enter,
}: {
  from: Conversation;
  meetings: MeetingList;
  enter: (id: string) => void;
}) {
  const [error, setError] = useState("");
  const called = useRef(false);
  useEffect(() => {
    if (called.current) return;
    called.current = true;
    meetings.call(from.id).then(
      (meeting) => enter(meeting.id),
      (e: unknown) => setError(errorMessage(e)),
    );
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <p
      role={error ? "alert" : "status"}
      className={cn(
        "pt-[24vh] text-center text-[15px]",
        error ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {error || `Calling ${from.title}…`}
    </p>
  );
}

/**
 * The meetings one has, each a place to go back to: its conversation and its agents stay, and a
 * call goes on in it whenever one wants. A new one stands apart.
 */
function Lobby({
  conversations,
  ready,
  meetings,
  owner,
  actor,
  making,
  make,
  enter,
  line,
}: {
  conversations: Conversation[];
  ready: boolean;
  meetings: MeetingList;
  owner: Actor;
  actor: (id: string) => Actor | undefined;
  /** A new one is being named. */
  making: boolean;
  make: (making: boolean) => void;
  enter: (id: string) => void;
  /** The last words said in one. */
  line: (conversation: Conversation) => string;
}) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const all =
    ready && !meetings.loaded
      ? []
      : listChats(conversations, "groups").filter((c) => c.kind === "meeting");
  const live = (c: Conversation) => liveMeeting(meetings.meetings, c.id);
  const now = all.filter(live);
  const before = all.filter((c) => !live(c));
  async function open(key: string, work: () => Promise<Meeting>) {
    setBusy(key);
    setError("");
    try {
      enter((await work()).id);
    } catch (e) {
      setError(errorMessage(e));
    }
    // The list may stay where it is while one is in the room, and come back after.
    setBusy(undefined);
  }
  const row = (c: Conversation, at: number) => {
    const meeting = live(c);
    const others = c.members
      .map((m) => m.actor_id)
      .filter((id) => id !== owner.id);
    return (
      <li
        key={c.id}
        data-meeting={c.id}
        className="group/row relative flex min-h-17 items-center gap-3.5 rounded-xl px-3 transition-colors hover:bg-accent/60"
      >
        <Faces ids={others.length ? others : [owner.id]} actor={actor} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Link
            to={meeting ? `/meetings?room=${meeting.id}` : `/chats/${c.id}`}
            className="truncate text-[15px] font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
          >
            {c.title}
          </Link>
          <span className="truncate text-[13px] text-muted-foreground">
            {meeting
              ? `${meeting.participants.map((id) => (id === owner.id ? "you" : (actor(id)?.name ?? "someone"))).join(", ") || "Nobody"} in the room`
              : line(c) ||
                others.map((id) => actor(id)?.name ?? "someone").join(", ") ||
                "Just you"}
          </span>
        </span>
        <span className="shrink-0 text-[13px] text-faint tabular-nums">
          {meeting
            ? duration(Date.now() - meeting.started_at)
            : c.last_message && ago(c.last_message.created_at)}
        </span>
        <Button
          size="sm"
          // The one to go back to first is the one that stands out.
          variant={meeting || (!now.length && at === 0) ? "default" : "outline"}
          disabled={!ready || !!busy}
          className="relative h-8 w-28"
          onClick={() =>
            meeting
              ? enter(meeting.id)
              : void open(c.id, () => meetings.call(c.id))
          }
        >
          <PhoneIcon />
          {busy === c.id ? "Calling…" : meeting ? "Join" : "Call again"}
        </Button>
      </li>
    );
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2 pb-16 md:px-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        {(making || (meetings.loaded && !all.length)) && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const title = String(
                new FormData(event.currentTarget).get("title"),
              ).trim();
              void open("new", () =>
                meetings.start(title || `${owner.name}'s meeting`),
              );
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") make(false);
            }}
            className="flex gap-2 pt-1"
          >
            <Input
              name="title"
              aria-label="What it is about"
              placeholder="What it is about"
              autoFocus
              disabled={!ready}
              className="h-10 min-w-0 flex-1 text-[15px]"
            />
            <Button type="submit" disabled={!ready || !!busy} className="h-10">
              <PhoneIcon />
              Start
            </Button>
          </form>
        )}
        {(error || meetings.error) && (
          <p role="alert" className="text-[14px] text-destructive">
            {error || meetings.error}
          </p>
        )}
        {ready && !meetings.loaded && !meetings.error && <Coming />}
        {now.length > 0 && (
          <section aria-label="Live now">
            <h2 className="pb-1.5 text-[13px] text-agent-foreground">
              Live now
            </h2>
            <ul className="-mx-3 flex flex-col gap-0.5">{now.map(row)}</ul>
          </section>
        )}
        {before.length > 0 && (
          <section aria-label="Yours">
            {now.length > 0 && (
              <h2 className="pb-1.5 text-[13px] text-faint">Before</h2>
            )}
            <ul className="-mx-3 flex flex-col gap-0.5">{before.map(row)}</ul>
          </section>
        )}
        {!ready && (
          <p className="text-[14px] text-muted-foreground">
            Meetings unavailable
          </p>
        )}
      </div>
    </div>
  );
}

function Room({
  meetingId,
  meeting,
  meetings,
  people,
  agents,
  actor,
  doing,
  ends,
  conversation,
  leave,
  ended,
}: {
  meetingId: string;
  meeting?: Meeting;
  meetings: MeetingList;
  /** Who can be brought in. */
  people: Actor[];
  agents: Actor[];
  actor: (id: string) => Actor | undefined;
  doing: (
    chatId: string | undefined,
    id: string,
  ) => ReturnType<NonNullable<ComponentProps<typeof Stage>["doing"]>>;
  /** The person ends this meeting for everyone. */
  ends: (meeting: Meeting) => boolean;
  /** The meeting's own conversation, by its id. */
  conversation: (id: string) => ReactNode;
  leave: () => void;
  /** The meeting is over: its conversation, if it was ever seen, is what stays. */
  ended: (chatId?: string) => void;
}) {
  // The meeting as last listed: once it ends it is no longer listed, and its conversation stays.
  const seen = useRef(meeting);
  if (meeting) seen.current = meeting;
  const over = () => ended(seen.current?.chat_id);
  const inTab = useInTab();
  const room = useRoom(meetingId, meetings.join, over);
  // Listed, and missing now: it ended.
  const gone = meetings.loaded && !meeting;
  useEffect(() => {
    if (gone) over();
    // `over` only navigates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);
  const wide = useMedia(LG);
  // The conversation opens beside the room where there is room for both; else the room first.
  const [talk, setTalk] = useState(wide);
  const [captions, setCaptions] = useState(true);
  const [ending, setEnding] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const stage = useRef<HTMLElement>(null);
  useCallKeys(room, stage);
  const inRoom = new Set(room.seats.map((s) => s.actorId));
  // Brought in and not in the room yet: shown apart from those who are.
  const invited = (meeting?.invited ?? []).filter((id) => !inRoom.has(id));
  const away = (one: Actor) =>
    !inRoom.has(one.id) && !meeting?.invited.includes(one.id);
  const inviting = {
    people: people.filter(away),
    agents: agents.filter(away),
    disabled: !room.live,
    invite: (one: Actor) => void meetings.invite(meetingId, one.id),
  };
  const invitation = <Invite {...inviting} />;
  // The same button opens the conversation beside the room on a wide screen, and on a
  // narrow one goes between the room and the conversation.
  const talkToggle = (
    <Control
      icon={wide || !talk ? MessagesSquareIcon : ChevronLeftIcon}
      label="Chat"
      active={talk}
      onClick={() => setTalk(!talk)}
    />
  );
  const endable = !!meeting && ends(meeting);
  const end = () =>
    void meetings.end(meetingId).then(
      () => setEnding(""),
      (e: unknown) => setEnding(errorMessage(e)),
    );
  const chatId = (meeting ?? seen.current)?.chat_id;
  const talkPanel = talk && (
    <aside
      aria-label="Chat"
      className="flex min-h-0 flex-1 flex-col lg:border-l"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 px-4">
        {!wide && talkToggle}
        <MessagesSquareIcon className="size-4 text-faint" />
        <h2 className="flex-1 truncate text-[14px] font-medium">
          {meeting?.title ?? "Chat"}
        </h2>
      </header>
      {chatId && <Guard of={chatId}>{conversation(chatId)}</Guard>}
    </aside>
  );
  if (!wide && talk)
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        {talkPanel}
        <Sound room={room} />
      </div>
    );
  return (
    <SidePanel
      id="meeting"
      wide={wide}
      panel={talkPanel}
      size={360}
      min={280}
      max={560}
      className="grid min-h-0 flex-1 bg-background"
    >
      <section
        ref={stage}
        aria-label={meeting?.title ?? "Meeting"}
        className="flex min-h-0 min-w-0 flex-1 flex-col px-5 pt-4 pb-4.5"
      >
        {!inTab && (
          <header className="-mx-2 -mt-4 mb-2 flex h-12 shrink-0 items-center gap-2.5">
            <HeadStart />
            <strong className="min-w-0 truncate text-[14px] font-semibold">
              {meeting?.title ?? "Meeting"}
            </strong>
            <span className="text-[13px] text-agent-foreground tabular-nums">
              {meeting && duration(now - meeting.started_at)}
            </span>
            <span className="ml-auto flex items-center gap-1">
              {invitation}
              <HeadEnd />
            </span>
          </header>
        )}
        {(room.error || meetings.error || ending) && (
          <p
            role="alert"
            className="mb-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {room.error || ending || meetings.error}
          </p>
        )}
        {room.muted && (
          <Button
            variant="outline"
            className="mb-3 self-center"
            onClick={() => void room.startAudio()}
          >
            Turn on the sound
          </Button>
        )}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {!room.live && !room.error && (
            <p className="pt-[20vh] text-center text-[15px] text-muted-foreground">
              Joining…
            </p>
          )}
          {room.live && (
            <Guard small>
              <Stage
                seats={room.seats}
                invited={invited}
                actor={actor}
                doing={(id) => doing(seen.current?.chat_id, id)}
                // Nobody else here: the place beside is theirs to fill.
                beside={
                  room.seats.length + invited.length === 1 ? (
                    <div className="@container absolute inset-x-2 inset-y-4 flex overflow-y-auto px-3">
                      <div className="m-auto w-full max-w-60 @md:max-w-100">
                        <h2 className="flex items-center gap-2 px-1.5 pb-3 text-[15px] font-medium">
                          <UserPlusIcon
                            className="size-4.5"
                            strokeWidth={1.7}
                          />
                          Invite
                        </h2>
                        <Invitable {...inviting} />
                      </div>
                    </div>
                  ) : undefined
                }
              />
            </Guard>
          )}
          {room.live && captions && (
            <Subtitles lines={room.subtitles} actor={actor} />
          )}
        </div>
        {/* One row, as phone calls have it, each control in sight; smaller where it is narrow. */}
        <div className="@container mt-3">
          <div className="flex items-center justify-center gap-2.5 @max-xl:gap-1.5 @max-[30rem]:flex-wrap">
            {/* It has its own room beside the controls, and where that is not enough above them. */}
            {inTab && (
              <p className="flex min-w-fit flex-1 basis-0 items-baseline gap-2 pl-1 text-[13.5px] @4xl:min-w-0 @max-[30rem]:basis-full @max-[30rem]:justify-center @max-[30rem]:pb-1 @max-[30rem]:pl-0">
                <span className="truncate font-medium @max-4xl:hidden">
                  {meeting?.title}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {meeting && duration(now - meeting.started_at)}
                </span>
              </p>
            )}
            <Control
              icon={room.microphone ? MicIcon : MicOffIcon}
              label={room.microphone ? "Mute" : "Unmute"}
              keys={callKeys.microphone}
              danger={!room.microphone}
              disabled={!room.live}
              onClick={() => void room.setMicrophone(!room.microphone)}
            />
            <Control
              icon={room.camera ? VideoIcon : VideoOffIcon}
              label={room.camera ? "Turn the camera off" : "Turn the camera on"}
              keys={callKeys.camera}
              active={room.camera}
              disabled={!room.live}
              onClick={() => void room.setCamera(!room.camera)}
            />
            <Control
              icon={ScreenShareIcon}
              label={room.screen ? "Stop sharing" : "Share the screen"}
              active={room.screen}
              disabled={!room.live}
              onClick={() => void room.setScreen(!room.screen)}
            />
            <Control
              icon={HandIcon}
              label={room.hand ? "Lower your hand" : "Raise your hand"}
              active={room.hand}
              disabled={!room.live}
              onClick={() => void room.setHand(!room.hand)}
            />
            <Control
              icon={CaptionsIcon}
              label="Subtitles"
              active={captions}
              onClick={() => setCaptions(!captions)}
            />
            {inTab && <Invite {...inviting} round />}
            {talkToggle}
            <Leave leave={leave} end={endable ? end : undefined} />
            {inTab && <span className="flex-1 basis-0 @max-[30rem]:hidden" />}
          </div>
        </div>
        <Sound room={room} />
      </section>
    </SidePanel>
  );
}

/** What the others say, heard while the room is open, whatever is on screen. */
function Sound({ room }: { room: ReturnType<typeof useRoom> }) {
  return room.seats
    .filter((s) => s.audio)
    .map((s) => <Media key={s.identity} track={s.audio!} kind="audio" />);
}

/** One of the room's round buttons, its name shown on hover and focus. */
function Control({
  icon: Icon,
  label,
  keys,
  active,
  danger,
  className,
  ...rest
}: {
  icon: LucideIcon;
  label: string;
  /** Its shortcut. */
  keys?: string;
  active?: boolean;
  danger?: boolean;
  "data-leave"?: boolean;
} & Omit<ComponentProps<"button">, "children">) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={active}
            className={cn(
              "grid size-12 shrink-0 place-items-center rounded-full @max-xl:size-11 @max-sm:size-9.5 transition-[background-color,filter,scale] duration-150 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-96 disabled:pointer-events-none disabled:opacity-50",
              danger
                ? "bg-destructive text-destructive-foreground hover:brightness-110"
                : active
                  ? "bg-foreground/18 hover:bg-foreground/22"
                  : "bg-foreground/7 hover:bg-foreground/12",
              className,
            )}
            {...rest}
          />
        }
      >
        <Icon className="size-5" strokeWidth={1.7} />
      </TooltipTrigger>
      <TooltipContent sideOffset={8}>
        {label}
        {keys && <span className="opacity-60">{keyLabel(keys)}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

const within = (target: EventTarget | null, what: string) =>
  target instanceof Element && !!target.closest(what);
const writes = (target: EventTarget | null) =>
  within(target, "input, textarea, select, [contenteditable], .xterm");
const pressable = (target: EventTarget | null) =>
  within(target, "button, a, [role=menuitem], [role=tab], [role=option]");

/**
 * The keys of a call: the microphone and the camera from anywhere in the window, also with the
 * call in a tab behind; and, in front of it, Space held to talk while muted.
 */
function useCallKeys(
  room: ReturnType<typeof useRoom>,
  stage: RefObject<HTMLElement | null>,
) {
  const now = useRef(room);
  now.current = room;
  useEffect(() => {
    let talking = false;
    let byKeys = false;
    // One after the other: let go at once, it ends muted.
    let last: Promise<unknown> = Promise.resolve();
    const speak = (on: boolean) => {
      talking = on;
      last = last.then(() => now.current.setMicrophone(on));
    };
    const down = (event: KeyboardEvent) => {
      const room = now.current;
      if (event.key === "Tab" || event.key.startsWith("Arrow")) byKeys = true;
      if (event.defaultPrevented || event.isComposing || !room.live) return;
      const mute = pressedHere(callKeys.microphone, event);
      if (
        (mute || pressedHere(callKeys.camera, event)) &&
        // In a shell Ctrl+D and Ctrl+E are the shell's.
        !(event.ctrlKey && within(event.target, ".xterm"))
      ) {
        event.preventDefault();
        if (event.repeat) return;
        void (mute
          ? room.setMicrophone(!room.microphone)
          : room.setCamera(!room.camera));
        return;
      }
      if (
        event.code !== "Space" ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        stage.current?.closest("[inert]") ||
        writes(event.target) ||
        // Space presses what the keyboard reached; what the mouse left the focus on, it does not.
        (byKeys && pressable(event.target))
      )
        return;
      if (talking) return event.preventDefault();
      if (event.repeat || room.microphone) return;
      event.preventDefault();
      speak(true);
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== "Space" || !talking) return;
      event.preventDefault();
      speak(false);
    };
    const pointer = () => {
      byKeys = false;
    };
    const away = () => talking && speak(false);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", away);
    window.addEventListener("pointerdown", pointer, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", away);
      window.removeEventListener("pointerdown", pointer, true);
    };
  }, [stage]);
}

/** Leaves at once; who may also end the meeting for everyone does it from the arrow beside. */
function Leave({ leave, end }: { leave: () => void; end?: () => void }) {
  const part =
    "grid h-12 place-items-center bg-destructive text-destructive-foreground transition-[filter] duration-150 outline-none hover:brightness-110 focus-visible:ring-3 focus-visible:ring-destructive/40 @max-xl:h-11 @max-sm:h-9.5";
  if (!end)
    return (
      <Control
        icon={PhoneOffIcon}
        label="Leave"
        danger
        data-leave
        onClick={leave}
      />
    );
  return (
    <span className="flex shrink-0 gap-px">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label="Leave"
              data-leave
              onClick={leave}
              className={cn(part, "w-13 rounded-l-full pl-1 @max-xl:w-11")}
            />
          }
        >
          <PhoneOffIcon className="size-5" strokeWidth={1.7} />
        </TooltipTrigger>
        <TooltipContent sideOffset={8}>Leave</TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label="End the meeting"
              data-more
              className={cn(part, "w-8 rounded-r-full pr-1")}
            />
          }
        >
          <ChevronUpIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="end"
          sideOffset={10}
          className="w-auto"
        >
          <DropdownMenuItem variant="destructive" data-end onClick={end}>
            <CircleStopIcon />
            End for everyone
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

interface Inviting {
  people: Actor[];
  agents: Actor[];
  disabled: boolean;
  invite: (one: Actor) => void;
}

/** Brings people and agents in, from among the page's own actions. */
function Invite({
  disabled,
  round,
  ...rest
}: Inviting & {
  /** Among the call's own controls. */
  round?: boolean;
}) {
  // Open until one is chosen.
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        aria-label="Invite"
        title={round ? "Invite" : undefined}
        render={
          round ? (
            <button
              type="button"
              className="grid size-12 shrink-0 place-items-center rounded-full bg-foreground/7 transition-[background-color,scale] duration-150 outline-none hover:bg-foreground/12 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-96 disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-foreground/18 @max-xl:size-11 @max-sm:size-9.5"
            />
          ) : (
            <Button size="sm" variant="outline" />
          )
        }
      >
        {round ? (
          <UserPlusIcon className="size-5" strokeWidth={1.7} />
        ) : (
          <>
            <UserPlusIcon />
            Invite
          </>
        )}
      </PopoverTrigger>
      <PopoverContent
        side={round ? "top" : "bottom"}
        align={round ? "center" : "end"}
        className="max-h-96 w-64 overflow-y-auto"
      >
        <Invitable
          {...rest}
          invite={(one) => {
            setOpen(false);
            rest.invite(one);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Who can be brought in, people and agents. */
function Invitable({ people, agents, invite }: Omit<Inviting, "disabled">) {
  const group = (title: string, list: Actor[], none: string) => (
    <section className="flex flex-col">
      <h3 className="px-1.5 pb-1 text-[12.5px] text-faint">{title}</h3>
      {list.map((one) => (
        <button
          key={one.id}
          type="button"
          data-invite={one.id}
          onClick={() => invite(one)}
          className="flex h-9 shrink-0 items-center gap-2.5 rounded-sm px-1.5 text-left transition-colors outline-none hover:bg-accent focus-visible:bg-accent"
        >
          <ActorMark
            kind={one.kind}
            name={one.name}
            className="size-6 text-[11px]"
          />
          <span className="truncate text-[13.5px]">{one.name}</span>
        </button>
      ))}
      {list.length === 0 && (
        <p className="px-1.5 pb-1 text-[13px] text-muted-foreground">{none}</p>
      )}
    </section>
  );
  return (
    <div
      className={cn(
        "grid gap-3",
        // Side by side in the empty place of a room, where there is width for both.
        people.length > 0 && "@md:grid-cols-2 @md:gap-4",
      )}
    >
      {people.length > 0 && group("People", people, "")}
      {group("Agents", agents, "No other agent is connected.")}
    </div>
  );
}

/** Who is in a meeting, as overlapping marks. */
/** Who is in it, as many as its place has room for. */
function Faces({
  ids,
  actor,
}: {
  ids: string[];
  actor: (id: string) => Actor | undefined;
}) {
  const all = [...new Set(ids)];
  const shown = all.length > 3 ? all.slice(0, 2) : all;
  const ring = "size-7 text-[11.5px] ring-2 ring-background";
  return (
    <span className="flex w-17 shrink-0 -space-x-2">
      {shown.map((id) => {
        const a = actor(id);
        return (
          <ActorMark
            key={id}
            kind={a?.kind ?? "agent"}
            name={a?.name ?? "?"}
            className={ring}
          />
        );
      })}
      {all.length > shown.length && (
        <span
          className={cn(
            ring,
            "grid place-items-center rounded-full bg-muted text-muted-foreground",
          )}
        >
          +{all.length - shown.length}
        </span>
      )}
    </span>
  );
}

const duration = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(s / 3600);
  return `${hours ? `${hours}:` : ""}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
};
