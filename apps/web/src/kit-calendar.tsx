import { useEffect, useMemo, useState } from "react";
import type { Actor } from "@zerolux/chat";
import type { CalendarEvent, Day } from "../../../packages/ui/src/calendar";
import {
  addDays,
  addMonths,
  atMinutes,
  dayOf,
  eventsOn,
  momentOf,
  monthOf,
  toDate,
  weekOf,
} from "../../../packages/ui/src/calendar";
import { MiniMonth, MonthGrid, TimeGrid } from "./native-calendar";
import { UiActors, uiComponents } from "./native-ui";

const {
  Avatar,
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Input,
  List,
  ListItem,
  Markdown,
  Page,
  Section,
  Select,
  Split,
  Stack,
  Tabs,
  Text,
} = uiComponents;

/**
 * The Calendar screen on made-up data: the prototype of the Calendar extension's view. Its
 * week, month and agenda, the calendars at the side, an event open in the inspector. It
 * asks the kernel for nothing.
 */

type View = "day" | "week" | "month" | "agenda";
type Answer = "yes" | "maybe" | "no" | "waiting";

interface Calendar {
  id: string;
  name: string;
  color: number;
}

interface Guest {
  /** A person or agent of the workspace, drawn with the kit's Avatar. */
  actor?: string;
  name: string;
  email?: string;
  answer: Answer;
  organizer?: boolean;
}

interface Details {
  calendar: string;
  place?: string;
  link?: string;
  guests?: Guest[];
  notes?: string;
  /** What an agent prepared for it, and who. */
  brief?: { by: string; text: string; from: string };
}

const CALENDARS: Calendar[] = [
  { id: "work", name: "Work", color: 0 },
  { id: "team", name: "Northwind team", color: 4 },
  { id: "personal", name: "Personal", color: 2 },
  { id: "holidays", name: "Holidays", color: 1 },
];

const actor = (id: string, name: string, kind: Actor["kind"]): Actor => ({
  id,
  name,
  kind,
  owner_id: kind === "agent" ? "ines" : null,
  invited_by: null,
  harness: kind === "agent" ? "claude-code" : null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  archived: false,
  created_at: 0,
});

const PEOPLE: Actor[] = [
  actor("ines", "Ines", "human"),
  actor("maya", "Maya", "human"),
  actor("tomas", "Tomás", "human"),
  actor("sam", "Sam", "human"),
  actor("scout", "scout", "agent"),
  actor("ledger", "ledger", "agent"),
];

/** The week shown first: this one, with a fixed clock so the screen reads the same each time. */
const MONDAY = weekOf(dayOf(new Date()))[0]!;
const NOW = momentOf(atMinutes(addDays(MONDAY, 2), 10 * 60 + 12));

const at = (offset: number, clock: string) =>
  momentOf(
    atMinutes(
      addDays(MONDAY, offset),
      Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)),
    ),
  );

type Mock = CalendarEvent & Details;

