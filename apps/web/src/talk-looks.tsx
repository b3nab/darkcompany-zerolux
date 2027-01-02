import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { cn } from "cn";
import { talkOpen, talkState, useTalk, useTalks } from "@zerolux/chat";
import type { Talk, Talks } from "@zerolux/chat";
import { Presence } from "./talk-presence";
import { useReducedMotion } from "./motion";

/** One of a talk's round controls. */
function Round({
  label,
  on,
  tone,
  small,
  onClick,
  children,
}: {
  label: string;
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
      title={label}
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "grid shrink-0 place-items-center rounded-full transition-[background-color,scale] duration-150 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-96 [&>svg]:stroke-[1.7]",
        small ? "size-8 [&>svg]:size-4" : "size-11 [&>svg]:size-5",
        tone === "end"
          ? "bg-destructive text-destructive-foreground hover:brightness-110"
          : tone === "off"
            ? "bg-destructive/12 text-destructive hover:bg-destructive/18"
            : on
              ? "bg-foreground/16"
              : "bg-foreground/7 hover:bg-foreground/12",
      )}
    >
      {children}
    </button>
  );
}

function Mute({
  talk,
  talks,
  small,
}: {
  talk: Talk;
  talks: Talks;
  small?: boolean;
}) {
  return (
    <Round
      small={small}
      label={talk.muted ? "Unmute" : "Mute"}
      on={talk.muted}
      tone={talk.muted ? "off" : undefined}
      onClick={() => talks.mute(!talk.muted)}
    >
      {talk.muted ? <MicOffIcon /> : <MicIcon />}
    </Round>
  );
}
function Silence({
  talk,
  talks,
  small,
}: {
  talk: Talk;
  talks: Talks;
  small?: boolean;
}) {
  return (
    <Round
      small={small}
      label={talk.silent ? "Read answers aloud" : "Only write answers"}
      on={talk.silent}
      onClick={() => talks.silence(!talk.silent)}
    >
      {talk.silent ? <VolumeXIcon /> : <Volume2Icon />}
    </Round>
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
        one.style.opacity = (ends[i - 1] ?? 0) <= at ? "1" : "0.32";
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

/** As a presence: over the end of the conversation, with the words large under one's eyes. */
export function PresenceDock({ working }: { working: boolean }) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  const words =
    talk.turn === "speaking" || talk.turn === "sending"
      ? talk.words
      : undefined;
  return (
    <div
      data-talk={talk.turn}
      data-muted={talk.muted || undefined}
      role="group"
      aria-label="Talk"
      className="-mb-2 flex flex-col items-center gap-4 bg-[linear-gradient(to_top,var(--color-background)_84%,transparent)] px-5 pt-14 pb-5"
    >
      <p
        className={cn(
          "flex min-h-14 max-w-150 items-end justify-center text-center text-[20px] leading-7 text-balance",
          talk.error
            ? "text-destructive"
            : talk.asks && talkOpen(talk)
              ? "text-attention"
              : !words && "text-[15px] text-faint",
        )}
      >
        {words ? (
          talk.turn === "speaking" ? (
            <Said key={words} words={words} progress={talks.progress} />
          ) : (
            <span className="text-muted-foreground">{words}</span>
          )
        ) : talk.turn === "hearing" ? (
          ""
        ) : (
          talkState(talk)
        )}
      </p>
      <div className="flex items-center gap-4">
        <Mute talk={talk} talks={talks} />
        <Presence
          talk={talk}
          talks={talks}
          size={92}
          working={working}
          onClick={talk.turn === "speaking" ? talks.skip : undefined}
        />
        <Silence talk={talk} talks={talks} />
        <span data-talk-end className="contents">
          <Round label="End" tone="end" onClick={talks.end}>
            <PhoneOffIcon />
          </Round>
        </span>
      </div>
    </div>
  );
}

const PLACE = "zerolux-talk-place";
/**
 * In a card of its own, where its person puts it: the same place whatever is open, and the
 * conversation and its box are as they always are.
 */
export function TalkCard({
  mark,
  title,
  working,
  open,
  waits,
}: {
  mark: ReactNode;
  title: string;
  working: boolean;
  /** Goes to its session. */
  open: () => void;
  waits?: { title: string; open: () => void };
}) {
  const talk = useTalk();
  const talks = useTalks();
  const [at, setAt] = useState<{ x: number; y: number }>(() => {
    try {
      return (
        JSON.parse(localStorage.getItem(PLACE) ?? "null") ?? { x: 92, y: 104 }
      );
    } catch {
      return { x: 92, y: 104 };
    }
  });
  const held = useRef<{ x: number; y: number }>(null);
  if (!talk || !talks) return null;
  const words =
    talk.turn === "speaking" || talk.turn === "sending"
      ? talk.words
      : undefined;
  return (
    <section
      aria-label={`Talk with ${title}`}
      data-talk={talk.turn}
      data-talk-card
      data-muted={talk.muted || undefined}
      style={{ right: at.x, bottom: at.y }}
      className="fixed z-40 flex w-76 animate-in flex-col overflow-hidden rounded-2xl border bg-popover shadow-[0_18px_50px_-18px_rgb(0_0_0/.45)] duration-200 fade-in slide-in-from-bottom-2"
    >
      <header
        onPointerDown={(event) => {
          if ((event.target as Element).closest("button")) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          held.current = { x: event.clientX + at.x, y: event.clientY + at.y };
        }}
        onPointerMove={(event) => {
          if (!held.current) return;
          setAt({
            x: Math.min(
              innerWidth - 320,
              Math.max(8, held.current.x - event.clientX),
            ),
            y: Math.min(
              innerHeight - 220,
              Math.max(36, held.current.y - event.clientY),
            ),
          });
        }}
        onPointerUp={() => {
          held.current = null;
          localStorage.setItem(PLACE, JSON.stringify(at));
        }}
        className="flex h-11 cursor-grab touch-none items-center gap-2 px-3.5 active:cursor-grabbing"
      >
        <button
          type="button"
          onClick={open}
          title={`Go to ${title}`}
          className="-ml-1.5 flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-[13px] font-medium hover:bg-accent"
        >
          {mark}
          <span className="truncate">{title}</span>
        </button>
      </header>
      <div className="flex h-19 items-center gap-3.5 px-3.5">
        <Presence talk={talk} talks={talks} size={52} working={working} />
        <p
          className={cn(
            "line-clamp-3 min-w-0 flex-1 text-[14px] leading-[1.45]",
            talk.error
              ? "text-destructive"
              : talk.asks && talkOpen(talk)
                ? "text-attention"
                : !words && "text-muted-foreground",
          )}
        >
          {words && talk.turn === "speaking" ? (
            <Said key={words} words={words} progress={talks.progress} />
          ) : (
            (words ??
            (talk.turn === "hearing" ? "Listening to you" : talkState(talk)))
          )}
        </p>
      </div>
      {waits && (
        <button
          type="button"
          onClick={waits.open}
          className="mx-2 mb-1 truncate rounded-lg px-2 py-1.5 text-left text-[13px] text-attention hover:bg-accent"
        >
          {waits.title} waits for you
        </button>
      )}
      <footer className="flex items-center gap-2 px-3 pt-1 pb-3">
        <Mute talk={talk} talks={talks} small />
        <Silence talk={talk} talks={talks} small />
        <span className="flex-1" />
        <button
          type="button"
          data-talk-end
          onClick={talks.end}
          className="h-8 rounded-full bg-destructive/10 px-3.5 text-[13px] font-medium text-destructive hover:bg-destructive/16"
        >
          End
        </button>
      </footer>
    </section>
  );
}
