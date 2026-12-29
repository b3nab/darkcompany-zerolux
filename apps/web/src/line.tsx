import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { kernelUrl, request } from "@zerolux/chat";
import type { Chat } from "@zerolux/chat";
import Counter from "./bits/Counter";

/**
 * Time as a line: each session, agent, person and room runs along it, left to right, up to now.
 * The last hour takes the most room and the morning the least, as rails seen from a train.
 */
const MIN = 60_000;
const DAY = 14 * 60 * MIN;
const NEAR = 40 * MIN;
/** Where a time falls, from 0 (the start of the day shown) to 1 (now). */
const place = (at: number, now: number) => {
  const ago = Math.max(0, Math.min(DAY, now - at));
  return 1 - Math.log1p(ago / NEAR) / Math.log1p(DAY / NEAR);
};
/** The time at a place of the line. */
const timeAt = (x: number, now: number) =>
  now - NEAR * Math.expm1((1 - x) * Math.log1p(DAY / NEAR));
const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

export type Stroke = {
  kind: "working" | "asks" | "failed" | "meeting";
  from: number;
  /** Null while it still holds. */
  to: number | null;
};
export interface Lines {
  sessions: Record<string, Stroke[]>;
  /** When something was said in a chat. */
  chats: Record<string, number[]>;
}
const empty: Lines = { sessions: {}, chats: {} };

/** What each session and chat did today, as the kernel saw it; read again as they change. */
export function useLines(chat: Chat, enabled: boolean) {
  const [lines, setLines] = useState<Lines>();
  const [now, setNow] = useState(Date.now);
  const changed = [
    ...chat.sessions.map((s) => `${s.id}${s.activity}${s.output_at}`),
    ...chat.approvals.map((a) => a.id + a.status),
    ...chat.conversations.map((c) => c.id + c.last_seq),
  ].join();
  useEffect(() => {
    if (!enabled) return;
    let shown = true;
    const at = Date.now();
    request<{ lines?: Lines }>(kernelUrl(), `/shift?from=${at - DAY}&to=${at}`)
      .then((said) => {
        if (!shown) return;
        setLines(said.lines ?? empty);
        setNow(Date.now());
      })
      .catch(() => {
        if (shown) setLines((was) => was ?? empty);
      });
    return () => {
      shown = false;
    };
  }, [changed, enabled]);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [enabled]);
  return { lines: lines ?? empty, loaded: !!lines, now };
}

/** The hours that fit, from now back. */
function hours(now: number, gap = 0.085) {
  const list: { at: number; x: number }[] = [];
  const quarter = 15 * MIN;
  let last = 0.955;
  for (
    let at = Math.floor(now / quarter) * quarter;
    at > now - DAY;
    at -= quarter
  ) {
    const x = place(at, now);
    const whole = new Date(at).getMinutes() === 0;
    if ((!whole && now - at > 50 * MIN) || last - x < gap || x < 0.03) continue;
    list.push({ at, x });
    last = x;
  }
  return list;
}

const Now = createContext(0);
export const NowAt = Now.Provider;

/** The head of the lines: the hours, and the time it is. */
export function Hours({ className }: { className?: string }) {
  const now = useContext(Now);
  const time = new Date(now);
  const [gap, setGap] = useState(0.085);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const seen = new ResizeObserver(([one]) =>
      setGap(Math.max(0.085, 46 / Math.max(1, one!.contentRect.width))),
    );
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);
  return (
    <div
      ref={box}
      className={cn(
        "relative h-full text-[11.5px] tabular-nums",
        // No room for the lines: none for their hours.
        gap > 0.5 && "invisible",
        className,
      )}
    >
      {hours(now, gap).map(({ at, x }) => (
        <span
          key={at}
          style={{ left: `${x * 100}%` }}
          className="absolute bottom-2 -translate-x-1/2 text-faint"
        >
          {clock(at)}
        </span>
      ))}
      <time className="absolute right-0 bottom-2 flex translate-x-1/2 items-baseline bg-background px-1.5 text-[12.5px] font-semibold">
        <Counter
          value={time.getHours()}
          minDigits={2}
          fontSize="1em"
          fade={0}
        />
        :
        <Counter
          value={time.getMinutes()}
          minDigits={2}
          fontSize="1em"
          fade={0}
        />
      </time>
    </div>
  );
}

/** The hours again, behind the lines: where one looks along to. */
export function Grid() {
  const now = useContext(Now);
  return (
    <>
      {hours(now).map(({ at, x }) => (
        <span
          key={at}
          style={{ left: `${x * 100}%` }}
          className="absolute inset-y-0 w-px bg-foreground/5"
        />
      ))}
      <span className="absolute inset-y-0 right-0 w-px bg-foreground/30" />
    </>
  );
}

const pc = (x: number) => `${(x * 100).toFixed(2)}%`;

/**
 * One line: thin while it rests, full where it worked, green where it works now, broken and
 * orange from when it stopped for the person. One started by another leaves that one's line.
 */
