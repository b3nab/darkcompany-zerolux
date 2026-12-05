/**
 * Quick add: an event written as a sentence, as "Lunch with Dana tomorrow 13:00", read into
 * its name, day, hours, place, people and how it repeats. English words; days and hours on
 * the device's clock.
 */
import { addDays, clock, dayOf } from "./model";
import type { Address, EventForm } from "./model";

/** What a sentence says of an event. */
export interface Quick {
  /** What is left once the rest is read: the event's name. */
  title: string;
  /** Its day, `YYYY-MM-DD`: said, or the next one its hour has not passed on. */
  day?: string;
  /** Its hours, `HH:MM`. */
  start?: string;
  end?: string;
  /** How long, said with "for": in minutes. */
  minutes?: number;
  allDay?: boolean;
  /** Said with "at": "at Room 1". */
  location?: string;
  /** Said with "with", as written: names or addresses. */
  people: string[];
  /** Every day, every weekday, or every week on its day. */
  repeat?: "daily" | "weekdays" | "weekly";
}

const WEEKDAYS = [
  ["sunday", "sun"],
  ["monday", "mon"],
  ["tuesday", "tues", "tue"],
  ["wednesday", "wed"],
  ["thursday", "thurs", "thur", "thu"],
  ["friday", "fri"],
  ["saturday", "sat"],
];
const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const WEEKDAY = WEEKDAYS.flat()
  .sort((a, b) => b.length - a.length)
  .join("|");
const MONTH =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const ORDINAL = "(?:st|nd|rd|th)?";
/** An hour: `9`, `9:30`, `9.30`, `9pm`, `9:30 am`. */
const TIME = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*([ap]\\.?m?\\.?)?(?![\\w:])";
const UNTIL = "\\s*(?:-|–|—|to|until|till)\\s*";
/** Words a place or a list of people ends before. */
const NEXT = "(?=\\s+(?:with|at|on|for|every|from)\\b|\\s*[,;]?\\s*$)";

const weekdayOf = (word: string) =>
  WEEKDAYS.findIndex((names) => names.includes(word.toLowerCase()));
const monthOf = (word: string) =>
  MONTHS.indexOf(word.slice(0, 3).toLowerCase());
