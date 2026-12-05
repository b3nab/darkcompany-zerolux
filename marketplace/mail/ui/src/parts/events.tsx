import { useState } from "react";
import type { ReactNode } from "react";
import {
  Avatar,
  Badge,
  Button,
  Card,
  DateInput,
  Heading,
  Icon,
  Input,
  List,
  ListItem,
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
  useOpen,
  useShortcuts,
} from "@zerolux/ui";
import type { PaletteColor } from "@zerolux/ui";
import { useSuggest } from "./composer";
import { chip } from "./message";
import {
  addressList,
  changes,
  complete,
  eventWhen,
  formOf,
  inputOf,
  invited,
  joinAddress,
  keyOf,
  neutralised,
  startsIn,
  tap,
  who,
} from "./model";
import type {
  Account,
  Calendar,
  CalendarEvent,
  EventForm,
  EventInput,
} from "./model";

const statuses: Record<
  string,
  { label: string; tone: "success" | "danger" | "warning" | "muted" }
> = {
  accepted: { label: "Going", tone: "success" },
  declined: { label: "Not going", tone: "danger" },
  tentative: { label: "Maybe", tone: "warning" },
  "needs-action": { label: "Waiting", tone: "muted" },
};

const answers = [
  { value: "accepted", label: "Yes" },
  { value: "tentative", label: "Maybe" },
  { value: "declined", label: "No" },
];

/** A calendar's colour, as a dot. */
export const Dot = ({ color }: { color: PaletteColor }) => (
  <Badge dot color={color} />
);

/** An icon and a line beside it, as an event's facts. */
function Fact({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <Stack direction="row" gap={8} align="center">
      <Icon name={icon} size={14} tone="muted" />
      {children}
    </Stack>
  );
}

/**
 * An event as the inspector shows it: when and how soon, where and the link to join, what
 * was noted on it, the answer asked of the account, who comes, and Edit and Delete where its
 * calendar is writable.
 */
