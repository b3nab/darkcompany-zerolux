import { expect, test } from "bun:test";
import {
  addressList,
  chipsOf,
  domainOf,
  gridEvent,
  groupOf,
  grouped,
  inlineReply,
  invited,
  joinAddress,
  moveBy,
  outgoing,
  paletteOf,
  queueId,
  rangeFor,
  slotForm,
  startsIn,
  suggestionsOf,
  upNext,
  written,
} from "./model";
import type { CalendarEvent, Message, Summary } from "./model";

const own = "aspen@example.com";

const summary = (fields: Partial<Summary> = {}): Summary => ({
  id: "m1",
  account: "a1",
  folder: "INBOX",
  from: { name: "Birch", email: "birch@example.com" },
  to: [{ name: "Aspen", email: own }],
  subject: "Plans",
  date: new Date(2026, 10, 3, 9, 30).getTime(),
  preview: "",
  unread: false,
  flagged: false,
  draft: false,
  has_attachments: false,
  size: 10,
  ...fields,
});

const message = (fields: Partial<Message> = {}): Message => ({
  ...summary(),
  cc: [{ name: "Cedar", email: "cedar@example.com" }],
  bcc: [],
  reply_to: [],
  text: "See you\nthen",
  attachments: [],
  message_id: "<m1@example.com>",
  ...fields,
});

const event = (fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "e1",
  account: "a1",
  calendar: "c1",
  title: "Review",
  start: new Date(2026, 10, 3, 10).toISOString(),
  end: new Date(2026, 10, 3, 11).toISOString(),
  all_day: false,
  location: "",
  description: "",
  attendees: [],
  organizer: null,
  recurring: false,
  url: null,
  ...fields,
});

test("a calendar keeps one of six colours wherever it shows", () => {
  const keys = Array.from({ length: 50 }, (_, at) => `a1\ncalendar-${at}`);
  for (const key of keys) {
    expect(paletteOf(key)).toBe(paletteOf(key));
    expect(paletteOf(key)).toBeGreaterThanOrEqual(0);
    expect(paletteOf(key)).toBeLessThan(6);
  }
  expect(new Set(keys.map(paletteOf)).size).toBeGreaterThan(3);
});

test("messages fall in groups by day, in the order they come", () => {
  const now = new Date(2026, 10, 10, 12);
  const at = (days: number) => new Date(2026, 10, 10 - days, 8).getTime();
  expect(groupOf(at(0), now)).toBe(groupOf(at(0) + 3600_000, now));
  expect(groupOf(at(1), now)).not.toBe(groupOf(at(0), now));
  expect(groupOf(at(3), now)).toBe(groupOf(at(6), now));
  expect(groupOf(at(3), now)).not.toBe(groupOf(at(1), now));
  expect(groupOf(at(30), now)).not.toBe(groupOf(at(3), now));
  const groups = grouped([1, 1, 2, 2, 2, 3, 1], String);
  expect(groups.map((group) => group.items.length)).toEqual([2, 3, 1, 1]);
});

test("a message's chips name the agent that drafted it, then its note's, once each", () => {
  const nameOf = (id: string) => (id === "g1" ? "maple" : undefined);
  const chips = chipsOf(
    summary({
      agent: { id: "g1", did: "drafted" },
      note: {
        summary: null,
        chips: [
          { text: "Reply before Thursday", tone: "attention" },
          { text: "Reply before Thursday", tone: "attention" },
        ],
        needs_you: true,
        by: "g1",
        at: 1,
      },
    }),
    nameOf,
  );
  expect(chips.map((each) => each.tone)).toEqual(["agent", "attention"]);
  expect(chips[0]!.text).toContain("maple");
  expect(chipsOf(summary(), nameOf)).toEqual([]);
});

test("an address field splits outside quotes and angles", () => {
  const named = written({ name: "Olive, Jr.", email: "olive@example.com" });
  expect(
    addressList(`${named}, birch@example.com; Cedar <cedar@example.com>`),
  ).toEqual([named, "birch@example.com", "Cedar <cedar@example.com>"]);
  expect(addressList(" , ")).toEqual([]);
  expect(domainOf({ name: "", email: "birch@example.com" })).toBe(
    "example.com",
  );
  expect(domainOf(null)).toBe("");
});

test("contacts are offered as the addresses they add", () => {
  const [named, bare] = suggestionsOf([
    { name: "Birch", email: "birch@example.com" },
    { name: "", email: "cedar@example.com" },
  ]);
  expect(named!.value).toBe("Birch <birch@example.com>");
  expect(named!.detail).toBe("birch@example.com");
  expect(bare!.value).toBe("cedar@example.com");
  expect(bare!.detail).toBeUndefined();
});

test("queued sends get names of their own", () => {
  expect(queueId()).not.toBe(queueId());
});

