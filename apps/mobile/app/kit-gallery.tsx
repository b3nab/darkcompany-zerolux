// The kit's pieces on made-up data, to look at them on a phone: in development only, with no
// kernel and no sign-in.
import { Redirect, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { themes } from "@zerolux/theme/themes";
import type { CalendarEvent, RowAction, Suggestion } from "@zerolux/ui";
import { uiModule } from "@zerolux/ui/host";
import { HereContext } from "../../../packages/ui/src/hooks";
import type { Shown } from "../../../packages/ui/src/hooks";
import { Screen } from "@/components/screen";
import { Segmented } from "@/components/segmented";
import { Text } from "@/components/ui/text";
import { uiComponents } from "@/components/ui-components";
import { ViewScroll } from "@/components/view-scroll";
import { cn } from "@/lib/utils";
import { chooseLight, chooseTheme } from "../src/theme";

const ui = uiModule(uiComponents);
const {
  Avatar,
  Badge,
  Button,
  Card,
  Divider,
  Empty,
  Heading,
  Html,
  IconButton,
  Input,
  Item,
  List,
  ListItem,
  Menu,
  MiniMonth,
  MonthGrid,
  Page,
  Sheet,
  Split,
  Stack,
  Tabs,
  Text: KitText,
  TimeGrid,
  TokenInput,
  addDays,
  atMinutes,
  dayOf,
  momentOf,
  monthOf,
  useToast,
  weekOf,
} = ui;

const here: Shown = {
  piece: {
    extension: "kit.gallery",
    name: "gallery",
    title: "Gallery",
    space: "workspace",
    view: { kind: "native", entry: "" },
  } as unknown as Shown["piece"],
  context: {},
  kernel: "http://127.0.0.1:0",
  save: async () => {},
  open: async (url) => void (await Linking.openURL(url)),
  copy: async () => {},
  chooseChat: async () => null,
  go: () => {},
  actors: [],
  compact: true,
  actions: [],
};

const dana = { name: "Dana Ortiz", email: "dana@kestrel.example" };
const leo = { name: "Leo Park", email: "leo@kestrel.example" };
const people = [
  dana,
  leo,
  { name: "Priya Shah", email: "priya@ledgerwise.example" },
  { name: "Marco Ruiz", email: "marco@tessellate.example" },
  { name: "Sam Okafor", email: "sam@northwind.example" },
];

const danaHtml = `<div dir="ltr">Hi Ines,<br><br>Thursday at 15:30 works for us. I'm bringing Leo, who signs off on anything we roll out to the clinics.<br><br>Two questions before the call:<ol><li>Can the pilot start with 3 clinics instead of 5?</li><li>Does the 40-seat price hold if the other 2 clinics join in March?</li></ol>Our notes are also in the <a href="https://docs.kestrel.example/pilot">shared folder</a>.<br><br>Thanks,<br>Dana<br><br><span style="color:#8a8f98;font-size:12px">Dana Ortiz - Operations, Kestrel Health</span></div><div class="gmail_quote"><div class="gmail_attr">On Tue, Dec 2, 2026 at 4:12 PM Ines Moreau wrote:</div><blockquote class="gmail_quote">Hi Dana,<br>here is the pilot scope we discussed. Five clinics, 40 seats, eight weeks.<br>Ines</blockquote></div>`;
const ledgerHtml = `<table role="presentation" width="100%" bgcolor="#f3f1ec" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;font-family:Georgia,serif;color:#1d2330"><tr><td style="padding:28px 36px 8px"><p style="margin:0;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2px;color:#9a5b00">THE WEEKLY LEDGER - ISSUE 48</p><h1 style="margin:10px 0 0;font-size:28px;line-height:1.2">Five charts on runway in 2027</h1></td></tr><tr><td style="padding:16px 36px"><img src="https://picsum.photos/seed/ledger/528/240" width="528" height="240" alt="Runway by stage" style="display:block;width:100%;height:auto;background:#e8e4da;border-radius:6px"></td></tr><tr><td style="padding:0 36px 8px;font-size:16px;line-height:1.6">Seed companies now plan for 26 months of runway, up from 19 two years ago.</td></tr><tr><td style="padding:8px 36px 32px"><a href="https://weeklyledger.example/48" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#1d2330;color:#ffffff;font:600 14px Arial,sans-serif;text-decoration:none">Read the issue</a></td></tr></table></td></tr></table>`;

interface Mail {
  id: string;
  from: { name: string; email: string };
  subject: string;
  preview: string;
  time: string;
  group: string;
  unread?: boolean;
  chips: {
    text: string;
    tone?: "agent" | "attention" | "success" | "muted";
    icon?: string;
  }[];
  html: string;
}

const MAIL: Mail[] = [
  {
    id: "m1",
    from: dana,
    subject: "Re: Clinic pilot, next steps",
    preview:
      "Thursday at 15:30 works for us. I'm bringing Leo, who signs off on anything we roll out to the clinics.",
    time: "9:41",
    group: "Today",
    unread: true,
    chips: [
      { text: "Drafted by Maya", tone: "agent" },
      { text: "Reply before Thursday", tone: "attention" },
    ],
    html: danaHtml,
  },
  {
    id: "m2",
    from: people[2]!,
    subject: "September transactions to categorize",
    preview:
      "Hi Ines, attached are the 23 September transactions we couldn't match to a category.",
    time: "10:05",
    group: "Today",
    unread: true,
    chips: [{ text: "2 files", icon: "paperclip" }],
    html: "<p>Hi Ines,</p><p>attached are the 23 September transactions we couldn't match to a category. Could you have a look before Friday?</p><p>Priya</p>",
  },
  {
    id: "m3",
    from: { name: "Accounts Payable", email: "ap@halcyonbank.example" },
    subject: "Invoice INV-0148",
    preview:
      "Before we can release payment on INV-0148 we need a signed W-9 on file for Northwind Labs.",
    time: "9:12",
    group: "Today",
    chips: [{ text: "Due Dec 12", tone: "attention" }],
    html: "<p>Before we can release payment on INV-0148 we need a signed W-9 on file for Northwind Labs.</p>",
  },
  {
    id: "m4",
    from: people[3]!,
    subject: "Seats for January",
    preview:
      "We're going down to 20 seats in January and would like to talk about an annual plan.",
    time: "8:30",
    group: "Today",
    unread: true,
    chips: [{ text: "Maya is drafting", tone: "agent" }],
    html: "<p>We're going down to 20 seats in January and would like to talk about an annual plan.</p>",
  },
  {
    id: "m5",
    from: leo,
    subject: "Notes from Tuesday's call",
    preview:
      "Sharing my notes from Tuesday. The main open point is data retention for the clinics' records.",
    time: "Yesterday",
    group: "Yesterday",
    chips: [{ text: "Answered by Maya", tone: "success" }],
    html: "<p>Sharing my notes from Tuesday.</p>",
  },
  {
    id: "m6",
    from: { name: "The Weekly Ledger", email: "news@weeklyledger.example" },
    subject: "Five charts on runway in 2027",
    preview:
      "Seed companies now plan for 26 months of runway, up from 19 two years ago.",
    time: "Yesterday",
    group: "Yesterday",
    chips: [{ text: "Newsletter", tone: "muted" }],
    html: ledgerHtml,
  },
  {
    id: "m7",
    from: people[4]!,
    subject: "Offsite agenda",
    preview:
      "Here's the draft agenda for the offsite. Add anything I missed by Friday.",
    time: "Mon",
    group: "This week",
    chips: [],
    html: "<p>Here's the draft agenda for the offsite.</p>",
  },
  {
    id: "m8",
    from: { name: "Forge CI", email: "builds@forge.example" },
    subject: "main is green",
    preview: "main at 4f2c9e1: 1,284 tests passed in 6 min 12 s.",
    time: "Mon",
    group: "This week",
    chips: [{ text: "Told Atlas", tone: "agent" }],
    html: "<p>main at 4f2c9e1: 1,284 tests passed in 6 min 12 s.</p>",
  },
];

const suggest = (query: string): Suggestion[] =>
  people
    .filter((one) =>
      `${one.name} ${one.email}`.toLowerCase().includes(query.toLowerCase()),
    )
    .map((one) => ({
      value: `${one.name} <${one.email}>`,
      label: one.name,
      detail: one.email,
    }));

function MailScreen() {
  const toast = useToast();
  const [mails, setMails] = useState(MAIL);
  const [open, setOpen] = useState<string>();
  const [remote, setRemote] = useState(false);
  const [replying, setReplying] = useState(false);
  const [to, setTo] = useState([`${dana.name} <${dana.email}>`]);
  const [cc, setCc] = useState<string[]>();
  const [reply, setReply] = useState("");
  const [writing, setWriting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [inbox, setInbox] = useState(true);
  const [draftTo, setDraftTo] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const shown = empty ? [] : mails;
  const at = shown.findIndex((one) => one.id === open);
  const mail = shown[at];
  const said = (title: string) =>
    toast({ title, action: { title: "Undo", onPress: () => setMails(MAIL) } });
  const gone = (one: Mail, title: string) => {
    setMails((was) => was.filter((each) => each !== one));
    if (one.id === open) setOpen(undefined);
    said(title);
  };
  const quick = (one: Mail): RowAction[] => [
    {
      icon: "archive",
      label: "Archive",
      shortcut: "e",
      onPress: () => gone(one, "Archived"),
    },
    {
      icon: one.unread ? "mail-open" : "mail",
      label: one.unread ? "Mark as read" : "Mark as unread",
      shortcut: "u",
      onPress: () =>
        setMails((was) =>
          was.map((each) =>
            each === one ? { ...each, unread: !each.unread } : each,
          ),
        ),
    },
    {
      icon: "trash-2",
      label: "Delete",
      shortcut: "#",
      tone: "danger",
      onPress: () => gone(one, "Deleted"),
    },
  ];
  const menu = [
    { title: "Flag", icon: "star" },
    { divider: true as const },
    { title: "Delete", icon: "trash-2", tone: "danger" as const },
  ];
  return (
    <Split
      label="Mail"
      open={inbox}
      onBack={() => setInbox(false)}
      actions={
        <IconButton
          icon="square-pen"
          label="New message"
          shortcut="c"
          onPress={() => setWriting(true)}
        />
      }
      list={
        <List>
          <ListItem title="Inbox" onPress={() => setInbox(true)} />
          <ListItem title="Sent" onPress={() => setInbox(true)} />
        </List>
      }
      footer={
        <Stack direction="row" justify="between">
          <KitText tone="muted" size="sm">
            ines@northwind.example
          </KitText>
          <Menu label="Account" items={[{ title: "Add an account" }]} />
        </Stack>
      }
      detail={
        <Page
          title="Inbox"
          subtitle={`${shown.filter((one) => one.unread).length} unread`}
          search={{ placeholder: "Search", value: "", onChange: () => {} }}
          menu={[
            {
              title: "New message",
              icon: "square-pen",
              onPress: () => setWriting(true),
            },
            {
              title: loading ? "Loaded" : "Loading",
              icon: "loader",
              onPress: () => setLoading((was) => !was),
            },
            {
              title: empty ? "Messages" : "Empty",
              icon: "inbox",
              onPress: () => setEmpty((was) => !was),
            },
          ]}
          inspector={
            mail
              ? {
                  cover: true,
                  title: `${at + 1} of ${shown.length}`,
                  onClose: () => {
                    setOpen(undefined);
                    setReplying(false);
                  },
                  actions: (
                    <>
                      {quick(mail).map((action) => (
                        <IconButton
                          key={action.label}
                          icon={action.icon}
                          label={action.label}
                          shortcut={action.shortcut}
                          onPress={action.onPress}
                        />
                      ))}
                      <Menu label="More" items={menu} />
                      <IconButton
                        icon="chevron-up"
                        label="Previous"
                        shortcut="k"
                        disabled={at <= 0}
                        onPress={() => setOpen(shown[at - 1]?.id)}
                      />
                      <IconButton
                        icon="chevron-down"
                        label="Next"
                        shortcut="j"
                        disabled={at >= shown.length - 1}
                        onPress={() => setOpen(shown[at + 1]?.id)}
                      />
                    </>
                  ),
                  content: (
                    <>
                      <Heading level={1}>{mail.subject}</Heading>
                      {mail.chips.length ? (
                        <Stack direction="row" gap={6}>
                          {mail.chips.map((chip) => (
                            <Badge
                              key={chip.text}
                              tone={chip.tone}
                              dot={!chip.icon}
                              icon={chip.icon}
                            >
                              {chip.text}
                            </Badge>
                          ))}
                        </Stack>
                      ) : null}
                      <Stack direction="row" gap={10} align="start">
                        <Avatar name={mail.from.name} email={mail.from.email} />
                        <Stack gap={2}>
                          <Stack direction="row" justify="between">
                            <KitText>{mail.from.name}</KitText>
                            <KitText tone="muted" size="sm">
                              {mail.time}
                            </KitText>
                          </Stack>
                          <KitText tone="muted" size="sm">
                            to me, cc Leo Park
                          </KitText>
                        </Stack>
                      </Stack>
                      <Html
                        html={mail.html}
                        allowRemote={remote}
                        onAllowRemote={() => setRemote(true)}
                      />
                      {replying ? (
                        <Card>
                          <TokenInput
                            label="To"
                            plain
                            values={to}
                            onChange={setTo}
                            suggest={suggest}
                            addresses
                            accessory={
                              cc ? undefined : (
                                <Button
                                  title="Cc"
                                  variant="ghost"
                                  onPress={() => setCc([])}
                                />
                              )
                            }
                          />
                          {cc ? (
                            <TokenInput
                              label="Cc"
                              plain
                              values={cc}
                              onChange={setCc}
                              suggest={suggest}
                              addresses
                            />
                          ) : null}
                          <Input
                            value={reply}
                            onChange={setReply}
                            placeholder={`Reply to ${mail.from.name}`}
                            multiline
                            plain
                            lines={8}
                            autoFocus
                          />
                          <Stack direction="row" justify="between">
                            <Button
                              title="Send"
                              icon="send"
                              shortcut="mod+enter"
                              onPress={() => {
                                setReplying(false);
                                toast({
                                  title: "Message sent",
                                  tone: "success",
                                  action: { title: "Undo", onPress: () => {} },
                                });
                              }}
                            />
                            <IconButton
                              icon="trash-2"
                              label="Discard"
                              onPress={() => setReplying(false)}
                            />
                          </Stack>
                        </Card>
                      ) : (
                        <Stack direction="row" gap={8}>
                          <Button
                            title="Reply"
                            icon="reply"
                            variant="secondary"
                            onPress={() => setReplying(true)}
                          />
                          <Button
                            title="Reply all"
                            icon="reply-all"
                            variant="secondary"
                            onPress={() => setReplying(true)}
                          />
                          <Button
                            title="Forward"
                            icon="forward"
                            variant="secondary"
                            onPress={() => setReplying(true)}
                          />
                        </Stack>
                      )}
                    </>
                  ),
                }
              : undefined
          }
        >
          {loading ? (
            <List plain>
              {Array.from({ length: 8 }, (_, index) => (
                <Item key={index} layout="line" title="" loading />
              ))}
            </List>
          ) : shown.length ? (
            ["Today", "Yesterday", "This week"].map((group) => {
              const rows = shown.filter((one) => one.group === group);
              return rows.length ? (
                <List key={group} title={group} plain>
                  {rows.map((one) => (
                    <Item
                      key={one.id}
                      layout="line"
                      title={one.from.name}
                      meta={one.time}
                      headline={one.subject}
                      description={one.preview}
                      unread={one.unread}
                      selected={one.id === open}
                      onPress={() => setOpen(one.id)}
                      menu={menu}
                      actions={quick(one)}
                      footer={
                        one.chips.length ? (
                          <>
                            {one.chips.map((chip) => (
                              <Badge
                                key={chip.text}
                                tone={chip.tone}
                                dot={!chip.icon}
                                icon={chip.icon}
                              >
                                {chip.text}
                              </Badge>
                            ))}
                          </>
                        ) : undefined
                      }
                    />
                  ))}
                </List>
              ) : null;
            })
          ) : (
            <Empty icon="circle-check">You're all caught up</Empty>
          )}
          <Sheet
            open={writing}
            onClose={() => setWriting(false)}
            size="large"
            title="New message"
          >
            <Stack gap={0}>
              <TokenInput
                label="To"
                plain
                values={draftTo}
                onChange={setDraftTo}
                suggest={suggest}
                addresses
                autoFocus
                accessory={
                  <>
                    <Button title="Cc" variant="ghost" onPress={() => {}} />
                    <Button title="Bcc" variant="ghost" onPress={() => {}} />
                  </>
                }
              />
              <Input
                label="Subject"
                plain
                value={subject}
                onChange={setSubject}
              />
              <Input
                multiline
                plain
                fill
                value={text}
                placeholder="Write a message"
                onChange={setText}
              />
            </Stack>
            <Stack gap={10}>
              <Divider />
              <Stack direction="row" justify="between" align="center">
                <Stack direction="row" gap={6} align="center">
                  <Button
                    title="Send"
                    icon="send"
                    shortcut="mod+enter"
                    disabled={!draftTo.length}
                    onPress={() => setWriting(false)}
                  />
                  <Button title="Attach" variant="ghost" onPress={() => {}} />
                </Stack>
                <IconButton
                  icon="trash-2"
                  label="Discard"
                  onPress={() => setWriting(false)}
                />
              </Stack>
            </Stack>
          </Sheet>
        </Page>
      }
    />
  );
}

const MONDAY = weekOf(dayOf(new Date()))[0]!;
const at = (offset: number, clock: string) =>
  momentOf(
    atMinutes(
      addDays(MONDAY, offset),
      Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)),
    ),
  );