export function EventDetail({
  event,
  calendar,
  color,
  own,
  now,
  onEdit,
  onDelete,
  onChanged,
}: {
  event: CalendarEvent;
  calendar: Calendar | undefined;
  color: PaletteColor;
  /** The account's address: its own place among the people. */
  own: string;
  now: Date;
  onEdit: () => void;
  onDelete: () => void;
  onChanged: () => void;
}) {
  const browse = useOpen();
  const actors = useActors();
  const respond = useAction("respond");
  const [joining, setJoining] = useState("");
  const soon = startsIn(event, now);
  const note = event.note;
  const by = actors.find((actor) => actor.id === note?.by);
  const counts = event.attendees.reduce<Record<string, number>>(
    (all, each) => ({ ...all, [each.status]: (all[each.status] ?? 0) + 1 }),
    {},
  );
  const join = (link: string) =>
    void browse(joinAddress(link)).catch((error: unknown) =>
      setJoining(String((error as Error)?.message ?? error)),
    );
  const mine = (email: string) => email.toLowerCase() === own.toLowerCase();
  return (
    <Stack gap={16}>
      <Stack gap={6}>
        <Heading level={1}>{event.title || "No title"}</Heading>
        <Fact icon="calendar-clock">
          <Text size="sm" tone="muted">
            {eventWhen(event)}
          </Text>
        </Fact>
        <Stack direction="row" gap={6} align="center">
          <Badge tone={soon === "Ended" ? "muted" : "success"}>{soon}</Badge>
          {event.recurring ? <Badge tone="muted">Repeats</Badge> : null}
          {(note?.chips ?? []).map(chip)}
        </Stack>
      </Stack>

      {invited(event) ? (
        <Stack gap={6}>
          <Text size="sm" tone="muted">
            Going?
          </Text>
          <Tabs
            items={answers}
            value={event.answer ?? ""}
            onChange={(answer) =>
              tap(
                respond
                  .run({
                    account: event.account,
                    calendar: event.calendar,
                    id: event.id,
                    answer,
                  })
                  .then(onChanged),
              )
            }
          />
          {respond.error ? (
            <Text tone="danger" size="sm">
              {respond.error}
            </Text>
          ) : null}
        </Stack>
      ) : null}

      <Stack gap={10}>
        {calendar ? (
          <Stack direction="row" gap={8} align="center">
            <Dot color={color} />
            <Text size="sm">{calendar.name}</Text>
          </Stack>
        ) : null}
        {event.location ? (
          <Fact icon="map-pin">
            <Text size="sm">{event.location}</Text>
          </Fact>
        ) : null}
        {event.link ? (
          <>
            <Fact icon="video">
              <Text size="sm" mono>
                {event.link}
              </Text>
            </Fact>
            <Stack direction="row" gap={8}>
              <Button
                title="Join"
                variant="primary"
                onPress={() => join(event.link!)}
              />
            </Stack>
          </>
        ) : null}
        {joining ? (
          <Text tone="danger" size="sm">
            {joining}
          </Text>
        ) : null}
      </Stack>

      {note?.summary ? (
        <Card>
          <Stack direction="row" gap={8} align="center">
            {by ? <Avatar actorId={by.id} size="sm" /> : null}
            <Text size="sm" tone={by?.kind === "human" ? "human" : "agent"}>
              {by?.name ?? "Note"}
            </Text>
          </Stack>
          <Markdown>{neutralised(note.summary)}</Markdown>
        </Card>
      ) : null}

      {event.attendees.length || event.organizer ? (
        <Stack gap={8}>
          <Stack direction="row" gap={8} align="center">
            <Heading level={3}>People</Heading>
            <Text size="sm" tone="muted">
              {[
                `${event.attendees.length} invited`,
                counts.accepted && `${counts.accepted} going`,
                counts.tentative && `${counts.tentative} maybe`,
                counts["needs-action"] && `${counts["needs-action"]} waiting`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Stack>
          <List>
            {event.organizer &&
            !event.attendees.some(
              (each) =>
                each.email.toLowerCase() ===
                event.organizer!.email.toLowerCase(),
            ) ? (
              <ListItem
                title={`${who(event.organizer)}${mine(event.organizer.email) ? " (you)" : ""}`}
                subtitle="Organizer"
                leading={
                  <Avatar
                    name={who(event.organizer)}
                    email={event.organizer.email}
                    size="sm"
                  />
                }
              />
            ) : null}
            {event.attendees.map((attendee) => {
              const status = statuses[attendee.status];
              const organizer =
                event.organizer?.email.toLowerCase() ===
                attendee.email.toLowerCase();
              return (
                <ListItem
                  key={attendee.email}
                  title={`${attendee.name || attendee.email}${mine(attendee.email) ? " (you)" : ""}`}
                  subtitle={
                    organizer
                      ? "Organizer"
                      : attendee.name
                        ? attendee.email
                        : undefined
                  }
                  leading={
                    <Avatar
                      name={attendee.name || attendee.email}
                      email={attendee.email}
                      size="sm"
                    />
                  }
                  accessory={
                    <Badge tone={status?.tone ?? "muted"}>
                      {status?.label ?? attendee.status}
                    </Badge>
                  }
                />
              );
            })}
          </List>
        </Stack>
      ) : null}

      {event.description ? (
        <Stack gap={6}>
          <Heading level={3}>Notes</Heading>
          <Markdown>{neutralised(event.description)}</Markdown>
        </Stack>
      ) : null}

      <Stack direction="row" gap={8}>
        {calendar?.writable ? (
          <>
            <Button title="Edit" onPress={onEdit} />
            <Button title="Delete" variant="danger" onPress={onDelete} />
          </>
        ) : null}
        {event.url ? (
          <Button
            title="Open in browser"
            variant="ghost"
            onPress={() => void browse(event.url!)}
          />
        ) : null}
      </Stack>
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
      <Stack direction="row" gap={8}>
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
      <Stack direction="row" gap={8}>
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