const at = (hours: number, minutes = 0) =>
  `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours! * 60 + minutes!;
};

/** An hour as read: 24-hour, or with its morning or afternoon; null for none. */
function hourOf(
  hours: string,
  minutes: string | undefined,
  meridiem: string | undefined,
  /** A bare hour, as "at 3", is the afternoon's from 1 to 6. */
  bare = false,
): number | null {
  let hour = Number(hours);
  const minute = Number(minutes ?? 0);
  if (minute > 59) return null;
  const half = meridiem?.[0]?.toLowerCase();
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  } else if (hour > 23) return null;
  else if (bare && hour >= 1 && hour <= 6) hour += 12;
  return hour * 60 + minute;
}

/** The next `weekday` (0 Sunday) from a day: that day itself, or with `after`, strictly after. */
function nextWeekday(from: string, weekday: number, after = false) {
  const today = new Date(`${from}T12:00:00`).getDay();
  const ahead = (weekday - today + 7) % 7 || (after ? 7 : 0);
  return addDays(from, ahead);
}

/** A day of a month: this year's, or next year's once it has gone by. */
function dateIn(today: string, month: number, date: number, year?: number) {
  const thisYear = Number(today.slice(0, 4));
  const made = (y: number) =>
    `${y}-${String(month + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
  if (year) return made(year);
  const day = made(thisYear);
  return day < today ? made(thisYear + 1) : day;
}

/**
 * Reads a sentence into an event, against `now`: days in words ("tomorrow", "Fri", "next
 * Friday", "Dec 9", "9 December", "the 9th"), hours and ranges ("13:00", "1pm", "16-17:30",
 * "from 4 to 5pm", "noon"), "for 15m" and "for 1h30", "all day", "at <place>", "with
 * <people>", "every weekday", "daily", "every Monday".
 */
export function parseQuick(text: string, now = new Date()): Quick {
  const today = dayOf(now);
  let rest = ` ${text.replace(/\s+/g, " ")} `;
  const take = (pattern: RegExp, read: (...parts: string[]) => boolean) => {
    rest = rest.replace(pattern, (whole, ...parts: string[]) =>
      read(...parts) ? " " : whole,
    );
  };
  const quick: Quick = { title: "", people: [] };
  let startMinute: number | undefined;
  let endMinute: number | undefined;
  let weekday: number | undefined;
  let evening = false;

  take(/\b(every\s+weekday|weekdays|every\s+day|daily)\b/i, (said) => {
    quick.repeat = /^(every\s+day|daily)$/i.test(said!) ? "daily" : "weekdays";
    return true;
  });
  take(new RegExp(`\\bevery\\s+(${WEEKDAY})\\b`, "i"), (name) => {
    quick.repeat = "weekly";
    weekday = weekdayOf(name!);
    return true;
  });
  take(/\b(every\s+week|weekly)\b/i, () => {
    quick.repeat = "weekly";
    return true;
  });
  take(/\ball[\s-]day\b/i, () => (quick.allDay = true));

  // Days.
  take(/\b(\d{4})-(\d{2})-(\d{2})\b/, (year, month, date) => {
    quick.day = `${year}-${month}-${date}`;
    return true;
  });
  take(
    new RegExp(
      `\\b(?:on\\s+)?(${MONTH})\\.?\\s+(\\d{1,2})${ORDINAL}\\b(?:,?\\s+(\\d{4})\\b)?`,
      "i",
    ),
    (month, date, year) => {
      quick.day = dateIn(
        today,
        monthOf(month!),
        Number(date),
        year ? Number(year) : undefined,
      );
      return Number(date) >= 1 && Number(date) <= 31;
    },
  );
  take(
    new RegExp(
      `\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})${ORDINAL}\\s+(?:of\\s+)?(${MONTH})\\b(?:,?\\s+(\\d{4})\\b)?`,
      "i",
    ),
    (date, month, year) => {
      quick.day = dateIn(
        today,
        monthOf(month!),
        Number(date),
        year ? Number(year) : undefined,
      );
      return Number(date) >= 1 && Number(date) <= 31;
    },
  );
  take(/\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)\b/i, (date) => {
    const day = Number(date);
    if (day < 1 || day > 31) return false;
    // This month's, or the next's once it has gone by.
    const month = new Date(`${today}T12:00:00`);
    month.setDate(1);
    if (day < now.getDate()) month.setMonth(month.getMonth() + 1);
    quick.day = dateIn(today, month.getMonth(), day, month.getFullYear());
    return true;
  });
  take(
    /\b(?:the\s+)?(day after tomorrow|tomorrow|tmrw|tmr|today|tonight)\b/i,
    (word) => {
      const said = word!.toLowerCase();
      quick.day = said.startsWith("day after")
        ? addDays(today, 2)
        : said.startsWith("t") && said !== "today" && said !== "tonight"
          ? addDays(today, 1)
          : today;
      evening = said === "tonight";
      return true;
    },
  );
  take(/\bin\s+(\d+)\s+(days?|weeks?)\b/i, (count, unit) => {
    quick.day = addDays(today, Number(count) * (/^w/i.test(unit!) ? 7 : 1));
    return true;
  });
  take(/\bnext\s+week\b/i, () => {
    quick.day = nextWeekday(today, 1, true);
    return true;
  });
  take(
    new RegExp(`\\b(?:on\\s+)?(?:(next|this)\\s+)?(${WEEKDAY})\\b\\.?`, "i"),
    (which, name) => {
      const wanted = weekdayOf(name!);
      const next = which?.toLowerCase() === "next";
      let day = nextWeekday(today, wanted, next);
      // "Next Friday" is next week's, when this week's is still ahead.
      const sunday = nextWeekday(today, 0);
      if (next && day <= sunday) day = addDays(day, 7);
      quick.day = day;
      weekday = wanted;
      return true;
    },
  );

  // Hours: a range first, then one hour, then the words for them.
  take(
    new RegExp(`(?:\\b(from|at)\\s+|\\b)${TIME}${UNTIL}${TIME}`, "i"),
    (lead, h1, m1, p1, h2, m2, p2) => {
      const said = Boolean(lead || m1 || m2 || p1 || p2);
      if (!said && Number(h1) < 13 && Number(h2) < 13) return false;
      const end = hourOf(h2!, m2, p2, !m2);
      let start = hourOf(h1!, m1, p1 ?? p2, !m1);
      // "11-1pm" starts in the morning; "4-5pm" in the afternoon.
      if (!p1 && p2 && start !== null && end !== null && start > end)
        start = hourOf(h1!, m1, p2[0]!.toLowerCase() === "p" ? "a" : "p");
      if (start === null || end === null) return false;
      // "From 6 to 9" ends in the evening, not the next morning.
      startMinute = start;
      endMinute =
        !p2 && end <= start && end + 12 * 60 > start ? end + 12 * 60 : end;
      return true;
    },
  );
  take(/\b(?:at\s+)?(noon|midday|midnight)\b/i, (word) => {
    startMinute = /night/i.test(word!) ? 0 : 12 * 60;
    return true;
  });
  take(new RegExp(`(?:\\b(at)\\s+|@\\s*|\\b)${TIME}`, "i"), (lead, h, m, p) => {
    if (startMinute !== undefined && endMinute !== undefined) return false;
    if (!lead && !m && !p) return false;
    const minute = hourOf(h!, m, p, !m && !p);
    if (minute === null) return false;
    startMinute = minute;
    return true;
  });
  take(
    /\bfor\s+(an?|half\s+an|\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)(?![a-z])(?:\s*(\d+)\s*(?:minutes?|mins?|m)?\b)?/i,
    (count, unit, more) => {
      const amount = /half/i.test(count!)
        ? 0.5
        : /^an?$/i.test(count!)
          ? 1
          : Number(count!.replace(",", "."));
      quick.minutes = Math.round(
        /^h/i.test(unit!) ? amount * 60 + Number(more ?? 0) : amount,
      );
      return quick.minutes > 0;
    },
  );

  // A place and people, up to the next of them, from what is left.
  take(new RegExp(`\\bwith\\s+(.+?)${NEXT}`, "i"), (names) => {
    quick.people = names!
      .split(/\s*(?:,|;|&|\band\b)\s*/i)
      .map((name) => name.trim())
      .filter(Boolean);
    return quick.people.length > 0;
  });
  take(new RegExp(`(?:\\bat|@)\\s+(.+?)${NEXT}`, "i"), (place) => {
    quick.location = place!.trim();
    return Boolean(quick.location);
  });

  quick.title = rest
    .replace(/\s+/g, " ")
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, "")
    .replace(/\s+(?:on|at|from|for|in|,)$/i, "")
    .trim();

  // "Tonight at 8" is the evening's eight, and "tonight" alone starts at seven.
  if (evening) {
    startMinute ??= 19 * 60;
    if (startMinute < 12 * 60) startMinute += 12 * 60;
  }
  // Where nothing said the day: the next one its hour or its repeat falls on.
  if (startMinute !== undefined)
    quick.start = at(Math.floor(startMinute / 60), startMinute % 60);
  if (endMinute !== undefined) {
    quick.end = at(Math.floor(endMinute / 60) % 24, endMinute % 60);
  } else if (quick.start && quick.minutes) {
    const end = (minutesOf(quick.start) + quick.minutes) % (24 * 60);
    quick.end = at(Math.floor(end / 60), end % 60);
  }
  if (!quick.day && (quick.start || quick.repeat)) {
    const passed =
      quick.start !== undefined &&
      minutesOf(quick.start) <= minutesOf(clock(now));
    let day = passed ? addDays(today, 1) : today;
    if (quick.repeat === "weekdays")
      while ([0, 6].includes(new Date(`${day}T12:00:00`).getDay()))
        day = addDays(day, 1);
    if (quick.repeat === "weekly" && weekday !== undefined)
      day = nextWeekday(day, weekday);
    quick.day = day;
  }
  return quick;
}