function mock(): Mock[] {
  const events: Mock[] = [];
  const timed = (
    id: string,
    offset: number,
    from: string,
    to: string,
    calendar: string,
    title: string,
    more: Partial<Mock> = {},
  ) =>
    events.push({
      id,
      title,
      start: at(offset, from),
      end: at(offset, to),
      calendar,
      color: CALENDARS.find((one) => one.id === calendar)!.color,
      ...more,
    });
  // Every weekday of the month around this week.
  for (let offset = -21; offset < 35; offset += 1) {
    if (((offset % 7) + 7) % 7 >= 5) continue;
    timed(`standup-${offset}`, offset, "09:00", "09:15", "team", "Standup", {
      subtitle: "Northwind team",
      link: "meet.northwind.example/standup",
    });
  }
  timed("roadmap", 0, "10:00", "11:00", "work", "Roadmap review", {
    subtitle: "Room 2 · Maya, Tomás",
    place: "Room 2",
  });
  timed("lunch-sam", 0, "13:00", "14:00", "personal", "Lunch with Sam", {
    place: "Tavares",
  });
  timed("interview", 0, "15:30", "16:30", "work", "Interview: frontend", {
    subtitle: "Video call",
  });
  timed("critique", 1, "09:30", "10:30", "team", "Design critique", {
    subtitle: "Studio",
  });
  timed("vendor", 1, "10:00", "10:45", "work", "Vendor call: Halcyon", {
    status: "tentative",
  });
  timed("focus", 1, "14:00", "15:30", "work", "Focus: Q1 plan", {
    tone: "agent",
    subtitle: "Held by scout",
    notes:
      "scout kept this time free for the plan; it moves if a meeting needs it.",
  });
  timed("one-one", 1, "16:00", "16:30", "team", "1:1 Maya");
  timed("plover", 2, "10:30", "11:15", "work", "Plover Finance discovery", {
    subtitle: "Nia Patel, Owen Mercer",
    place: "Video call",
    link: "meet.northwind.example/xvk-qmrt-zpa",
    guests: [
      {
        name: "Nia Patel",
        email: "nia@plover.example",
        answer: "yes",
        organizer: true,
      },
      { actor: "ines", name: "Ines", answer: "waiting" },
      { name: "Owen Mercer", email: "owen@plover.example", answer: "yes" },
      { actor: "maya", name: "Maya", answer: "maybe" },
      { actor: "tomas", name: "Tomás", answer: "no" },
      { actor: "scout", name: "scout", answer: "yes" },
    ],
    brief: {
      by: "scout",
      from: "From 3 emails and the call on the 6th",
      text: "Nia's team picks a component library for a treasury dashboard shipping in Q1. They want **about 12 seats** and proof that agents keep their design tokens.\n\n- **You owe** the SOC 2 report and the DPA, promised on the 6th.\n- **Ask** who signs off besides security.",
    },
    notes: "Agenda: their stack, the seats, security review, next steps.",
  });
  timed("hiring", 2, "11:30", "12:30", "team", "Hiring sync", {
    subtitle: "Tomás, Sam",
  });
  timed("payroll", 2, "12:45", "13:15", "work", "Payroll check", {
    tone: "agent",
    subtitle: "Held by ledger",
  });
  timed("coffee", 2, "13:30", "14:00", "personal", "Coffee with Nia", {
    status: "tentative",
  });
  timed("board", 2, "16:00", "17:30", "work", "Board prep", {
    subtitle: "Room 1",
  });
  timed("investor", 3, "10:00", "11:00", "work", "Investor update", {
    tone: "agent",
    subtitle: "Draft by scout",
  });
  timed("team-lunch", 3, "12:00", "13:30", "team", "Team lunch", {
    place: "Mercado",
  });
  timed("arcwell", 3, "15:00", "16:00", "work", "Arcwell intro", {
    status: "declined",
  });
  timed("yoga", 3, "18:00", "19:00", "personal", "Yoga");
  timed("demo", 4, "10:00", "11:00", "team", "Sprint demo");
  timed("retro", 4, "14:00", "14:45", "team", "Retro");
  timed("dinner", 4, "19:30", "22:30", "personal", "Dinner at Joana's");
  timed("climb", 5, "10:00", "12:30", "personal", "Climbing");
  timed("review", 9, "14:00", "15:30", "work", "Quarterly review");
  timed("dentist", 11, "08:30", "09:15", "personal", "Dentist");
  timed("brightline", -5, "13:00", "14:00", "work", "Brightline terms");
  timed("pitch", -3, "11:00", "12:00", "work", "Pitch rehearsal");
  const allDay = (
    id: string,
    from: number,
    to: number,
    calendar: string,
    title: string,
    more: Partial<Mock> = {},
  ) =>
    events.push({
      id,
      title,
      start: addDays(MONDAY, from),
      end: addDays(MONDAY, to),
      allDay: true,
      calendar,
      color: CALENDARS.find((one) => one.id === calendar)!.color,
      ...more,
    });
  allDay("offsite", 1, 3, "team", "Offsite prep");
  allDay("release", 4, 4, "work", "Release 0.4", { tone: "attention" });
  allDay("lisbon", 8, 10, "personal", "Lisbon");
  allDay("holiday", 15, 16, "holidays", "Office closed");
  return events;
}

