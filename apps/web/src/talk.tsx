import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { TalkActs, TalkCompanion } from "./talk-looks";
import { bornFrom, LightMark, Presence } from "./talk-presence";
import { useTalkLook } from "./talk-look";
import { AudioLinesIcon } from "lucide-react";
import { cn } from "cn";
import {
  sessionAttention,
  talkOpen,
  talkState,
  trackOf,
  TalksContext,
  useTalk,
  useTalks,
} from "@zerolux/chat";
import type { Chat, Talk } from "@zerolux/chat";
import type { Actor } from "./api";
import { createPortal } from "react-dom";
import { openMicrophoneSettings, desktopConnection } from "./desktop";
import { createTalks } from "./talk-engine";
import { useReducedMotion } from "./motion";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";

/** The workspace's talks, for every view of it. */
export function TalksProvider({ children }: { children: ReactNode }) {
  const [talks] = useState(createTalks);
  // Kept from its start, whatever it is drawn as.
  if (talks) trackOf(talks);
  return <TalksContext value={talks}>{children}</TalksContext>;
}

/** How many bars show a voice, and how often one more comes in. */
const BARS = 180;
const EVERY = 70;

/** The person's voice as it is heard, across the row: what they see that it hears them by. */
function Voice({ level, bars = BARS }: { level: () => number; bars?: number }) {
  const still = useReducedMotion();
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const drawn = [...box.current!.children] as HTMLElement[];
    const heard = drawn.map(() => 0);
    const draw = () => {
      heard.shift();
      heard.push(level());
      drawn.forEach((bar, i) => {
        bar.style.transform = `scaleY(${Math.max(0.14, heard[i]!)})`;
        bar.style.opacity = heard[i] ? "1" : "0.28";
      });
    };
    draw();
    const timer = setInterval(draw, still ? 400 : EVERY);
    return () => clearInterval(timer);
  }, [level, still]);
  return (
    <span
      ref={box}
      aria-hidden
      className="flex h-5 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden"
    >
      {Array.from({ length: bars }, (_, i) => (
        <i
          key={i}
          className="h-full w-[3px] shrink-0 origin-center rounded-full bg-human"
        />
      ))}
    </span>
  );
}

/** What is heard or said now; while neither speaks, what the talk does. */
function Now({
  talk,
  level,
  works,
  keys,
  calm,
}: {
  talk: Talk;
  level: () => number;
  /** What is said shows in the page, and not here. */
  calm?: boolean;
  /** Space talks here. */
  keys?: boolean;
  /** Its session works, out of sight. */
  works?: boolean;
}) {
  if (talk.turn === "hearing" && talkOpen(talk) && !calm)
    return <Voice level={level} />;
  const talks = useTalks();
  const words =
    !calm &&
    !talk.error &&
    (talk.turn === "speaking" || talk.turn === "sending")
      ? talk.words
      : undefined;
  const open = talkOpen(talk);
  const asks = talk.asks && open;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px]">
      {words ? (
        <span
          key={words}
          data-words
          title={words}
          className={cn(
            "min-w-0 animate-in truncate duration-150 fade-in",
            talk.turn === "sending" && "text-muted-foreground",
          )}
        >
          {words}
        </span>
      ) : (
        <>
          <span
            className={cn(
              "truncate",
              talk.error
                ? "text-destructive"
                : asks
                  ? "text-attention"
                  : open
                    ? "text-foreground"
                    : "text-muted-foreground",
            )}
          >
            {talkState(talk)}
          </span>
          {works && !talk.error && !asks && (
            <span className="text-faint">working</span>
          )}
          {keys && talk.muted && !talk.error && (
            <span className="flex shrink-0 items-center gap-1.5 text-faint @max-md:hidden">
              {talk.muted && "hold"}
              <Kbd>Space</Kbd>
              to talk
            </span>
          )}
          {talk.error && (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => talks?.start(talk.session)}
            >
              Try again
            </Button>
          )}
          {talk.error?.blocked && desktopConnection() && (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => void openMicrophoneSettings()}
            >
              Open settings
            </Button>
          )}
        </>
      )}
    </span>
  );
}

/** The talk on the window's own line, while its session is not on the screen. */
export function TalkLine({
  mark,
  title,
  to,
  works,
  waits,
}: {
  mark: ReactNode;
  title: string;
  to: string;
  works?: boolean;
  /** Another session that waits for its person. */
  waits?: { title: string; to: string };
}) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  return (
    <div
      role="group"
      aria-label={`Talk with ${title}`}
      data-talk-line={talk.turn}
      data-voice-strip
      className="@container flex h-10 items-center gap-2.5 pr-1.5 pl-3"
    >
      <Presence talk={talk} talks={talks} size={26} working={works} />
      <Link
        to={to}
        title={`Back to ${title}`}
        className="flex max-w-[34%] min-w-0 shrink-0 items-center gap-2 rounded-md px-1.5 py-1 text-[13.5px] font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        {mark}
        <span className="truncate">{title}</span>
      </Link>
      <Now talk={talk} level={talks.level} works={works} />
      {waits && !talk.error && (
        <Link
          to={waits.to}
          data-waits
          className="max-w-60 min-w-0 truncate rounded-md px-2 py-1 text-[13px] text-attention hover:bg-accent"
        >
          {waits.title} waits for you
        </Link>
      )}
      <TalkActs />
    </div>
  );
}

