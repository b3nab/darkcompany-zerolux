import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Empty,
  IconButton,
  Input,
  List,
  ListItem,
  Menu,
  MiniMonth,
  MonthGrid,
  Page,
  Popover,
  Section,
  Spinner,
  Split,
  Stack,
  Tabs,
  Text,
  TimeGrid,
  useAction,
  useActionResult,
  useCompact,
  useEvent,
  useOpen,
  useShortcuts,
  useToast,
} from "@zerolux/ui";
import type { CalendarEvent as GridEvent, MenuEntry } from "@zerolux/ui";
import {
  AccountProblem,
  AccountSheet,
  Welcome,
  accountMenu,
  type AccountAsk,
} from "./parts/accounts";
import { Composer, type Writing } from "./parts/composer";
import {
  DeleteEvent,
  Dot,
  EventCard,
  EventEditor,
  NewEvent,
  drafted,
  type Draft,
  type Editing,
} from "./parts/events";
import {
  addDays,
  blankDraft,
  calendarName,
  dateOf,
  dayLabel,
  dayOf,
  daysOf,
  eventsOn,
  eventTime,
  formAt,
  formOf,
  gridEvent,
  inputOf,
  joinAddress,
  keyOf,
  moveBy,
  newForm,
  paletteOf,
  rangeFor,
  slotForm,
  time,
  upcoming,
  viewTitle,
  written,
} from "./parts/model";
import type {
  Account,
  Calendar,
  CalendarEvent,
  CalendarView,
  EventForm,
  Failure,
} from "./parts/model";

const eventKey = (event: CalendarEvent) =>
  keyOf(event.account, event.calendar, event.id);

const calendarKey = (calendar: Calendar) =>
  keyOf(calendar.account, calendar.id);

const colorOf = (event: CalendarEvent) =>
  paletteOf(keyOf(event.account, event.calendar));

const answered: Record<string, { label: string; tone: "warning" | "danger" }> =
  {
    tentative: { label: "Maybe", tone: "warning" },
    declined: { label: "Declined", tone: "danger" },
  };

/** The days and hours events are read for: from the first day's midnight to the last's end. */
const span = (range: { from: string; to: string }) => ({
  from: dateOf(range.from).toISOString(),
  to: dateOf(range.to).toISOString(),
});

/** An event being made, as it shows in the grid until it is added: solid, where it will be. */
function placeholder(
  form: EventForm | undefined,
  color: number,
  id = "new",
): GridEvent[] {
  if (!form) return [];
  try {
    const input = inputOf(form);
    return [
      {
        id,
        title: form.title.trim() || "New event",
        start: input.start,
        end: form.all_day ? form.end_day : input.end!,
        allDay: form.all_day,
        fixed: id === "made",
        color,
      },
    ];
  } catch {
    // Hours not yet whole: nothing to place.
    return [];
  }
}

/** Days of events as a list, each under its name: the agenda, and what a search finds. */
function Agenda({
  days,
  today,
  opened,
  onOpen,
  menu,
  empty = "Nothing planned",
}: {
  days: { day: string; events: CalendarEvent[] }[];
  today: string;
  opened: string | undefined;
  onOpen: (key: string) => void;
  menu: (event: CalendarEvent) => MenuEntry[];
  empty?: string;
}) {
  const shown = days.filter((each) => each.events.length);
  if (!shown.length) return <Empty icon="calendar-days">{empty}</Empty>;
  return (
    <Stack gap={8}>
      {shown.map(({ day, events }) => (
        <List key={day} plain title={dayLabel(day, today)}>
          {events.map((event) => {
            const answer = answered[event.answer ?? ""];
            return (
              <ListItem
                key={eventKey(event)}
                anchor={eventKey(event)}
                title={event.title || "No title"}
                subtitle={[eventTime(event), event.location]
                  .filter(Boolean)
                  .join(" · ")}
                leading={<Dot color={colorOf(event)} />}
                accessory={
                  answer ? (
                    <Badge tone={answer.tone}>{answer.label}</Badge>
                  ) : event.answer === "needs-action" && !event.mine ? (
                    <Badge tone="attention" dot>
                      Reply
                    </Badge>
                  ) : undefined
                }
                selected={eventKey(event) === opened}
                onPress={() => onOpen(eventKey(event))}
                menu={menu(event)}
              />
            );
          })}
        </List>
      ))}
    </Stack>
  );
}

