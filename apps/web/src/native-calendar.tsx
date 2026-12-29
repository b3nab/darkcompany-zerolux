import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type {
  CalendarEvent,
  Day,
  MiniMonthProps,
  MonthGridProps,
  Placed,
  TimeGridProps,
} from "../../../packages/ui/src/calendar";
import {
  addDays,
  addMonths,
  atMinutes,
  DAY_MINUTES,
  dayOf,
  endedAt,
  layoutBars,
  layoutDay,
  layoutWeek,
  minutesIn,
  momentOf,
  monthOf,
  movedTo,
  toDate,
  weekOf,
  weeksOf,
} from "../../../packages/ui/src/calendar";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

/** An hour's height in the time grid, in pixels. */
const HOUR = 56;
/** The shortest an event is drawn, in pixels. */
const SHORTEST = 18;
/** An all-day bar's row, in pixels. */
const LANE = 22;
/** A month day's number, then its rows of events, in pixels. */
const DAY_HEAD = 28;
const LINE = 20;
/** Narrower than this, a month day shows dots instead of its events. */
const COMPACT_DAY = 84;
/** What a click without a drag makes, in minutes. */
const CLICK_LENGTH = 30;

const time = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
/** An hour as the locale says it: `9 AM`, or `09:00` where the clock runs to 24. */
const hour = new Intl.DateTimeFormat(
  undefined,
  /h2[34]/.test(
    new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions()
      .hourCycle ?? "",
  )
    ? { hour: "2-digit", minute: "2-digit" }
    : { hour: "numeric" },
);
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const narrowWeekday = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
const dayNumber = new Intl.DateTimeFormat(undefined, { day: "numeric" });
const monthName = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
});
const fullDay = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** An event's color, from its calendar's place in the palette or from whom it is for. */
function inks(event: CalendarEvent, selected?: boolean): CSSProperties {
  const ink = event.tone
    ? `var(--color-${event.tone})`
    : `var(--color-author-${Math.min(5, Math.max(0, Math.round(event.color ?? 0)))})`;
  // A Maybe, or an invitation not answered, is barely filled: its dashed edge says it.
  const hollow = event.status === "tentative" || event.status === "invited";
  const fill = selected ? 100 : hollow ? 7 : 18;
  return {
    "--event": ink,
    "--event-soft": `color-mix(in oklab, ${ink} ${fill}%, var(--color-background))`,
    "--event-hover": `color-mix(in oklab, ${ink} ${selected ? 100 : fill + 10}%, var(--color-background))`,
    "--event-text": selected
      ? "var(--color-background)"
      : `color-mix(in oklab, ${ink} 55%, var(--color-foreground))`,
  } as CSSProperties;
}

/** What every drawn event shares: its color, its hover, how it was answered. */
function eventClass(event: CalendarEvent) {
  return cn(
    "bg-(--event-soft) text-(--event-text) outline-none transition-colors hover:bg-(--event-hover) focus-visible:ring-2 focus-visible:ring-ring",
    (event.status === "tentative" || event.status === "invited") &&
      "border border-dashed border-(color:--event)",
    event.status === "declined" && "line-through opacity-50",
  );
}

/** Not answered yet: a dot in the attention tone at its corner. */
function Invited({ event }: { event: CalendarEvent }) {
  if (event.status !== "invited") return null;
  return (
    <span
      aria-hidden
      className="absolute top-1 right-1 size-1.5 rounded-full bg-attention ring-2 ring-(--event-soft)"
    />
  );
}

function span(event: CalendarEvent) {
  if (event.allDay) return "All day";
  return `${time.format(toDate(event.start))} – ${time.format(toDate(event.end))}`;
}

/** An event's words for those who hear the screen: what, when, how it was answered. */
function spoken(event: CalendarEvent) {
  const answer = event.status
    ? { tentative: "maybe", declined: "declined", invited: "not answered" }[
        event.status
      ]
    : undefined;
  return [event.title, span(event), answer].filter(Boolean).join(", ");
}

/** Now, from the prop or the clock, read again each minute. */
function useNow(now: string | null | undefined) {
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (now !== undefined) return;
    const tick = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(tick);
  }, [now]);
  if (now === null) return null;
  return now === undefined ? clock : toDate(now);
}

/** A drag over empty time: where it started, and the range it covers now. */
interface Drag {
  at: number;
  anchor: number;
  from: number;
  to: number;
  moved: boolean;
}

/** A keyboard selection, in minutes or (in the all-day row) day indices. */
interface Slot {
  at: number;
  from: number;
  to: number;
  allDay?: boolean;
  id?: string;
}

/** An event dragged: by its body to move it, by its lower edge to move its end. */
interface Moving {
  event: CalendarEvent;
  how: "move" | "end";
  /** Where it starts on its day, its length, and how far below its start it was taken, in minutes. */
  begin: number;
  length: number;
  grab: number;
  /** Where it goes now: a day's place, and its start (or end) in minutes. */
  at: number;
  minute: number;
  moved: boolean;
}

