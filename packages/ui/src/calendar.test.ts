import { expect, test } from "bun:test";
import {
  addDays,
  addMonths,
  allDayLong,
  atMinutes,
  covers,
  dayOf,
  endedAt,
  eventsOn,
  layoutBars,
  layoutDay,
  layoutWeek,
  minutesIn,
  momentOf,
  movedTo,
  snap,
  toDate,
  weekOf,
  weeksOf,
} from "./calendar";
import type { CalendarEvent } from "./calendar";

// Moments without an offset are the device's own, as the grid draws them.
const at = (id: string, start: string, end: string): CalendarEvent => ({
  id,
  title: id,
  start: `2026-12-08T${start}:00`,
  end: `2026-12-08T${end}:00`,
});
const allDay = (id: string, start: string, end: string): CalendarEvent => ({
  id,
  title: id,
  start,
  end,
  allDay: true,
});
const by = (placed: { event: CalendarEvent }[]) =>
  Object.fromEntries(placed.map((one) => [one.event.id, one]));

test("days and months move across their ends", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  expect(addMonths("2026-12", 1)).toBe("2027-01");
  expect(addMonths("2026-01", -1)).toBe("2025-12");
  expect(dayOf(toDate("2026-12-08"))).toBe("2026-12-08");
});

test("a moment keeps its clock and the device's offset", () => {
  const moment = momentOf(atMinutes("2026-12-08", 9 * 60 + 45));
  expect(moment).toMatch(/^2026-12-08T09:45:00[+-]\d{2}:\d{2}$/);
  expect(toDate(moment).getTime()).toBe(atMinutes("2026-12-08", 585).getTime());
});

test("a week starts on its first day, Monday or Sunday", () => {
  // 2026-12-10 is a Thursday.
  expect(weekOf("2026-12-10")).toEqual([
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
    "2026-12-10",
    "2026-12-11",
    "2026-12-12",
    "2026-12-13",
  ]);
  expect(weekOf("2026-12-10", 0)[0]).toBe("2026-12-06");
  expect(weekOf("2026-12-07")[0]).toBe("2026-12-07");
});

test("a month is the whole weeks it touches", () => {
  const weeks = weeksOf("2026-12");
  expect(weeks).toHaveLength(5);
  expect(weeks[0]![0]).toBe("2026-11-30");
  expect(weeks.at(-1)!.at(-1)).toBe("2027-01-03");
  // February 2027 starts on a Monday and has four weeks exactly.
  expect(weeksOf("2027-02")).toHaveLength(4);
  for (const week of weeksOf("2026-08", 0)) expect(week).toHaveLength(7);
});

test("minutes snap to the quarter hour and stay within the day", () => {
  expect(snap(67)).toBe(60);
  expect(snap(68)).toBe(75);
  expect(snap(68, 30)).toBe(60);
  expect(minutesIn(toDate("2026-12-07T23:00:00"), "2026-12-08")).toBe(0);
  expect(minutesIn(toDate("2026-12-08T13:30:00"), "2026-12-08")).toBe(810);
  expect(minutesIn(toDate("2026-12-09T01:00:00"), "2026-12-08")).toBe(1440);
});

test("events apart stay full width", () => {
  const placed = by(
    layoutDay(
      [at("a", "09:00", "10:00"), at("b", "10:00", "11:00")],
      "2026-12-08",
    ),
  );
  expect(placed.a).toMatchObject({
    start: 540,
    end: 600,
    column: 0,
    columns: 1,
  });
  expect(placed.b).toMatchObject({
    start: 600,
    column: 0,
    columns: 1,
    span: 1,
  });
});

test("overlapping events sit side by side and reuse freed columns", () => {
  const placed = by(
    layoutDay(
      [
        at("a", "09:00", "10:00"),
        at("b", "09:30", "10:30"),
        at("c", "10:00", "11:00"),
      ],
      "2026-12-08",
    ),
  );
  expect(placed.a).toMatchObject({ column: 0, columns: 2 });
  expect(placed.b).toMatchObject({ column: 1, columns: 2 });
  // a has ended when c starts: c takes its column.
  expect(placed.c).toMatchObject({ column: 0, columns: 2, span: 1 });
});

test("an event widens into the columns beside it that are free", () => {
  const placed = by(
    layoutDay(
      [
        at("long", "09:00", "11:00"),
        at("b", "09:00", "10:00"),
        at("c", "09:00", "10:00"),
        at("late", "10:00", "11:00"),
      ],
      "2026-12-08",
    ),
  );
  expect(placed.long).toMatchObject({ column: 0, columns: 3, span: 1 });
  expect(placed.late).toMatchObject({ column: 1, columns: 3, span: 2 });
  expect(placed.c).toMatchObject({ column: 2, span: 1 });
});

test("short events take the room they are drawn with", () => {
  const placed = by(
    layoutDay(
      [at("a", "09:00", "09:05"), at("b", "09:10", "10:00")],
      "2026-12-08",
    ),
  );
  expect(placed.a).toMatchObject({ column: 0, columns: 2 });
  expect(
    by(
      layoutDay(
        [at("a", "09:00", "09:05"), at("b", "09:10", "10:00")],
        "2026-12-08",
        5,
      ),
    ).b,
  ).toMatchObject({ columns: 1 });
});

