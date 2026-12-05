import { expect, test } from "bun:test";
import { newForm } from "./model";
import { matchPeople, parseQuick, withQuick } from "./quickadd";

// Saturday 5 December 2026, ten in the morning, on the device's clock.
const now = new Date(2026, 11, 5, 10, 0);
const read = (text: string) => parseQuick(text, now);

test("a name with a day word and an hour", () => {
  expect(read("Lunch with Dana tomorrow 13:00")).toEqual({
    title: "Lunch",
    day: "2026-12-06",
    start: "13:00",
    people: ["Dana"],
  });
  expect(read("Call today at 3pm").day).toBe("2026-12-05");
  expect(read("Call the day after tomorrow at noon")).toMatchObject({
    title: "Call",
    day: "2026-12-07",
    start: "12:00",
  });
  expect(read("Dinner tonight")).toMatchObject({
    title: "Dinner",
    day: "2026-12-05",
    start: "19:00",
  });
  expect(read("Dinner tonight at 8").start).toBe("20:00");
});

test("a repeat, an hour and a length", () => {
  expect(read("Standup every weekday 9:30 for 15m")).toEqual({
    title: "Standup",
    // Saturday: the first weekday is Monday.
    day: "2026-12-07",
    start: "09:30",
    end: "09:45",
    minutes: 15,
    repeat: "weekdays",
    people: [],
  });
  expect(read("Review every Monday 10am")).toMatchObject({
    title: "Review",
    day: "2026-12-07",
    repeat: "weekly",
  });
  expect(read("Stretch daily 7:00").repeat).toBe("daily");
  expect(read("Sync weekly fri 4pm").repeat).toBe("weekly");
});

test("a range on a weekday, at a place", () => {
  expect(read("Board prep Fri 16-17:30 at Room 1")).toEqual({
    title: "Board prep",
    day: "2026-12-11",
    start: "16:00",
    end: "17:30",
    location: "Room 1",
    people: [],
  });
});

test("ranges read their morning or afternoon from either end", () => {
  const range = (text: string) => {
    const { start, end } = read(text);
    return [start, end];
  };
  expect(range("Workshop 4-5pm")).toEqual(["16:00", "17:00"]);
  expect(range("Brunch 11-1pm")).toEqual(["11:00", "13:00"]);
  expect(range("Talk from 4 to 5")).toEqual(["16:00", "17:00"]);
  expect(range("Party from 6 to 9")).toEqual(["18:00", "21:00"]);
  expect(range("Focus 9:30–11")).toEqual(["09:30", "11:00"]);
  expect(range("Focus 13:00 to 14:15")).toEqual(["13:00", "14:15"]);
  // Two small numbers with nothing more are not hours: a room, a score.
  expect(read("Room 1-2 setup").title).toBe("Room 1-2 setup");
});

test("hours alone: with minutes, a morning or an afternoon, or after 'at'", () => {
  expect(read("Call 9am").start).toBe("09:00");
  expect(read("Call 9:15 p.m.").start).toBe("21:15");
  expect(read("Call 12am").start).toBe("00:00");
  expect(read("Call at 9").start).toBe("09:00");
  // "At 3" is the afternoon's three.
  expect(read("Call at 3").start).toBe("15:00");
  expect(read("Call at midnight").start).toBe("00:00");
  // A number on its own is part of the name.
  expect(read("Top 10 ideas")).toMatchObject({ title: "Top 10 ideas" });
  expect(read("Call at 25:00").start).toBeUndefined();
});

test("an hour already gone today is tomorrow's", () => {
  expect(read("Run 7:00").day).toBe("2026-12-06");
  expect(read("Run 10:30").day).toBe("2026-12-05");
  expect(read("Run").day).toBeUndefined();
});

