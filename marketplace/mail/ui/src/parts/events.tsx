import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Avatar,
  Badge,
  Button,
  DateInput,
  Heading,
  Icon,
  IconButton,
  Input,
  Markdown,
  Select,
  Sheet,
  Stack,
  Switch,
  Tabs,
  Text,
  TokenInput,
  useAction,
  useActors,
  useCompact,
  useOpen,
  useShortcuts,
} from "@zerolux/ui";
import type { PaletteColor } from "@zerolux/ui";
import { useSuggest } from "./composer";
import { chip } from "./message";
import {
  addressList,
  calendarName,
  changes,
  complete,
  eventWhen,
  formOf,
  formWhen,
  inputOf,
  invited,
  joinAddress,
  keyOf,
  neutralised,
  paletteOf,
  startsIn,
  tap,
  who,
} from "./model";
import type {
  Account,
  Address,
  Calendar,
  CalendarEvent,
  EventForm,
  EventInput,
} from "./model";
import { matchPeople, parseQuick, withQuick } from "./quickadd";

/** How each person answered: an icon in its tone, and its word for those who hear the screen. */
const statuses: Record<
  string,
  {
    icon: string;
    label: string;
    tone: "success" | "danger" | "warning" | "muted";
  }
> = {
  accepted: { icon: "circle-check", label: "Going", tone: "success" },
  declined: { icon: "circle-x", label: "Not going", tone: "danger" },
  tentative: { icon: "circle-help", label: "Maybe", tone: "warning" },
  "needs-action": { icon: "circle-dashed", label: "Waiting", tone: "muted" },
};

const answers = [
  { value: "accepted", label: "Accept" },
  { value: "tentative", label: "Maybe" },
  { value: "declined", label: "Decline" },
];

/** A calendar's colour, as a dot. */
export const Dot = ({ color }: { color: PaletteColor }) => (
  <Badge dot color={color} />
);

/** An icon and what it says, as an event's facts. */
function Fact({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <Stack direction="row" gap={10} align="center">
      <Icon name={icon} size={15} tone="muted" />
      {children}
    </Stack>
  );
}

/** Everyone asked: its organiser first, once, then the others. */
function peopleOf(event: CalendarEvent) {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const organizer = event.organizer;
  const listed = organizer
    ? event.attendees.some((each) => same(each.email, organizer.email))
    : true;
  return [
    ...(organizer && !listed
      ? [{ ...organizer, status: "accepted", organizer: true }]
      : []),
    ...event.attendees
      .map((each) => ({
        ...each,
        organizer: !!organizer && same(each.email, organizer.email),
      }))
      .sort((a, b) => Number(b.organizer) - Number(a.organizer)),
  ];
}

/**
 * An event open over its calendar: the answer asked of the account first, then when in words,
 * where and the way to join, who comes and how each answered, what was noted, its notes; then
 * what can be done with it.
 */
