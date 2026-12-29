import { useEffect, useRef, useState } from "react";
import { HandIcon, MicOffIcon } from "lucide-react";
import { cn } from "cn";
import type { Seat, Subtitle } from "@zerolux/chat";
import type { Actor } from "./api";
import { ActorMark } from "@/components/presence";

type Turn = { from: number; to: number | null };
const LEAST = 40_000;
const MOST = 4 * 60_000;

/** Each one in the room as a line, full where they speak: who has the floor, who had it, who waits. */
export function Voices({
  seats,
  invited,
  words,
  actor,
}: {
  seats: Seat[];
  /** Agents brought in that are not here yet. */
  invited: string[];
  /** The latest words said, each with who said them. */
  words: Subtitle[];
  actor: (id: string) => Actor | undefined;
}) {
  const heard = useRef(new Map<string, Turn[]>());
  const since = useRef(Date.now());
  const last = useRef(new Map<string, string>());
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, []);
  for (const seat of seats) {
    const turns = heard.current.get(seat.identity) ?? [];
    const open = turns.at(-1)?.to === null ? turns.at(-1) : undefined;
    if (seat.speaking && !open) turns.push({ from: Date.now(), to: null });
    if (!seat.speaking && open) open.to = Date.now();
    heard.current.set(
      seat.identity,
      turns.filter((turn) => (turn.to ?? now) > now - MOST),
    );
  }
  for (const line of words)
    if (line.actorId) last.current.set(line.actorId, line.text);
  const long = Math.min(MOST, Math.max(LEAST, now - since.current));
  const x = (at: number) =>
    `${(Math.max(0, 1 - (now - at) / long) * 100).toFixed(2)}%`;
  return (
    <ul
      aria-label="In the room"
      className="relative flex min-h-0 flex-1 flex-col justify-center"
    >
      {seats.map((seat) => {
        const who = actor(seat.actorId);
        const said = last.current.get(seat.actorId);
        const current = words.some((line) => line.actorId === seat.actorId);
        return (
          <li
            key={seat.identity}
            className="flex max-h-28 min-h-14 flex-1 items-center"
          >
            <span className="flex w-44 shrink-0 items-center gap-3 max-sm:w-28">
              <ActorMark
                kind={who?.kind === "agent" ? "agent" : "human"}
                name={who?.name ?? "?"}
                className="size-9 text-[14px]"
              />
              <span className="flex min-w-0 flex-col">
                <span
                  className={cn(
                    "truncate text-[15px]",
                    seat.speaking && "font-semibold",
                  )}
                >
                  {who?.name ?? "Guest"}
                </span>
                {(seat.local || !seat.microphone) && (
                  <span className="flex items-center gap-1 text-[12.5px] text-faint">
                    {!seat.microphone && (
                      <MicOffIcon aria-label="Muted" className="size-3" />
                    )}
                    {seat.local ? "You" : "Muted"}
                  </span>
                )}
              </span>
            </span>
            <span className="relative mr-3 h-full min-w-0 flex-1">
              <svg
                aria-hidden
                className="absolute inset-0 h-full w-full overflow-visible"
                strokeLinecap="round"
              >
                <line
                  x1="0"
                  x2="100%"
                  y1="50%"
                  y2="50%"
                  className="stroke-foreground/15"
                />
                {heard.current.get(seat.identity)?.map((turn) => (
                  <line
                    key={turn.from}
                    x1={x(turn.from)}
                    x2={x(turn.to ?? now)}
                    y1="50%"
                    y2="50%"
                    strokeWidth={6}
                    className={
                      turn.to === null ? "stroke-agent" : "stroke-foreground/55"
                    }
                  />
                ))}
                {seat.speaking && (
                  <circle cx="100%" cy="50%" r={7} className="fill-agent" />
                )}
              </svg>
              {seat.hand && (
                <span
                  aria-label="Hand raised"
                  className="absolute top-1/2 right-0 grid size-7 translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-human text-background"
                >
                  <HandIcon className="size-3.5" />
                </span>
              )}
              {said && (
                <span
                  aria-live={current ? "polite" : "off"}
                  className={cn(
                    "absolute top-[calc(50%+0.7rem)] right-0 max-w-full truncate text-[13.5px] transition-colors",
                    current ? "text-foreground" : "text-faint",
                  )}
                >
                  {said}
                </span>
              )}
            </span>
          </li>
        );
      })}
      {invited.map((id) => (
        <li
          key={id}
          data-invited
          className="flex max-h-28 min-h-14 flex-1 items-center opacity-60"
        >
          <span className="flex w-44 shrink-0 items-center gap-3 max-sm:w-28">
            <ActorMark
              kind="agent"
              name={actor(id)?.name ?? "?"}
              className="size-9 text-[14px]"
            />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[15px]">
                {actor(id)?.name ?? "Agent"}
              </span>
              <span className="text-[12.5px] text-faint">Coming</span>
            </span>
          </span>
          <span className="mr-3 flex-1 border-t border-dashed border-foreground/25" />
        </li>
      ))}
    </ul>
  );
}