test("an event across midnight shows on both days, cut at each", () => {
  const late: CalendarEvent = {
    id: "late",
    title: "late",
    start: "2026-12-08T22:00:00",
    end: "2026-12-09T01:30:00",
  };
  expect(layoutDay([late], "2026-12-08")[0]).toMatchObject({
    start: 1320,
    end: 1440,
    before: false,
    after: true,
  });
  expect(layoutDay([late], "2026-12-09")[0]).toMatchObject({
    start: 0,
    end: 90,
    before: true,
    after: false,
  });
  // Ending at midnight, it is over before the next day.
  expect(covers(at("x", "23:00", "23:00"), "2026-12-09")).toBe(false);
  expect(covers({ ...late, end: "2026-12-09T00:00:00" }, "2026-12-09")).toBe(
    false,
  );
});

test("all day, or a day long, goes to the bars and not among the hours", () => {
  const long: CalendarEvent = {
    id: "trip",
    title: "trip",
    start: "2026-12-08T08:00:00",
    end: "2026-12-10T08:00:00",
  };
  const off = allDay("off", "2026-12-08", "2026-12-08");
  expect(allDayLong(long)).toBe(true);
  expect(allDayLong(off)).toBe(true);
  expect(layoutDay([long, off], "2026-12-08")).toEqual([]);
  expect(
    eventsOn([at("a", "09:00", "10:00"), off], "2026-12-08").map((e) => e.id),
  ).toEqual(["off", "a"]);
});

test("bars take the first row free across their days and say where they go on", () => {
  const week = weekOf("2026-12-08");
  const bars = by(
    layoutBars(
      [
        allDay("trip", "2026-12-04", "2026-12-09"),
        allDay("fair", "2026-12-09", "2026-12-11"),
        allDay("leave", "2026-12-11", "2026-12-16"),
        allDay("gone", "2026-11-01", "2026-11-02"),
      ],
      week,
    ),
  );
  expect(bars.gone).toBeUndefined();
  expect(bars.trip).toMatchObject({
    first: 0,
    last: 2,
    lane: 0,
    before: true,
    after: false,
  });
  expect(bars.fair).toMatchObject({ first: 2, last: 4, lane: 1 });
  // The trip has ended by Friday: its row is free again.
  expect(bars.leave).toMatchObject({ first: 4, last: 6, lane: 0, after: true });
});

test("a month's day shows what fits and counts the rest", () => {
  const week = weekOf("2026-12-08");
  const tuesday = ["a", "b", "c", "d"].map((id, n) =>
    at(id, `${10 + n}:00`, `${10 + n}:30`),
  );
  const layout = layoutWeek(week, tuesday, 3);
  const day = layout.days[1]!;
  expect(day.items.map(({ event, slot }) => [event.id, slot])).toEqual([
    ["a", 0],
    ["b", 1],
  ]);
  expect(day.more).toBe(2);
  expect(layout.days[0]).toMatchObject({ items: [], more: 0 });
  // Room for all: nothing is counted.
  expect(layoutWeek(week, tuesday, 4).days[1]!.more).toBe(0);
});

test("a month's day puts its events in the rows the bars leave", () => {
  const week = weekOf("2026-12-08");
  const layout = layoutWeek(
    week,
    [
      allDay("trip", "2026-12-07", "2026-12-08"),
      allDay("fair", "2026-12-08", "2026-12-09"),
      at("call", "09:00", "10:00"),
    ],
    4,
  );
  expect(layout.bars.map((bar) => [bar.event.id, bar.lane])).toEqual([
    ["trip", 0],
    ["fair", 1],
  ]);
  expect(layout.days[1]!.items).toMatchObject([
    { event: { id: "call" }, slot: 2 },
  ]);
});

test("a bar that would cross a full day's last row hides on all its days", () => {
  const week = weekOf("2026-12-08");
  const layout = layoutWeek(
    week,
    [
      allDay("trip", "2026-12-07", "2026-12-09"),
      allDay("fair", "2026-12-08", "2026-12-09"),
      at("call", "09:00", "10:00"),
    ],
    2,
  );
  // Tuesday needs three rows for two: "fair" leaves, and its Wednesday says so too.
  expect(layout.bars.map((bar) => bar.event.id)).toEqual(["trip"]);
  expect(layout.days[1]).toMatchObject({ items: [], more: 2 });
  expect(layout.days[2]).toMatchObject({ items: [], more: 1 });
  expect(layout.days[0]).toMatchObject({ items: [], more: 0 });
});

test("a dragged event keeps its length; a dragged end never comes before its start", () => {
  const review = at("review", "10:00", "11:30");
  // To Thursday at two: still an hour and a half, on the device's clock.
  const moved = movedTo(review, "2026-12-10", 14 * 60);
  expect([moved.start, moved.end].map((one) => toDate(one))).toEqual([
    new Date(2026, 11, 10, 14, 0),
    new Date(2026, 11, 10, 15, 30),
  ]);
  expect(moved.start).toBe(momentOf(new Date(2026, 11, 10, 14, 0)));
  // Its end to noon, then dragged above its start: a quarter hour is the least.
  expect(toDate(endedAt(review, "2026-12-08", 12 * 60).end)).toEqual(
    new Date(2026, 11, 8, 12, 0),
  );
  const least = endedAt(review, "2026-12-08", 9 * 60);
  expect([least.start, least.end].map((one) => toDate(one))).toEqual([
    new Date(2026, 11, 8, 10, 0),
    new Date(2026, 11, 8, 10, 15),
  ]);
});
