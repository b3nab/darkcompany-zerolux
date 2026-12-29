import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ListCollapseIcon,
  UsersIcon,
} from "lucide-react";
import { cn } from "cn";
import {
  folderName,
  harnessLabels,
  plainLine,
  useSessionSummary,
  requestLine,
  sessionName,
  useDayLines,
  useMeetings,
} from "@zerolux/chat";
import type { Chat, ChatSession, Stroke } from "@zerolux/chat";
import { useSpokenSessions } from "./session-output";
import type { Actor } from "./api";
import { MD, useMedia } from "./media";
import { scrollBehavior } from "./motion";
import { stored } from "./stored";
import RubberSegment from "./bits/RubberSegment";
import { ActorMark } from "@/components/presence";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WEEK = 7;

const zooms = { hours: 132, days: 40, weeks: 11 } as const;
type Zoom = keyof typeof zooms;
const zoomKept = stored<Zoom>(
  "zerolux-timeline",
  "days",
  (kept): kept is Zoom => typeof kept === "string" && kept in zooms,
);
const foldedKept = stored<string[]>(
  "zerolux-timeline-folded",
  [],
  (kept): kept is string[] => Array.isArray(kept),
);

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const dayName = (at: number, now: number) => {
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  return days === 0
    ? "Today"
    : days === 1
      ? "Yesterday"
      : new Date(at).toLocaleDateString(undefined, {
          weekday: "long",
          day: "numeric",
          month: "long",
        });
};
const spell = (ms: number) => {
  const m = Math.max(1, Math.round(ms / MIN));
  return m < 60
    ? `${m} min`
    : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`;
};

/** How many worked at once, as steps: the line of someone with several sessions is as thick. */
function together(all: Stroke[], now: number) {
  const edges = all
    .filter((one) => one.kind === "working" || one.kind === "meeting")
    .flatMap((one) => [
      { at: one.from, by: 1 },
      { at: one.to ?? now, by: -1 },
    ])
    .sort((a, b) => a.at - b.at || a.by - b.by);
  const steps: { from: number; to: number; many: number }[] = [];
  let many = 0;
  edges.forEach(({ at, by }, i) => {
    many += by;
    const next = edges[i + 1];
    if (many > 0 && next && next.at > at)
      steps.push({ from: at, to: next.at, many });
  });
  return steps;
}

interface Row {
  key: string;
  depth: number;
  mark: ReactNode;
  title: string;
  about: string;
  to: string;
  strokes: Stroke[];
  said?: number[];
  /** Why its session last stopped on an error, when it said, and the stroke that is of. */
  failed?: { why: string; at: Stroke };
  /** An actor's: its sessions under it, drawn as one line. */
  whole?: boolean;
  under?: number;
  now?: {
    text: string;
    tone?: "asks" | "failed";
    /** At work: its latest words say it, as they come. */
    working?: ChatSession;
  };
  strong?: boolean;
}

/**
 * What everyone did and when, along one line of time that goes back as far as one scrolls:
 * people, their agents and each session of theirs, up to now and what each says at this moment.
 */
export function Timeline({
  chat,
  actors,
  open,
}: {
  chat: Chat;
  actors: Actor[];
  /** Shows who someone is. */
  open: (actor: Actor) => void;
}) {
  const navigate = useNavigate();
  const phone = !useMedia(MD);
  const names = phone ? 148 : 248;
  const after = phone ? 36 : 336;
  const zoom = zoomKept.use();
  const folded = foldedKept.use();
  const [weeks, setWeeks] = useState(1);
  const days = weeks * WEEK;
  const { lines, known, now } = useDayLines(chat, true, days * DAY);
  const { meetings } = useMeetings(true);
  const start = midnight(now) - (days - 1) * DAY;
  const perHour = zooms[zoom];
  const width = ((now - start) / HOUR) * perHour;
  const x = (at: number) => ((Math.max(start, at) - start) / HOUR) * perHour;
  const view = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState({ left: 0, width: 1 });
  const [tip, setTip] = useState<{ x: number; y: number; body: ReactNode }>();

  const spoken = useSpokenSessions(chat.sessions);
  const rows = useMemo(() => {
    const of = (session: ChatSession) => lines.sessions[session.id] ?? [];
    const shown = spoken.filter((s) => !s.archived_at || of(s).length);
    const session = (s: ChatSession, depth: number): Row => {
      const asks = chat.approvals.find(
        (a) => a.session_id === s.id && a.status === "pending",
      );
      const strokes = of(s);
      // What a session says of its failure is of the turn it last stopped on: its last
      // failed stroke, while nothing it did since has ended. Not what it needs now, and
      // not an earlier failure while its lines lag behind it.
      const last = strokes.findLastIndex((one) => one.kind === "failed");
      const why = s.last_turn === "error" ? s.last_failure : undefined;
      return {
        key: s.id,
        depth,
        mark: <HarnessMark harness={s.harness} className="size-4.5" />,
        title: s.title || sessionName(s, actors),
        about: `${harnessLabels[s.harness]}, ${folderName(s.workspace)}`,
        to: `/console/${s.id}`,
        strokes,
        failed:
          why &&
          last >= 0 &&
          strokes.slice(last + 1).every((one) => one.to === null)
            ? { why, at: strokes[last]! }
            : undefined,
        now: asks
          ? { text: requestLine(asks), tone: "asks" }
          : s.activity === "working"
            ? {
                text: s.summary ? plainLine(s.summary) : "Working",
                working: s,
              }
            : undefined,
      };
    };
    const latest = (s: ChatSession) => s.output_at ?? s.created_at;
    const actorRow = (
      actor: Actor,
      depth: number,
      own: ChatSession[],
    ): Row => ({
      key: `actor:${actor.id}`,
      depth,
      mark: (
        <ActorMark
          kind={actor.kind}
          name={actor.name}
          className="size-5.5 text-[11px]"
        />
      ),
      title: actor.name,
      about: actor.kind === "human" ? "" : "Agent",
      to: `/org?actor=${actor.id}`,
      strokes: own.flatMap(of),
      whole: true,
      under: own.length,
      strong: true,
    });
    return actors
      .filter((actor) => actor.kind === "human")
      .flatMap((person) => {
        const alone = shown
          .filter((s) => s.owner_id === person.id && !s.actor_id)
          .sort((a, b) => latest(b) - latest(a));
        const agents = actors.filter((a) => a.owner_id === person.id);
        const top = actorRow(person, 0, alone);
        return [
          top,
          ...(folded.includes(top.key) ? [] : alone.map((s) => session(s, 1))),
          ...agents.flatMap((agent) => {
            const own = shown
              .filter((s) => s.actor_id === agent.id)
              .sort((a, b) => latest(b) - latest(a));
            const row = actorRow(agent, 0, own);
            return [
              row,
              ...(folded.includes(row.key)
                ? []
                : own.map((s) => session(s, 1))),
            ];
          }),
        ];
      })
      .concat(
        chat.conversations
          .filter(
            (c) =>
              c.kind === "group" || meetings.some((m) => m.chat_id === c.id),
          )
          .map((c): Row => {
            const meeting = meetings.find((m) => m.chat_id === c.id);
            return {
              key: `chat:${c.id}`,
              depth: 0,
              mark: <UsersIcon className="size-4 text-muted-foreground" />,
              title: c.title,
              about: meeting ? "Meeting" : "Chat",
              to: meeting ? `/meetings?room=${meeting.id}` : `/chats/${c.id}`,
              strokes: meeting
                ? [{ kind: "meeting", from: meeting.started_at, to: null }]
                : [],
              said: lines.chats[c.id],
            };
          }),
      );
  }, [chat, spoken, actors, lines, folded, meetings]);

  // It opens on now; looking closer or further keeps the time in the middle where it is.
  const hold = useRef<number>(undefined);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    if (!placed.current) {
      placed.current = known;
      el.scrollLeft = el.scrollWidth;
    } else if (hold.current !== undefined) {
      const middle = (el.clientWidth - names) / 2;
      el.scrollLeft = x(hold.current) - middle;
      hold.current = undefined;
    }
    look();
    // The scale and how far back it goes move what is in view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, days, known, names]);
  const middleTime = () => {
    const el = view.current!;
    return (
      start + ((el.scrollLeft + (el.clientWidth - names) / 2) / perHour) * HOUR
    );
  };
  const look = useCallback(() => {
    const el = view.current;
    if (el) setSeen({ left: el.scrollLeft, width: el.clientWidth - names });
  }, [names]);
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const sized = new ResizeObserver(look);
    sized.observe(el);
    return () => sized.disconnect();
  }, [look]);
  const onScroll = () => {
    look();
    setTip(undefined);
    // Near its beginning, another week comes in before it.
    const el = view.current!;
    if (
      el.scrollLeft < 80 &&
      weeks < 8 &&
      placed.current &&
      hold.current === undefined
    ) {
      hold.current = middleTime();
      setWeeks(weeks + 1);
    }
  };
  const go = (left: number) =>
    view.current?.scrollTo({ left, behavior: scrollBehavior() });
  const atNow = seen.left + seen.width >= width - 40;

  // Held anywhere empty, the time is dragged along.
  const drag = useRef<{ x: number; y: number; left: number; top: number }>(
    undefined,
  );
  const lane = {
    onPointerDown: (e: React.PointerEvent) => {
      if (
        e.button ||
        e.pointerType === "touch" ||
        (e.target as Element).closest("a,button")
      )
        return;
      const el = view.current!;
      drag.current = {
        x: e.clientX,
        y: e.clientY,
        left: el.scrollLeft,
        top: el.scrollTop,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const from = drag.current;
      if (!from) return;
      view.current!.scrollLeft = from.left - (e.clientX - from.x);
      view.current!.scrollTop = from.top - (e.clientY - from.y);
    },
    onPointerUp: () => {
      drag.current = undefined;
    },
  };

  const ticks = useMemo(() => {
    const every = zoom === "hours" ? 1 : zoom === "days" ? 3 : 24;
    const list: { at: number; day: boolean }[] = [];
    for (let day = start; day < now; day += DAY)
      for (let h = 0; h < 24; h += every) {
        const at = midnight(day + HOUR) + h * HOUR;
        if (at <= now) list.push({ at, day: h === 0 });
      }
    return list;
  }, [zoom, start, now]);
  const dates = ticks.filter((tick) => tick.day);

  const stroke = (row: Row, one: Stroke, latest: boolean) => {
    const from = x(one.from);
    const to = x(one.to ?? now);
    const live = one.to === null;
    // The earlier failures kept no words.
    const why = one === row.failed?.at ? row.failed.why : undefined;
    const show = (e: React.SyntheticEvent<HTMLButtonElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setTip({
        x:
          Math.max(r.left, view.current!.getBoundingClientRect().left + names) +
          4,
        y: r.bottom,
        body: (
          <>
            <span className="text-[13.5px]">
              {one.kind === "asks"
                ? "Waited for an answer"
                : one.kind === "failed"
                  ? "Stopped on an error"
                  : row.title}
            </span>
            {why && <span className="max-w-80 text-[12.5px]">{why}</span>}
            <span className="text-[12px] tabular-nums opacity-65">
              {one.kind === "failed"
                ? clock(one.from)
                : `${clock(one.from)} to ${live ? "now" : clock(one.to!)}, ${spell((one.to ?? now) - one.from)}`}
            </span>
          </>
        ),
      });
    };
    return (
      <button
        key={`${one.kind} ${one.from}`}
        type="button"
        tabIndex={latest ? 0 : -1}
        aria-label={`${row.title}, ${one.kind}, ${clock(one.from)}`}
        aria-keyshortcuts="ArrowLeft ArrowRight"
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const next =
            e.key === "ArrowLeft"
              ? e.currentTarget.previousElementSibling
              : e.currentTarget.nextElementSibling;
          if (next instanceof HTMLButtonElement) next.focus();
        }}
        onClick={() => navigate(row.to)}
        onFocus={show}
        onBlur={() => setTip(undefined)}
        onPointerEnter={show}
        onPointerLeave={() => setTip(undefined)}
        style={{
          left: from,
          scrollMarginLeft: names + 8,
          width: Math.max(one.kind === "failed" ? 10 : 3, to - from),
        }}
        // A short one is as easy to press as a long one.
        className="group/stroke absolute inset-y-0 flex cursor-pointer items-center before:absolute before:inset-y-0 before:-inset-x-1"
      >
        {one.kind === "failed" ? (
          <svg viewBox="-5 -5 10 10" className="size-2.5 overflow-visible">
            <path
              d="M-3.5-3.5l7 7M3.5-3.5l-7 7"
              strokeWidth={2}
              strokeLinecap="round"
              className="stroke-destructive"
            />
          </svg>
        ) : (
          <span
            className={cn(
              "h-1 w-full rounded-full transition-[height] group-focus-visible/stroke:h-2 group-hover/stroke:h-2",
              one.kind === "asks"
                ? "bg-human"
                : live || one.kind === "meeting"
                  ? "bg-agent"
                  : "bg-foreground/55",
            )}
          />
        )}
      </button>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-16 shrink-0 items-center gap-4 border-b pr-4 pl-4">
        <span
          style={{ minWidth: names - 16 }}
          className="flex shrink-0 items-center"
        >
          <RubberSegment
            aria-label="How close"
            size="sm"
            radius={7}
            inset={2}
            items={[
              { value: "hours", label: "Hours" },
              { value: "days", label: "Days" },
              { value: "weeks", label: "Weeks" },
            ]}
            value={zoom}
            onChange={(next) => {
              hold.current = atNow ? now + DAY * 30 : middleTime();
              zoomKept.set(next as Zoom);
            }}
            trackColor="color-mix(in oklab, var(--color-foreground) 7%, transparent)"
            thumbColor="var(--color-background)"
            textColor="var(--color-foreground)"
            activeTextColor="var(--color-foreground)"
            className="shadow-none!"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={
              folded.length ? "Show every session" : "Only people and agents"
            }
            title={
              folded.length ? "Show every session" : "Only people and agents"
            }
            aria-pressed={folded.length > 0}
            onClick={() =>
              foldedKept.set(
                folded.length
                  ? []
                  : rows.filter((row) => row.whole).map((row) => row.key),
              )
            }
            className="ml-1 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
          >
            <ListCollapseIcon />
          </Button>
        </span>
        <Whole
          rows={rows}
          start={start}
          now={now}
          seen={{
            from: seen.left / width,
            to: Math.min(1, (seen.left + seen.width) / width),
          }}
          move={(to) => {
            view.current!.scrollLeft = to * width - seen.width / 2;
          }}
        />
        {/* A day back or forward, and now. */}
        <div className="flex shrink-0 items-center max-md:ml-auto">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="A day back"
            title="A day back"
            onClick={() => go(seen.left - 24 * perHour)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={atNow}
            onClick={() => go(width + after)}
            className="px-2.5"
          >
            Now
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="A day forward"
            title="A day forward"
            disabled={atNow}
            onClick={() => go(seen.left + 24 * perHour)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      </header>
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={view}
          role="region"
          aria-label="Activity"
          tabIndex={0}
          onScroll={onScroll}
          className="min-h-0 flex-1 scroll-pt-12 overflow-auto overscroll-contain -outline-offset-2 [scrollbar-width:thin]"
        >
          <div
            style={{ width: names + width + after }}
            className="relative min-h-full pb-10"
          >
            {/* The days and hours, behind everything. */}
            <div
              aria-hidden
              style={{ left: names }}
              className="absolute inset-y-0"
            >
              {ticks.map((tick) => (
                <span
                  key={tick.at}
                  style={{ left: x(tick.at) }}
                  className={cn(
                    "absolute inset-y-0 w-px",
                    tick.day ? "bg-foreground/14" : "bg-foreground/5",
                  )}
                />
              ))}
              <span
                style={{ left: width }}
                className="absolute inset-y-0 w-px bg-foreground/35"
              />
            </div>
            <div className="sticky top-0 z-20 flex h-12 bg-background">
              <span
                style={{ width: names }}
                className="sticky left-0 z-10 shrink-0 bg-background"
              />
              <div style={{ width }} className="relative shrink-0">
                {dates.map(({ at }) => (
                  <span
                    key={at}
                    style={{
                      left: x(at),
                      width: (Math.min(DAY, now - at) / HOUR) * perHour,
                    }}
                    className="absolute top-1.5 h-5"
                  >
                    <span
                      style={{ left: names + 8 }}
                      className={cn(
                        "sticky inline-block truncate pl-2 text-[13px] whitespace-nowrap",
                        midnight(at) === midnight(now)
                          ? "font-semibold"
                          : "text-muted-foreground",
                      )}
                    >
                      {zoom === "weeks"
                        ? new Date(at).toLocaleDateString(undefined, {
                            weekday: "short",
                            day: "numeric",
                          })
                        : dayName(at, now)}
                    </span>
                  </span>
                ))}
                {zoom !== "weeks" &&
                  ticks
                    .filter(
                      (tick) =>
                        !tick.day &&
                        now - tick.at > (26 / perHour) * HOUR * 1.6,
                    )
                    .map((tick) => (
                      <span
                        key={tick.at}
                        style={{ left: x(tick.at) }}
                        className="absolute bottom-1 -translate-x-1/2 text-[11.5px] text-faint tabular-nums"
                      >
                        {clock(tick.at)}
                      </span>
                    ))}
                <span className="absolute right-0 bottom-0.5 translate-x-1/2 bg-background px-1 text-[12.5px] font-semibold tabular-nums">
                  {clock(now)}
                </span>
              </div>
            </div>
            {rows.map((row, i) => (
              <div
                key={row.key}
                className={cn(
                  "group/line relative flex h-8.5",
                  row.whole && i > 0 && "mt-2",
                )}
              >
                <div
                  style={{ width: names }}
                  className="sticky left-0 z-10 flex shrink-0 items-center bg-background pr-2"
                >
                  {row.whole && row.under ? (
                    <button
                      type="button"
                      aria-label={
                        folded.includes(row.key)
                          ? `Show ${row.title}'s sessions`
                          : `Fold ${row.title}'s sessions`
                      }
                      aria-expanded={!folded.includes(row.key)}
                      onClick={() =>
                        foldedKept.set(
                          folded.includes(row.key)
                            ? folded.filter((key) => key !== row.key)
                            : [...folded, row.key],
                        )
                      }
                      className="grid h-full w-5 shrink-0 place-items-center text-faint hover:text-foreground"
                    >
                      <ChevronRightIcon
                        className={cn(
                          "size-3.5 transition-transform",
                          !folded.includes(row.key) && "rotate-90",
                        )}
                      />
                    </button>
                  ) : (
                    <span className="w-5 shrink-0" />
                  )}
                  <Link
                    to={row.to}
                    title={[row.title, row.about].filter(Boolean).join("\n")}
                    onClick={(e) => {
                      const actor =
                        row.whole &&
                        actors.find((a) => `actor:${a.id}` === row.key);
                      if (!actor || e.metaKey || e.ctrlKey) return;
                      e.preventDefault();
                      open(actor);
                    }}
                    style={{ paddingLeft: phone ? 0 : row.depth * 14 + 4 }}
                    className="flex h-7.5 min-w-0 flex-1 items-center gap-2.5 rounded-md pr-2 hover:bg-accent"
                  >
                    <span className="flex w-5.5 shrink-0 justify-center">
                      {row.mark}
                    </span>
                    <span
                      className={cn(
                        "min-w-0 truncate text-[13.5px]",
                        row.strong ? "font-semibold" : "text-muted-foreground",
                      )}
                    >
                      {row.title}
                    </span>
                  </Link>
                </div>
                <div
                  {...lane}
                  style={{ width }}
                  className="relative shrink-0 cursor-grab group-hover/line:bg-foreground/3 active:cursor-grabbing"
                >
                  {row.whole
                    ? together(row.strokes, now)
                        .filter((step) => step.to > start)
                        .map((step) => (
                          <span
                            key={step.from}
                            title={`${clock(step.from)} to ${clock(step.to)}${step.many > 1 ? `, ${step.many} at once` : ""}`}
                            style={{
                              left: x(step.from),
                              width: Math.max(2, x(step.to) - x(step.from)),
                              height: 3 + Math.min(4, step.many) * 3.5,
                            }}
                            className={cn(
                              "absolute top-1/2 -translate-y-1/2 rounded-[2px]",
                              step.to >= now - 1000
                                ? "bg-agent/70"
                                : "bg-foreground/22",
                            )}
                          />
                        ))
                    : row.strokes
                        .filter((one) => (one.to ?? now) > start)
                        .map((one, i, all) =>
                          stroke(row, one, i === all.length - 1),
                        )}
                  {row.said
                    ?.filter((at) => at > start)
                    .map((at) => (
                      <span
                        key={at}
                        title={clock(at)}
                        style={{ left: x(at) - 3 }}
                        className="absolute top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-foreground/50"
                      />
                    ))}
                </div>
                <div
                  style={{ width: after }}
                  className="flex shrink-0 items-center pr-5 pl-5"
                >
                  {row.now && !phone && (
                    <Link
                      to={row.to}
                      className={cn(
                        "truncate text-[13.5px] text-muted-foreground hover:text-foreground",
                        row.now.tone === "asks" &&
                          "text-attention hover:text-attention",
                      )}
                    >
                      <Now now={row.now} />
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {tip && (
        <div
          role="tooltip"
          style={{ left: tip.x, top: tip.y }}
          className="pointer-events-none fixed z-50 flex max-w-72 flex-col gap-0.5 rounded-lg bg-foreground px-3 py-2 text-background"
        >
          {tip.body}
        </div>
      )}
    </div>
  );
}