test("days by weekday, next week's, by date, or in so many days", () => {
  expect(read("Plan sat").day).toBe("2026-12-05");
  expect(read("Plan on Monday").day).toBe("2026-12-07");
  expect(read("Plan next Friday").day).toBe("2026-12-11");
  // This week's Sunday is tomorrow: the next is a week later.
  expect(read("Plan next Sunday").day).toBe("2026-12-13");
  expect(read("Plan Dec 14").day).toBe("2026-12-14");
  expect(read("Plan 9 December").day).toBe("2026-12-09");
  expect(read("Plan on the 20th").day).toBe("2026-12-20");
  expect(read("Plan the 2nd").day).toBe("2027-01-02");
  expect(read("Plan March 3rd").day).toBe("2027-03-03");
  expect(read("Plan Jan 5, 2028").day).toBe("2028-01-05");
  expect(read("Plan 2027-02-01").day).toBe("2027-02-01");
  expect(read("Plan in 3 days").day).toBe("2026-12-08");
  expect(read("Plan in 2 weeks").day).toBe("2026-12-19");
  expect(read("Plan next week").day).toBe("2026-12-07");
});

test("lengths in minutes and hours", () => {
  expect(read("Call 15:00 for 1h").end).toBe("16:00");
  expect(read("Call 15:00 for 1.5h").end).toBe("16:30");
  expect(read("Call 15:00 for 1h30").end).toBe("16:30");
  expect(read("Call 15:00 for 45 minutes").end).toBe("15:45");
  expect(read("Call 15:00 for an hour").end).toBe("16:00");
  expect(read("Call 15:00 for half an hour").end).toBe("15:30");
  expect(read("Call for 20 min").minutes).toBe(20);
  expect(read("Prep for board").title).toBe("Prep for board");
});

test("people and a place, in either order, up to the next of them", () => {
  expect(read("Coffee with Dana and Leo at Café Roma")).toMatchObject({
    title: "Coffee",
    people: ["Dana", "Leo"],
    location: "Café Roma",
  });
  expect(
    read("Coffee at Café Roma with Dana, Leo & Sam tomorrow"),
  ).toMatchObject({
    title: "Coffee",
    people: ["Dana", "Leo", "Sam"],
    location: "Café Roma",
  });
  expect(read("Offsite all day Dec 14")).toMatchObject({
    title: "Offsite",
    allDay: true,
    day: "2026-12-14",
  });
});

test("a quick entry fills the form it starts from, keeping what it does not say", () => {
  const slot = {
    ...newForm("2026-12-10", now),
    start_time: "11:00",
    end_time: "12:00",
  };
  // Only a name: the slot dragged stays.
  expect(withQuick(slot, read("Design sync"))).toMatchObject({
    title: "Design sync",
    start_day: "2026-12-10",
    start_time: "11:00",
    end_time: "12:00",
  });
  // A day moves the slot there, as long as it was.
  expect(withQuick(slot, read("Design sync tomorrow"))).toMatchObject({
    start_day: "2026-12-06",
    end_day: "2026-12-06",
    start_time: "11:00",
    end_time: "12:00",
  });
  // An hour keeps the slot's length unless the sentence gives one.
  expect(withQuick(slot, read("Design sync Fri 14:00"))).toMatchObject({
    start_day: "2026-12-11",
    start_time: "14:00",
    end_time: "15:00",
  });
  expect(withQuick(slot, read("Design sync for 30m"))).toMatchObject({
    start_time: "11:00",
    end_time: "11:30",
  });
  expect(withQuick(slot, read("Late call 23:30 for 1h"))).toMatchObject({
    start_day: "2026-12-05",
    start_time: "23:30",
    end_day: "2026-12-06",
    end_time: "00:30",
  });
  expect(
    withQuick(slot, read("Offsite all day Dec 14 at Lake House")),
  ).toMatchObject({
    all_day: true,
    start_day: "2026-12-14",
    end_day: "2026-12-14",
    location: "Lake House",
  });
});

test("people said by name are found among the contacts, by name, word or address", () => {
  const contacts = [
    { name: "Dana Ortiz", email: "dana@kestrel.example" },
    { name: "Leo Park", email: "leo@kestrel.example" },
    { name: "", email: "sam.okafor@example.org" },
  ];
  expect(
    matchPeople(["dana", "Park", "sam", "kim", "kim@example.org"], contacts),
  ).toEqual([
    { name: "dana", address: contacts[0] },
    { name: "Park", address: contacts[1] },
    { name: "sam", address: contacts[2] },
    { name: "kim", address: undefined },
    {
      name: "kim@example.org",
      address: { name: "", email: "kim@example.org" },
    },
  ]);
});
