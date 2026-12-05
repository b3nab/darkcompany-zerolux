import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  Empty,
  IconButton,
  List,
  ListItem,
  Menu,
  MiniMonth,
  MonthGrid,
  Page,
  Section,
  Spinner,
  Split,
  Stack,
  Tabs,
  Text,
  TimeGrid,
  useActionResult,
  useCompact,
  useEvent,
  useOpen,
  useShortcuts,
} from "@zerolux/ui";
import type { CalendarEvent as GridEvent, MenuEntry } from "@zerolux/ui";
import {
  AccountProblem,
  AccountSheet,
  Welcome,
  accountMenu,
  type AccountAsk,
} from "./parts/accounts";
import {
  DeleteEvent,
  Dot,
  EventDetail,
  EventEditor,
  type Editing,
} from "./parts/events";
import {
  accountState,
  addDays,
  dateOf,
  dayOf,
  dayTitle,
  daysOf,
  eventsOn,
  eventTime,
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
  startsIn,
  time,
  upNext,
  viewTitle,
} from "./parts/model";
import type {
  Account,
  Calendar,
  CalendarEvent,
  CalendarView,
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

/** An event being made, as it shows in the grid until it is added. */
function placeholder(editing: Editing | undefined): GridEvent[] {
  if (!editing || editing.event) return [];
  const { form } = editing;
  try {
    const input = inputOf(form);
    return [
      {
        id: "new",
        title: form.title.trim() || "New event",
        start: input.start,
        end: form.all_day ? form.end_day : input.end!,
        allDay: form.all_day,
        tone: "human",
      },
    ];
  } catch {
    // Hours not yet whole: nothing to place.
    return [];
  }
}

/**
 * The workspace's calendars as a screen of the app: a small month and each account's
 * calendars at the side, each in its colour, shown or hidden, with what comes next; a day,
 * a week, a month or an agenda; an event open in the inspector, answered, changed, or made
 * by dragging over the hours.
 */
export default function Calendars() {
  const compact = useCompact();
  const browse = useOpen();
  const accounts = useActionResult<{ accounts: Account[] }>("accounts", {});
  const calendars = useActionResult<{
    calendars: Calendar[];
    errors: Failure[];
  }>("calendars", {});
  const today = dayOf(new Date());
  const [view, setView] = useState<CalendarView>("week");
  const [day, setDay] = useState(today);
  const [query, setQuery] = useState("");
  const range = rangeFor(view, day, compact);
  // From the first day's local midnight to the one after the last.
  const events = useActionResult<{
    events: CalendarEvent[];
    errors: Failure[];
  }>("events", {
    from: dateOf(range.from).toISOString(),
    to: dateOf(range.to).toISOString(),
    ...(query.trim() ? { query: query.trim() } : {}),
  });
  // What comes next, whatever is shown.
  const coming = useActionResult<{ events: CalendarEvent[] }>("events", {
    from: dateOf(today).toISOString(),
    to: dateOf(addDays(today, 2)).toISOString(),
  });
  const reload = () => {
    void accounts.reload();
    void calendars.reload();
    void events.reload();
    void coming.reload();
  };
  useEvent("changed", reload);
  const [hidden, setHidden] = useState<string[]>([]);
  const [shown, setShown] = useState(true);
  const [asking, setAsking] = useState<AccountAsk>();
  const [inspected, setInspected] = useState<string>();
  const [editing, setEditing] = useState<Editing>();
  const [deleting, setDeleting] = useState<CalendarEvent>();

  const all = (accounts.data?.accounts ?? []).filter((each) => each.calendar);
  const known = (calendars.data?.calendars ?? []).filter((each) =>
    all.some((account) => account.id === each.account),
  );
  const calendarOf = (event: CalendarEvent) =>
    known.find(
      (each) => each.account === event.account && each.id === event.calendar,
    );
  const writable = known.filter((each) => each.writable);
  const showing = (event: CalendarEvent) =>
    !hidden.includes(keyOf(event.account, event.calendar));
  const visible = (events.data?.events ?? []).filter(showing);
  const grid = [
    ...visible.map((event) =>
      gridEvent(event, eventKey(event), colorOf(event)),
    ),
    ...placeholder(editing),
  ];
  const now = new Date();
  const next = upNext((coming.data?.events ?? []).filter(showing), now);
  const failures = events.data?.errors ?? [];
  const nameOf = (id: string) =>
    all.find((account) => account.id === id)?.name ?? id;
  const toggle = (key: string) =>
    setHidden((was) =>
      was.includes(key) ? was.filter((each) => each !== key) : [...was, key],
    );
  const inspect = (key: string | undefined) => {
    setInspected(key);
    setEditing(undefined);
  };
  const create = (editing: Editing) => {
    setInspected(undefined);
    setEditing(editing);
  };
  const newEvent = () =>
    writable.length ? create({ form: newForm(day) }) : undefined;
  const open = visible.find((event) => eventKey(event) === inspected);
  const goTo = (to: string, as?: CalendarView) => {
    setDay(to);
    if (as) setView(as);
  };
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
      escape: () => inspect(undefined),
    },
    asking === undefined && deleting === undefined && editing === undefined,
  );

  const eventMenu = (event: CalendarEvent): MenuEntry[] => [
    {
      title: "Open",
      icon: "panel-right-open",
      onPress: () => inspect(eventKey(event)),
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
            onPress: () => create({ form: formOf(event), event }),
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

  const marked = daysOf(range).filter((each) => eventsOn(visible, each).length);
  const list = (
    <Stack gap={12}>
      <MiniMonth
        value={day}
        onChange={(picked) => {
          setDay(picked);
          setShown(true);
        }}
        marked={marked}
        range={
          view === "month"
            ? undefined
            : { start: range.from, end: addDays(range.to, -1) }
        }
      />
      {accounts.error || calendars.error ? (
        <Text tone="danger">{accounts.error || calendars.error}</Text>
      ) : null}
      {!accounts.data || !calendars.data ? (
        accounts.error || calendars.error ? null : (
          <Spinner />
        )
      ) : (
        all.map((account) => {
          const failed = calendars.data?.errors.find(
            (each) => each.account === account.id,
          );
          return (
            <Section
              key={account.id}
              title={account.name}
              actions={
                <Menu
                  label={`${account.name} actions`}
                  items={accountMenu(account, setAsking)}
                />
              }
            >
              <AccountProblem account={account} ask={setAsking} />
              {failed && !accountState(account) ? (
                <Text tone="danger" size="sm">
                  {failed.error}
                </Text>
              ) : null}
              <List>
                {known
                  .filter((each) => each.account === account.id)
                  .map((each) => {
                    const key = calendarKey(each);
                    const off = hidden.includes(key);
                    return (
                      <ListItem
                        key={key}
                        title={each.name}
                        subtitle={each.writable ? undefined : "Read only"}
                        leading={<Dot color={paletteOf(key)} />}
                        accessory={
                          <IconButton
                            icon={off ? "eye-off" : "eye"}
                            label={`${off ? "Show" : "Hide"} ${each.name}`}
                            onPress={() => toggle(key)}
                          />
                        }
                        onPress={() => toggle(key)}
                      />
                    );
                  })}
              </List>
            </Section>
          );
        })
      )}
      {next ? (
        <Card title="Up next" onPress={() => inspect(eventKey(next))}>
          <Stack gap={4}>
            <Stack direction="row" gap={8} align="center">
              <Dot color={colorOf(next)} />
              <Text>{next.title || "No title"}</Text>
            </Stack>
            <Text size="sm" tone="muted">
              {`${time(next.start)} · ${startsIn(next, now)}`}
            </Text>
          </Stack>
          {next.link ? (
            <Button
              title="Join"
              variant="primary"
              onPress={() => void browse(joinAddress(next.link!))}
            />
          ) : null}
        </Card>
      ) : null}
    </Stack>
  );

  const agenda = () => {
    const days = daysOf(range).filter((each) => eventsOn(visible, each).length);
    if (!days.length)
      return (
        <Empty>{query.trim() ? "No events match" : "Nothing planned"}</Empty>
      );
    return (
      <Stack gap={16}>
        {days.map((each) => (
          <List
            key={each}
            title={
              each === today
                ? `Today · ${dayTitle(each)}`
                : each === addDays(today, 1)
                  ? `Tomorrow · ${dayTitle(each)}`
                  : dayTitle(each)
            }
          >
            {eventsOn(visible, each).map((event) => {
              const answer = answered[event.answer ?? ""];
              return (
                <ListItem
                  key={eventKey(event)}
                  title={event.title || "No title"}
                  subtitle={[eventTime(event), event.location]
                    .filter(Boolean)
                    .join(" · ")}
                  leading={<Dot color={colorOf(event)} />}
                  accessory={
                    answer ? (
                      <Badge tone={answer.tone}>{answer.label}</Badge>
                    ) : event.note?.needs_you ? (
                      <Badge tone="attention" dot>
                        Needs you
                      </Badge>
                    ) : undefined
                  }
                  selected={eventKey(event) === inspected}
                  onPress={() => inspect(eventKey(event))}
                  menu={eventMenu(event)}
                />
              );
            })}
          </List>
        ))}
      </Stack>
    );
  };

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
  const body =
    view === "month" ? (
      <MonthGrid
        month={day.slice(0, 7)}
        events={grid}
        selectedDay={day}
        selected={inspected}
        onPressDay={(picked) => goTo(picked, "day")}
        onPressEvent={inspect}
      />
    ) : view === "agenda" ? (
      agenda()
    ) : (
      <TimeGrid
        key={`${view}\n${range.from}`}
        days={daysOf(range)}
        events={grid}
        selected={editing && !editing.event ? "new" : inspected}
        onPressEvent={(key) => key !== "new" && inspect(key)}
        onPressDay={(picked) => goTo(picked, "day")}
        onCreate={
          writable.length
            ? (start, end) => create({ form: slotForm(start, end) })
            : undefined
        }
      />
    );

  const detail = (
    <Page
      title={viewTitle(view, day, range)}
      search={
        compact
          ? undefined
          : { placeholder: "Search events", value: query, onChange: setQuery }
      }
      actions={
        <>
          {compact ? null : (
            <Button
              title="Today"
              variant="secondary"
              onPress={() => setDay(today)}
            />
          )}
          <IconButton
            icon="chevron-left"
            label="Earlier"
            onPress={() => setDay(moveBy(view, day, -1, compact))}
          />
          <IconButton
            icon="chevron-right"
            label="Later"
            onPress={() => setDay(moveBy(view, day, 1, compact))}
          />
          {compact ? null : tabs}
          {writable.length ? (
            compact ? (
              <IconButton icon="plus" label="New event" onPress={newEvent} />
            ) : (
              <Button
                title="New event"
                variant="primary"
                shortcut="n"
                onPress={newEvent}
              />
            )
          ) : null}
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
                  onDone={reload}
                />
              ),
            }
          : open
            ? {
                title: calendarOf(open)?.name ?? "Event",
                onClose: () => inspect(undefined),
                actions: <Menu label="More" items={eventMenu(open)} />,
                content: (
                  <EventDetail
                    key={eventKey(open)}
                    event={open}
                    calendar={calendarOf(open)}
                    color={colorOf(open)}
                    own={
                      all.find((each) => each.id === open.account)?.address ??
                      ""
                    }
                    now={now}
                    onEdit={() => create({ form: formOf(open), event: open })}
                    onDelete={() => setDeleting(open)}
                    onChanged={reload}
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
      <Stack gap={12}>
        {compact ? tabs : null}
        {events.error ? <Text tone="danger">{events.error}</Text> : null}
        {failures.map((failure) => (
          <Text key={failure.account} tone="danger">
            {`${nameOf(failure.account)}: ${failure.error}`}
          </Text>
        ))}
        {events.loading && !events.data ? <Spinner /> : body}
      </Stack>
    </Page>
  );

  const sheet = (
    <AccountSheet
      ask={asking}
      close={() => setAsking(undefined)}
      done={reload}
      onAsk={setAsking}
    />
  );

  // No account used for calendars yet: the person's own to turn on, and the providers.
  if (accounts.data && !all.length)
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

  return (
    <>
      <Split
        label="Calendars"
        actions={
          <IconButton
            icon="plus"
            label="Add account"
            onPress={() => setAsking({ kind: "add" })}
          />
        }
        list={list}
        detail={detail}
        open={shown}
        onBack={() => setShown(false)}
      />
      <DeleteEvent
        event={deleting}
        onClose={() => setDeleting(undefined)}
        onDone={() => {
          if (deleting && eventKey(deleting) === inspected)
            setInspected(undefined);
          reload();
        }}
      />
      {sheet}
    </>
  );
}
