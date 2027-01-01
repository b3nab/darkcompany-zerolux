import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { HandIcon, MicOffIcon } from "lucide-react";
import { cn } from "cn";
import type { Seat, Subtitle, Track } from "@zerolux/chat";
import type { Actor } from "./api";
import { ActorMark } from "@/components/presence";
import { Working } from "@/components/working";

const GAP = 10;
/** How narrow and how wide a tile gets, as its width over its height. */
const NARROW = 0.8;
const WIDE = 1.6;

/** Smaller than this nobody is told apart: the room scrolls instead. */
const LEAST = { width: 150, height: 104 };

/** The largest tiles that let `count` of them stand in a space, and whether they all do. */
export function fit(count: number, width: number, height: number) {
  let best = { width: 0, height: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    let w = (width - GAP * (columns - 1)) / columns;
    let h = (height - GAP * (rows - 1)) / rows;
    if (w <= 0 || h <= 0) continue;
    if (w / h > WIDE) w = h * WIDE;
    if (w / h < NARROW) h = w / NARROW;
    if (w * h > best.width * best.height) best = { width: w, height: h };
  }
  return best.height < LEAST.height
    ? { size: LEAST, whole: false }
    : {
        size: {
          width: Math.floor(best.width),
          height: Math.floor(best.height),
        },
        whole: true,
      };
}

/** What an agent in the room is up to, when it is not speaking. */
export interface AgentDoing {
  /** It works on what was said. */
  working?: boolean;
  /** It does not answer: in a word where it is small, else why and what one does about it. */
  silent?: { word: string; why: ReactNode };
}

/** An element's size, followed; nothing before it is measured. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, ...size };
}

/**
 * Everyone in the room, each in a tile of their own with or without a camera, as large as they
 * all fit. A shared screen takes the room, and the tiles go in a line beside or under it.
 */
export function Stage({
  seats,
  invited,
  actor,
  doing,
  beside: empty,
}: {
  seats: Seat[];
  /** Those brought in that are not here yet. */
  invited: string[];
  actor: (id: string) => Actor | undefined;
  doing?: (id: string) => AgentDoing | undefined;
  /** What fills an empty place beside them. */
  beside?: ReactNode;
}) {
  const { ref, width, height } = useSize();
  const screens = seats.filter((seat) => seat.screen);
  const count = seats.length + invited.length + (empty ? 1 : 0);
  const tiles = (size: { width: number; height: number }) => (
    <>
      {seats.map((seat) => (
        <Tile
          key={seat.identity}
          seat={seat}
          actor={actor(seat.actorId)}
          doing={doing?.(seat.actorId)}
          size={size}
        />
      ))}
      {invited.map((id) => (
        <Invited key={id} actor={actor(id)} size={size} />
      ))}
      {empty && (
        <li
          style={size}
          className={cn(
            "relative shrink-0 border border-dashed border-input",
            round(size),
          )}
        >
          {empty}
        </li>
      )}
    </>
  );
  const all = fit(count, width, height);
  // The line stands beside the screen where the space is wide, under it where it is not.
  const beside = width > height * 1.45;
  const strip = beside
    ? { width: 176, height: 124 }
    : { width: 156, height: 110 };
  return (
    <div ref={ref} className="relative min-h-0 flex-1">
      {width > 0 &&
        (screens.length ? (
          <div
            className={cn(
              "absolute inset-0 flex gap-2.5",
              !beside && "flex-col",
            )}
          >
            <div className="flex min-h-0 min-w-0 flex-1 gap-2.5">
              {screens.map((seat) => (
                <figure
                  key={seat.identity}
                  data-screen
                  className="relative min-w-0 flex-1 overflow-hidden rounded-[20px] bg-foreground/5"
                >
                  <Media
                    track={seat.screen!}
                    kind="video"
                    className="object-contain"
                  />
                  <Name>
                    {actor(seat.actorId)?.name ?? "Guest"}
                    <span className="font-normal text-faint"> · screen</span>
                  </Name>
                </figure>
              ))}
            </div>
            <ul
              aria-label="In the room"
              className={cn(
                "flex shrink-0 gap-2.5",
                beside
                  ? "flex-col justify-center-safe overflow-y-auto"
                  : "justify-center-safe overflow-x-auto",
              )}
            >
              {tiles(strip)}
            </ul>
          </div>
        ) : (
          <ul
            aria-label="In the room"
            className={cn(
              "absolute inset-0 flex flex-wrap content-center-safe justify-center gap-2.5",
              // A scrollbar takes width the tiles were counted on.
              all.whole ? "overflow-hidden" : "overflow-y-auto",
            )}
          >
            {tiles(all.size)}
          </ul>
        ))}
    </div>
  );
}

