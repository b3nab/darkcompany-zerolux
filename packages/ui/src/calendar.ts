/**
 * Calendars: a time grid of days and hours, a month of weeks, a small month to pick a day,
 * and the layout they share, so every app places the same event in the same spot. Days and
 * hours are the device's own: its time zone, its locale's names.
 */

/** A day, as `YYYY-MM-DD`, as a DateInput gives it. */
export type Day = string;

/** A month, as `YYYY-MM`. */
export type Month = string;

/** Something on a calendar: a meeting, a due date, a hold. */
export interface CalendarEvent {
  id: string;
  title: string;
  /** Under the title, where there is room: a place, who comes. */
  subtitle?: string;
  /**
   * When it starts and ends, as ISO 8601 moments (`2026-12-07T09:30:00+01:00`); for one all
   * day, its first and last days (`2026-12-07`).
   */
  start: string;
  end: string;
  allDay?: boolean;
  /** Its calendar's color: 0 to 5 of the theme's palette, as authors have. */
  color?: number;
  /** Colored by who it is for instead: an agent's hold, what waits for a person. */
  tone?: "agent" | "human" | "attention";
  /**
   * How it was answered: `tentative`, a Maybe, drawn hollow with a dashed edge; `declined`,
   * faded and struck through; `invited`, not answered yet, hollow and dashed with a dot in
   * the attention tone.
   */
  status?: "tentative" | "declined" | "invited";
  /** It stays where it is: its calendar is read only, or the invitation is someone else's. */
  fixed?: boolean;
}

/**
 * Days as columns and hours as rows, as a calendar's day and week: events all day in a row
 * on top, the others where their hours are, side by side where they overlap.
 */
export interface TimeGridProps {
  /** The days shown, one after another: one for a day, seven for a week. */
  days: Day[];
  events: CalendarEvent[];
  /**
   * Where the working day starts: 8 by default. It opens scrolled to an hour before now when
   * today is shown, else to this hour.
   */
  startHour?: number;
  /** Where the working day ends: 18 by default. The hours outside it are shaded. */
  endHour?: number;
  /** Now, for its line across today: the device's clock by default; `null` shows none. */
  now?: string | null;
  /** The event open, as in an inspector. */
  selected?: string;
  onPressEvent?: (id: string) => void;
  /** A day's name pressed, as to show that day alone. */
  onPressDay?: (day: Day) => void;
  /**
   * A slot pressed or dragged over where nothing is, as to make an event there: moments
   * on the quarter hour, or days in the all-day row. Without it, nothing is made.
   */
  onCreate?: (start: string, end: string) => void;
  /**
   * An event dragged to another time or day, or its end dragged: where it goes, on the
   * quarter hour (the minute with ⇧). Without it, or for one `fixed`, events stay put.
   */
  onMove?: (id: string, start: string, end: string) => void;
}

/** A month as its weeks: each day with its events, and how many more where they do not fit. */
export interface MonthGridProps {
  month: Month;
  events: CalendarEvent[];
  /** The day picked, marked. */
  selectedDay?: Day;
  /** The event open, as in an inspector. */
  selected?: string;
  /** A day pressed, or its "+N": as to show that day. */
  onPressDay?: (day: Day) => void;
  onPressEvent?: (id: string) => void;
  /** The week's first day: 1 Monday by default, 0 Sunday. */
  weekStart?: number;
  /** Now, for today's mark: the device's clock by default. */
  now?: string;
}

/**
 * A small month to pick a day, its days with events marked: today always in its circle, the
 * day picked outlined, the days another view shows as a band.
 */
export interface MiniMonthProps {
  value: Day | null;
  onChange: (day: Day) => void;
  /** The month shown; without it, the picked day's, its arrows moving it. */
  month?: Month;
  onMonth?: (month: Month) => void;
  /** Days with something on them, each with a dot. */
  marked?: Day[];
  /** The days another view shows, as a week, tinted. */
  range?: { start: Day; end: Day };
  /** The week's first day: 1 Monday by default, 0 Sunday. */
  weekStart?: number;
  /** Now, for today's mark: the device's clock by default. */
  now?: string;
}

/** Minutes in a day, as its wall clock counts them. */
export const DAY_MINUTES = 24 * 60;

const pad = (value: number, size = 2) => String(value).padStart(size, "0");
const ONLY_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A moment or a day as a Date; a day is its first moment. */
export function toDate(value: string): Date {
  if (!ONLY_DAY.test(value)) return new Date(value);
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year!, month! - 1, day!);
}