const time = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const monthYear = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
});
const dayName = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const longDay = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** "Today", "Tomorrow", or the day by name. */
function whenDay(day: Day, today: Day) {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  return dayName.format(toDate(day));
}

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** How far an event is from now: "in 18 min", "ends in 25 min", "ended". */
function startsIn(event: CalendarEvent, now: Date) {
  const start = toDate(event.start).getTime();
  const end = toDate(event.end).getTime();
  const minutes = (moment: number) =>
    Math.round((moment - now.getTime()) / 60_000);
  if (now.getTime() >= end) return "Ended";
  if (now.getTime() >= start) return `Ends in ${duration(minutes(end))}`;
  const until = minutes(start);
  if (until >= 48 * 60) return `In ${Math.round(until / (24 * 60))} days`;
  return `Starts in ${duration(until)}`;
}

function length(event: CalendarEvent) {
  return Math.round(
    (toDate(event.end).getTime() - toDate(event.start).getTime()) / 60_000,
  );
}

/** The week's number, ISO's. */
function weekNumber(day: Day) {
  const thursday = toDate(addDays(weekOf(day)[0]!, 3));
  const first = new Date(thursday.getFullYear(), 0, 4);
  return (
    1 +
    Math.round(
      (thursday.getTime() - toDate(weekOf(dayOf(first))[0]!).getTime()) /
        (7 * 864e5),
    )
  );
}

const ANSWERS: Record<
  Answer,
  { label: string; tone: "success" | "warning" | "danger" | "muted" }
> = {
  yes: { label: "Going", tone: "success" },
  maybe: { label: "Maybe", tone: "warning" },
  no: { label: "Not going", tone: "danger" },
  waiting: { label: "Waiting", tone: "muted" },
};

/** A calendar's color, as a dot: the theme's palette. */
function Dot({ color, hollow }: { color: number; hollow?: boolean }) {
  return (
    <span
      aria-hidden
      className="size-2.5 shrink-0 rounded-full"
      style={
        hollow
          ? { boxShadow: `inset 0 0 0 1.5px var(--color-author-${color})` }
          : { background: `var(--color-author-${color})` }
      }
    />
  );
}

function useNarrow() {
  const query = "(max-width: 640px)";
  const [narrow, setNarrow] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const change = () => setNarrow(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, []);
  return narrow;
}