export function Track({
  strokes = [],
  said,
  unread = 0,
  people = 0,
  branch,
  thin,
}: {
  strokes?: Stroke[];
  said?: number[];
  unread?: number;
  /** In a room: a rail for each one in it. */
  people?: number;
  /** When it left the line above it. */
  branch?: number;
  /** As the line between two rows of a narrow list. */
  thin?: boolean;
}): ReactNode {
  const now = useContext(Now);
  const from = now - DAY;
  const all = strokes.filter((s) => (s.to ?? now) > from);
  const talk = (said ?? []).filter((at) => at > from);
  if (!all.length && !talk.length) return null;
  const y = "50%";
  const first = Math.min(
    ...all.map((s) => s.from),
    branch ?? Infinity,
    ...talk,
  );
  const end = all.at(-1);
  const w = thin ? 2 : 3;
  const lastAt = Math.max(...all.map((s) => s.to ?? now), ...talk);
  return (
    <svg
      aria-hidden
      className="absolute inset-0 h-full w-full overflow-visible"
      strokeLinecap="round"
    >
      {branch !== undefined && (
        <>
          <line
            x1={pc(place(branch, now))}
            x2={pc(place(branch, now))}
            y1="-50%"
            y2={y}
            strokeWidth={1.25}
            className="stroke-foreground/35"
          />
          <circle
            cx={pc(place(branch, now))}
            cy="-50%"
            r={3}
            strokeWidth={1.5}
            className="fill-background stroke-foreground/70"
          />
        </>
      )}
      <line
        x1={pc(place(first, now))}
        x2={pc(place(lastAt, now))}
        y1={y}
        y2={y}
        strokeWidth={1.25}
        className="stroke-foreground/20"
      />
      {all.map((s, i) => {
        const a = place(s.from, now),
          b = place(s.to ?? now, now),
          live = s.to === null;
        if (s.kind === "failed")
          return (
            <svg key={i} x={pc(a)} y={y} overflow="visible">
              <path
                d="M-3.5-3.5l7 7M3.5-3.5l-7 7"
                strokeWidth={2}
                className="fill-none stroke-destructive"
              />
            </svg>
          );
        if (s.kind === "meeting")
          return Array.from({ length: Math.min(4, people) }, (_, n) => {
            const lift = (n - (Math.min(4, people) - 1) / 2) * 4;
            return (
              <line
                key={`${i}.${n}`}
                x1={pc(a)}
                x2={pc(b)}
                y1={y}
                y2={y}
                transform={`translate(0 ${lift})`}
                strokeWidth={2}
                className="stroke-agent"
              />
            );
          });
        if (s.kind === "asks")
          return (
            <g key={i}>
              <line
                x1={pc(a)}
                x2={pc(b)}
                y1={y}
                y2={y}
                strokeWidth={2}
                strokeDasharray="1 6"
                className="stroke-human"
              />
              <circle
                cx={pc(a)}
                cy={y}
                r={4}
                strokeWidth={2.25}
                className="fill-background stroke-human"
              />
            </g>
          );
        return (
          <line
            key={i}
            x1={pc(a)}
            x2={pc(Math.max(b, a + 0.003))}
            y1={y}
            y2={y}
            strokeWidth={w}
            className={live ? "stroke-agent" : "stroke-foreground/60"}
          />
        );
      })}
      {talk.map((at, i) => {
        const x = pc(place(at, now));
        return (
          <line
            key={at}
            x1={x}
            x2={x}
            y1={y}
            y2={y}
            transform="translate(0 0)"
            strokeWidth={i >= talk.length - unread ? 7 : 5}
            className={
              i >= talk.length - unread
                ? "stroke-human"
                : "stroke-foreground/50"
            }
          />
        );
      })}
      {!thin && end?.to === null && end.kind === "working" && (
        <circle cx="100%" cy={y} r={4.5} className="fill-agent" />
      )}
    </svg>
  );
}

/** A line over the lines, where the pointer is, with its time. */
export function Cursor() {
  const now = useContext(Now);
  const [x, setX] = useState<number>();
  return (
    <span
      aria-hidden
      ref={(el) => {
        const area = el?.parentElement?.parentElement;
        if (!area || !el) return;
        const move = (e: PointerEvent) => {
          const box = el.getBoundingClientRect();
          const at = (e.clientX - box.left) / box.width;
          setX(
            at > 0.01 && at < 0.97 && e.pointerType === "mouse"
              ? at
              : undefined,
          );
        };
        const out = () => setX(undefined);
        area.addEventListener("pointermove", move);
        area.addEventListener("pointerleave", out);
        return () => {
          area.removeEventListener("pointermove", move);
          area.removeEventListener("pointerleave", out);
        };
      }}
      className="pointer-events-none absolute inset-0"
    >
      {x !== undefined && (
        <span
          style={{ left: pc(x) }}
          className="absolute inset-y-0 w-px bg-foreground/40"
        >
          <span className="sticky top-1.5 block w-max -translate-x-1/2 rounded-sm bg-foreground px-1.5 py-px text-[11.5px] text-background tabular-nums">
            {clock(timeAt(x, now))}
          </span>
        </span>
      )}
    </span>
  );
}