/** All the days at a glance, how much was done each hour, and the part in view: held, it moves. */
function Whole({
  rows,
  start,
  now,
  seen,
  move,
}: {
  rows: Row[];
  start: number;
  now: number;
  seen: { from: number; to: number };
  move: (to: number) => void;
}) {
  const at = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  const slots = 168;
  const bars = useMemo(() => {
    const long = (now - start) / slots;
    const sums = new Float32Array(slots);
    for (const row of rows)
      if (row.whole)
        for (const one of row.strokes) {
          if (one.kind !== "working") continue;
          const to = one.to ?? now;
          for (
            let i = Math.max(0, Math.floor((one.from - start) / long));
            i < slots && start + i * long < to;
            i++
          )
            sums[i]! +=
              (Math.min(to, start + (i + 1) * long) -
                Math.max(one.from, start + i * long)) /
              long;
        }
    const top = Math.max(1, ...sums);
    return [...sums].map((sum) => sum / top);
  }, [rows, start, now]);
  const take = (e: React.PointerEvent) => {
    const r = at.current!.getBoundingClientRect();
    move((e.clientX - r.left) / r.width);
  };
  return (
    <div
      ref={at}
      role="slider"
      aria-label="Which days"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(seen.from * 100)}
      tabIndex={0}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -0.04, ArrowRight: 0.04 }[e.key];
        if (!by) return;
        e.preventDefault();
        move((seen.from + seen.to) / 2 + by);
      }}
      onPointerDown={(e) => {
        held.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        take(e);
      }}
      onPointerMove={(e) => held.current && take(e)}
      onPointerUp={() => {
        held.current = false;
      }}
      className="relative flex h-10 min-w-0 flex-1 max-md:hidden cursor-ew-resize touch-none items-end gap-px rounded-md outline-offset-2"
    >
      {bars.map((bar, i) => {
        const inside =
          (i + 0.5) / slots >= seen.from && (i + 0.5) / slots <= seen.to;
        return (
          <span
            key={i}
            style={{ height: `${Math.max(6, bar * 100)}%` }}
            className={cn(
              "min-w-0 flex-1 rounded-[1px] transition-colors",
              inside ? "bg-foreground/60" : "bg-foreground/16",
            )}
          />
        );
      })}
      <span
        aria-hidden
        style={{
          left: `${seen.from * 100}%`,
          width: `${Math.max(1.5, (seen.to - seen.from) * 100)}%`,
        }}
        className="pointer-events-none absolute -inset-y-1 rounded-md ring-1 ring-foreground/40"
      />
    </div>
  );
}

/** What a row says it does now: a working session's latest words, read as they come. */
function Now({ now }: { now: NonNullable<Row["now"]> }) {
  const latest = useSessionSummary(now.working);
  if (!now.working) return now.text;
  return latest ? plainLine(latest) : "Working";
}