export function EventCard({
  event,
  calendar,
  color,
  own,
  now,
  onEdit,
  onDuplicate,
  onDelete,
  onEmail,
  onChanged,
}: {
  event: CalendarEvent;
  calendar: Calendar | undefined;
  color: PaletteColor;
  /** The account's address: its own place among the people. */
  own: string;
  now: Date;
  onEdit?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** Writes to everyone asked, where mail can be sent. */
  onEmail?: () => void;
  onChanged: () => void;
}) {
  const browse = useOpen();
  const actors = useActors();
  const respond = useAction("respond");
  const [joining, setJoining] = useState("");
  // The answer shows at once, before the server has it.
  const [answer, setAnswer] = useState(event.answer ?? "");
  useEffect(() => setAnswer(event.answer ?? ""), [event.answer]);
  const soon = startsIn(event, now);
  const note = event.note;
  const by = actors.find((actor) => actor.id === note?.by);
  const people = peopleOf(event);
  const going = people.filter((each) => each.status === "accepted").length;
  const join = (link: string) =>
    void browse(joinAddress(link)).catch((error: unknown) =>
      setJoining(String((error as Error)?.message ?? error)),
    );
  const mine = (email: string) => email.toLowerCase() === own.toLowerCase();
  return (
    <Stack gap={14}>
      {invited(event) ? (
        <Stack gap={6}>
          <Tabs
            items={answers}
            value={answer === "needs-action" ? "" : answer}
            onChange={(next) => {
              setAnswer(next);
              tap(
                respond
                  .run({
                    account: event.account,
                    calendar: event.calendar,
                    id: event.id,
                    answer: next,
                  })
                  .then(onChanged, (error: unknown) => {
                    setAnswer(event.answer ?? "");
                    throw error;
                  }),
              );
            }}
          />
          {respond.error ? (
            <Text tone="danger" size="sm">
              {respond.error}
            </Text>
          ) : null}
        </Stack>
      ) : null}

      <Stack gap={4}>
        <Heading level={1}>{event.title || "No title"}</Heading>
        <Text size="sm" tone="muted">
          {eventWhen(event)}
        </Text>
        <Stack direction="row" gap={6} align="center">
          {soon === "Ended" ? null : (
            <Badge tone={/^(Starts|Ends) in/.test(soon) ? "success" : "muted"}>
              {soon}
            </Badge>
          )}
          {event.recurring ? (
            <Badge tone="muted" icon="repeat">
              Repeats
            </Badge>
          ) : null}
          {(note?.chips ?? []).map(chip)}
        </Stack>
      </Stack>

      <Stack gap={8}>
        {calendar ? (
          <Stack direction="row" gap={10} align="center">
            <Dot color={color} />
            <Text size="sm">{calendarName(calendar, own)}</Text>
          </Stack>
        ) : null}
        {event.location && event.location !== event.link ? (
          <Fact icon="map-pin">
            <Text size="sm">{event.location}</Text>
          </Fact>
        ) : null}
        {event.link ? (
          <Stack direction="row" gap={8} align="center">
            <Button
              title="Join"
              icon="video"
              variant="primary"
              onPress={() => join(event.link!)}
            />
          </Stack>
        ) : null}
        {joining ? (
          <Text tone="danger" size="sm">
            {joining}
          </Text>
        ) : null}
      </Stack>

      {people.length ? (
        <Stack gap={8}>
          <Text size="sm" tone="muted">
            {[
              `${people.length} ${people.length === 1 ? "person" : "people"}`,
              going && `${going} going`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          <Stack gap={6}>
            {people.map((person) => {
              const status =
                statuses[person.status] ?? statuses["needs-action"]!;
              return (
                <Stack
                  key={person.email}
                  direction="row"
                  gap={8}
                  align="center"
                  justify="between"
                >
                  <Stack direction="row" gap={8} align="center">
                    <Avatar
                      name={person.name || person.email}
                      email={person.email}
                      size="sm"
                    />
                    <Text size="sm">
                      {`${person.name || person.email}${mine(person.email) ? " (you)" : ""}${person.organizer ? " · Organizer" : ""}`}
                    </Text>
                  </Stack>
                  <Icon name={status.icon} size={15} tone={status.tone} />
                </Stack>
              );
            })}
          </Stack>
        </Stack>
      ) : null}

      {note?.summary ? (
        <Stack gap={6}>
          <Stack direction="row" gap={8} align="center">
            {by ? <Avatar actorId={by.id} size="sm" /> : null}
            <Text size="sm" tone={by?.kind === "human" ? "human" : "agent"}>
              {by?.name ?? "Note"}
            </Text>
          </Stack>
          <Markdown>{neutralised(note.summary)}</Markdown>
        </Stack>
      ) : null}

      {event.description ? (
        <Markdown>{neutralised(event.description)}</Markdown>
      ) : null}

      <Stack direction="row" gap={4} align="center">
        {onEdit ? (
          <Button title="Edit" variant="ghost" onPress={onEdit} />
        ) : null}
        {onDuplicate ? (
          <Button title="Duplicate" variant="ghost" onPress={onDuplicate} />
        ) : null}
        {onEmail ? (
          <Button title="Email guests" variant="ghost" onPress={onEmail} />
        ) : null}
        {event.url ? (
          <Button
            title="Open in browser"
            variant="ghost"
            onPress={() => void browse(event.url!)}
          />
        ) : null}
        {onDelete ? (
          <Button title="Delete" variant="ghost" onPress={onDelete} />
        ) : null}
      </Stack>
    </Stack>
  );
}

/** An event being made over the grid: where it started from, and the words typed for it. */
export interface Draft {
  form: EventForm;
  text: string;
  /** What its popover points at: the block on the grid, or nothing, at the top. */
  anchor?: string;
}

/** The form a draft makes: what was typed read into the form it started from. */
export const drafted = (draft: Draft, now = new Date()) =>
  draft.text.trim()
    ? withQuick(draft.form, parseQuick(draft.text, now))
    : draft.form;

/** People named in a sentence, found among those the accounts write with, as they are typed. */
function usePeople(names: string[]) {
  const { run } = useAction("contacts");
  const [found, setFound] = useState<Record<string, Address[]>>({});
  const asked = useRef(new Set<string>());
  const key = names.join("\n");
  useEffect(() => {
    for (const name of names) {
      if (asked.current.has(name)) continue;
      asked.current.add(name);
      void run({ query: name, limit: 5 }).then(
        (result) =>
          setFound((was) => ({
            ...was,
            [name]: (result as { contacts: Address[] }).contacts ?? [],
          })),
        () => undefined,
      );
    }
    // The names as text: a new list of the same names asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, run]);
  return matchPeople(names, Object.values(found).flat());
}

/**
 * A new event in a small window by its block: one line that takes a name or a sentence
 * ("Lunch with Dana tomorrow 13:00"), what it reads shown under it at once; its day and
 * hours, its calendar, people and a place where asked; Enter adds it.
 */
export function NewEvent({
  draft,
  onDraft,
  calendars,
  accounts,
  onMore,
  onClose,
  onMade,
}: {
  draft: Draft;
  onDraft: (draft: Draft) => void;
  /** The calendars events can be added to. */
  calendars: Calendar[];
  accounts: Account[];
  /** Every field, in the editor. */
  onMore: (form: EventForm) => void;
  onClose: () => void;
  /** Added: the form it was made from. */
  onMade: (form: EventForm) => void;
}) {
  const compact = useCompact();
  const create = useAction("create_event");
  const suggest = useSuggest();
  const quick = parseQuick(draft.text);
  const named = usePeople(quick.people);
  const form = drafted(draft);
  const first = calendars.find((each) => each.primary) ?? calendars[0];
  const [calendar, setCalendar] = useState(
    first ? keyOf(first.account, first.id) : "",
  );
  const chosen = calendars.find(
    (each) => keyOf(each.account, each.id) === calendar,
  );
  const [when, setWhen] = useState(false);
  const [people, setPeople] = useState(Boolean(draft.form.attendees));
  const [place, setPlace] = useState(Boolean(draft.form.location));
  const set = (fields: Partial<EventForm>) =>
    onDraft({ ...draft, form: { ...draft.form, ...fields } });
  const found = named.flatMap((each) =>
    each.address ? [each.address.email] : [],
  );
  const attendees = [...addressList(draft.form.attendees), ...found];
  const made: EventForm = { ...form, attendees: attendees.join(", ") };
  const ready = complete(made) && Boolean(chosen) && !create.busy;
  const save = () => {
    if (!ready || !chosen) return;
    tap(
      create
        .run({
          ...inputOf(made),
          account: chosen.account,
          calendar: chosen.id,
        })
        .then(() => onMade(made)),
    );
  };
  useShortcuts({ "mod+enter": save });
  const own = (each: Calendar) =>
    accounts.find((account) => account.id === each.account)?.address ?? "";
  return (
    <Stack gap={12}>
      <Input
        value={draft.text}
        placeholder={compact ? "Title" : "New event"}
        plain
        autoFocus
        onChange={(text) => onDraft({ ...draft, text })}
        onSubmit={save}
      />
      <Stack gap={8}>
        {when ? (
          <Stack gap={8}>
            <Switch
              label="All day"
              value={form.all_day}
              onChange={(all_day) => set({ all_day })}
            />
            <Stack
              direction={compact ? "column" : "row"}
              gap={8}
              align={compact ? "stretch" : "end"}
            >
              <DateInput
                label={compact ? "Starts" : undefined}
                value={form.start_day || null}
                onChange={(day) =>
                  day &&
                  set({
                    start_day: day,
                    end_day:
                      day > draft.form.end_day ? day : draft.form.end_day,
                  })
                }
              />
              {form.all_day ? (
                <DateInput
                  label={compact ? "Ends" : undefined}
                  value={form.end_day || null}
                  onChange={(day) => day && set({ end_day: day })}
                />
              ) : (
                <>
                  <Input
                    label={compact ? "Start time" : undefined}
                    value={draft.form.start_time}
                    placeholder="HH:MM"
                    onChange={(start_time) => set({ start_time })}
                    onSubmit={save}
                  />
                  <Input
                    label={compact ? "End time" : undefined}
                    value={draft.form.end_time}
                    placeholder="HH:MM"
                    onChange={(end_time) => set({ end_time })}
                    onSubmit={save}
                  />
                </>
              )}
            </Stack>
          </Stack>
        ) : (
          <Button
            title={formWhen(form)}
            icon="clock"
            variant="ghost"
            onPress={() => setWhen(true)}
          />
        )}
        {quick.repeat || quick.location || named.length ? (
          <Stack direction="row" gap={6}>
            {quick.repeat ? (
              <Badge tone="warning" icon="repeat">
                {`${{ daily: "Every day", weekdays: "Every weekday", weekly: "Every week" }[quick.repeat]} · saved once`}
              </Badge>
            ) : null}
            {quick.location ? (
              <Badge tone="accent" icon="map-pin">
                {quick.location}
              </Badge>
            ) : null}
            {named.map(({ name, address }) =>
              address ? (
                <Badge key={name} tone="accent" icon="user">
                  {who(address)}
                </Badge>
              ) : (
                <Badge key={name} tone="warning" icon="user-x">
                  {name}
                </Badge>
              ),
            )}
          </Stack>
        ) : null}
        {people ? (
          <TokenInput
            label="People"
            addresses
            plain
            autoFocus={!draft.form.attendees}
            values={addressList(draft.form.attendees)}
            onChange={(values) => set({ attendees: values.join(", ") })}
            suggest={suggest}
          />
        ) : null}
        {place ? (
          <Input
            label="Place"
            plain
            value={draft.form.location}
            onChange={(location) => set({ location })}
            onSubmit={save}
          />
        ) : null}
      </Stack>
      <Stack
        direction={compact ? "column" : "row"}
        gap={2}
        align={compact ? "stretch" : "center"}
      >
        {calendars.length > 1 ? (
          <Select
            label={compact ? "Calendar" : undefined}
            value={calendar}
            options={calendars.map((each) => ({
              value: keyOf(each.account, each.id),
              label: calendarName(each, own(each)),
            }))}
            onChange={setCalendar}
          />
        ) : chosen ? (
          <Stack direction="row" gap={8} align="center">
            <Dot color={paletteOf(calendar)} />
            <Text size="sm" tone="muted">
              {calendarName(chosen, own(chosen))}
            </Text>
          </Stack>
        ) : null}
        <Stack direction="row" gap={0} align="center">
          {people ? null : (
            <IconButton
              icon="user-plus"
              label="Add people"
              onPress={() => setPeople(true)}
            />
          )}
          {place ? null : (
            <IconButton
              icon="map-pin"
              label="Add a place"
              onPress={() => setPlace(true)}
            />
          )}
        </Stack>
      </Stack>
      <Stack direction="row" justify="between" align="center">
        <Button
          title="More options"
          variant="ghost"
          onPress={() => onMore(made)}
        />
        <Stack direction="row" gap={6} align="center">
          <Button title="Cancel" variant="ghost" onPress={onClose} />
          <Button
            title="Save"
            variant="primary"
            shortcut="enter"
            busy={create.busy}
            disabled={!ready}
            onPress={save}
          />
        </Stack>
      </Stack>
      {create.error ? <Text tone="danger">{create.error}</Text> : null}
    </Stack>
  );
}

/** Deleting an event; for one of a series, all of it. */
export function DeleteEvent({
  event,
  onClose,
  onDone,
}: {
  event: CalendarEvent | undefined;
  onClose: () => void;
  onDone: () => void;
}) {
  const remove = useAction("delete_event");
  return (
    <Sheet
      open={event !== undefined}
      onClose={onClose}
      title={event ? `Delete ${event.title}?` : undefined}
    >
      {event ? (
        <Stack gap={12}>
          {event.recurring ? (
            <Text>Every event of the series is deleted.</Text>
          ) : null}
          {remove.error ? <Text tone="danger">{remove.error}</Text> : null}
          <Stack direction="row" gap={8}>
            <Button
              title="Delete"
              variant="danger"
              busy={remove.busy}
              onPress={() =>
                tap(
                  remove
                    .run({
                      account: event.account,
                      calendar: event.calendar,
                      id: event.id,
                    })
                    .then(() => (onClose(), onDone())),
                )
              }
            />
            <Button title="Cancel" variant="ghost" onPress={onClose} />
          </Stack>
        </Stack>
      ) : null}
    </Sheet>
  );
}

/** An event being made, from a slot or a day, or one being changed. */
export interface Editing {
  form: EventForm;
  event?: CalendarEvent;
}

/** An address as `attendees` takes it: its email alone. */
const emailOf = (value: string) => /<([^<>]+)>/.exec(value)?.[1] ?? value;

/**
 * A new event, or one changed, in the inspector: its title first, then when, where and who.
 * A change sends only what changed.
 */
export function EventEditor({
  editing,
  calendars,
  accounts,
  onClose,
  onDone,
}: {
  editing: Editing;
  /** The calendars events can be added to. */
  calendars: Calendar[];
  accounts: Account[];
  onClose: () => void;
  onDone: () => void;
}) {
  const compact = useCompact();
  const create = useAction("create_event");
  const update = useAction("update_event");
  const suggest = useSuggest();
  const { event } = editing;
  const [before] = useState(() => (event ? formOf(event) : editing.form));
  const [form, setForm] = useState(editing.form);
  const first = calendars.find((each) => each.primary) ?? calendars[0];
  const [calendar, setCalendar] = useState(
    event
      ? keyOf(event.account, event.calendar)
      : first
        ? keyOf(first.account, first.id)
        : "",
  );
  const chosen = calendars.find(
    (each) => keyOf(each.account, each.id) === calendar,
  );
  const set = (fields: Partial<EventForm>) =>
    setForm((was) => ({ ...was, ...fields }));
  const finish = () => (onClose(), onDone());
  const ready = complete(form) && (Boolean(event) || Boolean(chosen));
  const save = () => {
    if (!ready) return;
    if (event) {
      const changed: Partial<EventInput> = changes(before, form);
      if (!Object.keys(changed).length) return onClose();
      tap(
        update
          .run({
            ...changed,
            account: event.account,
            calendar: event.calendar,
            id: event.id,
          })
          .then(finish),
      );
    } else if (chosen)
      tap(
        create
          .run({
            ...inputOf(form),
            account: chosen.account,
            calendar: chosen.id,
          })
          .then(finish),
      );
  };
  useShortcuts({ "mod+enter": save });
  const accountName = (id: string) =>
    accounts.find((each) => each.id === id)?.name;
  const error = create.error || update.error;
  return (
    <Stack gap={12}>
      <Input
        label="Title"
        value={form.title}
        onChange={(title) => set({ title })}
        autoFocus
        onSubmit={save}
      />
      {event ? null : (
        <Select
          label="Calendar"
          value={calendar}
          placeholder="Choose"
          options={calendars.map((each) => ({
            value: keyOf(each.account, each.id),
            label:
              accounts.length > 1
                ? [each.name, accountName(each.account)]
                    .filter(Boolean)
                    .join(" · ")
                : each.name,
          }))}
          onChange={setCalendar}
        />
      )}
      <Switch
        label="All day"
        value={form.all_day}
        onChange={(all_day) => set({ all_day })}
      />
      <Stack direction={compact ? "column" : "row"} gap={8}>
        <DateInput
          label="Starts"
          value={form.start_day || null}
          onChange={(day) =>
            set({
              start_day: day ?? "",
              // The end follows a start moved past it.
              ...(day && day > form.end_day ? { end_day: day } : {}),
            })
          }
        />
        {form.all_day ? null : (
          <Input
            label="At"
            value={form.start_time}
            placeholder="HH:MM"
            onChange={(start_time) => set({ start_time })}
            onSubmit={save}
          />
        )}
      </Stack>
      <Stack direction={compact ? "column" : "row"} gap={8}>
        <DateInput
          label="Ends"
          value={form.end_day || null}
          onChange={(day) => set({ end_day: day ?? "" })}
        />
        {form.all_day ? null : (
          <Input
            label="At"
            value={form.end_time}
            placeholder="HH:MM"
            onChange={(end_time) => set({ end_time })}
            onSubmit={save}
          />
        )}
      </Stack>
      <Input
        label="Location"
        value={form.location}
        onChange={(location) => set({ location })}
        onSubmit={save}
      />
      <TokenInput
        label="People"
        addresses
        values={addressList(form.attendees)}
        onChange={(values) =>
          set({ attendees: values.map(emailOf).join(", ") })
        }
        suggest={suggest}
      />
      <Input
        label="Notes"
        multiline
        value={form.description}
        onChange={(description) => set({ description })}
      />
      {error ? <Text tone="danger">{error}</Text> : null}
      <Stack direction="row" gap={8}>
        <Button
          title={event ? "Save" : "Add"}
          variant="primary"
          shortcut="mod+enter"
          busy={create.busy || update.busy}
          disabled={!ready}
          onPress={save}
        />
        <Button title="Cancel" variant="ghost" onPress={onClose} />
      </Stack>
    </Stack>
  );
}