function mock(): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  const timed = (
    id: string,
    offset: number,
    from: string,
    to: string,
    color: number,
    title: string,
    more: Partial<CalendarEvent> = {},
  ) =>
    events.push({
      id,
      title,
      start: at(offset, from),
      end: at(offset, to),
      color,
      ...more,
    });
  for (let offset = -21; offset < 35; offset += 1)
    if (((offset % 7) + 7) % 7 < 5)
      timed(`standup-${offset}`, offset, "09:00", "09:15", 2, "Standup");
  timed("roadmap", 0, "10:00", "11:00", 0, "Roadmap review", {
    subtitle: "Room 2",
  });
  timed("lunch-sam", 0, "13:00", "14:00", 3, "Lunch with Sam");
  timed("critique", 1, "09:30", "10:30", 2, "Design critique");
  timed("vendor", 1, "10:00", "10:45", 0, "Vendor call: Halcyon", {
    status: "tentative",
  });
  timed("focus", 1, "14:00", "15:30", 0, "Focus: Q1 plan", {
    tone: "agent",
    subtitle: "Held by scout",
  });
  timed("plover", 2, "10:30", "11:15", 0, "Plover Finance discovery", {
    subtitle: "Video call",
  });
  timed("hiring", 2, "11:30", "12:30", 2, "Hiring sync");
  timed("payroll", 2, "12:45", "13:15", 0, "Payroll check", { tone: "agent" });
  timed("coffee", 2, "13:30", "14:00", 3, "Coffee with Nia", {
    status: "invited",
    fixed: true,
  });
  timed("board", 2, "16:00", "17:30", 0, "Board prep", { subtitle: "Room 1" });
  timed("investor", 3, "10:00", "11:00", 0, "Investor update", {
    tone: "agent",
  });
  timed("team-lunch", 3, "12:00", "13:30", 2, "Team lunch");
  timed("arcwell", 3, "15:00", "16:00", 0, "Arcwell intro", {
    status: "declined",
  });
  timed("yoga", 3, "18:00", "19:00", 3, "Yoga");
  timed("demo", 4, "10:00", "11:00", 2, "Sprint demo");
  timed("retro", 4, "14:00", "14:45", 2, "Retro");
  timed("dinner", 4, "19:30", "22:30", 3, "Dinner at Joana's");
  timed("review", 9, "14:00", "15:30", 0, "Quarterly review");
  const allDay = (
    id: string,
    from: number,
    to: number,
    color: number,
    title: string,
    more: Partial<CalendarEvent> = {},
  ) =>
    events.push({
      id,
      title,
      start: addDays(MONDAY, from),
      end: addDays(MONDAY, to),
      allDay: true,
      color,
      ...more,
    });
  allDay("offsite", 1, 3, 2, "Offsite prep");
  allDay("release", 4, 4, 0, "Release 0.4", { tone: "attention" });
  allDay("lisbon", 8, 10, 3, "Lisbon");
  return events;
}