test("a reply in place starts empty and sends the message quoted under it", () => {
  const read = message();
  const reply = inlineReply(read, "reply_all", own);
  expect(reply.text).toBe("");
  expect(reply.reply_to).toBe("m1");
  expect(reply.cc).toContain("cedar@example.com");
  const sent = outgoing({ ...reply, text: "Yes  \n" }, read);
  expect(sent.text.startsWith("Yes\n\n")).toBe(true);
  expect(sent.text).toContain("> See you");
  // A draft goes as it is written.
  const draft = { ...reply, text: "Mine", draft: "d1" };
  expect(outgoing(draft, read)).toEqual(draft);
  // A new message has nothing to quote.
  const fresh = { ...reply, reply_to: undefined, text: "Hi" };
  expect(outgoing(fresh, read)).toEqual(fresh);
});

test("an all-day event's last day is its own on the grid; answers and notes show", () => {
  const holiday = gridEvent(
    event({ all_day: true, start: "2026-11-03", end: "2026-11-05" }),
    "k",
    2,
  );
  expect([holiday.start, holiday.end, holiday.allDay]).toEqual([
    "2026-11-03",
    "2026-11-04",
    true,
  ]);
  const single = gridEvent(
    event({ all_day: true, start: "2026-11-03", end: "2026-11-03" }),
    "k",
    2,
  );
  expect(single.end).toBe("2026-11-03");
  const maybe = gridEvent(
    event({
      answer: "tentative",
      note: { summary: "x", chips: [], needs_you: true, by: null, at: 1 },
    }),
    "k",
    4,
  );
  expect([maybe.id, maybe.color, maybe.status, maybe.tone]).toEqual([
    "k",
    4,
    "tentative",
    "attention",
  ]);
  expect(gridEvent(event({ answer: "accepted" }), "k", 0).status).toBe(
    undefined,
  );
});

test("how soon an event is changes as it nears, runs and ends", () => {
  const review = event();
  const at = (hour: number, minute = 0) => new Date(2026, 10, 3, hour, minute);
  expect(startsIn(review, at(9, 42))).toContain("18");
  expect(startsIn(review, at(10, 35))).toContain("25");
  expect(startsIn(review, at(10, 35))).not.toBe(startsIn(review, at(9, 42)));
  expect(startsIn(review, at(11))).toBe(startsIn(review, at(18)));
  expect(startsIn(review, new Date(2026, 10, 1))).toContain("2");
});

test("only an invitation the account did not send asks for an answer", () => {
  expect(invited(event({ answer: "needs-action", mine: false }))).toBe(true);
  expect(invited(event({ answer: "accepted", mine: true }))).toBe(false);
  expect(invited(event({ answer: null }))).toBe(false);
  expect(invited(event())).toBe(false);
});

test("up next is the earliest timed event not yet over", () => {
  const now = new Date(2026, 10, 3, 10, 30);
  const over = event({
    id: "over",
    end: new Date(2026, 10, 3, 10).toISOString(),
  });
  const running = event({ id: "running" });
  const later = event({
    id: "later",
    start: new Date(2026, 10, 3, 14).toISOString(),
    end: new Date(2026, 10, 3, 15).toISOString(),
  });
  const allDay = event({
    id: "day",
    all_day: true,
    start: "2026-11-03",
    end: "2026-11-04",
  });
  expect(upNext([later, over, allDay, running], now)?.id).toBe("running");
  expect(upNext([over, allDay], now)).toBeUndefined();
});

test("a meeting link opens as a web address", () => {
  expect(joinAddress("meet.example.org/abc")).toBe(
    "https://meet.example.org/abc",
  );
  expect(joinAddress(" https://meet.example.org/abc ")).toBe(
    "https://meet.example.org/abc",
  );
});

test("a slot dragged over becomes a new event's form", () => {
  const start = new Date(2026, 10, 3, 9, 15);
  const end = new Date(2026, 10, 3, 10, 45);
  const timed = slotForm(start.toISOString(), end.toISOString());
  expect([
    timed.all_day,
    timed.start_day,
    timed.start_time,
    timed.end_time,
  ]).toEqual([false, "2026-11-03", "09:15", "10:45"]);
  const days = slotForm("2026-11-03", "2026-11-05");
  expect([days.all_day, days.start_day, days.end_day]).toEqual([
    true,
    "2026-11-03",
    "2026-11-05",
  ]);
});

test("each view shows its days and moves by them", () => {
  // Wednesday 4 November 2026.
  const day = "2026-11-04";
  expect(rangeFor("day", day)).toEqual({ from: day, to: "2026-11-05" });
  expect(rangeFor("week", day)).toEqual({
    from: "2026-11-02",
    to: "2026-11-09",
  });
  expect(rangeFor("week", day, true)).toEqual({ from: day, to: "2026-11-07" });
  // November 2026 starts on a Sunday and ends on a Monday: whole weeks around it.
  expect(rangeFor("month", day)).toEqual({
    from: "2026-10-26",
    to: "2026-12-07",
  });
  expect(moveBy("day", day, -1)).toBe("2026-11-03");
  expect(moveBy("week", day, 1)).toBe("2026-11-11");
  expect(moveBy("week", day, 1, true)).toBe("2026-11-07");
  expect(moveBy("month", day, 1)).toBe("2026-12-01");
});