/** How far a press travels before it is a drag, in pixels. */
const SLOP = 4;

/**
 * Days as columns and hours as rows: the days' names on top with the events all day long,
 * then the hours, opened an hour before now (or at the working day), with now's line across
 * today. Empty time dragged over makes an event; an event dragged moves, its edge its end.
 */
export function TimeGrid({
  days,
  events,
  startHour = 8,
  endHour = 18,
  now,
  selected,
  onPressEvent,
  onPressDay,
  onCreate,
  onMove,
}: TimeGridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const hours = useRef<HTMLDivElement>(null);
  const clock = useNow(now);
  const today = clock ? dayOf(clock) : null;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dayDrag, setDayDrag] = useState<Drag | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [slot, setSlot] = useState<Slot>();
  const preview = useRef<HTMLSpanElement>(null);
  const moved = useRef<string>(undefined);
  // A press that moved an event is not also a press on it.
  const dragged = useRef(false);
  const start = useRef({ x: 0, y: 0 });
  const columns = {
    gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))`,
  };
  const bars = useMemo(() => layoutBars(events, days), [events, days]);
  const lanes = bars.reduce((most, bar) => Math.max(most, bar.lane + 1), 0);
  const placed = useMemo(
    () => days.map((day) => layoutDay(events, day)),
    [events, days],
  );
  const nowMinute =
    clock && today && days.includes(today) ? minutesIn(clock, today) : null;

  // Opens an hour before now where today shows, else at the working day; once, as soon as it
  // has a height, drawn out of sight at first.
  useLayoutEffect(() => {
    const grid = scroller.current;
    if (!grid) return;
    const first =
      nowMinute === null ? startHour * 60 : Math.max(0, nowMinute - 60);
    const open = () => {
      if (!grid.clientHeight) return false;
      grid.scrollTop = (first / 60) * HOUR - 8;
      return true;
    };
    if (open() || typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(() => open() && sized.disconnect());
    sized.observe(grid);
    return () => sized.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Esc lets go of a drag without making or moving anything.
  useEffect(() => {
    if (!drag && !dayDrag && !moving) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setDrag(null);
      setDayDrag(null);
      setMoving(null);
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [drag, dayDrag, moving]);

  /** The minute under the pointer in a day's column. */
  const minuteAt = (event: ReactPointerEvent, column: HTMLElement) => {
    const y = event.clientY - column.getBoundingClientRect().top;
    return Math.min(DAY_MINUTES, Math.max(0, (y / HOUR) * 60));
  };
  const range = (anchor: number, minute: number, step: number) => ({
    from: Math.max(0, Math.min(anchor, Math.floor(minute / step) * step)),
    to: Math.min(
      DAY_MINUTES,
      Math.max(anchor + step, Math.ceil(minute / step) * step),
    ),
  });

  const startDrag = (event: ReactPointerEvent<HTMLElement>, at: number) => {
    if (!onCreate || event.button !== 0) return;
    if ((event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const step = event.shiftKey ? 1 : 15;
    const anchor =
      Math.floor(minuteAt(event, event.currentTarget) / step) * step;
    setDrag({
      at,
      anchor,
      from: anchor,
      to: anchor + CLICK_LENGTH,
      moved: false,
    });
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return;
    const step = event.shiftKey ? 1 : 15;
    const minute = minuteAt(event, event.currentTarget);
    const moved =
      drag.moved || Math.abs(minute - drag.anchor - step / 2) > step / 2;
    if (!moved) return;
    setDrag({ ...drag, ...range(drag.anchor, minute, step), moved });
  };
  const endDrag = () => {
    if (!drag) return;
    setDrag(null);
    const day = days[drag.at]!;
    onCreate?.(
      momentOf(atMinutes(day, drag.from)),
      momentOf(atMinutes(day, drag.to)),
    );
  };

  /** The day's place and the minute under the pointer, over the hours. */
  const pointAt = (event: ReactPointerEvent) => {
    const row = hours.current!;
    // The first day's column: where the days start, and how wide each is.
    const first = row.children[1]!.getBoundingClientRect();
    const at = Math.floor((event.clientX - first.left) / first.width);
    return {
      at: Math.min(days.length - 1, Math.max(0, at)),
      minute: Math.min(
        DAY_MINUTES,
        Math.max(0, ((event.clientY - first.top) / HOUR) * 60),
      ),
    };
  };
  const takeEvent = (
    event: ReactPointerEvent<HTMLElement>,
    one: (typeof placed)[number][number],
    at: number,
  ) => {
    dragged.current = false;
    if (!onMove || one.event.fixed || one.before || one.after) return;
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = { x: event.clientX, y: event.clientY };
    const how = (event.target as Element).closest("[data-edge]")
      ? "end"
      : "move";
    setMoving({
      event: one.event,
      how,
      begin: one.start,
      length: one.end - one.start,
      grab: pointAt(event).minute - one.start,
      at,
      minute: how === "end" ? one.end : one.start,
      moved: false,
    });
  };
  const moveEvent = (event: ReactPointerEvent<HTMLElement>) => {
    if (!moving) return;
    const far =
      Math.abs(event.clientX - start.current.x) > SLOP ||
      Math.abs(event.clientY - start.current.y) > SLOP;
    if (!moving.moved && !far) return;
    const step = event.shiftKey ? 1 : 15;
    const point = pointAt(event);
    const minute =
      moving.how === "end"
        ? Math.max(moving.begin + step, Math.round(point.minute / step) * step)
        : Math.min(
            DAY_MINUTES - step,
            Math.max(0, Math.round((point.minute - moving.grab) / step) * step),
          );
    setMoving({
      ...moving,
      ...(moving.how === "end"
        ? { minute: Math.min(DAY_MINUTES, minute) }
        : { minute, at: point.at }),
      moved: true,
    });
  };
  const dropEvent = () => {
    if (!moving) return;
    setMoving(null);
    if (!moving.moved) return;
    dragged.current = true;
    const day = days[moving.at]!;
    const to =
      moving.how === "end"
        ? endedAt(moving.event, day, moving.minute)
        : movedTo(moving.event, day, moving.minute);
    const was = [moving.event.start, moving.event.end].map((at) =>
      momentOf(toDate(at)),
    );
    if (to.start !== was[0] || to.end !== was[1])
      onMove?.(moving.event.id, to.start, to.end);
  };

  /** The day under the pointer in the all-day row. */
  const dayAt = (event: ReactPointerEvent, row: HTMLElement) => {
    const box = row.getBoundingClientRect();
    const at = Math.floor(
      ((event.clientX - box.left) / box.width) * days.length,
    );
    return Math.min(days.length - 1, Math.max(0, at));
  };

  /** Where the moved event shows while it is dragged: its block, at its new place. */
  const ghostOf = (at: number) => {
    if (!moving?.moved || moving.at !== at) return null;
    return moving.how === "end"
      ? { from: moving.begin, to: moving.minute }
      : { from: moving.minute, to: moving.minute + moving.length };
  };

  const shownDays = days.join();
  useLayoutEffect(() => setSlot(undefined), [shownDays]);
  useLayoutEffect(() => {
    if (slot) preview.current?.scrollIntoView({ block: "nearest" });
  }, [slot]);
  // An event moved to another day gets a new button.
  useLayoutEffect(() => {
    const id = moved.current;
    if (!id) return;
    moved.current = undefined;
    if (document.activeElement === document.body && hours.current)
      [...hours.current.querySelectorAll<HTMLButtonElement>("[data-anchor]")]
        .find((button) => button.dataset.anchor === id)
        ?.focus();
  }, [events]);

  const empty = (at?: number): Slot => {
    if (at === undefined) return { at: 0, from: 0, to: 0, allDay: true };
    const from = Math.min(
      DAY_MINUTES - CLICK_LENGTH,
      Math.max(0, startHour * 60),
    );
    return { at, from, to: from + CLICK_LENGTH };
  };
  const keys = (e: ReactKeyboardEvent, at?: number, one?: Placed) => {
    if (
      e.target !== e.currentTarget ||
      e.ctrlKey ||
      e.metaKey ||
      drag ||
      moving ||
      dayDrag
    )
      return;
    const draft = slot?.id === one?.event.id ? slot : undefined;
    const current: Slot =
      draft ??
      (one
        ? { at: at!, from: one.start, to: one.end, id: one.event.id }
        : empty(at));
    const { from, to } = current;
    const horizontal =
      e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const vertical = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (e.key === "Escape" && slot) setSlot(undefined);
    else if ((e.key === "Enter" || e.key === " ") && (!one || draft)) {
      setSlot(undefined);
      if (current.allDay) onCreate?.(days[from]!, days[to]!);
      else {
        const day = days[current.at]!;
        const end = momentOf(atMinutes(day, to));
        if (!one) onCreate?.(momentOf(atMinutes(day, from)), end);
        else if (at !== current.at || from !== one.start || to !== one.end) {
          moved.current = one.event.id;
          const next = movedTo(one.event, day, from);
          onMove?.(
            one.event.id,
            next.start,
            to - from === one.end - one.start ? next.end : end,
          );
        }
      }
    } else if (horizontal) {
      const next = Math.max(
        0,
        Math.min(days.length - 1, current.at + horizontal),
      );
      if (current.allDay) {
        const anchor = !e.shiftKey ? next : current.at === from ? to : from;
        setSlot({
          ...current,
          at: next,
          from: Math.min(next, anchor),
          to: Math.max(next, anchor),
        });
      } else {
        if (!one)
          (hours.current?.children[next + 1] as HTMLElement)?.focus({
            preventScroll: true,
          });
        setSlot({ ...current, at: next });
      }
    } else if (vertical && !current.allDay) {
      const step = e.altKey ? 1 : 15;
      const delta = vertical * step;
      if (e.shiftKey) {
        if (to + delta > from && to + delta <= DAY_MINUTES)
          setSlot({ ...current, to: to + delta });
      } else if (from + delta >= 0 && from + delta < DAY_MINUTES)
        setSlot({ ...current, from: from + delta, to: to + delta });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const createAt = (at?: number) =>
    onCreate &&
    days.length > 0 && {
      tabIndex: 0,
      "aria-description":
        at === undefined
          ? "Left and right choose a day. Shift extends the range. Enter creates an event."
          : "Arrows choose a time and day. Shift adjusts the end. Alt steps by a minute. Enter creates an event.",
      onFocus: (e: React.FocusEvent) => {
        if (
          e.target === e.currentTarget &&
          e.currentTarget.matches(":focus-visible")
        )
          setSlot(empty(at));
      },
      onKeyDown: (e: ReactKeyboardEvent) => keys(e, at),
    };
  const dayRange = slot?.allDay ? slot : dayDrag;
  const announce =
    slot &&
    days[slot.at] &&
    (slot.allDay
      ? days
          .slice(slot.from, slot.to + 1)
          .filter((_, i, all) => i === 0 || i === all.length - 1)
          .map((day) => fullDay.format(toDate(day)))
          .join(" – ")
      : [
          fullDay.format(toDate(days[slot.at]!)),
          time.format(atMinutes(days[slot.at]!, slot.from)),
          time.format(atMinutes(days[slot.at]!, slot.to)),
        ].join(", "));

  return (
    <div
      ref={scroller}
      onBlur={() => setSlot(undefined)}
      onPointerDownCapture={() => setSlot(undefined)}
      role="grid"
      aria-label={days.length === 1 ? fullDay.format(toDate(days[0]!)) : "Week"}
      // Takes the height left to it, and scrolls under its days.
      data-fill
      style={{ scrollPaddingTop: 52 + Math.max(1, lanes) * LANE }}
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background select-none"
    >
      <span className="sr-only" role="status">
        {announce}
      </span>
      <div
        role="rowgroup"
        className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur-sm"
      >
        <div role="row" className="grid h-11" style={columns}>
          <span role="columnheader" aria-hidden />
          {days.map((day) => {
            const date = toDate(day);
            const isToday = day === today;
            return (
              <div
                key={day}
                role="columnheader"
                aria-label={fullDay.format(date)}
                className="flex min-w-0 items-center justify-center border-l border-transparent px-1"
              >
                <button
                  type="button"
                  disabled={!onPressDay}
                  onClick={() => onPressDay?.(day)}
                  className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 outline-none enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className={cn(
                      "truncate text-[12px]",
                      isToday
                        ? "font-medium text-destructive"
                        : "text-muted-foreground",
                    )}
                  >
                    {weekday.format(date)}
                  </span>
                  <span
                    className={cn(
                      "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[13.5px] font-semibold tabular-nums",
                      isToday && "bg-destructive text-destructive-foreground",
                    )}
                  >
                    {dayNumber.format(date)}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
        <div role="row" className="grid border-t" style={columns}>
          <span
            role="rowheader"
            className="self-start pt-1.5 pr-2 text-right text-[11px] text-muted-foreground"
          >
            All day
          </span>
          <div
            role="gridcell"
            {...createAt()}
            aria-label="All day"
            className="relative focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            style={{
              gridColumn: `2 / span ${days.length}`,
              height: Math.max(1, lanes + (dayRange ? 1 : 0)) * LANE + 6,
            }}
            onPointerDown={(event) => {
              if (!onCreate || event.button !== 0) return;
              if ((event.target as Element).closest("button")) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const at = dayAt(event, event.currentTarget);
              setDayDrag({ at, anchor: at, from: at, to: at, moved: true });
            }}
            onPointerMove={(event) => {
              if (!dayDrag) return;
              const at = dayAt(event, event.currentTarget);
              setDayDrag({
                ...dayDrag,
                from: Math.min(dayDrag.anchor, at),
                to: Math.max(dayDrag.anchor, at),
              });
            }}
            onPointerUp={() => {
              if (!dayDrag) return;
              setDayDrag(null);
              onCreate?.(days[dayDrag.from]!, days[dayDrag.to]!);
            }}
          >
            {days.map((day, at) => (
              <span
                key={day}
                aria-hidden
                className={cn(
                  "absolute inset-y-0 border-l",
                  [0, 6].includes(toDate(day).getDay()) && "bg-foreground/3",
                )}
                style={{
                  left: `${(at / days.length) * 100}%`,
                  width: `${100 / days.length}%`,
                }}
              />
            ))}
            {bars.map((bar) => (
              <button
                key={bar.event.id}
                type="button"
                data-anchor={bar.event.id}
                aria-label={spoken(bar.event)}
                aria-pressed={bar.event.id === selected}
                onClick={() => onPressEvent?.(bar.event.id)}
                style={{
                  ...inks(bar.event, bar.event.id === selected),
                  top: 3 + bar.lane * LANE,
                  left: `calc(${(bar.first / days.length) * 100}% + 3px)`,
                  width: `calc(${((bar.last - bar.first + 1) / days.length) * 100}% - 6px)`,
                }}
                className={cn(
                  "absolute flex h-5 items-center truncate rounded-sm border-l-[3px] border-(color:--event) px-1.5 text-left text-[11.5px] font-semibold",
                  eventClass(bar.event),
                  bar.before && "rounded-l-none",
                  bar.after && "rounded-r-none",
                )}
              >
                <span className="truncate">{bar.event.title}</span>
                <Invited event={bar.event} />
              </button>
            ))}
            {dayRange && (
              <span
                aria-hidden
                className="absolute h-5 rounded-sm border border-dashed border-ring bg-ring/15"
                style={{
                  top: 3 + lanes * LANE,
                  left: `calc(${(dayRange.from / days.length) * 100}% + 3px)`,
                  width: `calc(${((dayRange.to - dayRange.from + 1) / days.length) * 100}% - 6px)`,
                }}
              />
            )}
          </div>
        </div>
      </div>

      <div
        ref={hours}
        role="row"
        className="grid"
        style={{ ...columns, height: 24 * HOUR }}
      >
        <div role="rowheader" aria-label="Hours" className="relative">
          {Array.from({ length: 23 }, (_, at) => at + 1).map((at) => {
            // Now's time takes the place of an hour it would cover.
            const near =
              nowMinute !== null && Math.abs(nowMinute - at * 60) < 15;
            return (
              <span
                key={at}
                aria-hidden
                className={cn(
                  "absolute right-2 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums",
                  near && "invisible",
                )}
                style={{ top: at * HOUR }}
              >
                {hour.format(atMinutes(days[0] ?? "2026-01-01", at * 60))}
              </span>
            );
          })}
          {nowMinute !== null && clock && (
            <span
              aria-label={`Now, ${time.format(clock)}`}
              className="absolute right-1 z-10 -translate-y-1/2 rounded-sm bg-destructive px-1 text-[11px] font-medium text-destructive-foreground tabular-nums"
              style={{ top: (nowMinute / 60) * HOUR }}
            >
              {time.format(clock)}
            </span>
          )}
        </div>
        {days.map((day, at) => {
          const weekend = [0, 6].includes(toDate(day).getDay());
          const ghost =
            drag?.at === at
              ? drag
              : slot?.at === at && !slot.allDay
                ? slot
                : null;
          const shifted = ghostOf(at);
          return (
            <div
              key={day}
              role="gridcell"
              {...createAt(at)}
              aria-label={fullDay.format(toDate(day))}
              className={cn(
                "relative border-l focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                onCreate && "cursor-cell",
              )}
              style={{
                backgroundImage: `linear-gradient(to bottom, var(--color-border) 1px, transparent 1px), linear-gradient(to bottom, transparent ${HOUR / 2}px, color-mix(in oklab, var(--color-border) 45%, transparent) ${HOUR / 2}px, transparent ${HOUR / 2 + 1}px)`,
                backgroundSize: `100% ${HOUR}px`,
              }}
              onPointerDown={(event) => startDrag(event, at)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={() => setDrag(null)}
            >
              {/* Weekends, and the hours outside the working day, a shade darker. */}
              {weekend ? (
                <span
                  aria-hidden
                  className="absolute inset-0 bg-foreground/3"
                />
              ) : (
                <>
                  <span
                    aria-hidden
                    className="absolute inset-x-0 top-0 bg-foreground/2"
                    style={{ height: startHour * HOUR }}
                  />
                  <span
                    aria-hidden
                    className="absolute inset-x-0 bottom-0 bg-foreground/2"
                    style={{ top: endHour * HOUR }}
                  />
                </>
              )}
              {placed[at]!.map((one) => {
                const top = (one.start / 60) * HOUR;
                const height = Math.max(
                  SHORTEST,
                  ((one.end - one.start) / 60) * HOUR - 2,
                );
                const isSelected = one.event.id === selected;
                const roomy = height >= 34;
                const movable =
                  !!onMove && !one.event.fixed && !one.before && !one.after;
                const away =
                  (moving?.moved && moving.event.id === one.event.id) ||
                  slot?.id === one.event.id;
                return (
                  <button
                    key={one.event.id}
                    type="button"
                    data-anchor={one.event.id}
                    aria-label={spoken(one.event)}
                    aria-pressed={isSelected}
                    aria-description={
                      movable
                        ? "Arrows move. Shift adjusts the end. Alt steps by a minute. Enter confirms. Escape cancels."
                        : undefined
                    }
                    onKeyDown={movable ? (e) => keys(e, at, one) : undefined}
                    onClick={() => {
                      if (dragged.current) dragged.current = false;
                      else onPressEvent?.(one.event.id);
                    }}
                    onPointerDown={(event) => takeEvent(event, one, at)}
                    onPointerMove={moveEvent}
                    onPointerUp={dropEvent}
                    onPointerCancel={() => setMoving(null)}
                    style={{
                      ...inks(one.event, isSelected),
                      top: top + 1,
                      height,
                      left: `calc(${(one.column / one.columns) * 100}% + 2px)`,
                      width: `calc(${(one.span / one.columns) * 100}% - 4px)`,
                    }}
                    className={cn(
                      "absolute z-1 flex cursor-default flex-col overflow-hidden rounded-[5px] border-l-[3px] border-(color:--event) px-1.5 text-left leading-tight",
                      roomy ? "py-1" : "justify-center",
                      eventClass(one.event),
                      isSelected && "z-2 shadow-md",
                      one.columns > 1 && "ring-1 ring-background",
                      away && "opacity-35",
                    )}
                  >
                    {roomy ? (
                      <>
                        <span
                          className="text-[12px] font-semibold wrap-break-word"
                          style={{
                            display: "-webkit-box",
                            WebkitBoxOrient: "vertical",
                            WebkitLineClamp: Math.max(
                              1,
                              Math.floor((height - 22) / 15),
                            ),
                            overflow: "hidden",
                          }}
                        >
                          {one.event.title}
                        </span>
                        <span className="mt-0.5 truncate text-[11px] tabular-nums opacity-70">
                          {span(one.event)}
                        </span>
                        {one.event.subtitle && height >= 76 && (
                          <span className="mt-0.5 truncate text-[11px] opacity-70">
                            {one.event.subtitle}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="truncate text-[11.5px]">
                        <span className="font-semibold">{one.event.title}</span>
                        <span className="ml-1.5 tabular-nums opacity-70">
                          {time.format(toDate(one.event.start))}
                        </span>
                      </span>
                    )}
                    <Invited event={one.event} />
                    {movable && (
                      <span
                        data-edge
                        aria-hidden
                        className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize"
                      />
                    )}
                  </button>
                );
              })}
              {shifted && moving && (
                <span
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute inset-x-0.5 z-3 flex flex-col overflow-hidden rounded-[5px] border-l-[3px] border-(color:--event) px-1.5 py-1 text-left leading-tight shadow-lg",
                    eventClass(moving.event),
                  )}
                  style={{
                    ...inks(moving.event, moving.event.id === selected),
                    top: (shifted.from / 60) * HOUR + 1,
                    height: Math.max(
                      SHORTEST,
                      ((shifted.to - shifted.from) / 60) * HOUR - 2,
                    ),
                  }}
                >
                  <span className="truncate text-[12px] font-semibold">
                    {moving.event.title}
                  </span>
                  <span className="truncate text-[11px] tabular-nums opacity-70">
                    {time.format(atMinutes(day, shifted.from))} –{" "}
                    {time.format(atMinutes(day, shifted.to))}
                  </span>
                </span>
              )}
              {ghost && (
                <span
                  ref={preview}
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0.5 z-3 flex flex-col rounded-[5px] border border-dashed border-ring bg-ring/15 px-1.5 py-0.5 text-[11px] font-medium text-foreground tabular-nums shadow-sm"
                  style={{
                    top: (ghost.from / 60) * HOUR + 1,
                    height: Math.max(
                      SHORTEST,
                      ((ghost.to - ghost.from) / 60) * HOUR - 2,
                    ),
                  }}
                >
                  {time.format(atMinutes(day, ghost.from))} –{" "}
                  {time.format(atMinutes(day, ghost.to))}
                </span>
              )}
              {nowMinute !== null && (
                <span
                  aria-hidden
                  className={cn(
                    "pointer-events-none absolute inset-x-0 z-4 h-px",
                    day === today
                      ? "h-0.5 bg-destructive"
                      : "bg-destructive/35",
                  )}
                  style={{ top: (nowMinute / 60) * HOUR }}
                >
                  {day === today && (
                    <span className="absolute -top-[3px] -left-[4px] size-2 rounded-full bg-destructive" />
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The week's days' names, from its first day. */
function weekdays(weekStart: number, format: Intl.DateTimeFormat) {
  return weekOf("2026-01-07", weekStart).map((day) =>
    format.format(toDate(day)),
  );
}

/** A month as its weeks, each day with what fits of its events and "+N" for the rest. */
export function MonthGrid({
  month,
  events,
  selectedDay,
  selected,
  onPressDay,
  onPressEvent,
  weekStart = 1,
  now,
}: MonthGridProps) {
  const body = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const weeks = useMemo(() => weeksOf(month, weekStart), [month, weekStart]);
  const today = dayOf(useNow(now)!);

  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () =>
      setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const compact = size.width > 0 && size.width / 7 < COMPACT_DAY;
  const rows = Math.max(
    1,
    Math.floor((size.height / weeks.length - DAY_HEAD - 4) / LINE),
  );
  const layouts = useMemo(
    () => weeks.map((week) => layoutWeek(week, events, rows)),
    [weeks, events, rows],
  );

  return (
    <div
      role="grid"
      aria-label={monthName.format(toDate(`${month}-01`))}
      data-fill
      className="flex min-h-0 flex-1 flex-col bg-background"
    >
      <div role="row" className="grid shrink-0 grid-cols-7 border-b">
        {weekdays(weekStart, weekday).map((name) => (
          <span
            key={name}
            role="columnheader"
            className="truncate px-2 py-1.5 text-right text-[11.5px] text-muted-foreground"
          >
            {name}
          </span>
        ))}
      </div>
      <div
        ref={body}
        className="grid min-h-0 flex-1"
        style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(0, 1fr))` }}
      >
        {weeks.map((week, row) => (
          <div
            key={week[0]}
            role="row"
            className="relative grid min-h-0 grid-cols-7 border-b last:border-b-0"
          >
            {week.map((day, at) => {
              const date = toDate(day);
              const inMonth = monthOf(day) === month;
              const isToday = day === today;
              const { items, more } = layouts[row]!.days[at]!;
              const all = compact
                ? events.filter(
                    (event) =>
                      layouts[row]!.bars.some(
                        (bar) =>
                          bar.event === event &&
                          bar.first <= at &&
                          at <= bar.last,
                      ) || items.some((item) => item.event === event),
                  )
                : [];
              return (
                <div
                  key={day}
                  role="gridcell"
                  aria-selected={day === selectedDay}
                  onClick={(event) => {
                    if ((event.target as Element).closest("button")) return;
                    onPressDay?.(day);
                  }}
                  className={cn(
                    "relative min-w-0 overflow-hidden border-l first:border-l-0",
                    !inMonth && "bg-muted/45",
                    day === selectedDay && "bg-accent",
                    onPressDay && "cursor-default",
                  )}
                >
                  <div
                    className={cn(
                      "flex h-7 items-center px-1",
                      compact ? "justify-center" : "justify-end",
                    )}
                  >
                    <button
                      type="button"
                      aria-label={fullDay.format(date)}
                      onClick={() => onPressDay?.(day)}
                      className={cn(
                        "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12.5px] tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                        inMonth ? "text-foreground" : "text-faint",
                        isToday &&
                          "bg-destructive font-semibold text-destructive-foreground hover:bg-destructive",
                      )}
                    >
                      {dayNumber.format(date)}
                    </button>
                  </div>
                  {compact ? (
                    <div className="flex flex-wrap justify-center gap-0.5 px-1">
                      {all.slice(0, 4).map((event) => (
                        <span
                          key={event.id}
                          className="size-1.5 rounded-full bg-(--event)"
                          style={inks(event)}
                        />
                      ))}
                    </div>
                  ) : (
                    <>
                      {items.map(({ event, slot }) => (
                        <button
                          key={event.id}
                          type="button"
                          data-anchor={event.id}
                          aria-label={spoken(event)}
                          aria-pressed={event.id === selected}
                          onClick={() => onPressEvent?.(event.id)}
                          style={{
                            ...inks(event),
                            top: DAY_HEAD + slot * LINE,
                          }}
                          className={cn(
                            "absolute inset-x-1 flex h-[18px] items-center gap-1.5 rounded-sm px-1 text-left text-[11.5px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                            event.id === selected && "bg-(--event-soft)",
                            event.status === "declined" &&
                              "line-through opacity-50",
                          )}
                        >
                          <span
                            className={cn(
                              "size-1.5 shrink-0 rounded-full bg-(--event)",
                              (event.status === "tentative" ||
                                event.status === "invited") &&
                                "bg-transparent ring-1 ring-(color:--event)",
                            )}
                          />
                          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                            {time.format(toDate(event.start))}
                          </span>
                          <span className="truncate">{event.title}</span>
                          {event.status === "invited" && (
                            <span
                              aria-hidden
                              className="ml-auto size-1.5 shrink-0 rounded-full bg-attention"
                            />
                          )}
                        </button>
                      ))}
                      {more > 0 && (
                        <button
                          type="button"
                          onClick={() => onPressDay?.(day)}
                          style={{ top: DAY_HEAD + (rows - 1) * LINE }}
                          className="absolute inset-x-1 flex h-[18px] items-center rounded-sm px-1 text-[11px] font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          +{more} more
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            {!compact &&
              layouts[row]!.bars.map((bar) => (
                <button
                  key={bar.event.id}
                  type="button"
                  data-anchor={bar.event.id}
                  aria-label={spoken(bar.event)}
                  aria-pressed={bar.event.id === selected}
                  onClick={() => onPressEvent?.(bar.event.id)}
                  style={{
                    ...inks(bar.event, bar.event.id === selected),
                    top: DAY_HEAD + bar.lane * LINE,
                    left: `calc(${(bar.first / 7) * 100}% + 4px)`,
                    width: `calc(${((bar.last - bar.first + 1) / 7) * 100}% - 8px)`,
                  }}
                  className={cn(
                    "absolute z-1 flex h-[18px] items-center truncate rounded-sm border-l-[3px] border-(color:--event) px-1.5 text-left text-[11.5px] font-semibold",
                    eventClass(bar.event),
                    bar.before && "rounded-l-none",
                    bar.after && "rounded-r-none",
                  )}
                >
                  <span className="truncate">{bar.event.title}</span>
                  <Invited event={bar.event} />
                </button>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A small month to pick a day: arrows and Page Up/Down move through it, Enter picks. */
export function MiniMonth({
  value,
  onChange,
  month,
  onMonth,
  marked,
  range,
  weekStart = 1,
  now,
}: MiniMonthProps) {
  const today = dayOf(useNow(now)!);
  const [own, setOwn] = useState(monthOf(value ?? today));
  const shown = month ?? own;
  const grid = useRef<HTMLDivElement>(null);
  const [focusing, setFocusing] = useState(false);

  // Picked elsewhere, it shows the picked day's month.
  useEffect(() => {
    if (value) setOwn(monthOf(value));
  }, [value]);

  const show = (next: string) => {
    setOwn(next);
    onMonth?.(next);
  };
  const weeks = useMemo(() => {
    const all = weeksOf(shown, weekStart);
    // Always six rows: the month's height stays as months change.
    while (all.length < 6)
      all.push(weekOf(addDays(all.at(-1)![6]!, 1), weekStart));
    return all;
  }, [shown, weekStart]);
  const marks = useMemo(() => new Set(marked), [marked]);
  // The one day reached by Tab: the picked one in this month, else today, else the first.
  const reachable =
    value && monthOf(value) === shown
      ? value
      : monthOf(today) === shown
        ? today
        : `${shown}-01`;

  useEffect(() => {
    if (!focusing) return;
    setFocusing(false);
    grid.current
      ?.querySelector<HTMLButtonElement>(`[data-day="${value}"]`)
      ?.focus();
  }, [focusing, value]);

  const move = (day: Day, by: number, months = 0) => {
    let next = addDays(day, by);
    if (months) {
      // The same day of another month, or its last where it has fewer.
      const target = addMonths(monthOf(day), months);
      const last = addDays(`${addMonths(target, 1)}-01`, -1);
      next =
        `${target}-${day.slice(8)}` > last ? last : `${target}-${day.slice(8)}`;
    }
    if (monthOf(next) !== shown) show(monthOf(next));
    onChange(next);
    setFocusing(true);
  };

  return (
    <div className="flex flex-col gap-1 select-none">
      <div className="flex items-center gap-1 pl-1.5">
        <span className="flex-1 truncate text-[13px] font-semibold tracking-tight">
          {monthName.format(toDate(`${shown}-01`))}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Previous month"
          title="Previous month"
          onClick={() => show(addMonths(shown, -1))}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Next month"
          title="Next month"
          onClick={() => show(addMonths(shown, 1))}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      <div
        ref={grid}
        role="grid"
        aria-label={monthName.format(toDate(`${shown}-01`))}
        className="grid grid-cols-7"
      >
        <div role="row" className="contents">
          {weekdays(weekStart, narrowWeekday).map((name, at) => (
            <span
              key={at}
              role="columnheader"
              className="flex h-6 items-center justify-center text-[10.5px] text-faint"
            >
              {name}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} role="row" className="contents">
            {week.map((day, at) => {
              const inMonth = monthOf(day) === shown;
              const picked = day === value;
              const inRange = !!range && range.start <= day && day <= range.end;
              return (
                <div
                  key={day}
                  role="gridcell"
                  aria-selected={picked}
                  className={cn(
                    "flex h-8 items-center justify-center",
                    inRange && "bg-accent",
                    inRange &&
                      (day === range.start || at === 0) &&
                      "rounded-l-full",
                    inRange &&
                      (day === range.end || at === 6) &&
                      "rounded-r-full",
                  )}
                >
                  <button
                    type="button"
                    data-day={day}
                    tabIndex={day === reachable ? 0 : -1}
                    aria-label={fullDay.format(toDate(day))}
                    aria-current={day === today ? "date" : undefined}
                    onClick={() => onChange(day)}
                    onKeyDown={(event) => {
                      const by = {
                        ArrowLeft: -1,
                        ArrowRight: 1,
                        ArrowUp: -7,
                        ArrowDown: 7,
                      }[event.key];
                      const months = { PageUp: -1, PageDown: 1 }[event.key];
                      if (by === undefined && months === undefined) return;
                      event.preventDefault();
                      move(day, by ?? 0, months ?? 0);
                    }}
                    className={cn(
                      "relative flex size-7 items-center justify-center rounded-full text-[12px] tabular-nums outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                      inMonth ? "text-foreground" : "text-faint",
                      // Today keeps its circle wherever the reader goes; the day picked is outlined.
                      day === today
                        ? "bg-primary font-semibold text-primary-foreground hover:bg-primary"
                        : picked &&
                            "font-semibold ring-1 ring-foreground/40 ring-inset",
                    )}
                  >
                    {dayNumber.format(toDate(day))}
                    {marks.has(day) && (
                      <span
                        aria-hidden
                        className={cn(
                          "absolute bottom-0.5 size-[3px] rounded-full",
                          day === today ? "bg-primary-foreground" : "bg-faint",
                        )}
                      />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