function CalendarScreen() {
  const toast = useToast();
  const [events, setEvents] = useState(mock);
  const [view, setView] = useState("3");
  const [day, setDay] = useState(addDays(MONDAY, 2));
  const [open, setOpen] = useState<string>();
  const now = at(2, "10:12");
  const days =
    view === "1"
      ? [day]
      : view === "3"
        ? [day, addDays(day, 1), addDays(day, 2)]
        : weekOf(day);
  const event = events.find((one) => one.id === open);
  const marked = useMemo(
    () => [...new Set(events.map((one) => dayOf(new Date(one.start))))],
    [events],
  );
  return (
    <Page
      title="December 2026"
      actions={
        <Tabs
          items={[
            { value: "1", label: "Day" },
            { value: "3", label: "3 days" },
            { value: "7", label: "Week" },
            { value: "month", label: "Month" },
          ]}
          value={view}
          onChange={setView}
        />
      }
      inspector={
        event
          ? {
              title: event.title,
              onClose: () => setOpen(undefined),
              actions: (
                <IconButton icon="pencil" label="Edit" onPress={() => {}} />
              ),
              content: (
                <>
                  <KitText>{event.subtitle ?? "No place"}</KitText>
                  <Stack direction="row" gap={6}>
                    <Badge tone="success" dot>
                      Yes
                    </Badge>
                    <Badge tone="attention" dot>
                      Maybe
                    </Badge>
                    <Badge tone="danger" dot>
                      No
                    </Badge>
                  </Stack>
                </>
              ),
            }
          : undefined
      }
    >
      <MiniMonth
        value={day}
        onChange={setDay}
        marked={marked}
        range={{ start: days[0]!, end: days.at(-1)! }}
        now={now}
      />
      {view === "month" ? (
        <MonthGrid
          month={monthOf(day)}
          events={events}
          selectedDay={day}
          selected={open}
          onPressDay={(picked) => setDay(picked)}
          onPressEvent={setOpen}
          now={now}
        />
      ) : (
        <TimeGrid
          days={days}
          events={events}
          now={now}
          selected={open}
          onPressEvent={setOpen}
          onPressDay={(picked) => {
            setDay(picked);
            setView("1");
          }}
          onMove={(id, start, end) =>
            setEvents((was) =>
              was.map((one) => (one.id === id ? { ...one, start, end } : one)),
            )
          }
          onCreate={(start, end) => {
            const id = `new-${start}`;
            setEvents((was) => [
              ...was,
              {
                id,
                title: "New event",
                start,
                end,
                color: 1,
                allDay: !start.includes("T"),
              },
            ]);
            toast({
              title: "Event created",
              action: {
                title: "Undo",
                onPress: () =>
                  setEvents((was) => was.filter((one) => one.id !== id)),
              },
            });
          }}
        />
      )}
    </Page>
  );
}

