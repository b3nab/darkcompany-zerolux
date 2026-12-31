import { useEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode, SubmitEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { cn } from "cn";
import {
  BotIcon,
  CaptionsIcon,
  ChevronLeftIcon,
  EllipsisIcon,
  HandIcon,
  MessagesSquareIcon,
  MicIcon,
  MicOffIcon,
  PhoneIcon,
  PhoneOffIcon,
  ScreenShareIcon,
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
  useRoom,
} from "@zerolux/chat";
import type {
  Chat,
  Conversation,
  Meeting,
  Meetings as MeetingList,
  Perform,
  Storage,
} from "@zerolux/chat";
import { activeActors } from "./api";
import type { Actor, Workspace } from "./api";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
import { Page } from "@/components/page";
import { Coming } from "@/components/coming";
import { HeadEnd, HeadStart } from "./panes";
import { TabActions, useInTab } from "./strip";
import { Media, Stage, Subtitles, useSize } from "./Stage";
import { ActorMark, Eyebrow } from "@/components/presence";
import { SidePanel } from "@/components/side-panel";
import { ChatView } from "./ChatView";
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
}) {
  const ready = capabilities.includes("meetings-v1");
  const meetings = useMeetings(ready);
  // The address names the room this client is in; leaving clears it.
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const roomId = (ready && params.get("room")) || undefined;
  const actor = (id: string) => workspace.actors.find((a) => a.id === id);
  const enter = (id?: string) => setParams(id ? { room: id } : {});
  if (!roomId)
    return (
      <Lobby
        // A chat's Meet opens the lobby for that chat: its meeting belongs to it.
        from={chat.conversations.find((c) => c.id === params.get("chat"))}
        conversations={chat.conversations}
        ready={ready}
        meetings={meetings}
        owner={owner}
        actor={actor}
        enter={enter}
      />
    );
  return (
    <Room
      key={roomId}
      meetingId={roomId}
      meeting={meetings.meetings.find((m) => m.id === roomId)}
      meetings={meetings}
      agents={activeActors(workspace.actors).filter(
        (a) => a.kind === "agent" && liveSessions(chat.sessions, a.id).length,
      )}
      actor={actor}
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
      leave={() => enter()}
      // Ended, the room closes and its conversation stays open; one never seen live, the
      // lobby.
      ended={(chatId) =>
        chatId ? navigate(`/chats/${chatId}`, { replace: true }) : enter()
      }
    />
  );
}

function Lobby({
  from,
  conversations,
  ready,
  meetings,
  owner,
  actor,
  enter,
}: {
  from?: Conversation;
  conversations: Conversation[];
  ready: boolean;
  meetings: MeetingList;
  owner: Actor;
  actor: (id: string) => Actor | undefined;
  enter: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const past =
    ready && !meetings.loaded
      ? []
      : listChats(conversations, "groups").filter(
          (c) => c.kind === "meeting" && !liveMeeting(meetings.meetings, c.id),
        );
  async function start(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get("title"));
    setBusy(true);
    try {
      const meeting = await meetings.start(
        title.trim() || from?.title || `${owner.name}'s meeting`,
        from?.id ?? null,
      );
      enter(meeting.id);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <Page className="max-w-180">
      {from && <Eyebrow>A meeting for {from.title}</Eyebrow>}
      <form onSubmit={(e) => void start(e)} className="flex flex-wrap gap-2">
        <Input
          key={from?.id}
          name="title"
          aria-label="Meeting title"
          defaultValue={from?.title}
          placeholder="Weekly sync"
          disabled={!ready}
          className="min-w-48 flex-1"
        />
        <Button type="submit" disabled={!ready || busy}>
          <PhoneIcon />
          Start a meeting
        </Button>
      </form>
      {(error || meetings.error) && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error || meetings.error}
        </p>
      )}
      {ready &&
      !meetings.loaded &&
      !meetings.error &&
      !meetings.meetings.length ? (
        <Coming />
      ) : (
        <section className="flex flex-col gap-2.5">
          <Eyebrow>Live now · {meetings.meetings.length}</Eyebrow>
          {meetings.meetings.map((meeting) => (
            <div
              key={meeting.id}
              className="flex items-center gap-3.5 rounded-xl px-3.5 py-3 ring-1 ring-border"
            >
              <Faces ids={meeting.participants} actor={actor} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <strong className="truncate text-[14px] font-medium">
                  {meeting.title}
                </strong>
                <span className="truncate text-[12.5px] text-muted-foreground">
                  {meeting.participants.length} in the room · started{" "}
                  {ago(meeting.started_at)}
                </span>
              </div>
              <Button size="sm" onClick={() => enter(meeting.id)}>
                <PhoneIcon />
                Join
              </Button>
            </div>
          ))}
          {meetings.meetings.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {ready ? "No live meetings" : "Meetings unavailable"}
            </p>
          )}
        </section>
      )}
      {past.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <Eyebrow>Past meetings</Eyebrow>
          {past.map(({ id, title, last_message }) => (
            <Link
              key={id}
              to={`/chats/${id}`}
              className="flex items-center gap-3.5 rounded-xl px-3.5 py-3 text-sm ring-1 ring-border transition-colors hover:bg-accent"
            >
              <MessagesSquareIcon className="size-4 shrink-0 text-faint" />
              <span className="min-w-0 flex-1 truncate font-medium">
                {title}
              </span>
              {last_message && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {ago(last_message.created_at)}
                </span>
              )}
            </Link>
          ))}
        </section>
      )}
    </Page>
  );
}