/**
 * What a search finds, from half a year back to more than half a year on, by day, and a year
 * further each way as the person asks.
 */
function Found({
  query,
  showing,
  today,
  opened,
  onOpen,
  menu,
  onRead,
}: {
  query: string;
  showing: (event: CalendarEvent) => boolean;
  today: string;
  opened: string | undefined;
  onOpen: (key: string) => void;
  menu: (event: CalendarEvent) => MenuEntry[];
  /** What it found, so an event found opens. */
  onRead: (events: CalendarEvent[]) => void;
}) {
  const [reach, setReach] = useState({ back: 183, ahead: 213 });
  useEffect(() => setReach({ back: 183, ahead: 213 }), [query]);
  const found = useActionResult<{ events: CalendarEvent[] }>("events", {
    ...span({
      from: addDays(today, -reach.back),
      to: addDays(today, reach.ahead),
    }),
    query,
  });
  const events = (found.data?.events ?? []).filter(showing);
  useEffect(() => onRead(events), [found.data]);
  if (found.error) return <Text tone="danger">{found.error}</Text>;
  if (!found.data) return null;
  const days = [
    ...new Set(
      events.map((event) =>
        event.all_day ? event.start : dayOf(new Date(event.start)),
      ),
    ),
  ].sort();
  return (
    <Stack gap={8}>
      <Stack direction="row">
        <Button
          title="Earlier"
          variant="ghost"
          onPress={() => setReach((was) => ({ ...was, back: was.back + 365 }))}
        />
      </Stack>
      <Agenda
        days={days.map((day) => ({ day, events: eventsOn(events, day) }))}
        today={today}
        opened={opened}
        onOpen={onOpen}
        menu={menu}
        empty="No events match"
      />
      <Stack direction="row">
        <Button
          title="Later"
          variant="ghost"
          onPress={() =>
            setReach((was) => ({ ...was, ahead: was.ahead + 365 }))
          }
        />
      </Stack>
    </Stack>
  );
}

/**
 * The workspace's calendars as a screen of the app: at the side a small month, what comes in
 * the next days and the calendars, each in its colour, shown or hidden; a day, a week, a month
 * or an agenda; an event made by dragging over the hours or by a sentence, open in a popover
 * by its block, answered, moved by dragging, changed, or written about to its guests.
 */