export default function KitCalendar() {
  const now = toDate(NOW);
  const today = dayOf(now);
  const narrow = useNarrow();
  const [events, setEvents] = useState<Mock[]>(mock);
  const [view, setView] = useState<View>("week");
  const [day, setDay] = useState<Day>(today);
  const [hidden, setHidden] = useState<string[]>([]);
  const [selected, setSelected] = useState<string>();
  const [open, setOpen] = useState(true);
  const [search, setSearch] = useState("");

  const shown = useMemo(
    () =>
      events.filter(
        (event) =>
          !hidden.includes(event.calendar) &&
          event.title.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    [events, hidden, search],
  );
  const days = useMemo(() => {
    if (view === "day") return [day];
    if (narrow) return [day, addDays(day, 1), addDays(day, 2)];
    return weekOf(day);
  }, [view, day, narrow]);
  const marked = useMemo(
    () => [
      ...new Set(
        shown
          .filter((event) => event.id.startsWith("standup") === false)
          .map((event) => dayOf(toDate(event.start))),
      ),
    ],
    [shown],
  );
  const event = events.find((one) => one.id === selected);
  const next = shown
    .filter((one) => !one.allDay && toDate(one.end) > now)
    .sort((a, b) => toDate(a.start).getTime() - toDate(b.start).getTime())[0];

  const step = (by: number) => {
    if (view === "month") setDay(addMonths(monthOf(day), by) + day.slice(7));
    else setDay(addDays(day, by * (view === "day" ? 1 : narrow ? 3 : 7)));
  };
  const answer = (id: string, value: Answer) =>
    setEvents((all) =>
      all.map((one) =>
        one.id !== id
          ? one
          : {
              ...one,
              status:
                value === "maybe"
                  ? "tentative"
                  : value === "no"
                    ? "declined"
                    : undefined,
              guests: one.guests?.map((guest) =>
                guest.actor === "ines" ? { ...guest, answer: value } : guest,
              ),
            },
      ),
    );
  const create = (start: string, end: string) => {
    const id = `new-${Date.now()}`;
    setEvents((all) => [
      ...all,
      {
        id,
        title: "New event",
        start,
        end,
        allDay: start.length === 10,
        calendar: "work",
        color: 0,
      },
    ]);
    setSelected(id);
  };
  const change = (id: string, next: Partial<Mock>) =>
    setEvents((all) =>
      all.map((one) => (one.id === id ? { ...one, ...next } : one)),
    );

  const tabs = (
    <Tabs
      items={[
        { value: "day", label: "Day" },
        { value: "week", label: narrow ? "3 days" : "Week" },
        { value: "month", label: "Month" },
        { value: "agenda", label: "Agenda" },
      ]}
      value={view}
      onChange={(value) => setView(value as View)}
    />
  );

  const title =
    view === "day"
      ? longDay.format(toDate(day))
      : monthYear.format(toDate(`${monthOf(day)}-01`));

  const list = (
    <>
      <div className="px-3 pb-3">
        <MiniMonth
          value={day}
          onChange={(picked) => {
            setDay(picked);
            setOpen(true);
          }}
          marked={marked}
          now={NOW}
          range={
            view === "month"
              ? undefined
              : { start: days[0]!, end: days.at(-1)! }
          }
        />
      </div>
      <Section title="Calendars">
        {CALENDARS.map((calendar) => {
          const off = hidden.includes(calendar.id);
          return (
            <ListItem
              key={calendar.id}
              title={calendar.name}
              leading={<Dot color={calendar.color} hollow={off} />}
              accessory={
                <IconButton
                  icon={off ? "eye-off" : "eye"}
                  label={`${off ? "Show" : "Hide"} ${calendar.name}`}
                  onPress={() =>
                    setHidden((all) =>
                      off
                        ? all.filter((id) => id !== calendar.id)
                        : [...all, calendar.id],
                    )
                  }
                />
              }
            />
          );
        })}
      </Section>
      {next && (
        <div className="px-3">
          <Card title="Up next" onPress={() => setSelected(next.id)}>
            <Stack gap={4}>
              <Text>{next.title}</Text>
              <Text size="sm" tone="muted">
                {time.format(toDate(next.start))} · {startsIn(next, now)}
              </Text>
            </Stack>
            {next.link && (
              <Button
                title="Join"
                variant="primary"
                onPress={() => setSelected(next.id)}
              />
            )}
          </Card>
        </div>
      )}
    </>
  );

  const agenda = (
    <Stack gap={8}>
      {Array.from({ length: 14 }, (_, at) => addDays(day, at)).map((date) => {
        const on = eventsOn(shown, date);
        if (!on.length) return null;
        return (
          <Section
            key={date}
            title={`${whenDay(date, today)} · ${longDay.format(toDate(date))}`}
          >
            {on.map((one) => (
              <ListItem
                key={one.id}
                title={one.title}
                subtitle={[
                  one.subtitle ?? one.place,
                  one.allDay ? undefined : duration(length(one)),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                selected={one.id === selected}
                onPress={() => setSelected(one.id)}
                leading={
                  <span className="flex w-16 shrink-0 items-center gap-2">
                    <span
                      aria-hidden
                      className="h-8 w-[3px] rounded-full"
                      style={{
                        background: one.tone
                          ? `var(--color-${one.tone})`
                          : `var(--color-author-${one.color ?? 0})`,
                      }}
                    />
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {one.allDay ? "All day" : time.format(toDate(one.start))}
                    </span>
                  </span>
                }
                accessory={
                  one.status === "tentative" ? (
                    <Badge tone="warning">Maybe</Badge>
                  ) : one.status === "declined" ? (
                    <Badge tone="danger">Declined</Badge>
                  ) : one.tone === "agent" ? (
                    <Badge tone="muted">Agent hold</Badge>
                  ) : undefined
                }
              />
            ))}
          </Section>
        );
      })}
    </Stack>
  );

  const body =
    view === "month" ? (
      <MonthGrid
        month={monthOf(day)}
        events={shown}
        selectedDay={day}
        now={NOW}
        selected={selected}
        onPressDay={(picked) => {
          setDay(picked);
          setView("day");
        }}
        onPressEvent={setSelected}
      />
    ) : view === "agenda" ? (
      agenda
    ) : (
      <TimeGrid
        key={view}
        days={days}
        events={shown}
        now={NOW}
        selected={selected}
        onPressEvent={setSelected}
        onPressDay={(picked) => {
          setDay(picked);
          setView("day");
        }}
        onCreate={create}
      />
    );

  return (
    <UiActors.Provider value={PEOPLE}>
      <Split
        label="Calendar"
        list={list}
        open={open}
        onBack={() => setOpen(false)}
        detail={
          <Page
            title={title}
            subtitle={
              view === "week" && !narrow && !event
                ? `Week ${weekNumber(day)}`
                : undefined
            }
            search={
              narrow || event
                ? undefined
                : {
                    placeholder: "Search events",
                    value: search,
                    onChange: setSearch,
                  }
            }
            actions={
              <>
                {!narrow && (
                  <Button title="Today" onPress={() => setDay(today)} />
                )}
                <IconButton
                  icon="chevron-left"
                  label="Earlier"
                  onPress={() => step(-1)}
                />
                <IconButton
                  icon="chevron-right"
                  label="Later"
                  onPress={() => step(1)}
                />
                {!narrow && tabs}
                {narrow ? (
                  <IconButton
                    icon="plus"
                    label="New event"
                    onPress={() => create(at(2, "15:00"), at(2, "15:30"))}
                  />
                ) : (
                  <Button
                    title="New event"
                    variant="primary"
                    onPress={() => create(at(2, "15:00"), at(2, "15:30"))}
                  />
                )}
              </>
            }
            inspector={
              event
                ? {
                    title:
                      CALENDARS.find((one) => one.id === event.calendar)
                        ?.name ?? "Event",
                    content: (
                      <EventDetail
                        event={event}
                        now={now}
                        today={today}
                        onAnswer={(value) => answer(event.id, value)}
                        onChange={(next) => change(event.id, next)}
                        onDiscard={() => {
                          setEvents((all) =>
                            all.filter((one) => one.id !== event.id),
                          );
                          setSelected(undefined);
                        }}
                      />
                    ),
                    onClose: () => setSelected(undefined),
                  }
                : undefined
            }
          >
            {/* In a Stack, as the Calendar extension draws it: the grid still takes the height. */}
            <Stack gap={0}>
              {narrow && <div className="border-b px-3 py-2">{tabs}</div>}
              {body}
            </Stack>
          </Page>
        }
      />
    </UiActors.Provider>
  );
}

/** An event open in the inspector: when, where, the link, who comes and your answer. */
function EventDetail({
  event,
  now,
  today,
  onAnswer,
  onChange,
  onDiscard,
}: {
  event: Mock;
  now: Date;
  today: Day;
  onAnswer: (answer: Answer) => void;
  onChange: (next: Partial<Mock>) => void;
  onDiscard: () => void;
}) {
  const draft = event.id.startsWith("new-");
  const calendar = CALENDARS.find((one) => one.id === event.calendar);
  const start = toDate(event.start);
  const when = event.allDay
    ? `${whenDay(event.start, today)}${event.end !== event.start ? ` to ${whenDay(event.end, today)}` : ""} · All day`
    : `${whenDay(dayOf(start), today)}, ${time.format(start)} to ${time.format(toDate(event.end))}`;
  const mine = event.guests?.find((guest) => guest.actor === "ines");
  const counts = (event.guests ?? []).reduce(
    (all, guest) => ({ ...all, [guest.answer]: (all[guest.answer] ?? 0) + 1 }),
    {} as Partial<Record<Answer, number>>,
  );
  return (
    <Stack gap={16}>
      <Stack gap={6}>
        {draft ? (
          <Input
            label="Title"
            value={event.title}
            autoFocus
            onChange={(title) => onChange({ title })}
          />
        ) : (
          <Heading level={1}>{event.title}</Heading>
        )}
        <Stack direction="row" gap={8} align="center">
          <Icon name="calendar-clock" size={14} tone="muted" />
          <Text size="sm" tone="muted">
            {when}
          </Text>
        </Stack>
        {!event.allDay && (
          <Stack direction="row" gap={6} align="center">
            <Badge
              tone={startsIn(event, now) === "Ended" ? "muted" : "success"}
            >
              {startsIn(event, now)}
            </Badge>
            {event.tone === "agent" && (
              <Badge tone="muted">{event.subtitle ?? "Agent hold"}</Badge>
            )}
          </Stack>
        )}
      </Stack>

      {mine && (
        <Stack gap={6}>
          <Text size="sm" tone="muted">
            Going?
          </Text>
          <Tabs
            items={[
              { value: "yes", label: "Yes" },
              { value: "maybe", label: "Maybe" },
              { value: "no", label: "No" },
            ]}
            value={mine.answer}
            onChange={(value) => onAnswer(value as Answer)}
          />
        </Stack>
      )}

      {draft ? (
        <Stack gap={12}>
          <Select
            label="Calendar"
            value={event.calendar}
            options={CALENDARS.map((one) => ({
              value: one.id,
              label: one.name,
            }))}
            onChange={(id) =>
              onChange({
                calendar: id,
                color: CALENDARS.find((one) => one.id === id)!.color,
              })
            }
          />
          <Stack direction="row" gap={8}>
            <Button title="Discard" variant="ghost" onPress={onDiscard} />
          </Stack>
        </Stack>
      ) : null}

      {(event.place || event.link || calendar) && (
        <Stack gap={10}>
          {calendar && (
            <Stack direction="row" gap={8} align="center">
              <Dot color={calendar.color} />
              <Text size="sm">{calendar.name}</Text>
            </Stack>
          )}
          {event.place && (
            <Stack direction="row" gap={8} align="center">
              <Icon name="map-pin" size={14} tone="muted" />
              <Text size="sm">{event.place}</Text>
            </Stack>
          )}
          {event.link && (
            <Stack direction="row" gap={8} align="center">
              <Icon name="video" size={14} tone="muted" />
              <Text size="sm" mono>
                {event.link}
              </Text>
            </Stack>
          )}
          {event.link && (
            <Button title="Join" variant="primary" onPress={() => {}} />
          )}
        </Stack>
      )}

      {event.brief && (
        <Card title={`Prepared by ${event.brief.by}`}>
          <Markdown>{event.brief.text}</Markdown>
          <Text size="sm" tone="muted">
            {event.brief.from}
          </Text>
        </Card>
      )}

      {event.guests && (
        <Stack gap={8}>
          <Stack direction="row" gap={8} align="center">
            <Heading level={3}>People</Heading>
            <Text size="sm" tone="muted">
              {[
                `${event.guests.length} guests`,
                counts.yes && `${counts.yes} going`,
                counts.maybe && `${counts.maybe} maybe`,
                counts.waiting && `${counts.waiting} waiting`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Stack>
          <List>
            {event.guests.map((guest) => (
              <ListItem
                key={guest.email ?? guest.actor}
                title={
                  guest.actor === "ines" ? `${guest.name} (you)` : guest.name
                }
                subtitle={guest.organizer ? "Organizer" : guest.email}
                leading={
                  guest.actor ? (
                    <Avatar actorId={guest.actor} size="sm" />
                  ) : (
                    <Icon name="mail" size={16} tone="muted" />
                  )
                }
                accessory={
                  <Badge tone={ANSWERS[guest.answer].tone}>
                    {ANSWERS[guest.answer].label}
                  </Badge>
                }
              />
            ))}
          </List>
        </Stack>
      )}

      {event.notes && (
        <Stack gap={6}>
          <Heading level={3}>Notes</Heading>
          <Markdown>{event.notes}</Markdown>
        </Stack>
      )}
    </Stack>
  );
}
