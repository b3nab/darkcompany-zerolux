import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  CornerDownLeftIcon,
  Maximize2Icon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  PhoneOffIcon,
  SquareIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { cn } from "cn";
import { talkOpen, talkState, useTalk, useTalks } from "@zerolux/chat";
import type { Talk, Talks } from "@zerolux/chat";
import { Link } from "react-router";
import { desktopConnection, openMicrophoneSettings } from "./desktop";
import { Presence } from "./talk-presence";
import { Figure } from "./talk-figures";
import type { TalkStop } from "./talk-figures";
import { setTalkLook, useTalkFigure } from "./talk-look";
import { useReducedMotion } from "./motion";

/** One of a talk's controls: an icon, until one is on it. */
function Act({
  label,
  keys,
  on,
  tone,
  small,
  onClick,
  children,
}: {
  label: string;
  keys?: string;
  on?: boolean;
  tone?: "end" | "off";
  small?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={keys ? `${label}  ${keys}` : label}
      aria-pressed={on}
      data-talk-end={tone === "end" || undefined}
      onClick={onClick}
      className={cn(
        "grid shrink-0 cursor-pointer place-items-center rounded-full transition-[background-color,color,scale] duration-150 ease-out outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-96 [&>svg]:stroke-[1.5]",
        small ? "size-8 [&>svg]:size-4" : "size-11 [&>svg]:size-5",
        tone === "end"
          ? "text-destructive hover:bg-destructive/12"
          : tone === "off"
            ? "bg-destructive/12 text-destructive hover:bg-destructive/18"
            : on
              ? "bg-foreground/10 text-foreground"
              : "text-muted-foreground hover:bg-foreground/7 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

const Mute = ({
  talk,
  talks,
  small,
}: {
  talk: Talk;
  talks: Talks;
  small?: boolean;
}) => (
  <Act
    small={small}
    label={talk.muted ? "Unmute" : "Mute"}
    on={talk.muted}
    tone={talk.muted ? "off" : undefined}
    onClick={() => talks.mute(!talk.muted)}
  >
    {talk.muted ? <MicOffIcon /> : <MicIcon />}
  </Act>
);
const Silence = ({
  talk,
  talks,
  small,
}: {
  talk: Talk;
  talks: Talks;
  small?: boolean;
}) => (
  <Act
    small={small}
    label={talk.silent ? "Read answers aloud" : "Only write answers"}
    on={talk.silent}
    onClick={() => talks.silence(!talk.silent)}
  >
    {talk.silent ? <VolumeXIcon /> : <Volume2Icon />}
  </Act>
);
const End = ({ talks, small }: { talks: Talks; small?: boolean }) => (
  <Act small={small} label="End the talk" tone="end" onClick={talks.end}>
    <PhoneOffIcon />
  </Act>
);

/** The light itself: pressed while it reads, it stops reading. */
function Light({
  talk,
  talks,
  size,
  working,
}: {
  talk: Talk;
  talks: Talks;
  size: number;
  working?: boolean;
}) {
  const reads = talk.turn === "speaking";
  return (
    <div className="group/light relative grid place-items-center">
      <Presence
        talk={talk}
        talks={talks}
        size={size}
        working={working}
        onClick={reads ? talks.skip : undefined}
      />
      {reads && (
        <SquareIcon
          aria-hidden
          style={{
            width: Math.max(14, size * 0.16),
            height: Math.max(14, size * 0.16),
          }}
          className="pointer-events-none absolute z-20 fill-white stroke-none opacity-0 drop-shadow-[0_1px_3px_rgb(0_0_0/.4)] transition-opacity duration-150 group-focus-within/light:opacity-100 group-hover/light:opacity-100"
        />
      )}
    </div>
  );
}

/** A sentence whose words take their ink as they are said. */
export function Said({
  words,
  progress,
  className,
}: {
  words: string;
  progress: () => number;
  className?: string;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const all = [...box.current!.children] as HTMLElement[];
    if (still) return all.forEach((one) => (one.style.opacity = "1"));
    const ends: number[] = [];
    let length = 0;
    for (const one of all) ends.push((length += one.textContent!.length));
    let frame = requestAnimationFrame(function draw() {
      const at = progress() * length;
      all.forEach((one, i) => {
        one.style.opacity = (ends[i - 1] ?? 0) <= at ? "1" : "0.45";
      });
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [words, progress, still]);
  return (
    <span ref={box} className={className}>
      {words.split(/(?<=\s)/).map((word, i) => (
        <span key={i} className="transition-opacity duration-150">
          {word}
        </span>
      ))}
    </span>
  );
}

/** What is said now, large; while neither speaks, what the talk waits for, small. */
function Words({
  talk,
  talks,
  large,
  className,
}: {
  talk: Talk;
  talks: Talks;
  large?: boolean;
  className?: string;
}) {
  const words =
    !talk.error && (talk.turn === "speaking" || talk.turn === "sending")
      ? talk.words
      : undefined;
  // A long sentence takes a smaller step of the scale, and the same room.
  const long = (words?.length ?? 0) > (large ? 110 : 90);
  return (
    <p
      key={words ?? talk.turn}
      className={cn(
        "animate-in text-center text-balance duration-300 ease-out fade-in slide-in-from-bottom-1",
        words
          ? large
            ? long
              ? "text-[28px] leading-[1.3] tracking-[-0.01em]"
              : "text-[38px] leading-[1.22] tracking-[-0.018em]"
            : long
              ? "text-[20px] leading-[1.4]"
              : "text-[26px] leading-[1.3] tracking-[-0.01em]"
          : "text-[15px] leading-6",
        talk.error
          ? "text-destructive"
          : talk.asks && talkOpen(talk)
            ? "text-attention"
            : !words && "text-muted-foreground",
        className,
      )}
    >
      {words ? (
        talk.turn === "speaking" ? (
          <Said words={words} progress={talks.progress} />
        ) : (
          <span className="text-human-foreground">{words}</span>
        )
      ) : talk.turn === "hearing" && talkOpen(talk) ? (
        " "
      ) : (
        talkState(talk)
      )}
    </p>
  );
}

/** What one can do about what the words say: a microphone to allow, another session that waits. */
function Help({
  talk,
  talks,
  waits,
}: {
  talk: Talk;
  talks: Talks;
  waits?: Waits;
}) {
  const link =
    "h-8 cursor-pointer rounded-lg px-3 text-[14px] transition-colors duration-150 outline-none hover:bg-foreground/7 focus-visible:ring-3 focus-visible:ring-ring/50";
  if (talk.error)
    return (
      <span className="flex items-center gap-1">
        {talk.error.blocked && desktopConnection() && (
          <button
            type="button"
            className={link}
            onClick={() => void openMicrophoneSettings()}
          >
            Open settings
          </button>
        )}
        <button
          type="button"
          className={link}
          onClick={() => talks.start(talk.session)}
        >
          Try again
        </button>
      </span>
    );
  if (!waits) return null;
  return (
    <Link
      to={waits.to}
      className={cn(link, "flex items-center text-attention")}
    >
      {waits.title} waits for you
    </Link>
  );
}
/** Another session that waits for its person. */
export interface Waits {
  title: string;
  to: string;
}

/** What a talk drawn as something tells of its session. */
interface Told {
  doing?: string;
  stops?: TalkStop[];
  /** Whom one talks with. */
  name: string;
}
/** What one does with a talk, in a row of its own. */
function FigureActs({
  talk,
  talks,
  grow,
}: {
  talk: Talk;
  talks: Talks;
  /** It can be made larger; otherwise it goes back to the conversation. */
  grow?: boolean;
}) {
  return (
    <div className="-mr-2 flex shrink-0 items-center gap-1">
      <Silence talk={talk} talks={talks} />
      <Mute talk={talk} talks={talks} />
      {grow ? (
        <Act label="Make it larger" onClick={() => setTalkLook("stage")}>
          <Maximize2Icon />
        </Act>
      ) : (
        <Act
          label="Back to the conversation"
          onClick={() => setTalkLook("presence")}
        >
          <Minimize2Icon />
        </Act>
      )}
      <End talks={talks} />
    </div>
  );
}

/** As a presence: over the box, with the words large under the conversation. */
export function PresenceDock({
  working,
  waits,
  ...rest
}: {
  working: boolean;
  waits?: Waits;
} & Told) {
  const talk = useTalk();
  const talks = useTalks();
  const figure = useTalkFigure();
  if (!talk || !talks) return null;
  if (figure !== "orb")
    return (
      <div
        data-talk={talk.turn}
        data-muted={talk.muted || undefined}
        role="group"
        aria-label="Talk"
        className="-mx-3 -mb-2 flex justify-center bg-[linear-gradient(to_top,var(--color-background)_82%,transparent)] px-4 pt-14 pb-5"
      >
        <Figure
          {...rest}
          kind={figure}
          place="dock"
          talk={talk}
          talks={talks}
          working={working}
          help={
            (talk.error || waits) && (
              <Help talk={talk} talks={talks} waits={waits} />
            )
          }
          acts={<FigureActs talk={talk} talks={talks} grow />}
        />
      </div>
    );
  return (
    <div
      data-talk={talk.turn}
      data-muted={talk.muted || undefined}
      role="group"
      aria-label="Talk"
      className="-mb-2 flex flex-col items-center bg-[linear-gradient(to_top,var(--color-background)_78%,transparent)] px-5 pt-16 pb-6"
    >
      <div className="flex min-h-18 max-w-[34rem] flex-col items-center justify-end gap-1 pb-5">
        <Words talk={talk} talks={talks} />
        <Help talk={talk} talks={talks} waits={waits} />
      </div>
      <div className="flex items-center gap-1">
        <Silence talk={talk} talks={talks} />
        <Mute talk={talk} talks={talks} />
        <div className="mx-5">
          <Light talk={talk} talks={talks} size={128} working={working} />
        </div>
        <Act label="Make it larger" onClick={() => setTalkLook("stage")}>
          <Maximize2Icon />
        </Act>
        <End talks={talks} />
      </div>
    </div>
  );
}

/**
 * As a scene: the session steps aside for whoever speaks. What cannot be heard, a table, a
 * file, a request, is under the words when there is some.
 */
export function TalkStage({
  working,
  doing,
  aside,
  waits,
  foot,
  stops,
  name,
}: {
  working: boolean;
  waits?: Waits;
  aside?: ReactNode;
  /** The room the box takes under it. */
  foot: number;
} & Told) {
  const talk = useTalk();
  const talks = useTalks();
  const box = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(720);
  const [wide, setWide] = useState(900);
  const figure = useTalkFigure();
  useEffect(() => {
    const at = box.current!;
    const watch = new ResizeObserver(() => {
      setTall(at.clientHeight);
      setWide(at.clientWidth);
    });
    watch.observe(at);
    return () => watch.disconnect();
  }, []);
  if (!talk || !talks) return <div ref={box} />;
  if (figure !== "orb") {
    // Those that begin at the left keep the box's own edge.
    const centered = figure === "glass" || figure === "board";
    return (
      <section
        ref={box}
        data-talk={talk.turn}
        data-talk-stage
        data-muted={talk.muted || undefined}
        aria-label="Talk"
        style={{ paddingBottom: foot }}
        className="absolute inset-0 z-[9] flex animate-in flex-col items-center bg-background px-5 duration-300 fade-in"
      >
        <div className="flex min-h-0 w-full max-w-3xl flex-1 flex-col justify-center pt-6">
          <Figure
            kind={figure}
            place="stage"
            narrow={wide < 560}
            tall={tall - foot - 76}
            talk={talk}
            talks={talks}
            working={working}
            doing={doing}
            stops={stops}
            name={name}
            aside={aside}
            help={
              (talk.error || waits) && (
                <Help talk={talk} talks={talks} waits={waits} />
              )
            }
          />
        </div>
        <div
          className={cn(
            "flex w-full max-w-3xl shrink-0 pt-4 pb-4",
            centered ? "justify-center" : "-ml-6 justify-start",
          )}
        >
          <FigureActs talk={talk} talks={talks} />
        </div>
      </section>
    );
  }
  const quiet = talk.turn === "listening" || talk.turn === "hearing";
  // With something to look at under the words, the light makes room for it.
  // What is left of the window, without the box, what one does and the words.
  const room = tall - foot - 92;
  const low = tall < 580;
  const size = Math.round(
    aside
      ? Math.min(168, Math.max(low ? 64 : 72, room * 0.22))
      : Math.min(264, Math.max(88, room - 216)),
  );
  return (
    <section
      ref={box}
      data-talk={talk.turn}
      data-talk-stage
      data-muted={talk.muted || undefined}
      aria-label="Talk"
      style={{ paddingBottom: foot }}
      className="absolute inset-0 z-[9] flex animate-in flex-col items-center bg-background px-6 duration-300 fade-in"
    >
      <div
        className={cn(
          "flex min-h-0 w-full flex-1 flex-col items-center justify-center",
          low ? "pt-3" : "pt-8",
          aside ? (low ? "gap-2" : "gap-6") : low ? "gap-5" : "gap-9",
        )}
      >
        <Light talk={talk} talks={talks} size={size} working={working} />
        <div
          className={cn(
            "flex max-w-[46rem] shrink-0 flex-col items-center gap-3",
            !aside && "min-h-24",
          )}
        >
          <Words talk={talk} talks={talks} large />
          {quiet && working && doing && !talk.asks && (
            <p className="max-w-full truncate text-[15px] text-faint">
              {doing}
            </p>
          )}
          <Help talk={talk} talks={talks} waits={waits} />
        </div>
        {aside && (
          <div className="min-h-0 w-full max-w-[40rem] animate-in overflow-y-auto duration-300 ease-out fade-in slide-in-from-bottom-2">
            {aside}
          </div>
        )}
      </div>
      <div
        className={cn(
          "flex shrink-0 items-center gap-2",
          low ? "pt-2 pb-2" : "pt-6 pb-5",
        )}
      >
        <Silence talk={talk} talks={talks} />
        <Mute talk={talk} talks={talks} />
        <Act
          label="Back to the conversation"
          onClick={() => setTalkLook("presence")}
        >
          <Minimize2Icon />
        </Act>
        <End talks={talks} />
      </div>
    </section>
  );
}

/** Beside the box: the light where the microphone was, and the answer lit in the page. */
export function TalkBeside({ working }: { working: boolean }) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  return (
    <div
      role="group"
      aria-label="Talk"
      data-talk={talk.turn}
      data-muted={talk.muted || undefined}
      className="shrink-0"
    >
      <Light talk={talk} talks={talks} size={56} working={working} />
    </div>
  );
}
/** Over the box, when there is something to do about it. */
export function TalkHelp({ waits }: { waits?: Waits }) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks || !(talk.error || waits)) return null;
  return (
    <div className="flex justify-end">
      <div className="flex animate-in rounded-xl border bg-popover p-1 shadow-[0_6px_24px_-12px_rgb(0_0_0/.3)] duration-200 ease-out fade-in">
        <Help talk={talk} talks={talks} waits={waits} />
      </div>
    </div>
  );
}
/** What one does with it, in the box's own row. */
export function TalkActs() {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  return (
    <span className="flex items-center gap-0.5">
      <Silence talk={talk} talks={talks} small />
      <Mute talk={talk} talks={talks} small />
      <End talks={talks} small />
    </span>
  );
}

const PLACE = "zerolux-talk-place";
/** The light alone, where its person puts it: with them in every view, its words beside it. */
export function TalkCompanion({
  mark,
  title,
  working,
  here,
  open,
  waits,
}: {
  mark: ReactNode;
  title: string;
  working: boolean;
  /** Its session is on the screen. */
  here: boolean;
  /** Goes to its session. */
  open: () => void;
  waits?: Waits;
}) {
  const talk = useTalk();
  const talks = useTalks();
  const [at, setAt] = useState<{ x: number; y: number }>(() => {
    try {
      return (
        JSON.parse(localStorage.getItem(PLACE) ?? "null") ?? { x: 108, y: 128 }
      );
    } catch {
      return { x: 108, y: 128 };
    }
  });
  const held = useRef<{ x: number; y: number }>(null);
  if (!talk || !talks) return null;
  const words =
    !talk.error && (talk.turn === "speaking" || talk.turn === "sending")
      ? talk.words
      : undefined;
  // With its session on the screen the page says it all, and lights as it is read.
  const plain =
    !talk.error &&
    !talk.asks &&
    talk.turn !== "lost" &&
    talk.turn !== "opening";
  const tells =
    here && plain
      ? undefined
      : (words ?? (talk.turn === "hearing" ? undefined : talkState(talk)));
  // The words open towards the middle of the window.
  const left = at.x < innerWidth / 2;
  const move = (x: number, y: number) => ({
    x: Math.min(innerWidth - 150, Math.max(8, x)),
    y: Math.min(innerHeight - 160, Math.max(40, y)),
  });
  return (
    <section
      aria-label={`Talk with ${title}`}
      data-talk={talk.turn}
      data-talk-card
      data-muted={talk.muted || undefined}
      style={{ right: at.x, bottom: at.y }}
      className="fixed z-40 flex flex-col items-center gap-2"
    >
      <div
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          held.current = { x: event.clientX + at.x, y: event.clientY + at.y };
        }}
        onPointerMove={(event) => {
          if (held.current)
            setAt(
              move(
                held.current.x - event.clientX,
                held.current.y - event.clientY,
              ),
            );
        }}
        onPointerUp={() => {
          held.current = null;
          localStorage.setItem(PLACE, JSON.stringify(at));
        }}
        className="cursor-grab touch-none active:cursor-grabbing"
      >
        <Presence talk={talk} talks={talks} size={104} working={working} />
      </div>
      <div className="flex items-center gap-0.5 rounded-full border bg-popover p-1 shadow-[0_8px_24px_-12px_rgb(0_0_0/.35)]">
        <Silence talk={talk} talks={talks} small />
        <Mute talk={talk} talks={talks} small />
        {!here && (
          <Act small label={`Go to ${title}`} onClick={open}>
            <CornerDownLeftIcon />
          </Act>
        )}
        <End talks={talks} small />
      </div>
      {(tells || waits) && (
        <div
          key={tells}
          className={cn(
            "absolute bottom-16 flex w-max max-w-80 animate-in flex-col gap-1.5 rounded-2xl border bg-popover px-4 py-3 shadow-[0_12px_36px_-16px_rgb(0_0_0/.4)] duration-200 ease-out fade-in",
            left
              ? "right-full mr-3 rounded-br-md"
              : "left-full ml-3 rounded-bl-md",
          )}
        >
          {!here && (
            <span className="flex items-center gap-2 text-[13px] text-muted-foreground">
              {mark}
              <span className="truncate">{title}</span>
            </span>
          )}
          {tells && (
            <p
              className={cn(
                "text-[15px] leading-[1.5] text-pretty",
                talk.error
                  ? "text-destructive"
                  : talk.asks && talkOpen(talk)
                    ? "text-attention"
                    : !words && "text-muted-foreground",
              )}
            >
              {words && talk.turn === "speaking" ? (
                <Said words={words} progress={talks.progress} />
              ) : (
                tells
              )}
            </p>
          )}
          {(waits || talk.error) && (
            <span className="-mx-3 -mb-1.5">
              <Help talk={talk} talks={talks} waits={waits} />
            </span>
          )}
        </div>
      )}
    </section>
  );
}