/** The day a moment falls on. */
export function dayOf(date: Date): Day {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A moment as ISO 8601, with the device's offset: `2026-12-07T09:30:00+01:00`. */
export function momentOf(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const hours = pad(Math.floor(Math.abs(offset) / 60));
  return `${dayOf(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${hours}:${pad(Math.abs(offset) % 60)}`;
}

/** The moment `minutes` into a day by its clock. */
export function atMinutes(day: Day, minutes: number): Date {
  const date = toDate(day);
  date.setMinutes(minutes);
  return date;
}

export function addDays(day: Day, count: number): Day {
  const date = toDate(day);
  date.setDate(date.getDate() + count);
  return dayOf(date);
}

export function monthOf(day: Day): Month {
  return day.slice(0, 7);
}

export function addMonths(month: Month, count: number): Month {
  const date = toDate(`${month}-01`);
  date.setMonth(date.getMonth() + count);
  return monthOf(dayOf(date));
}

/** The seven days of the week a day is in. */
export function weekOf(day: Day, weekStart = 1): Day[] {
  const back = (toDate(day).getDay() - weekStart + 7) % 7;
  const first = addDays(day, -back);
  return Array.from({ length: 7 }, (_, at) => addDays(first, at));
}

/** The weeks a month touches, whole: four to six rows of seven days. */
export function weeksOf(month: Month, weekStart = 1): Day[][] {
  const weeks: Day[][] = [];
  let week = weekOf(`${month}-01`, weekStart);
  while (monthOf(week[0]!) <= month) {
    weeks.push(week);
    week = weekOf(addDays(week[0]!, 7), weekStart);
  }
  return weeks;
}

/** Minutes to the nearest step, a quarter hour by default. */
export function snap(minutes: number, step = 15): number {
  return Math.round(minutes / step) * step;
}

/** How far into a day a moment is by its clock, from 0 to the day's end. */
export function minutesIn(date: Date, day: Day): number {
  if (date < toDate(day)) return 0;
  if (date >= toDate(addDays(day, 1))) return DAY_MINUTES;
  return date.getHours() * 60 + date.getMinutes();
}

/** All day, or a day long or more: it goes in the all-day row, not among the hours. */
export function allDayLong(event: CalendarEvent): boolean {
  return (
    !!event.allDay ||
    toDate(event.end).getTime() - toDate(event.start).getTime() >=
      DAY_MINUTES * 60_000
  );
}

/** The first and last days an event covers; a moment ending at midnight ends the day before. */
function spanOf(event: CalendarEvent): [Day, Day] {
  const start = dayOf(toDate(event.start));
  if (event.allDay) return [start, dayOf(toDate(event.end))];
  const end = toDate(event.end);
  const last = new Date(
    Math.max(end.getTime() - 1, toDate(event.start).getTime()),
  );
  return [start, dayOf(last)];
}

/** An event touches a day. */
export function covers(event: CalendarEvent, day: Day): boolean {
  const [first, last] = spanOf(event);
  return first <= day && day <= last;
}

/** A day's events: all day first, then by when they start, the longer first. */
export function eventsOn<Event extends CalendarEvent>(
  events: Event[],
  day: Day,
): Event[] {
  return events.filter((event) => covers(event, day)).sort(byStart);
}

function byStart(a: CalendarEvent, b: CalendarEvent) {
  return (
    Number(allDayLong(b)) - Number(allDayLong(a)) ||
    toDate(a.start).getTime() - toDate(b.start).getTime() ||
    toDate(b.end).getTime() - toDate(a.end).getTime() ||
    a.id.localeCompare(b.id)
  );
}

/** An event placed among a day's hours. */
export interface Placed {
  event: CalendarEvent;
  /** Where it starts and ends that day, in minutes from its start. */
  start: number;
  end: number;
  /** Its column among those it overlaps with, how many there are, and how many it fills. */
  column: number;
  columns: number;
  span: number;
  /** It began the day before, or goes on the day after. */
  before: boolean;
  after: boolean;
}

/**
 * A day's events among its hours: those that overlap side by side, each in the first column
 * free when it starts, as wide as the free columns beside it let it be. Events shorter than
 * `minimum` minutes take that much room, as they are drawn.
 */
export function layoutDay(
  events: CalendarEvent[],
  day: Day,
  minimum = 20,
): Placed[] {
  const next = toDate(addDays(day, 1));
  const items = events
    .filter((event) => !allDayLong(event) && covers(event, day))
    .map((event) => {
      const from = toDate(event.start);
      const to = toDate(event.end);
      const start = minutesIn(from, day);
      const end = Math.max(start, minutesIn(to, day));
      return {
        event,
        start,
        end,
        // As drawn, for what it overlaps.
        reach: Math.max(end, start + minimum),
        before: from < toDate(day),
        after: to > next,
      };
    })
    .sort(
      (a, b) =>
        a.start - b.start ||
        b.end - a.end ||
        a.event.id.localeCompare(b.event.id),
    );
  const placed: Placed[] = [];
  let cluster: (typeof items)[number][] = [];
  let columns: number[] = [];
  let column = new Map<(typeof items)[number], number>();
  const close = () => {
    for (const item of cluster) {
      const at = column.get(item)!;
      let span = 1;
      // Wider into the columns on its right that nothing overlapping holds.
      while (
        at + span < columns.length &&
        !cluster.some(
          (other) =>
            column.get(other) === at + span &&
            other.start < item.reach &&
            item.start < other.reach,
        )
      )
        span += 1;
      const { reach: _, ...rest } = item;
      placed.push({ ...rest, column: at, columns: columns.length, span });
    }
    cluster = [];
    columns = [];
    column = new Map();
  };
  let clusterEnd = -1;
  for (const item of items) {
    if (item.start >= clusterEnd) close();
    let at = columns.findIndex((end) => end <= item.start);
    if (at < 0) at = columns.push(item.reach) - 1;
    else columns[at] = item.reach;
    column.set(item, at);
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.reach);
  }
  close();
  return placed;
}