function PiecesScreen() {
  const toast = useToast();
  const [to, setTo] = useState<string[]>([]);
  const [remote, setRemote] = useState(false);
  return (
    <Stack gap={16}>
      <Heading>Badges</Heading>
      <Stack direction="row" gap={6}>
        {(["default", "muted", "success", "warning", "danger"] as const).map(
          (tone) => (
            <Badge key={tone} tone={tone}>
              {tone}
            </Badge>
          ),
        )}
      </Stack>
      <Stack direction="row" gap={6}>
        {(["agent", "human", "attention", "accent"] as const).map((tone) => (
          <Badge key={tone} tone={tone}>
            {tone}
          </Badge>
        ))}
        <Badge tone="agent" dot>
          Drafted by Maya
        </Badge>
      </Stack>
      <Stack direction="row" gap={6}>
        {([0, 1, 2, 3, 4, 5] as const).map((color) => (
          <Badge key={color} color={color} dot>{`Cal ${color}`}</Badge>
        ))}
      </Stack>
      <Stack direction="row" gap={6}>
        {([0, 1, 2] as const).map((color) => (
          <Badge key={color} color={color}>{`Tint ${color}`}</Badge>
        ))}
        <Badge icon="paperclip">2 files</Badge>
      </Stack>
      <Heading>Avatars</Heading>
      <Stack direction="row" gap={8}>
        {people.map((one) => (
          <Avatar key={one.email} name={one.name} email={one.email} />
        ))}
        <Avatar name="Leo Park" email="leo@kestrel.example" size="sm" />
      </Stack>
      <Heading>Toasts</Heading>
      <Stack direction="row" gap={8}>
        <Button
          title="Sent"
          shortcut="mod+enter"
          onPress={() =>
            toast({
              title: "Message sent",
              tone: "success",
              action: { title: "Undo", onPress: () => {} },
            })
          }
        />
        <Button
          title="Failed"
          variant="secondary"
          onPress={() =>
            toast({
              title: "Not sent",
              description: "The server refused the message",
              tone: "danger",
            })
          }
        />
      </Stack>
      <Heading>TokenInput</Heading>
      <TokenInput
        label="To"
        values={to}
        onChange={setTo}
        suggest={suggest}
        addresses
        placeholder="Name or address"
      />
      <Heading>Html, designed</Heading>
      <Html
        html={ledgerHtml}
        allowRemote={remote}
        onAllowRemote={() => setRemote(true)}
      />
    </Stack>
  );
}

