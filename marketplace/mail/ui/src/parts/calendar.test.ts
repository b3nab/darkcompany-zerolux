import { expect, test } from "bun:test";
import {
  calendarName,
  dayLabel,
  formAt,
  gridEvent,
  newForm,
  rangeFor,
  startsIn,
  upcoming,
  viewTitle,
} from "./model";
import type { Calendar, CalendarEvent } from "./model";

const event = (fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "e1",
  account: "a1",
  calendar: "c1",
  title: "Review",
  start: new Date(2026, 11, 7, 10).toISOString(),
  end: new Date(2026, 11, 7, 11).toISOString(),
  all_day: false,
  location: "",
  description: "",
  attendees: [],
  organizer: null,
  recurring: false,
  url: null,
  ...fields,
});
const hours = (day: number, from: number, to: number) => ({
  start: new Date(2026, 11, day, from).toISOString(),
  end: new Date(2026, 11, day, to).toISOString(),
});

test("what comes is grouped by day, without what has ended or what lies beyond the days", () => {
  // Saturday 5 December at noon.
  const now = new Date(2026, 11, 5, 12);
  const groups = upcoming(
    [
      event({ id: "over", ...hours(5, 9, 10) }),
      event({ id: "running", ...hours(5, 11, 13) }),
      event({ id: "late", ...hours(5, 20, 21) }),
      event({
        id: "offsite",
        all_day: true,
        start: "2026-12-07",
        end: "2026-12-09",
      }),
      event({ id: "standup", ...hours(7, 9, 10) }),
      event({ id: "far", ...hours(12, 9, 10) }),
    ],
    now,
  );
  expect(
    groups.map(({ day, events }) => [day, events.map((one) => one.id)]),
  ).toEqual([
    ["2026-12-05", ["running", "late"]],
    ["2026-12-07", ["offsite", "standup"]],
    ["2026-12-08", ["offsite"]],
  ]);
  // Today stays, with nothing left on it.
  expect(upcoming([event({ id: "over", ...hours(5, 9, 10) })], now)).toEqual([
    { day: "2026-12-05", events: [] },
  ]);
});

test("days in a list: today and tomorrow by name, others by date, another year's with it", () => {
  const today = "2026-12-05";
  expect(dayLabel(today, today)).toBe("Today");
  expect(dayLabel("2026-12-06", today)).toBe("Tomorrow");
  const later = dayLabel("2026-12-09", today);
  expect(later).not.toBe(dayLabel("2026-12-10", today));
  expect(later).not.toContain("2026");
  expect(dayLabel("2027-01-04", today)).toContain("2027");
});

test("a calendar's name drops the address a server adds, and a generic one gives the address", () => {
  const calendar = (name: string): Calendar => ({
    id: "c1",
    account: "a1",
    name,
    color: null,
    writable: true,
    primary: true,
  });
  const own = "ada@example.org";
  expect(
    calendarName(calendar("Stalwart Calendar (ada@example.org)"), own),
  ).toBe(own);
  expect(calendarName(calendar("Calendar"), own)).toBe(own);
  expect(calendarName(calendar("Default"), own)).toBe(own);
  expect(calendarName(calendar("Clinic rota (ada@example.org)"), own)).toBe(
    "Clinic rota",
  );
  expect(calendarName(calendar("Family"), own)).toBe("Family");
  expect(calendarName(calendar(""), own)).toBe(own);
});

test("a week inside one month is titled as the month; across two, both", () => {
  const inside = rangeFor("week", "2026-12-09");
  expect(viewTitle("week", "2026-12-09", inside)).toBe(
    viewTitle("month", "2026-12-09", rangeFor("month", "2026-12-09")),
  );
  const across = viewTitle(
    "week",
    "2026-12-02",
    rangeFor("week", "2026-12-02"),
  );
  expect(across).not.toBe(viewTitle("week", "2026-12-09", inside));
  expect(across).toContain("2026");
  const years = viewTitle("week", "2026-12-30", rangeFor("week", "2026-12-30"));
  expect(years).toContain("2026");
  expect(years).toContain("2027");
  expect(
    viewTitle("day", "2026-12-09", rangeFor("day", "2026-12-09")),
  ).toContain("2026");
});

test("someone else's invitation not answered yet asks for a reply and stays where it is", () => {
  const invite = gridEvent(
    event({ answer: "needs-action", mine: false }),
    "k",
    1,
  );
  expect([invite.status, invite.fixed]).toEqual(["invited", true]);
  const answered = gridEvent(
    event({ answer: "accepted", mine: false }),
    "k",
    1,
  );
  expect([answered.status, answered.fixed]).toEqual([undefined, true]);
  const own = gridEvent(event({ answer: "accepted", mine: true }), "k", 1);
  expect([own.status, own.fixed]).toEqual([undefined, undefined]);
});

test("a slot dragged to moves a form's days and hours and keeps the rest", () => {
  const form = { ...newForm("2026-12-07"), title: "Sync", location: "Room 2" };
  const start = new Date(2026, 11, 9, 14, 30).toISOString();
  const end = new Date(2026, 11, 9, 15, 15).toISOString();
  expect(formAt(form, start, end)).toMatchObject({
    title: "Sync",
    location: "Room 2",
    all_day: false,
    start_day: "2026-12-09",
    start_time: "14:30",
    end_day: "2026-12-09",
    end_time: "15:15",
  });
  expect(formAt(form, "2026-12-14", "2026-12-15")).toMatchObject({
    all_day: true,
    start_day: "2026-12-14",
    end_day: "2026-12-15",
  });
});

test("an event further off than half a day is counted in days on the calendar", () => {
  const review = event(hours(7, 10, 11));
  // Late on Saturday and early on Sunday, Monday is as far in days.
  expect(startsIn(review, new Date(2026, 11, 5, 23))).toBe(
    startsIn(review, new Date(2026, 11, 5, 8)),
  );
  expect(startsIn(review, new Date(2026, 11, 6, 9))).not.toBe(
    startsIn(review, new Date(2026, 11, 5, 9)),
  );
  // Within half a day, the minutes.
  expect(startsIn(review, new Date(2026, 11, 7, 9, 42))).toContain("18");
});
