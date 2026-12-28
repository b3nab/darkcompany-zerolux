import { useEffect, useRef, useState } from "react";
import type { ReactNode, SubmitEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { cn } from "cn";
import {
  AudioLinesIcon,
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
import {
  ago,
  errorMessage,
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
  Seat,
  Storage,
  Subtitle,
  Track,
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
import { Page } from "@/components/page";
import { HeadEnd, HeadStart } from "./panes";
import { TabActions, useInTab } from "./strip";
import { Voices } from "./Voices";
import { ActorMark, Eyebrow } from "@/components/presence";
import { SidePanel } from "@/components/side-panel";
import { ChatView, LiveBadge } from "./ChatView";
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
  ready,
  meetings,
  owner,
  actor,
  enter,
}: {
  from?: Conversation;
  ready: boolean;
  meetings: MeetingList;
  owner: Actor;
  actor: (id: string) => Actor | undefined;
  enter: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
      <section className="flex flex-col gap-2.5">
        <Eyebrow>Live now · {meetings.meetings.length}</Eyebrow>
        {meetings.meetings.map((meeting) => (
          <div
            key={meeting.id}
            className="flex items-center gap-3.5 rounded-md ring-1 ring-border px-3.5 py-3"
          >
            <Faces ids={meeting.participants} actor={actor} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <strong className="truncate text-sm font-semibold">
                {meeting.title}
              </strong>
              <span className="truncate text-xs text-muted-foreground">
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
  const control = "size-10 rounded-full [&_svg:not([class*='size-'])]:size-4.5";
  // The same button opens the conversation beside the room on a wide screen, and on a
  // narrow one goes between the room and the conversation.
  const talkToggle = (
    <Button
      variant="secondary"
      className={cn(control, talk && "bg-accent")}
      aria-label="Chat"
      aria-pressed={talk}
      onClick={() => setTalk(!talk)}
    >
      {wide || !talk ? <MessagesSquareIcon /> : <ChevronLeftIcon />}
    </Button>
  );
  const microphone = (
    <Button
      variant={room.microphone ? "secondary" : "destructive"}
      className={control}
      aria-label={room.microphone ? "Mute" : "Unmute"}
      disabled={!room.live}
      onClick={() => void room.setMicrophone(!room.microphone)}
    >
      {room.microphone ? <MicIcon /> : <MicOffIcon />}
    </Button>
  );
  const camera = (
    <Button
      variant="secondary"
      className={control}
      aria-label={room.camera ? "Turn the camera off" : "Turn the camera on"}
      aria-pressed={room.camera}
      disabled={!room.live}
      onClick={() => void room.setCamera(!room.camera)}
    >
      {room.camera ? <VideoIcon /> : <VideoOffIcon />}
    </Button>
  );
  const screen = (
    <Button
      variant="secondary"
      className={cn(control, room.screen && "bg-primary/20")}
      aria-label="Share the screen"
      aria-pressed={room.screen}
      disabled={!room.live}
      onClick={() => void room.setScreen(!room.screen)}
    >
      <ScreenShareIcon />
    </Button>
  );
  const hand = (
    <Button
      variant="secondary"
      className={cn(control, room.hand && "bg-human/20 text-human-foreground")}
      aria-label="Raise your hand"
      aria-pressed={room.hand}
      disabled={!room.live}
      onClick={() => void room.setHand(!room.hand)}
    >
      <HandIcon />
    </Button>
  );
  const subtitles = (
    <Button
      variant="secondary"
      className={cn(control, captions && "bg-accent")}
      aria-label="Subtitles"
      aria-pressed={captions}
      onClick={() => setCaptions(!captions)}
    >
      <CaptionsIcon />
    </Button>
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
        <h2 className="flex-1 truncate font-semibold">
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
          {/* What is shown, a face or a screen; under it, everyone's line. */}
          {room.seats.some((seat) => seat.camera || seat.screen) && (
            <div className="grid min-h-0 flex-[2] grid-cols-2 place-content-center gap-2.5 overflow-y-auto">
              {room.seats
                .filter((seat) => seat.camera || seat.screen)
                .map((seat) => (
                  <Tile
                    key={seat.identity}
                    seat={seat}
                    actor={actor(seat.actorId)}
                  />
                ))}
            </div>
          )}
          {room.live && (
            <Voices
              seats={room.seats}
              invited={invited}
              words={captions ? room.subtitles : []}
              actor={actor}
            />
          )}
        </div>
        {/* Wide: every control in sight. Narrow: one row, the rest behind "…", as on a phone. */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 max-sm:hidden">
          {microphone}
          {camera}
          {screen}
          {hand}
          {subtitles}
          {talkToggle}
          <span aria-hidden className="mx-1 h-5.5 w-px bg-border" />
          <Popover open={inviting} onOpenChange={setInviting}>
            <PopoverTrigger
              render={
                <Button size="lg" disabled={!room.live} variant="outline" />
              }
            >
              <AudioLinesIcon />
              Invite agent
            </PopoverTrigger>
            <PopoverContent side="top">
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
                  <span className="font-mono text-sm text-agent-foreground">
                    {agent.name}
                  </span>
                </button>
              ))}
              {invitable.length === 0 && (
                <p className="px-1 text-sm">No other agent is connected.</p>
              )}
            </PopoverContent>
          </Popover>
          <span aria-hidden className="mx-1 h-5.5 w-px bg-border" />
          {endable && (
            <Button
              variant="outline"
              size="lg"
              data-end
              className="border-destructive/40 text-destructive hover:bg-destructive/10"
              onClick={end}
            >
              End meeting
            </Button>
          )}
          <Button variant="destructive" size="lg" onClick={leave}>
            <PhoneOffIcon />
            Leave
          </Button>
        </div>
        <div className="mt-4 flex items-center justify-center gap-2 sm:hidden">
          {microphone}
          {camera}
          {subtitles}
          {talkToggle}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="secondary"
                  className={control}
                  aria-label="More"
                  data-more
                />
              }
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="top"
              align="end"
              className="w-auto min-w-52"
            >
              <DropdownMenuItem
                disabled={!room.live}
                onClick={() => void room.setScreen(!room.screen)}
              >
                <ScreenShareIcon />
                {room.screen ? "Stop sharing" : "Share the screen"}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!room.live}
                onClick={() => void room.setHand(!room.hand)}
              >
                <HandIcon />
                {room.hand ? "Lower your hand" : "Raise your hand"}
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={!room.live}>
                  <AudioLinesIcon />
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
                      <span className="font-mono text-agent-foreground">
                        {agent.name}
                      </span>
                    </DropdownMenuItem>
                  ))}
                  {invitable.length === 0 && (
                    <DropdownMenuItem disabled>
                      No other agent is connected.
                    </DropdownMenuItem>
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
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
          <Button
            variant="destructive"
            className={control}
            aria-label="Leave"
            onClick={leave}
          >
            <PhoneOffIcon />
          </Button>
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

/** The latest words said in the room, each with who said it, over the bottom of the stage. */
function Subtitles({
  lines,
  actor,
}: {
  lines: Subtitle[];
  actor: (id: string) => Actor | undefined;
}) {
  if (!lines.length) return null;
  return (
    <ol
      aria-label="Subtitles"
      aria-live="polite"
      className="absolute inset-x-0 bottom-3 mx-auto flex w-[min(44rem,calc(100%-1.5rem))] flex-col gap-1 rounded-lg bg-background/85 px-4 py-2.5 shadow-lg backdrop-blur"
    >
      {lines.map((line) => {
        const who = line.actorId ? actor(line.actorId) : undefined;
        return (
          <li key={line.id} className="text-[15px] leading-snug">
            {who && (
              <strong
                className={cn(
                  "mr-2 text-[13px]",
                  who.kind === "agent"
                    ? "font-mono font-medium text-agent-foreground"
                    : "font-semibold text-human-foreground",
                )}
              >
                {who.name}
              </strong>
            )}
            {line.text}
          </li>
        );
      })}
    </ol>
  );
}

/** An agent brought into the meeting that is not in the room yet. */
function Invited({ actor }: { actor?: Actor }) {
  return (
    <div
      data-invited
      className="relative aspect-[16/10] min-w-0 overflow-hidden rounded-sm border border-dashed border-agent/40 bg-card/50"
    >
      <div className="absolute inset-0 grid place-items-center opacity-60">
        <ActorMark
          kind="agent"
          name={actor?.name ?? "?"}
          className="size-12 text-lg sm:size-18 sm:text-2xl"
        />
      </div>
      <span className="absolute bottom-2.5 left-2.5 flex h-6.5 max-w-[calc(100%-1.25rem)] items-center gap-1.5 rounded-sm bg-background/70 px-2 text-xs backdrop-blur">
        <span className="truncate font-mono font-medium text-agent-foreground">
          {actor?.name ?? "Agent"}
        </span>
        <span className="text-faint">invited</span>
      </span>
    </div>
  );
}

/** One person or agent on the stage: their video or screen, else their mark, lit while speaking. */
function Tile({ seat, actor }: { seat: Seat; actor?: Actor }) {
  const human = actor?.kind === "human";
  const video = seat.screen ?? seat.camera;
  return (
    <div
      className={cn(
        "relative aspect-[16/10] min-w-0 overflow-hidden border bg-card transition-shadow",
        human ? "rounded-xl" : "rounded-sm",
        seat.speaking &&
          (human
            ? "border-human shadow-[0_0_32px_-6px_var(--color-human)] ring-1 ring-human"
            : "border-agent shadow-[0_0_32px_-6px_var(--color-agent)] ring-1 ring-agent"),
      )}
    >
      {video ? (
        <Media
          track={video}
          kind="video"
          // People see themselves as in a mirror; a shared screen reads as it is.
          className={cn(seat.local && !seat.screen && "-scale-x-100")}
        />
      ) : (
        <div className="absolute inset-0 grid place-items-center">
          <ActorMark
            kind={human ? "human" : "agent"}
            name={actor?.name ?? "?"}
            className="size-12 text-lg sm:size-18 sm:text-2xl"
          />
        </div>
      )}
      {seat.hand && (
        <span
          aria-label="Hand raised"
          className="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-full bg-human text-background"
        >
          <HandIcon className="size-3.5" />
        </span>
      )}
      <span className="absolute bottom-2.5 left-2.5 flex h-6.5 max-w-[calc(100%-1.25rem)] items-center gap-1.5 rounded-sm bg-background/70 px-2 text-xs font-medium backdrop-blur">
        {seat.microphone ? (
          <MicIcon
            aria-label="Microphone on"
            className="size-3.5 text-muted-foreground"
          />
        ) : (
          <MicOffIcon
            aria-label="Muted"
            className="size-3.5 text-destructive"
          />
        )}
        <span
          className={cn(
            "truncate",
            !human && "font-mono text-agent-foreground",
          )}
        >
          {actor?.name ?? "Guest"}
        </span>
        {seat.local && <span className="font-normal text-faint">you</span>}
      </span>
    </div>
  );
}

/** Plays a LiveKit track in its own element, for as long as it is shown. */
function Media({
  track,
  kind,
  className,
}: {
  track: Track;
  kind: "video" | "audio";
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => void track.detach(element);
  }, [track]);
  return kind === "video" ? (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={cn("absolute inset-0 size-full object-cover", className)}
    />
  ) : (
    <audio ref={ref} autoPlay />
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