/** The talk on the window's own line, `slot`, while its session is on neither side. */
export function TalkAway({
  chat,
  actors,
  shown,
  slot,
}: {
  chat: Chat;
  actors: Actor[];
  /** The sessions on the screen. */
  shown: (string | undefined)[];
  slot?: HTMLElement | null;
}) {
  const talk = useTalk();
  const session = chat.sessions.find((one) => one.id === talk?.session);
  const waits = chat.sessions.find((one) => one.id === talk?.waits);
  const look = useTalkLook();
  if (!talk || !session || !slot || shown.includes(session.id)) return null;
  const agent = actors.find((one) => one.id === session.actor_id);
  if (look === "companion") return null;
  return createPortal(
    <TalkLine
      mark={
        agent ? (
          <ActorMark
            kind="agent"
            name={agent.name}
            className="size-5 rounded-md text-[10px]"
          />
        ) : (
          <HarnessMark harness={session.harness} className="size-4.5" />
        )
      }
      title={session.title || "Session"}
      to={`/console/${session.id}`}
      works={sessionAttention(session, chat.approvals) === "working"}
      waits={waits && { title: waits.title, to: `/console/${waits.id}` }}
    />,
    slot,
  );
}

/** The talk's light, over whatever the window shows. */
export function TalkOver({
  chat,
  actors,
  shown,
}: {
  chat: Chat;
  actors: Actor[];
  /** The sessions on the screen. */
  shown: (string | undefined)[];
}) {
  const talk = useTalk();
  const look = useTalkLook();
  const navigate = useNavigate();
  const session = chat.sessions.find((one) => one.id === talk?.session);
  const waits = chat.sessions.find((one) => one.id === talk?.waits);
  if (look !== "companion" || !session) return null;
  const agent = actors.find((one) => one.id === session.actor_id);
  return (
    <TalkCompanion
      here={shown.includes(session.id)}
      mark={
        agent ? (
          <ActorMark
            kind="agent"
            name={agent.name}
            className="size-5 rounded-md text-[10px]"
          />
        ) : (
          <HarnessMark harness={session.harness} className="size-4.5" />
        )
      }
      title={session.title || "Session"}
      working={sessionAttention(session, chat.approvals) === "working"}
      open={() => void navigate(`/console/${session.id}`)}
      waits={waits && { title: waits.title, to: `/console/${waits.id}` }}
    />
  );
}

/** Beside a session's name wherever it is listed: one talks with it. */
export function TalkMark({ session }: { session: string }) {
  const talk = useTalk();
  if (talk?.session !== session) return null;
  return <LightMark open={talkOpen(talk)} />;
}

/** Starts talking, where one would write. */
export function TalkStart({
  start,
  label = "Talk",
  disabled,
}: {
  start: () => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      data-talk-start
      disabled={disabled}
      onClick={(event) => {
        bornFrom(event.currentTarget);
        start();
      }}
    >
      <AudioLinesIcon />
    </Button>
  );
}

/** Starts talking with a session, or brings here the talk under way with another. */
export function TalkButton({ session }: { session: string }) {
  const talks = useTalks();
  const talk = useTalk();
  if (!talks || talk?.session === session) return null;
  return (
    <TalkStart
      label={talk ? "Talk here" : "Talk"}
      start={() => talks.start(session)}
    />
  );
}

const writes = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest("input, textarea, select, [contenteditable], .xterm");

/** Space held talks while muted. Esc stops what is read. */
export function useTalkKeys(session: string, inUse: () => boolean) {
  const talks = useTalks();
  const use = useRef(inUse);
  use.current = inUse;
  useEffect(() => {
    if (!talks) return;
    let held = false;
    const down = (event: KeyboardEvent) => {
      const talk = talks.getSnapshot();
      if (!talk || talk.session !== session || !use.current()) return;
      if (event.key === "Escape" && talk.turn === "speaking") {
        // What is read stops; its work, which Esc stops otherwise, goes on.
        event.preventDefault();
        event.stopImmediatePropagation();
        talks.skip();
        return;
      }
      if (
        event.code !== "Space" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (writes(event.target) &&
          !(event.target as HTMLTextAreaElement).matches(
            'textarea[data-composer=""]:placeholder-shown',
          ))
      )
        return;
      if (held) return event.preventDefault();
      if (talk.muted && !event.repeat) {
        event.preventDefault();
        held = true;
        talks.hold(true);
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== "Space" || !held) return;
      event.preventDefault();
      held = false;
      talks.hold(false);
    };
    const away = () => {
      if (held) talks.hold(false);
      held = false;
    };
    addEventListener("keydown", down, true);
    addEventListener("keyup", up, true);
    addEventListener("blur", away);
    return () => {
      removeEventListener("keydown", down, true);
      removeEventListener("keyup", up, true);
      removeEventListener("blur", away);
    };
  }, [talks, session]);
}

/** In the conversation's own end, one's words as they are said: where they will be written. */
export function TalkTurn({ session }: { session: string }) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talks || talk?.session !== session) return null;
  if (talk.turn !== "hearing" && talk.turn !== "sending") return null;
  return (
    <div
      data-talk-turn
      className="flex animate-in justify-end duration-150 fade-in"
    >
      <div className="flex min-h-11 max-w-[min(36rem,82%)] items-center rounded-2xl rounded-br-md bg-foreground/6 px-4 py-2.5 text-[14px] leading-[1.55]">
        {talk.turn === "hearing" ? (
          <span className="flex w-40">
            <Voice level={talks.level} bars={32} />
          </span>
        ) : (
          talk.words
        )}
      </div>
    </div>
  );
}