const lights = ["light", "dark"] as const;

/** The gallery is no page of the app a person uses: only a development build shows it. */
export default function KitGallery() {
  return __DEV__ ? <Gallery /> : <Redirect href="/" />;
}

function Gallery() {
  const { section: start } = useLocalSearchParams<{ section?: string }>();
  const [section, setSection] = useState(start ?? "mail");
  const [theme, setTheme] = useState("boreal");
  const [light, setLight] = useState<"light" | "dark">("dark");
  const look = (next: string, nextLight: "light" | "dark") => {
    setTheme(next);
    setLight(nextLight);
    void chooseTheme(next);
    void chooseLight(nextLight);
  };
  return (
    <HereContext.Provider value={here}>
      <Screen back title="Kit">
        <ViewScroll className="gap-4 px-5 pt-3 pb-16">
          <View className="flex-row flex-wrap gap-1.5">
            {themes.map((one) =>
              lights.map((each) => (
                <Pressable
                  key={`${one.id}-${each}`}
                  onPress={() => look(one.id, each)}
                  className={cn(
                    "rounded-full border px-2.5 py-1",
                    theme === one.id && light === each
                      ? "border-ring bg-accent"
                      : "border-border",
                  )}
                >
                  <Text className="text-[12px]">{`${one.id} ${each}`}</Text>
                </Pressable>
              )),
            )}
          </View>
          <Segmented
            options={[
              ["mail", "Mail"],
              ["calendar", "Calendar"],
              ["pieces", "Pieces"],
            ]}
            value={section}
            choose={setSection}
          />
          {section === "mail" ? (
            <MailScreen />
          ) : section === "calendar" ? (
            <CalendarScreen />
          ) : (
            <PiecesScreen />
          )}
        </ViewScroll>
      </Screen>
    </HereContext.Provider>
  );
}