function Room({
  meetingId,
  meeting,
  meetings,
  agents,
  actor,
  ends,
  conversation,
  leave,
  ended,
}: {
  meetingId: string;
  meeting?: Meeting;
  meetings: MeetingList;
  agents: Actor[];
  actor: (id: string) => Actor | undefined;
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
  // The agents one can invite, open until one is chosen.
  const [inviting, setInviting] = useState(false);
  const row = useSize();
  // Narrower than every control in a row.
  const tight = row.width > 0 && row.width < 470;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const inRoom = new Set(room.seats.map((s) => s.actorId));
  // Brought in and not in the room yet: shown apart from those who are.
  const invited = (meeting?.invited ?? []).filter((id) => !inRoom.has(id));
  const invitable = agents.filter(
    (a) => !inRoom.has(a.id) && !meeting?.invited.includes(a.id),
  );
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
  const invite = (agent: Actor) => {
    setInviting(false);
    void meetings.invite(meetingId, agent.id);
  };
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
      {chatId && conversation(chatId)}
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
        aria-label={meeting?.title ?? "Meeting"}
        className="flex min-h-0 min-w-0 flex-1 flex-col px-5 pt-4 pb-4.5"
      >
        <TabActions>
          <span className="px-1 text-[13px] text-agent-foreground tabular-nums">
            {meeting && duration(now - meeting.started_at)}
          </span>
        </TabActions>
        {!inTab && (
          <header className="-mx-2 -mt-4 mb-2 flex h-12 shrink-0 items-center gap-2.5">
            <HeadStart />
            <strong className="min-w-0 truncate text-[14px] font-semibold">
              {meeting?.title ?? "Meeting"}
            </strong>
            <span className="text-[13px] text-agent-foreground tabular-nums">
              {meeting && duration(now - meeting.started_at)}
            </span>
            <span className="ml-auto flex">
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
            <Stage seats={room.seats} invited={invited} actor={actor} />
          )}
          {room.live && captions && (
            <Subtitles lines={room.subtitles} actor={actor} />
          )}
        </div>
        {/* One row, as phone calls have it. Where it does not fit, the screen and the invitation
            go behind "…" with the rest. */}
        <div ref={row.ref} className="mt-3">
          <div className="flex items-center justify-center gap-2.5">
            <Control
              icon={room.microphone ? MicIcon : MicOffIcon}
              label={room.microphone ? "Mute" : "Unmute"}
              danger={!room.microphone}
              disabled={!room.live}
              onClick={() => void room.setMicrophone(!room.microphone)}
            />
            <Control
              icon={room.camera ? VideoIcon : VideoOffIcon}
              label={room.camera ? "Turn the camera off" : "Turn the camera on"}
              active={room.camera}
              disabled={!room.live}
              onClick={() => void room.setCamera(!room.camera)}
            />
            {!tight && (
              <Control
                icon={ScreenShareIcon}
                label={room.screen ? "Stop sharing" : "Share the screen"}
                active={room.screen}
                disabled={!room.live}
                onClick={() => void room.setScreen(!room.screen)}
              />
            )}
            <Control
              icon={CaptionsIcon}
              label="Subtitles"
              active={captions}
              onClick={() => setCaptions(!captions)}
            />
            {talkToggle}
            {!tight && (
              <Popover open={inviting} onOpenChange={setInviting}>
                <PopoverTrigger
                  disabled={!room.live}
                  render={
                    <Control
                      icon={BotIcon}
                      label="Invite agent"
                      active={inviting}
                    />
                  }
                />
                <PopoverContent side="top" sideOffset={10}>
                  {invitable.map((agent) => (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => invite(agent)}
                      className="flex items-center gap-2.5 rounded-sm px-1 py-1.5 text-left transition-colors hover:bg-accent"
                    >
                      <ActorMark
                        kind="agent"
                        name={agent.name}
                        className="size-7"
                      />
                      <span className="text-[13.5px]">{agent.name}</span>
                    </button>
                  ))}
                  {invitable.length === 0 && (
                    <p className="px-1 text-sm">No other agent is connected.</p>
                  )}
                </PopoverContent>
              </Popover>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Control
                    icon={EllipsisIcon}
                    label="More"
                    active={room.hand}
                    data-more
                  />
                }
              />
              <DropdownMenuContent
                side="top"
                align="center"
                sideOffset={10}
                className="w-auto min-w-52"
              >
                <DropdownMenuItem
                  disabled={!room.live}
                  onClick={() => void room.setHand(!room.hand)}
                >
                  <HandIcon />
                  {room.hand ? "Lower your hand" : "Raise your hand"}
                </DropdownMenuItem>
                {tight && (
                  <>
                    <DropdownMenuItem
                      disabled={!room.live}
                      onClick={() => void room.setScreen(!room.screen)}
                    >
                      <ScreenShareIcon />
                      {room.screen ? "Stop sharing" : "Share the screen"}
                    </DropdownMenuItem>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger disabled={!room.live}>
                        <BotIcon />
                        Invite agent
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {invitable.map((agent) => (
                          <DropdownMenuItem
                            key={agent.id}
                            onClick={() => invite(agent)}
                          >
                            <ActorMark
                              kind="agent"
                              name={agent.name}
                              className="size-6 text-[10px]"
                            />
                            <span>{agent.name}</span>
                          </DropdownMenuItem>
                        ))}
                        {invitable.length === 0 && (
                          <DropdownMenuItem disabled>
                            No other agent is connected.
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  </>
                )}
                {endable && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      data-end
                      onClick={end}
                    >
                      End meeting
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Control icon={PhoneOffIcon} label="Leave" danger onClick={leave} />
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
  active,
  danger,
  className,
  ...rest
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  danger?: boolean;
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
              "grid size-12 shrink-0 place-items-center rounded-full transition-[background-color,filter,scale] duration-150 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-96 disabled:pointer-events-none disabled:opacity-50",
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
      <TooltipContent sideOffset={8}>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Who is in a meeting, as overlapping marks. */
function Faces({
  ids,
  actor,
}: {
  ids: string[];
  actor: (id: string) => Actor | undefined;
}) {
  return (
    <span className="flex -space-x-1.5">
      {[...new Set(ids)].map((id) => {
        const a = actor(id);
        return (
          <ActorMark
            key={id}
            kind={a?.kind ?? "agent"}
            name={a?.name ?? "?"}
            className="size-6 text-[10px] ring-2 ring-background"
          />
        );
      })}
    </span>
  );
}

const duration = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(s / 3600);
  return `${hours ? `${hours}:` : ""}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
};