/** An event all day long, as a bar across the days it covers. */
export interface Bar {
  event: CalendarEvent;
  /** The first and last of the days shown it covers, by their place. */
  first: number;
  last: number;
  /** Its row among the bars, from the top. */
  lane: number;
  /** It began before the first day shown, or goes on after the last. */
  before: boolean;
  after: boolean;
}

/** The days' events all day long as bars, each in the first row free across its days. */
export function layoutBars(events: CalendarEvent[], days: Day[]): Bar[] {
  const from = days[0];
  const to = days.at(-1);
  if (!from || !to) return [];
  const lanes: number[] = [];
  return events
    .filter(allDayLong)
    .map((event) => ({ event, span: spanOf(event) }))
    .filter(({ span: [first, last] }) => first <= to && last >= from)
    .map(({ event, span: [first, last] }) => ({
      event,
      first: days.findIndex((day) => day >= first),
      last:
        days.length - 1 - [...days].reverse().findIndex((day) => day <= last),
      before: first < from,
      after: last > to,
    }))
    .sort(
      (a, b) =>
        a.first - b.first ||
        b.last - a.last ||
        a.event.id.localeCompare(b.event.id),
    )
    .map((bar) => {
      let lane = lanes.findIndex((last) => last < bar.first);
      if (lane < 0) lane = lanes.push(bar.last) - 1;
      else lanes[lane] = bar.last;
      return { ...bar, lane };
    });
}

/** A week of a month: the bars that fit, and each day's other events by their row. */
export interface MonthWeek {
  bars: Bar[];
  days: {
    day: Day;
    items: { event: CalendarEvent; slot: number }[];
    /** Events that do not fit, said as "+N" in the last row. */
    more: number;
  }[];
}

/**
 * A week's events in rows of `rows` per day: bars across the days on top, then each day's
 * own events in the rows the bars leave. Where a day has more than fit, its last row says
 * how many more, and a bar that would cross it hides on all its days.
 */
export function layoutWeek(
  days: Day[],
  events: CalendarEvent[],
  rows: number,
): MonthWeek {
  const bars = layoutBars(events, days);
  const filled = days.map((day, at) => {
    const taken = new Set(
      bars
        .filter((bar) => bar.first <= at && at <= bar.last)
        .map((bar) => bar.lane),
    );
    let slot = 0;
    const items = eventsOn(events, day)
      .filter((event) => !allDayLong(event))
      .map((event) => {
        while (taken.has(slot)) slot += 1;
        return { event, slot: slot++ };
      });
    const needed = Math.max(slot, ...[...taken].map((lane) => lane + 1));
    return { day, items, taken, needed };
  });
  const full = filled.map(({ needed }) => needed > rows);
  const hidden = new Set<Bar>();
  // A hidden bar leaves a hole where "+N" must say so, on each day it covers.
  for (let changed = true; changed;) {
    changed = false;
    for (const bar of bars) {
      if (hidden.has(bar)) continue;
      const crosses = full
        .slice(bar.first, bar.last + 1)
        .some((overflowing) => overflowing);
      if (bar.lane >= rows || (crosses && bar.lane >= rows - 1)) {
        hidden.add(bar);
        for (let at = bar.first; at <= bar.last; at += 1) full[at] = true;
        changed = true;
      }
    }
  }
  return {
    bars: bars.filter((bar) => !hidden.has(bar)),
    days: filled.map(({ day, items, taken }, at) => {
      if (!full[at]) return { day, items, more: 0 };
      const fit = rows - 1;
      const late = [...taken].filter((lane) => lane >= fit).length;
      return {
        day,
        items: items.filter(({ slot }) => slot < fit),
        more: late + items.filter(({ slot }) => slot >= fit).length,
      };
    }),
  };
}

/** An event moved to start `minutes` into `day`, as long as it was. */
export function movedTo(
  event: CalendarEvent,
  day: Day,
  minutes: number,
): { start: string; end: string } {
  const length = toDate(event.end).getTime() - toDate(event.start).getTime();
  const start = atMinutes(day, minutes);
  return {
    start: momentOf(start),
    end: momentOf(new Date(start.getTime() + length)),
  };
}

/** An event whose end is dragged to `minutes` into `day`: never sooner than `step` after its start. */
export function endedAt(
  event: CalendarEvent,
  day: Day,
  minutes: number,
  step = 15,
): { start: string; end: string } {
  const start = toDate(event.start);
  const end = Math.max(
    atMinutes(day, minutes).getTime(),
    start.getTime() + step * 60_000,
  );
  return { start: momentOf(start), end: momentOf(new Date(end)) };
}