/**
 * The form a quick entry makes, from the form it starts from (a slot dragged, or the next
 * hour): what the sentence says replaces what the form had, the rest stays.
 */
export function withQuick(form: EventForm, quick: Quick): EventForm {
  const next: EventForm = {
    ...form,
    title: quick.title,
    ...(quick.location ? { location: quick.location } : {}),
  };
  const length =
    Date.parse(`${form.end_day}T${form.end_time}`) -
    Date.parse(`${form.start_day}T${form.start_time}`);
  if (quick.allDay) {
    const day = quick.day ?? form.start_day;
    return { ...next, all_day: true, start_day: day, end_day: day };
  }
  if (quick.day) {
    const shift = Math.round(
      (Date.parse(`${quick.day}T12:00`) -
        Date.parse(`${form.start_day}T12:00`)) /
        86_400_000,
    );
    next.start_day = quick.day;
    next.end_day = addDays(form.end_day, shift);
  }
  if (quick.start) {
    next.all_day = false;
    next.start_time = quick.start;
    const minutes = quick.end
      ? (minutesOf(quick.end) - minutesOf(quick.start) + 24 * 60) % (24 * 60) ||
        24 * 60
      : (quick.minutes ?? (length > 0 ? length / 60_000 : 60));
    const end = new Date(`${next.start_day}T${quick.start}`);
    end.setMinutes(end.getMinutes() + minutes);
    next.end_day = dayOf(end);
    next.end_time = clock(end);
  } else if (quick.minutes) {
    const end = new Date(`${next.start_day}T${next.start_time}`);
    end.setMinutes(end.getMinutes() + quick.minutes);
    next.end_day = dayOf(end);
    next.end_time = clock(end);
  }
  return next;
}

/**
 * People said by name found among those the accounts write with: a name matches a contact
 * whose name, or any word of it, or whose address, starts with it. An address is itself.
 */
export function matchPeople(names: string[], contacts: Address[]) {
  return names.map((name) => {
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(name))
      return { name, address: { name: "", email: name } };
    const said = name.toLowerCase();
    const found =
      contacts.find((each) => each.name.toLowerCase() === said) ??
      contacts.find(
        (each) =>
          each.name.toLowerCase().startsWith(said) ||
          each.name
            .toLowerCase()
            .split(/\s+/)
            .some((word) => word.startsWith(said)) ||
          each.email.toLowerCase().startsWith(said),
      );
    return { name, address: found };
  });
}
