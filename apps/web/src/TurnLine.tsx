import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { AnimatePresence, motion, useSpring } from "motion/react";
import { useReducedMotion } from "./motion";
import { cn } from "cn";
import { turnLeast, turnWeight } from "@zerolux/chat";
import type { Turn } from "@zerolux/chat";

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
 * More than fit go on past its edges.
 */
export function TurnLine({
  turns,
  scroller,
  leave,
  backTo,
  working,
  asks,
}: {
  turns: Turn[];
  scroller: RefObject<HTMLDivElement | null>;
  /** The latest work is no longer followed: one goes to read elsewhere. */
  leave: () => void;
  /** Reads the record back to a turn that is not on screen yet. */
  backTo: (at: number) => Promise<unknown>;
  working: boolean;
  asks: boolean;
}) {
  const [here, setHere] = useState(turns.length - 1);
  const [peek, setPeek] = useState<number>();
  // The turn one goes to, while the work before it is read.
  const [going, setGoing] = useState<number>();
  const still = useReducedMotion();
  const x = useSpring(0, { stiffness: 580, damping: 42, mass: 0.7 });
  const line = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const ats = turns.map((turn) => turn.at).join();
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const all = ats ? ats.split(",") : [];
    const drawn = new Map<string, Element>();
    const place = (at: string) => {
      const known = drawn.get(at);
      if (known?.isConnected) return known;
      const found = box.querySelector(`[data-at="${at}"]`);
      if (found) drawn.set(at, found);
      return found;
    };
    let frame = 0;
    const look = () => {
      frame = 0;
      // At the end one is on the last, however short it is.
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 24)
        return setHere(all.length - 1);
      const top = box.getBoundingClientRect().top + 120;
      let at = all.length - 1;
      // From the latest up, to the first that began above what is read: before the ones on
      // screen are those not read yet, and the first of these is the one read into.
      while (at > 0) {
        const el = place(all[at]!);
        if (!el || el.getBoundingClientRect().top <= top) break;
        at--;
      }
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
  // Where one reads stays in sight, among more turns than fit.
  const at =
    going === undefined ? here : turns.findIndex((t) => t.at === going);
  useEffect(() => {
    const row = strip.current;
    const one = row?.children[at] as HTMLElement | undefined;
    if (!row || !one || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = one.offsetLeft + one.offsetWidth / 2 - row.clientWidth / 2;
  }, [at, ats]);
  const show = (el: Element) => {
    const box = scroller.current!;
    const away = () =>
      el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    const off = () => away() - 20;
    const far = Math.abs(away()) > 3 * box.clientHeight;
    box.scrollTo({
      top: box.scrollTop + off(),
      behavior: still || far ? "auto" : "smooth",
    });
    // What is far is as tall as guessed until it is drawn: it is gone to again as it is.
    let left = far ? 12 : 0;
    const settle = () => {
      if (!left-- || !el.isConnected) return;
      if (Math.abs(off()) > 1) box.scrollTop += off();
      requestAnimationFrame(settle);
    };
    requestAnimationFrame(settle);
  };
  const go = async (turn: Turn) => {
    const find = () =>
      scroller.current?.querySelector(`[data-at="${turn.at}"]`);
    leave();
    const there = find();
    if (there) return show(there);
    setGoing(turn.at);
    await backTo(turn.at);
    // What was read is drawn by the next frame.
    requestAnimationFrame(() => {
      setGoing((now) => (now === turn.at ? undefined : now));
      const read = find();
      if (read) show(read);
    });
  };
  if (!turns.length) return <div className="h-px shrink-0 bg-border" />;
  const now = Date.now();
  const told = going === undefined ? peek : at;
  const shown = told === undefined ? undefined : turns[told];
  const point = (i: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const from = line.current!.getBoundingClientRect();
    const to = Math.min(
      Math.max(12, r.left - from.left),
      Math.max(12, from.width - 332),
    );
    if (peek === undefined || still) x.jump(to);
    else x.set(to);
    setPeek(i);
  };
  return (
    <nav
      ref={line}
      aria-label="Turns"
      className="relative z-10 shrink-0"
      onPointerLeave={() => setPeek(undefined)}
    >
      <div
        ref={strip}
        className="relative flex h-3 items-center gap-[3px] overflow-x-auto px-3 [scrollbar-width:none] md:px-5"
        onKeyDown={(e) => {
          // One stop for the keyboard, and the arrows go through them.
          const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          const all = strip.current!.children;
          const next = by && all[[...all].indexOf(e.target as Element) + by];
          if (!next) return;
          e.preventDefault();
          (next as HTMLElement).focus();
        }}
      >
        {turns.map((turn, i) => {
          // A turn without a timestamp still has a place to go to.
          const weight = turnWeight(turn, now);
          const live = turn.to === null;
          return (
            <button
              key={turn.at}
              type="button"
              aria-label={turn.words}
              aria-current={i === at ? "step" : undefined}
              tabIndex={i === at ? 0 : -1}
              style={{ flexGrow: weight, minWidth: turnLeast(weight) }}
              onPointerEnter={(e) => point(i, e.currentTarget)}
              onFocus={(e) => point(i, e.currentTarget)}
              onBlur={() => setPeek(undefined)}
              onClick={() => void go(turn)}
              className="group/turn flex h-3 basis-0 items-center outline-none"
            >
              <span
                className={cn(
                  "h-[3px] w-full rounded-full bg-foreground/15 transition-[height,background-color] duration-150 group-hover/turn:h-1.5 group-hover/turn:bg-foreground/45 group-focus-visible/turn:h-1.5",
                  i === at && "bg-foreground/75",
                  turn.failed && "bg-destructive/60",
                  live && working && !asks && "bg-agent",
                  live && asks && "bg-human",
                )}
              />
            </button>
          );
        })}
      </div>
      <AnimatePresence>
        {shown && (
          <motion.div
            role={going === undefined ? undefined : "status"}
            aria-hidden={going === undefined}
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
            {going !== undefined ? (
              <span className="text-[12px] opacity-65">
                Reading earlier work
              </span>
            ) : shown.from !== null ? (
              <span className="text-[12px] tabular-nums opacity-65">
                {clock(shown.from)}, {spell((shown.to ?? now) - shown.from)}
                {shown.to === null && " so far"}
              </span>
            ) : null}
          </motion.div>
        )}
      </AnimatePresence>
    </nav>
  );
}