export default function Calendars() {
  const compact = useCompact();
  const browse = useOpen();
  const toast = useToast();
  const move = useAction("update_event");
  const accounts = useActionResult<{ accounts: Account[] }>("accounts", {});
  const calendars = useActionResult<{
    calendars: Calendar[];
    errors: Failure[];
  }>("calendars", {});
  const now = new Date();
  const today = dayOf(now);
  const [view, setView] = useState<CalendarView>("week");
  const [day, setDay] = useState(today);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const closeSearch = () => {
    setSearching(false);
    setQuery("");
  };
  const range = rangeFor(view, day, compact);
  const events = useActionResult<{
    events: CalendarEvent[];
    errors: Failure[];
  }>("events", span(range));
  // What comes in the next seven days, whatever is shown.
  const coming = useActionResult<{ events: CalendarEvent[] }>(
    "events",
    span({ from: today, to: addDays(today, 7) }),
  );
  // The small month's days with something on them.
  const [month, setMonth] = useState(day.slice(0, 7));
  useEffect(() => setMonth(day.slice(0, 7)), [day]);
  const shownMonth = rangeFor("month", `${month}-01`);
  const marks = useActionResult<{ events: CalendarEvent[] }>(
    "events",
    span(shownMonth),
  );
  const reload = () =>
    Promise.all([
      accounts.reload(),
      calendars.reload(),
      events.reload(),
      coming.reload(),
      marks.reload(),
    ]);
  useEvent("changed", () => void reload());
  const [hidden, setHidden] = useState<string[]>([]);
  const [shown, setShown] = useState(true);
  const [asking, setAsking] = useState<AccountAsk>();
  const [opened, setOpened] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [editing, setEditing] = useState<Editing>();
  const [deleting, setDeleting] = useState<CalendarEvent>();
  const [writing, setWriting] = useState<Writing>();
  // Where events dragged go, and what was just added, until the server says so.
  const [moved, setMoved] = useState<
    Record<string, { start: string; end: string }>
  >({});
  const [made, setMade] = useState<GridEvent[]>([]);

  const all = (accounts.data?.accounts ?? []).filter((each) => each.calendar);
  const mail = (accounts.data?.accounts ?? []).filter((each) => each.mail);
  const known = (calendars.data?.calendars ?? []).filter((each) =>
    all.some((account) => account.id === each.account),
  );
  const calendarOf = (event: CalendarEvent) =>
    known.find(
      (each) => each.account === event.account && each.id === event.calendar,
    );
  const addressOf = (account: string) =>
    all.find((each) => each.id === account)?.address ?? "";
  const writable = known.filter((each) => each.writable);
  const showing = (event: CalendarEvent) =>
    !hidden.includes(keyOf(event.account, event.calendar));
  const visible = (events.data?.events ?? []).filter(showing);
  const first = writable.find((each) => each.primary) ?? writable[0];
  const newColor = first ? paletteOf(calendarKey(first)) : 0;
  const making = draft
    ? drafted(draft, now)
    : editing && !editing.event
      ? editing.form
      : undefined;
  const grid: GridEvent[] = [
    ...visible.map((event) => {
      const key = eventKey(event);
      const drawn = gridEvent(event, key, colorOf(event));
      return {
        ...drawn,
        ...moved[key],
        // A read-only calendar's, or one of a series, stays where it is.
        ...(!calendarOf(event)?.writable || event.recurring
          ? { fixed: true }
          : {}),
      };
    }),
    ...placeholder(making, newColor),
    ...made,
  ];
  const failures = events.data?.errors ?? [];
  const nameOf = (id: string) =>
    all.find((account) => account.id === id)?.name ?? id;
  const toggle = (key: string) =>
    setHidden((was) =>
      was.includes(key) ? was.filter((each) => each !== key) : [...was, key],
    );
  const open = (key: string | undefined) => {
    setOpened(key);
    setDraft(undefined);
    setEditing(undefined);
  };
  const edit = (what: Editing) => {
    setShown(true);
    setOpened(undefined);
    setDraft(undefined);
    setEditing(what);
  };
  const create = (from: Draft) => {
    setOpened(undefined);
    setEditing(undefined);
    setDraft(from);
  };
  const newEvent = () =>
    writable.length
      ? create({ form: newForm(day, now), text: "", anchor: undefined })
      : undefined;
  const [found, setFound] = useState<CalendarEvent[]>([]);
  const openEvent = [...visible, ...found].find(
    (event) => eventKey(event) === opened,
  );
  // An event pressed at the side: the grid goes to its day, and it opens there.
  const reveal = (event: CalendarEvent) => {
    const at = event.all_day ? event.start : dayOf(new Date(event.start));
    if (view === "month" || view === "agenda") setView("week");
    closeSearch();
    if (at < range.from || at >= range.to || view === "month") setDay(at);
    setShown(true);
    open(eventKey(event));
  };
  const moveEvent = (key: string, start: string, end: string) => {
    if (key === "new") {
      if (draft) setDraft({ ...draft, form: formAt(draft.form, start, end) });
      return;
    }
    const event = visible.find((each) => eventKey(each) === key);
    if (!event) return;
    setMoved((was) => ({ ...was, [key]: { start, end } }));
    const settled = () =>
      setMoved((was) => {
        const { [key]: _, ...rest } = was;
        return rest;
      });
    move
      .run({
        account: event.account,
        calendar: event.calendar,
        id: event.id,
        start,
        end,
      })
      .then(reload)
      .then(settled, (error: unknown) => {
        settled();
        toast({
          title: "Not moved",
          description: String((error as Error)?.message ?? error),
          tone: "danger",
        });
      });
  };
  const emailGuests = (event: CalendarEvent) => {
    const own = addressOf(event.account).toLowerCase();
    const from = mail.find((each) => each.id === event.account) ?? mail[0];
    if (!from) return;
    const guests = [
      ...(event.organizer ? [event.organizer] : []),
      ...event.attendees,
    ].filter(
      (each, at, list) =>
        each.email.toLowerCase() !== own &&
        list.findIndex(
          (other) => other.email.toLowerCase() === each.email.toLowerCase(),
        ) === at,
    );
    setOpened(undefined);
    setWriting({
      draft: {
        ...blankDraft(from.id),
        to: guests.map((each) => written(each)).join(", "),
        subject: event.title,
      },
      files: [],
    });
  };
  const goTo = (to: string, as?: CalendarView) => {
    setDay(to);
    if (as) setView(as);
  };
  const quiet =
    asking === undefined &&
    deleting === undefined &&
    editing === undefined &&
    draft === undefined &&
    opened === undefined &&
    writing === undefined;
  useShortcuts(
    {
      t: () => setDay(today),
      j: () => setDay(moveBy(view, day, 1, compact)),
      k: () => setDay(moveBy(view, day, -1, compact)),
      n: newEvent,
      d: () => setView("day"),
      w: () => setView("week"),
      m: () => setView("month"),
      a: () => setView("agenda"),
      "/": () => setSearching(true),
    },
    quiet,
  );
  useShortcuts({ escape: () => setEditing(undefined) }, !!editing);

  const eventMenu = (event: CalendarEvent): MenuEntry[] => [
    {
      title: "Open",
      icon: "panel-right-open",
      onPress: () => open(eventKey(event)),
    },
    ...(event.link
      ? [
          {
            title: "Join",
            icon: "video",
            onPress: () => void browse(joinAddress(event.link!)),
          },
        ]
      : []),
    ...(calendarOf(event)?.writable
      ? [
          {
            title: "Edit",
            icon: "pencil",
            onPress: () => edit({ form: formOf(event), event }),
          },
          { divider: true as const },
          {
            title: "Delete",
            icon: "trash-2",
            tone: "danger" as const,
            onPress: () => setDeleting(event),
          },
        ]
      : []),
  ];

  const marked = [
    ...new Set(
      (marks.data?.events ?? [])
        .filter(showing)
        .flatMap((event) =>
          daysOf(shownMonth).filter(
            (each) => eventsOn([event], each).length > 0,
          ),
        ),
    ),
  ];
  const next = coming.data
    ? upcoming((coming.data.events ?? []).filter(showing), now)
    : [];
  // Each row's hour in one column, as wide as the widest, "All day" too: in figures of
  // one width, the names after them line up.
  const hourOf = (event: CalendarEvent) =>
    event.all_day ? "All day" : time(event.start);
  const column = Math.max(
    0,
    ...next.flatMap((group) =>
      group.events.map((event) => hourOf(event).length),
    ),
  );
  const several = all.length > 1;
  const add = {
    title: "Add account",
    icon: "plus",
    onPress: () => setAsking({ kind: "add" as const }),
  };

  const list = (
    <Stack gap={4}>
      <MiniMonth
        month={month}
        value={day}
        onChange={(picked) => {
          closeSearch();
          setMonth(picked.slice(0, 7));
          setDay(picked);
          setShown(true);
        }}
        onMonth={setMonth}
        marked={marked}
        range={
          view === "month"
            ? undefined
            : { start: range.from, end: addDays(range.to, -1) }
        }
      />
      {next.length ? <Section title="Upcoming" /> : null}
      {next.map((group) => (
        <Section key={group.day} title={dayLabel(group.day, today)}>
          {group.events.length ? null : <ListItem title="Nothing else today" />}
          {group.events.map((event) => (
            <ListItem
              key={eventKey(event)}
              title={event.title || "No title"}
              subtitle={compact ? hourOf(event) : undefined}
              leading={
                compact ? (
                  <Dot color={colorOf(event)} />
                ) : (
                  <Stack direction="row" gap={8} align="center">
                    <Dot color={colorOf(event)} />
                    <Text size="sm" tone="muted" mono>
                      {hourOf(event).padEnd(column, "\u00a0")}
                    </Text>
                  </Stack>
                )
              }
              accessory={
                event.link ? (
                  <IconButton
                    icon="video"
                    label={`Join ${event.title}`}
                    onPress={() => void browse(joinAddress(event.link!))}
                  />
                ) : event.answer === "needs-action" && !event.mine ? (
                  <Badge dot tone="attention" />
                ) : undefined
              }
              selected={eventKey(event) === opened}
              onPress={() => reveal(event)}
            />
          ))}
        </Section>
      ))}
      {accounts.error || calendars.error ? (
        <Text tone="danger">{accounts.error || calendars.error}</Text>
      ) : null}
      {all.map((account) => {
        const failed = calendars.data?.errors.find(
          (each) => each.account === account.id,
        );
        const own = known.filter((each) => each.account === account.id);
        return (
          <Section
            key={account.id}
            title={several ? account.name : "Calendars"}
          >
            <AccountProblem account={account} ask={setAsking} />
            {failed ? (
              <Text tone="danger" size="sm">
                {failed.error}
              </Text>
            ) : null}
            {own.map((each) => {
              const key = calendarKey(each);
              const off = hidden.includes(key);
              const name = calendarName(each, account.address);
              return (
                <ListItem
                  key={key}
                  title={name}
                  subtitle={each.writable ? undefined : "Read only"}
                  leading={<Dot color={paletteOf(key)} />}
                  accessory={
                    off ? (
                      <IconButton
                        icon="eye-off"
                        label={`Show ${name}`}
                        onPress={() => toggle(key)}
                      />
                    ) : undefined
                  }
                  onPress={() => toggle(key)}
                />
              );
            })}
          </Section>
        );
      })}
    </Stack>
  );

  const tabs = (
    <Tabs
      items={[
        { value: "day", label: "Day" },
        { value: "week", label: compact ? "3 days" : "Week" },
        { value: "month", label: "Month" },
        { value: "agenda", label: "Agenda" },
      ]}
      value={view}
      onChange={(value) => setView(value as CalendarView)}
    />
  );
  const selected = making ? "new" : opened;
  // Blocks of events not made yet open nothing.
  const placed = (key: string) => key === "new" || key === "made";
  const body =
    view === "month" ? (
      <MonthGrid
        month={day.slice(0, 7)}
        events={grid}
        selectedDay={day}
        selected={selected}
        onPressDay={(picked) => goTo(picked, "day")}
        onPressEvent={(key) => !placed(key) && open(key)}
      />
    ) : view === "agenda" ? (
      <Agenda
        days={daysOf(range).map((each) => ({
          day: each,
          events: eventsOn(visible, each),
        }))}
        today={today}
        opened={opened}
        onOpen={open}
        menu={eventMenu}
      />
    ) : (
      <TimeGrid
        key={`${view}\n${range.from}`}
        days={daysOf(range)}
        events={grid}
        selected={selected}
        onPressEvent={(key) => !placed(key) && open(key)}
        onPressDay={(picked) => goTo(picked, "day")}
        onCreate={
          writable.length
            ? (start, end) =>
                create({ form: slotForm(start, end), text: "", anchor: "new" })
            : undefined
        }
        onMove={moveEvent}
      />
    );

  const detail = (
    <Page
      title={viewTitle(view, day, range)}
      actions={
        <>
          {compact && writable.length ? (
            <IconButton icon="plus" label="New event" onPress={newEvent} />
          ) : null}
          {searching ? (
            <IconButton icon="x" label="Close search" onPress={closeSearch} />
          ) : (
            <IconButton
              icon="search"
              label="Search events"
              shortcut="/"
              onPress={() => setSearching(true)}
            />
          )}
          <Button title="Today" variant="ghost" onPress={() => setDay(today)} />
          <IconButton
            icon="chevron-left"
            label="Earlier"
            shortcut="k"
            onPress={() => setDay(moveBy(view, day, -1, compact))}
          />
          <IconButton
            icon="chevron-right"
            label="Later"
            shortcut="j"
            onPress={() => setDay(moveBy(view, day, 1, compact))}
          />
          {compact && searching ? null : tabs}
        </>
      }
      inspector={
        editing
          ? {
              title: editing.event ? "Edit event" : "New event",
              onClose: () => setEditing(undefined),
              content: (
                <EventEditor
                  key={editing.event ? eventKey(editing.event) : "new"}
                  editing={editing}
                  calendars={writable}
                  accounts={all}
                  onClose={() => setEditing(undefined)}
                  onDone={() => void reload()}
                />
              ),
            }
          : undefined
      }
      menu={[
        ...(writable.length
          ? [
              {
                title: "New event",
                icon: "plus",
                shortcut: "N",
                onPress: newEvent,
              },
              { divider: true as const },
            ]
          : []),
        {
          title: "Today",
          icon: "calendar-check",
          shortcut: "T",
          onPress: () => setDay(today),
        },
        { section: "View" },
        ...(["day", "week", "month", "agenda"] as const).map((each) => ({
          title:
            each === "week" && compact
              ? "3 days"
              : each[0]!.toUpperCase() + each.slice(1),
          checked: view === each,
          onPress: () => setView(each),
        })),
      ]}
    >
      {events.error ? <Text tone="danger">{events.error}</Text> : null}
      {failures.map((failure) => (
        <Text key={failure.account} tone="danger">
          {`${nameOf(failure.account)}: ${failure.error}`}
        </Text>
      ))}
      {searching ? (
        <Stack gap={16}>
          <Input
            value={query}
            placeholder="Search events"
            autoFocus
            onChange={setQuery}
          />
          {query.trim() ? (
            <Found
              onRead={setFound}
              query={query.trim()}
              showing={showing}
              today={today}
              opened={opened}
              onOpen={open}
              menu={eventMenu}
            />
          ) : null}
        </Stack>
      ) : (
        body
      )}
    </Page>
  );

  const sheet = (
    <AccountSheet
      ask={asking}
      close={() => setAsking(undefined)}
      done={() => void reload()}
      onAsk={setAsking}
    />
  );

  if (!accounts.data)
    return (
      <Page title="Calendar">
        {accounts.error ? (
          <Text tone="danger">{accounts.error}</Text>
        ) : (
          <Spinner />
        )}
      </Page>
    );

  // No account used for calendars yet: the person's own to turn on, and the providers.
  if (!all.length)
    return (
      <>
        <Page title="Calendar">
          <Welcome
            icon="calendar-days"
            unused={(accounts.data.accounts ?? []).filter(
              (each) => each.mine && !each.calendar,
            )}
            unusedLabel="Not used for calendars"
            ask={setAsking}
          />
        </Page>
        {sheet}
      </>
    );

  const only = all.length === 1 ? all[0] : undefined;
  return (
    <>
      <Split
        label="Calendar"
        actions={
          writable.length ? (
            <IconButton
              icon="plus"
              label="New event"
              shortcut="n"
              onPress={newEvent}
            />
          ) : undefined
        }
        list={list}
        footer={
          only ? (
            <Section
              title={only.address || only.name}
              actions={
                <Menu
                  label={`${only.name} actions`}
                  items={[
                    ...accountMenu(only, setAsking),
                    { divider: true },
                    add,
                  ]}
                />
              }
            />
          ) : (
            <Section
              title="Accounts"
              actions={<Menu label="Accounts" items={[add]} />}
            />
          )
        }
        detail={detail}
        open={shown}
        onBack={searching ? closeSearch : () => setShown(false)}
      />
      <Popover
        open={openEvent !== undefined}
        onClose={() => setOpened(undefined)}
        anchor={opened}
      >
        {openEvent ? (
          <EventCard
            key={eventKey(openEvent)}
            event={openEvent}
            calendar={calendarOf(openEvent)}
            color={colorOf(openEvent)}
            own={addressOf(openEvent.account)}
            now={now}
            {...(calendarOf(openEvent)?.writable
              ? {
                  onEdit: () =>
                    edit({ form: formOf(openEvent), event: openEvent }),
                  onDuplicate: () => edit({ form: formOf(openEvent) }),
                  onDelete: () => {
                    setOpened(undefined);
                    setDeleting(openEvent);
                  },
                }
              : {})}
            {...(mail.length &&
            (openEvent.attendees.length || openEvent.organizer)
              ? { onEmail: () => emailGuests(openEvent) }
              : {})}
            onChanged={() => void reload()}
          />
        ) : null}
      </Popover>
      <Popover
        open={draft !== undefined}
        onClose={() => setDraft(undefined)}
        anchor={draft?.anchor}
        title="New event"
      >
        {draft ? (
          <NewEvent
            draft={draft}
            onDraft={setDraft}
            calendars={writable}
            accounts={all}
            onMore={(form) => edit({ form })}
            onClose={() => setDraft(undefined)}
            onMade={(form) => {
              setDraft(undefined);
              setMade(placeholder(form, newColor, "made"));
              void reload().finally(() => setMade([]));
            }}
          />
        ) : null}
      </Popover>
      <DeleteEvent
        event={deleting}
        onClose={() => setDeleting(undefined)}
        onDone={() => {
          if (deleting && eventKey(deleting) === opened) setOpened(undefined);
          void reload();
        }}
      />
      <Composer
        writing={writing}
        accounts={mail}
        onClose={() => setWriting(undefined)}
        onRestore={setWriting}
      />
      {sheet}
    </>
  );
}
