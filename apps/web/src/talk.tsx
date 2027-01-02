import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import {
  AudioLinesIcon,
  MicIcon,
  MicOffIcon,
  SkipForwardIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  sessionAttention,
  talkOpen,
  talkState,
  TalksContext,
  useTalk,
  useTalks,
} from "@zerolux/chat";
import type { Chat, Talk, Talks } from "@zerolux/chat";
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
  return <TalksContext value={talks}>{children}</TalksContext>;
}

/** How many bars show a voice, and how often one more comes in. */
const BARS = 180;
const EVERY = 70;

/** The person's voice as it is heard, across the row: what they see that it hears them by. */
function Voice({ level }: { level: () => number }) {
  const still = useReducedMotion();
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const bars = [...box.current!.children] as HTMLElement[];
    const heard = bars.map(() => 0);
    const draw = () => {
      heard.shift();
      heard.push(level());
      bars.forEach((bar, i) => {
        bar.style.transform = `scaleY(${Math.max(0.12, heard[i]!)})`;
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
      {Array.from({ length: BARS }, (_, i) => (
        <i
          key={i}
          className="h-full w-[3px] shrink-0 origin-center rounded-full bg-human"
        />
      ))}
    </span>
  );
}

/** Who has the turn, in one small sign: the person's light, or the session's. */
function Sign({ talk, level }: { talk: Talk; level: () => number }) {
  const still = useReducedMotion();
  const box = useRef<HTMLSpanElement>(null);
  const moves =
    talk.turn === "speaking" || (talk.turn === "hearing" && talkOpen(talk));
  useEffect(() => {
    const bars = [...box.current!.children] as HTMLElement[];
    const rest = [0.3, 0.3, 0.3, 0.3];
    const draw = () => {
      const at = moves ? level() : 0;
      bars.forEach((bar, i) => {
        bar.style.transform = `scaleY(${moves ? Math.max(0.22, at * [0.6, 1, 0.8, 0.5][i]!) : rest[i]})`;
      });
    };
    draw();
    if (!moves) return;
    const timer = setInterval(draw, still ? 400 : 90);
    return () => clearInterval(timer);
  }, [level, moves, still]);
  return (
    <span
      ref={box}
      aria-hidden
      className={cn(
        "flex h-4 w-5 shrink-0 items-center justify-center gap-[2.5px] [&>i]:h-full [&>i]:w-[2.5px] [&>i]:rounded-full [&>i]:bg-current [&>i]:transition-transform [&>i]:duration-75",
        talk.turn === "speaking"
          ? "text-agent"
          : talkOpen(talk)
            ? "text-human"
            : "text-faint",
      )}
    >
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

/** What is heard or said now; while neither speaks, what the talk does. */
function Now({
  talk,
  level,
  works,
  keys,
}: {
  talk: Talk;
  level: () => number;
  /** Space talks here. */
  keys?: boolean;
  /** Its session works, out of sight. */
  works?: boolean;
}) {
  if (talk.turn === "hearing" && talkOpen(talk)) return <Voice level={level} />;
  const words =
    !talk.error && (talk.turn === "speaking" || talk.turn === "sending")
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
          {works && !talk.error && !asks && !talk.resting && (
            <span className="text-faint">working</span>
          )}
          {keys && (talk.muted || talk.resting) && !talk.error && (
            <span className="flex shrink-0 items-center gap-1.5 text-faint @max-md:hidden">
              {talk.muted && "hold"}
              <Kbd>Space</Kbd>
              to talk
            </span>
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

/** Each thing one does with a talk: its own microphone, the session's voice, and its end. */
function Acts({ talk, talks }: { talk: Talk; talks: Talks }) {
  const closed = talk.muted || talk.resting;
  // Before it hears and speaks there is nothing to close.
  const ready = !talk.error && talk.turn !== "opening" && talk.turn !== "lost";
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      {talk.error && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => talks.start(talk.session)}
        >
          Try again
        </Button>
      )}
      {talk.turn === "speaking" && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Stop reading"
          title="Stop reading  Esc"
          onClick={talks.skip}
        >
          <SkipForwardIcon />
        </Button>
      )}
      {ready && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={closed ? "Unmute" : "Mute"}
            title={closed ? "Unmute" : "Mute"}
            aria-pressed={closed}
            onClick={() => talks.mute(!closed)}
            className={cn(
              talk.muted &&
                "bg-destructive/12 text-destructive hover:bg-destructive/18 hover:text-destructive",
              talk.resting && !talk.muted && "text-faint",
            )}
          >
            {closed ? <MicOffIcon /> : <MicIcon />}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={
              talk.silent ? "Read answers aloud" : "Only write answers"
            }
            title={talk.silent ? "Read answers aloud" : "Only write answers"}
            aria-pressed={talk.silent}
            onClick={() => talks.silence(!talk.silent)}
            className="aria-pressed:bg-foreground/8 aria-pressed:text-foreground"
          >
            {talk.silent ? <VolumeXIcon /> : <Volume2Icon />}
          </Button>
        </>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-talk-end
        title="Stop talking. Its work goes on"
        onClick={talks.end}
        className="ml-1 text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        End
      </Button>
    </span>
  );
}

/**
 * A talk in the box of its session, over the words one writes: what is heard, what is said and
 * what can be done with it. The conversation above stays where it is.
 */
export function TalkRow() {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  return (
    <div
      role="group"
      aria-label="Talk"
      data-talk={talk.turn}
      data-muted={talk.muted || undefined}
      data-resting={talk.resting || undefined}
      className="@container flex h-11 animate-in items-center gap-2.5 border-b border-border pr-1.5 pl-3 duration-200 fade-in"
    >
      <Sign talk={talk} level={talks.level} />
      <Now talk={talk} level={talks.level} keys />
      <Acts talk={talk} talks={talks} />
      {/* Not each turn: a screen reader would speak over both. */}
      <span role="status" className="sr-only">
        {talkOpen(talk) && !talk.asks ? "" : talkState(talk)}
      </span>
    </div>
  );
}

/** The same, on the window's own line, while its session is not on the screen. */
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
      <Sign talk={talk} level={talks.level} />
      <Link
        to={to}
        title={`Back to ${title}`}
        className="flex max-w-[34%] min-w-0 shrink-0 items-center gap-2 rounded-md px-1.5 py-1 text-[13.5px] font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        {mark}
        <span className="truncate">{title}</span>
      </Link>
      <Now talk={talk} level={talks.level} works={works} />
      {waits && (
        <Link
          to={waits.to}
          data-waits
          className="max-w-60 min-w-0 truncate rounded-md px-2 py-1 text-[13px] text-attention hover:bg-accent"
        >
          {waits.title} waits for you
        </Link>
      )}
      <Acts talk={talk} talks={talks} />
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
  if (!talk || !session || !slot || shown.includes(session.id)) return null;
  const agent = actors.find((one) => one.id === session.actor_id);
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

/** Beside a session's name wherever it is listed: one talks with it. */
export function TalkMark({ session }: { session: string }) {
  const talk = useTalk();
  if (talk?.session !== session) return null;
  return (
    <AudioLinesIcon
      role="img"
      aria-label="Talking"
      className={cn(
        "size-3.5 shrink-0",
        talkOpen(talk) ? "text-human" : "text-faint",
      )}
    />
  );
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
      onClick={start}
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

/** Space talks: held while muted, pressed while the microphone rests. Esc stops what is read. */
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
      if (talk.resting && !talk.muted) {
        event.preventDefault();
        talks.mute(false);
      } else if (talk.muted && !event.repeat) {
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

/**
 * Marks in the conversation the sentence being read, without touching what is drawn: where the
 * browser cannot, the row alone says it.
 */
export function useReadMark(session: string, pane: () => Element | null) {
  const talk = useTalk();
  const words =
    talk?.session === session && talk.turn === "speaking"
      ? talk.words
      : undefined;
  const at = useRef(pane);
  at.current = pane;
  useEffect(() => {
    const marks = globalThis.CSS?.highlights;
    if (!marks || !words) return;
    const mark = () => {
      const root = at.current();
      const found = root && rangeOf(root, words);
      if (found) marks.set("read", new Highlight(found));
    };
    mark();
    // Its words may still be on their way to the page.
    const timer = setInterval(mark, 250);
    return () => {
      clearInterval(timer);
      marks.delete("read");
    };
  }, [words]);
}

/** Where `words` are last in what `root` shows, whatever elements they are split in. */
function rangeOf(root: Element, words: string) {
  const nodes: [Text, number][] = [];
  let all = "";
  // In the conversation alone: the talk's own row has them too.
  const walk = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    (node) =>
      node instanceof Element
        ? node.matches("[data-talk]")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
  );
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    nodes.push([node as Text, all.length]);
    all += node.nodeValue;
  }
  const from = all.lastIndexOf(words);
  if (from < 0) return undefined;
  const place = (index: number): [Text, number] => {
    const [node, start] = nodes.findLast(([, start]) => start <= index)!;
    return [node, index - start];
  };
  const range = new Range();
  range.setStart(...place(from));
  const [last, offset] = place(from + words.length - 1);
  range.setEnd(last, offset + 1);
  return range;
}