/** One person or agent: their camera, else their mark, lit while they speak. */
function Tile({
  seat,
  actor,
  doing,
  size,
}: {
  seat: Seat;
  actor?: Actor;
  doing?: AgentDoing;
  size: { width: number; height: number };
}) {
  return (
    <li
      data-speaking={seat.speaking || undefined}
      style={size}
      className={cn(
        "relative shrink-0 overflow-hidden bg-foreground/5",
        round(size),
      )}
    >
      {seat.camera ? (
        <Media
          track={seat.camera}
          kind="video"
          // People see themselves as in a mirror.
          className={cn("object-cover", seat.local && "-scale-x-100")}
        />
      ) : (
        <Face
          kind={actor?.kind === "agent" ? "agent" : "human"}
          name={actor?.name ?? "?"}
          size={size}
          raised={!!doing?.silent && size.height >= 200}
        />
      )}
      {/* Over the camera too. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0 rounded-[inherit] border-2 transition-colors duration-150",
          seat.speaking ? "border-agent" : "border-transparent",
        )}
      />
      {seat.hand && (
        <span
          aria-label="Hand raised"
          className="absolute top-3 right-3 grid size-7 place-items-center rounded-full bg-human text-background"
        >
          <HandIcon className="size-3.5" />
        </span>
      )}
      <Name>
        {!seat.microphone && (
          <MicOffIcon
            aria-label="Muted"
            className="mr-1.5 inline size-3.5 -translate-y-px text-destructive"
          />
        )}
        {actor?.name ?? "Guest"}
        {seat.local && <span className="font-normal text-faint"> · you</span>}
        {doing?.silent && size.height < 200 && (
          <span className="font-normal text-attention">
            {" "}
            · {doing.silent.word}
          </span>
        )}
        {doing?.working && !doing.silent && !seat.speaking && (
          <Working
            label="Thinking"
            className="ml-2 inline-block align-middle"
          />
        )}
      </Name>
      {doing?.silent && size.height >= 200 && (
        <div
          role="alert"
          className="absolute inset-x-2.5 bottom-12 flex flex-col items-center gap-2 text-center"
        >
          {doing.silent.why}
        </div>
      )}
    </li>
  );
}

/** Someone brought into the meeting that is not in the room yet. */
function Invited({
  actor,
  size,
}: {
  actor?: Actor;
  size: { width: number; height: number };
}) {
  return (
    <li
      data-invited
      style={size}
      className={cn(
        "relative shrink-0 border border-dashed border-input",
        round(size),
      )}
    >
      <div className="opacity-60">
        <Face
          kind={actor?.kind === "human" ? "human" : "agent"}
          name={actor?.name ?? "?"}
          size={size}
        />
      </div>
      <Name>
        {actor?.name ?? "Agent"}
        <span className="font-normal text-faint"> · invited</span>
      </Name>
    </li>
  );
}

/** Rounder where there is more of it. */
const round = ({ height }: { height: number }) =>
  height < 160 ? "rounded-2xl" : "rounded-[26px]";

/** A mark in the middle of its tile, as large as the tile asks. */
function Face({
  kind,
  name,
  size,
  raised,
}: {
  kind: "human" | "agent";
  name: string;
  size: { width: number; height: number };
  /** Something is said under it. */
  raised?: boolean;
}) {
  const side = Math.round(
    Math.min(104, Math.max(40, Math.min(size.width, size.height) * 0.3)),
  );
  return (
    <span
      className="absolute inset-0 grid place-items-center"
      style={{
        paddingBottom: raised ? size.height * 0.24 : size.height < 160 ? 20 : 0,
      }}
    >
      <span
        className="grid [&>span]:size-full [&>span]:text-[length:inherit]"
        style={{ width: side, height: side, fontSize: side * 0.38 }}
      >
        <ActorMark kind={kind} name={name} />
      </span>
    </span>
  );
}

function Name({ children }: { children: ReactNode }) {
  return (
    <span className="absolute bottom-2.5 left-2.5 max-w-[calc(100%-1.25rem)] truncate rounded-full bg-background/80 px-2.5 py-1 text-[13px] leading-4.5 font-medium">
      {children}
    </span>
  );
}

/** The latest words said in the room, each with who said it, in a place that is always theirs. */
export function Subtitles({
  lines,
  actor,
}: {
  lines: Subtitle[];
  actor: (id: string) => Actor | undefined;
}) {
  return (
    <div className="mt-3 flex h-19 shrink-0 flex-col items-center justify-end">
      <div
        aria-live="polite"
        className={cn(
          "flex max-h-full w-fit max-w-180 flex-col justify-end gap-1 overflow-hidden rounded-2xl px-4 py-2.5",
          lines.length > 0 && "bg-card ring-1 ring-border",
        )}
      >
        {lines.slice(-2).map((line) => {
          const who = line.actorId ? actor(line.actorId) : undefined;
          return (
            <p key={line.id} className="line-clamp-2 text-[15px] leading-5.5">
              {who && <span className="mr-2 font-medium">{who.name}</span>}
              {line.text}
            </p>
          );
        })}
      </div>
    </div>
  );
}

/** Plays a LiveKit track in its own element, for as long as it is shown. */
export function Media({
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
      className={cn("absolute inset-0 size-full", className)}
    />
  ) : (
    <audio ref={ref} autoPlay />
  );
}
