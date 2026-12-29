import { useEffect, useMemo, useState } from "react";
import type { RefObject } from "react";
import { AnimatePresence, motion, useSpring } from "motion/react";
import { useReducedMotion } from "./motion";
import { cn } from "cn";
import type { SessionBlock } from "@zerolux/chat";

interface Turn {
  at: string;
  words: string;
  from: number | null;
  /** Null while it runs. */
  to: number | null;
  failed: boolean;
}

/** The session's turns: what one wrote, and how long it was worked on. */
function turnsOf(blocks: SessionBlock[], working: boolean): Turn[] {
  const turns: Turn[] = [];
  for (const block of blocks) {
    const time = Date.parse(block.time ?? "");
    if (block.kind === "input")
      turns.push({
        at: block.key.split(".")[0]!,
        words: block.text.trim().split("\n")[0]!,
        from: Number.isFinite(time) ? time : null,
        to: null,
        failed: false,
      });
    else {
      const last = turns.at(-1);
      if (!last) continue;
      if (Number.isFinite(time)) last.to = Math.max(time, last.from ?? time);
      if (block.kind === "turn") last.failed = block.status === "error";
    }
  }
  const last = turns.at(-1);
  if (last && working) last.to = null;
  return turns;
}

const spell = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 1
    ? "under a minute"
    : m < 60
      ? `${m} min`
      : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/**
 * The session's own line, under its name: a stretch for each thing one asked, as long as it
 * took. Where one reads is full; pointing at another says what it was, and pressing goes there.
 */
export function TurnLine({
  blocks,
  scroller,
  leave,
  working,
  asks,
}: {
  blocks: SessionBlock[];
  scroller: RefObject<HTMLDivElement | null>;
  /** The latest work is no longer followed: one goes to read elsewhere. */
  leave: () => void;
  working: boolean;
  asks: boolean;
}) {
  const turns = useMemo(() => turnsOf(blocks, working), [blocks, working]);
  const [here, setHere] = useState(turns.length - 1);
  const [peek, setPeek] = useState<number>();
  const still = useReducedMotion();
  const x = useSpring(0, { stiffness: 580, damping: 42, mass: 0.7 });
  const ats = turns.map((turn) => turn.at).join();
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      const top = box.getBoundingClientRect().top + 120;
      let at = 0;
      ats.split(",").forEach((key, i) => {
        const el = box.querySelector(`[data-at="${key}"]`);
        if (el && el.getBoundingClientRect().top <= top) at = i;
      });
      // At the end one is on the last, however short it is.
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 24)
        at = ats.split(",").length - 1;
      setHere(at);
    };
    const later = () => {
      frame ||= requestAnimationFrame(look);
    };
    look();
    box.addEventListener("scroll", later, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      box.removeEventListener("scroll", later);
    };
  }, [ats, scroller]);
  if (!turns.length) return <div className="h-px shrink-0 bg-border" />;
  const shown = peek === undefined ? undefined : turns[peek];
  const now = Date.now();
  return (
    <nav
      aria-label="Turns"
      className="relative z-10 flex h-3 shrink-0 items-center gap-[3px] px-3 md:px-5"
      onPointerLeave={() => setPeek(undefined)}
    >
      {turns.map((turn, i) => {
        // A turn without a timestamp still has a place to go to.
        const long =
          turn.from === null
            ? 1
            : Math.max(1, ((turn.to ?? now) - turn.from) / 60_000);
        const live = turn.to === null;
        return (
          <button
            key={turn.at}
            type="button"
            aria-label={turn.words}
            aria-current={i === here ? "step" : undefined}
            style={{ flexGrow: Math.sqrt(long) }}
            onPointerEnter={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const from =
                e.currentTarget.parentElement!.getBoundingClientRect();
              const to = Math.min(
                Math.max(12, r.left - from.left),
                Math.max(12, from.width - 332),
              );
              if (peek === undefined || still) x.jump(to);
              else x.set(to);
              setPeek(i);
            }}
            onFocus={() => setPeek(i)}
            onBlur={() => setPeek(undefined)}
            onClick={() => {
              const box = scroller.current;
              const to = box?.querySelector(`[data-at="${turn.at}"]`);
              if (!box || !to) return;
              leave();
              box.scrollTo({
                top:
                  box.scrollTop +
                  to.getBoundingClientRect().top -
                  box.getBoundingClientRect().top -
                  20,
                behavior: still ? "auto" : "smooth",
              });
            }}
            className="group/turn flex h-3 min-w-1.5 basis-0 items-center outline-none"
          >
            <span
              className={cn(
                "h-[3px] w-full rounded-full bg-foreground/15 transition-[height,background-color] duration-150 group-hover/turn:h-1.5 group-hover/turn:bg-foreground/45 group-focus-visible/turn:h-1.5",
                i === here && "bg-foreground/75",
                turn.failed && "bg-destructive/60",
                live && working && !asks && "bg-agent",
                live && asks && "bg-human",
              )}
            />
          </button>
        );
      })}
      <AnimatePresence>
        {shown && (
          <motion.div
            aria-hidden
            style={{ x }}
            initial={still ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: still ? 0 : 0.14 }}
            className="pointer-events-none absolute top-full left-0 mt-1.5 flex w-80 flex-col gap-1 rounded-lg bg-foreground px-3 py-2 text-background"
          >
            <span className="line-clamp-2 text-[13.5px] leading-5">
              {shown.words}
            </span>
            {shown.from !== null && (
              <span className="text-[12px] tabular-nums opacity-65">
                {clock(shown.from)}, {spell((shown.to ?? now) - shown.from)}
                {shown.to === null && " so far"}
              </span>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </nav>
  );
}
