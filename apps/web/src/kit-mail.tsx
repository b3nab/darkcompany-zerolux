import { useState } from "react";
import type { ReactNode } from "react";
import { uiModule } from "@zerolux/ui/host";
import type { BadgeProps, MenuEntry, Suggestion } from "@zerolux/ui";
import { uiComponents } from "./native-ui";

/**
 * The Mail screen on made-up data, drawn only with `@zerolux/ui` as an extension draws it:
 * the prototype of the Mail extension's view. Nothing in it reaches a kernel.
 */
const ui = uiModule(uiComponents);
const {
  Avatar,
  Badge,
  Button,
  Card,
  Empty,
  Heading,
  Html,
  Icon,
  IconButton,
  Input,
  Item,
  Kbd,
  List,
  ListItem,
  Menu,
  Page,
  Section,
  Split,
  Stack,
  Tabs,
  Text,
  TokenInput,
  useCompact,
  useShortcuts,
  useToast,
} = ui;

/** The agents of the made-up workspace, as `UiActors` gives them. */
export const MAYA = "kit-agent-maya";
export const ATLAS = "kit-agent-atlas";

type Chip = Pick<BadgeProps, "tone" | "dot" | "icon" | "color"> & {
  text: string;
};
interface Person {
  name: string;
  email: string;
}
interface Earlier {
  from: Person;
  time: string;
  text: string;
}
interface Mail {
  id: string;
  from: Person;
  to: Person[];
  cc?: Person[];
  subject: string;
  preview: string;
  time: string;
  when: string;
  group: "Today" | "Yesterday" | "This week";
  unread?: boolean;
  chips: Chip[];
  html: string;
  earlier?: Earlier[];
  files?: { name: string; kind: string; size: string; icon: string }[];
  /** A reply an agent wrote, waiting for a person to send it. */
  draft?: { summary: string; text: string };
}

const ines = { name: "Ines Moreau", email: "ines@northwind.example" };
const dana = { name: "Dana Ortiz", email: "dana@kestrel.example" };
const leo = { name: "Leo Park", email: "leo@kestrel.example" };
const priya = { name: "Priya Shah", email: "priya@ledgerwise.example" };
const payable = { name: "Accounts Payable", email: "ap@halcyonbank.example" };
const marco = { name: "Marco Ruiz", email: "marco@tessellate.example" };
const ledger = {
  name: "The Weekly Ledger",
  email: "news@weeklyledger.example",
};
const sam = { name: "Sam Okafor", email: "sam@northwind.example" };
const forge = { name: "Forge CI", email: "builds@forge.example" };
const people = [dana, leo, priya, payable, marco, sam, ines];

const danaHtml = `<div dir="ltr">Hi Ines,<br><br>Thursday at 15:30 works for us. I'm bringing Leo, who signs off on anything we roll out to the clinics.<br><br>Two questions before the call:<ol><li>Can the pilot start with 3 clinics instead of 5? We'd like a smaller first wave.</li><li>Does the 40-seat price hold if the other 2 clinics join in March?</li></ol>I've attached our updated scope and the seat list. Our notes are also in the <a href="https://docs.kestrel.example/pilot">shared folder</a>.<br><br>Thanks,<br>Dana<br><br><span style="color:#8a8f98;font-size:12px">Dana Ortiz - Operations, Kestrel Health<br>dana@kestrel.example - +1 555 0142</span></div><div class="gmail_quote"><div class="gmail_attr">On Tue, Dec 2, 2026 at 4:12 PM Ines Moreau &lt;ines@northwind.example&gt; wrote:</div><blockquote class="gmail_quote">Hi Dana,<br>here is the pilot scope we discussed. Five clinics, 40 seats, eight weeks. Let me know what you think.<br>Ines</blockquote></div>`;

const ledgerHtml = `<table role="presentation" width="100%" bgcolor="#f3f1ec" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;font-family:Georgia,serif;color:#1d2330"><tr><td style="padding:28px 36px 8px"><p style="margin:0;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2px;color:#9a5b00">THE WEEKLY LEDGER - ISSUE 48</p><h1 style="margin:10px 0 0;font-size:28px;line-height:1.2">Five charts on runway in 2027</h1></td></tr><tr><td style="padding:16px 36px"><img src="https://cdn.weeklyledger.example/issue-48/hero.png" width="528" height="240" alt="Runway by stage, 2024 to 2027" style="display:block;width:100%;height:auto;background:#e8e4da;border-radius:6px"></td></tr><tr><td style="padding:0 36px 8px;font-size:16px;line-height:1.6">Seed companies now plan for 26 months of runway, up from 19 two years ago. The median Series A burns less, hires later, and spends more of its budget on tools than on seats.</td></tr><tr><td style="padding:8px 36px 32px"><a href="https://weeklyledger.example/48" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#1d2330;color:#ffffff;font:600 14px Arial,sans-serif;text-decoration:none">Read the issue</a><img src="https://t.weeklyledger.example/open.gif" width="1" height="1" alt=""></td></tr></table></td></tr></table>`;

const plain = (text: string) =>
  `<div dir="ltr">${text.replace(/\n/g, "<br>")}</div>`;

const MAIL: Mail[] = [
  {
    id: "m1",
    from: dana,
    to: [ines],
    cc: [leo],
    subject: "Re: Clinic pilot, next steps",
    preview:
      "Thursday at 15:30 works for us. I'm bringing Leo, who signs off on anything we roll out to the clinics.",
    time: "9:41",
    when: "Today, 9:41",
    group: "Today",
    unread: true,
    chips: [
      { text: "Drafted by Maya", tone: "agent", dot: true },
      { text: "Reply before Thursday", tone: "attention", dot: true },
    ],
    html: danaHtml,
    earlier: [
      {
        from: ines,
        time: "Dec 1",
        text: "Hi Dana, great to meet you today. I'll send a scope for the pilot by tomorrow.",
      },
      {
        from: dana,
        time: "Dec 2",
        text: "Thanks Ines, looking forward to it. Leo will join the next call.",
      },
    ],
    files: [
      {
        name: "Pilot scope v2.pdf",
        kind: "PDF",
        size: "184 KB",
        icon: "file-text",
      },
      {
        name: "Seats.xlsx",
        kind: "Spreadsheet",
        size: "22 KB",
        icon: "file-spreadsheet",
      },
    ],
    draft: {
      summary:
        "Dana confirms Thursday 15:30 with Leo, their sign-off. She asks to start with 3 clinics and whether the 40-seat price holds if 2 more join in March. The draft says yes to both, as the pricing sheet allows.",
      text: "Hi Dana,\n\nGreat, see you and Leo on Thursday at 15:30.\n\nYes to both: we can start with 3 clinics, and the 40-seat price holds for the other 2 if they join by the end of March. I'll bring the updated plan to the call.\n\nInes",
    },
  },
  {
    id: "m2",
    from: priya,
    to: [ines],
    subject: "September transactions to categorize",
    preview:
      "Hi Ines, attached are the 23 September transactions we couldn't match to a category. Could you have a look before Friday?",
    time: "10:05",
    when: "Today, 10:05",
    group: "Today",
    unread: true,
    chips: [{ text: "2 files", icon: "paperclip" }],
    html: plain(
      "Hi Ines,\n\nattached are the 23 September transactions we couldn't match to a category. Could you have a look before Friday? Most are software subscriptions.\n\nBest,\nPriya",
    ),
    files: [
      {
        name: "September.csv",
        kind: "CSV",
        size: "8 KB",
        icon: "file-spreadsheet",
      },
      {
        name: "Receipts.zip",
        kind: "Archive",
        size: "2.1 MB",
        icon: "file-archive",
      },
    ],
  },
  {
    id: "m3",
    from: payable,
    to: [ines],
    subject: "Invoice INV-0148",
    preview:
      "Before we can release payment on INV-0148 we need a signed W-9 on file for Northwind Labs.",
    time: "9:12",
    when: "Today, 9:12",
    group: "Today",
    chips: [{ text: "Due Dec 12", tone: "warning", dot: true }],
    html: plain(
      "Hello,\n\nbefore we can release payment on INV-0148 we need a signed W-9 on file for Northwind Labs. You can reply to this message with the form attached.\n\nAccounts Payable\nHalcyon Bank",
    ),
  },
  {
    id: "m4",
    from: marco,
    to: [ines],
    subject: "Seats for January",
    preview:
      "We're going down to 20 seats in January and would like to talk about an annual plan.",
    time: "8:30",
    when: "Today, 8:30",
    group: "Today",
    unread: true,
    chips: [{ text: "Maya is drafting", tone: "agent", dot: true }],
    html: plain(
      "Hi Ines,\n\nwe're going down to 20 seats in January and would like to talk about an annual plan. Is there a discount for paying the year upfront?\n\nMarco",
    ),
  },
  {
    id: "m5",
    from: leo,
    to: [ines],
    cc: [dana],
    subject: "Notes from Tuesday's call",
    preview:
      "Sharing my notes from Tuesday. The main open point is data retention for the clinics' records.",
    time: "Yesterday",
    when: "Yesterday, 17:20",
    group: "Yesterday",
    chips: [{ text: "Answered by Maya", tone: "success", dot: true }],
    html: plain(
      "Hi Ines,\n\nsharing my notes from Tuesday. The main open point is data retention for the clinics' records: we need 7 years.\n\nLeo",
    ),
  },
  {
    id: "m6",
    from: ledger,
    to: [ines],
    subject: "Five charts on runway in 2027",
    preview:
      "Seed companies now plan for 26 months of runway, up from 19 two years ago.",
    time: "Yesterday",
    when: "Yesterday, 7:00",
    group: "Yesterday",
    chips: [{ text: "Newsletter", tone: "accent" }],
    html: ledgerHtml,
  },
  {
    id: "m7",
    from: sam,
    to: [ines],
    subject: "Offsite: pick a date",
    preview:
      "Three dates left for the December offsite. Vote by Friday and I'll book the venue.",
    time: "Mon",
    when: "Monday, 11:02",
    group: "This week",
    chips: [{ text: "Dec 18", icon: "calendar", color: 2, dot: true }],
    html: plain(
      "Hi all,\n\nthree dates left for the December offsite: the 16th, 17th or 18th. Vote by Friday and I'll book the venue.\n\nSam",
    ),
  },
  {
    id: "m8",
    from: forge,
    to: [ines],
    subject: "Nightly build passed",
    preview: "main at 4f2c9e1: 1,284 tests passed in 6 min 12 s.",
    time: "Mon",
    when: "Monday, 3:00",
    group: "This week",
    chips: [],
    html: plain("main at 4f2c9e1: 1,284 tests passed in 6 min 12 s."),
  },
];

const address = (person: Person) => `${person.name} <${person.email}>`;
const domain = (person: Person) => person.email.split("@")[1]!;
const names = (all: Person[]) =>
  all.length > 1
    ? `${all
        .slice(0, -1)
        .map((one) => one.name)
        .join(", ")} and ${all.at(-1)!.name}`
    : (all[0]?.name ?? "");

/** People the reply can go to: the made-up address book. */
const suggest = (query: string): Suggestion[] => {
  const asked = query.toLowerCase();
  return people
    .filter(
      (one) =>
        one.name.toLowerCase().includes(asked) || one.email.includes(asked),
    )
    .map((one) => ({
      value: address(one),
      label: one.name,
      detail: one.email,
    }));
};

const GROUPS = ["Today", "Yesterday", "This week"] as const;

/** The folders and accounts at the side, and the agents that work on this mail. */
function Folders({
  folder,
  choose,
}: {
  folder: string;
  choose: (folder: string) => void;
}) {
  const row = (id: string, title: string, icon: string, count?: number) => (
    <ListItem
      key={id}
      title={title}
      leading={<Icon name={icon} />}
      accessory={
        count ? (
          <Text size="sm" tone="muted" mono>
            {String(count)}
          </Text>
        ) : undefined
      }
      selected={folder === id}
      onPress={() => choose(id)}
    />
  );
  return (
    <>
      <Section title="Northwind">
        {row("inbox", "Inbox", "inbox", 8)}
        {row("drafts", "Drafts", "file-pen-line", 2)}
        {row("sent", "Sent", "send")}
        {row("archive", "Archive", "archive")}
        {row("spam", "Spam", "shield-alert")}
      </Section>
      <Section title="Personal">
        {row("personal", "Inbox", "inbox", 3)}
        {row("personal-sent", "Sent", "send")}
      </Section>
      <Section
        title="Agents"
        actions={
          <IconButton icon="plus" label="Let an agent in" onPress={() => {}} />
        }
      >
        <ListItem
          title="Maya"
          subtitle="Drafts replies"
          leading={<Avatar actorId={MAYA} size="sm" />}
          onPress={() => {}}
        />
        <ListItem
          title="Atlas"
          subtitle="Told of new mail"
          leading={<Avatar actorId={ATLAS} size="sm" />}
          onPress={() => {}}
        />
      </Section>
    </>
  );
}

const chip = ({ text, ...look }: Chip) => (
  <Badge key={text} {...look}>
    {text}
  </Badge>
);

/** One message of the thread, its header over its body. */
function Message({
  mail,
  allowRemote,
  onAllowRemote,
}: {
  mail: Mail;
  allowRemote: boolean;
  onAllowRemote: () => void;
}) {
  const toast = useToast();
  return (
    <Stack gap={14}>
      <Stack direction="row" gap={10} align="start">
        <Avatar name={mail.from.name} email={mail.from.email} />
        <Stack gap={1}>
          <Stack direction="row" gap={8} align="center">
            <Heading level={3}>{mail.from.name}</Heading>
            <Text size="sm" tone="muted" mono>
              {mail.from.email}
            </Text>
          </Stack>
          <Text size="sm" tone="muted">
            {`to ${mail.to.map((one) => (one === ines ? "you" : one.name)).join(", ")}${
              mail.cc?.length ? `, cc ${names(mail.cc)}` : ""
            } · ${mail.when}`}
          </Text>
        </Stack>
      </Stack>
      <Html
        html={mail.html}
        allowRemote={allowRemote}
        onAllowRemote={onAllowRemote}
        onLink={(url) =>
          toast({ title: "Opens in the browser", description: url })
        }
      />
      {mail.files?.length ? (
        <List>
          {mail.files.map((file) => (
            <ListItem
              key={file.name}
              title={file.name}
              subtitle={`${file.kind} · ${file.size}`}
              leading={<Icon name={file.icon} tone="muted" />}
              accessory={
                <IconButton
                  icon="download"
                  label={`Download ${file.name}`}
                  onPress={() =>
                    toast({ title: `${file.name} saved`, tone: "success" })
                  }
                />
              }
            />
          ))}
        </List>
      ) : null}
    </Stack>
  );
}

/** The reply under the thread: an agent's draft when there is one, ready to send. */
function Reply({
  mail,
  focus,
  values,
  change,
  send,
}: {
  mail: Mail;
  focus: number;
  values: { to: string[]; cc: string[]; text: string };
  change: (values: { to: string[]; cc: string[]; text: string }) => void;
  send: () => void;
}) {
  const toast = useToast();
  return (
    <Card>
      <Stack direction="row" gap={8} align="center">
        <Icon name="reply" tone="muted" size={14} />
        <Text size="sm" tone="muted">
          Your reply
        </Text>
        {mail.draft && (
          <Badge tone="agent" dot>
            Drafted by Maya
          </Badge>
        )}
      </Stack>
      <TokenInput
        label="To"
        addresses
        values={values.to}
        onChange={(to) => change({ ...values, to })}
        suggest={suggest}
      />
      <TokenInput
        label="Cc"
        addresses
        values={values.cc}
        onChange={(cc) => change({ ...values, cc })}
        suggest={suggest}
      />
      <Input
        key={focus}
        multiline
        autoFocus={focus > 0}
        value={values.text}
        placeholder="Write a reply"
        onChange={(text) => change({ ...values, text })}
      />
      <Stack direction="row" gap={6} align="center">
        <Button
          title="Send"
          variant="primary"
          shortcut="mod+enter"
          disabled={!values.to.length || !values.text.trim()}
          onPress={send}
        />
        {mail.draft && (
          <Button
            title="Try again"
            variant="ghost"
            onPress={() => toast({ title: "Maya is writing another draft" })}
          />
        )}
        <Button
          title="Discard"
          variant="ghost"
          onPress={() => change({ ...values, text: "" })}
        />
      </Stack>
    </Card>
  );
}

/** What is open: the thread, folded where it is old, and the reply under it. */
function Reading({
  mail,
  focus,
  reply,
  setReply,
  send,
}: {
  mail: Mail;
  focus: number;
  reply: { to: string[]; cc: string[]; text: string };
  setReply: (values: { to: string[]; cc: string[]; text: string }) => void;
  send: () => void;
}) {
  const [unfolded, setUnfolded] = useState(false);
  const [remote, setRemote] = useState(false);
  const everyone = [mail.from, ...(mail.cc ?? [])];
  return (
    <>
      <Stack gap={8}>
        <Heading level={1}>{mail.subject}</Heading>
        <Stack direction="row" gap={6} align="center">
          {everyone.map((one) => (
            <Avatar
              key={one.email}
              name={one.name}
              email={one.email}
              size="sm"
            />
          ))}
          <Text size="sm" tone="muted">
            {names(everyone)}
          </Text>
          {mail.chips.map(chip)}
        </Stack>
      </Stack>
      {mail.draft && (
        <Card>
          <Stack direction="row" gap={8} align="center">
            <Avatar actorId={MAYA} size="sm" />
            <Text size="sm" tone="agent">
              Maya
            </Text>
            <Text size="sm" tone="muted">
              read 3 messages and drafted your reply
            </Text>
          </Stack>
          <Text>{mail.draft.summary}</Text>
          <Stack direction="row" gap={6} align="center">
            <Badge icon="file-text">Pilot scope v2.pdf</Badge>
            <Badge icon="table">Pricing 2027</Badge>
            <Badge icon="calendar">Thu 15:30</Badge>
          </Stack>
        </Card>
      )}
      {mail.earlier?.length ? (
        <List plain>
          <Item
            title={`Earlier messages from you and ${mail.from.name.split(" ")[0]}`}
            meta={`${mail.earlier[0]!.time} - ${mail.earlier.at(-1)!.time}`}
            leading={<Badge tone="accent">{String(mail.earlier.length)}</Badge>}
            onPress={() => setUnfolded(!unfolded)}
          />
          {unfolded &&
            mail.earlier.map((one) => (
              <Item
                key={one.time}
                title={one.from.name}
                meta={one.time}
                description={one.text}
                leading={
                  <Avatar
                    name={one.from.name}
                    email={one.from.email}
                    size="sm"
                  />
                }
              />
            ))}
        </List>
      ) : null}
      <Message
        mail={mail}
        allowRemote={remote}
        onAllowRemote={() => setRemote(true)}
      />
      <Reply
        mail={mail}
        focus={focus}
        values={reply}
        change={setReply}
        send={send}
      />
      <Stack direction="row" gap={6} align="center">
        <Kbd keys="r" />
        <Text size="sm" tone="muted">
          reply
        </Text>
        <Kbd keys="e" />
        <Text size="sm" tone="muted">
          done
        </Text>
        <Kbd keys="u" />
        <Text size="sm" tone="muted">
          unread
        </Text>
        <Kbd keys="escape" />
        <Text size="sm" tone="muted">
          close
        </Text>
      </Stack>
    </>
  );
}

const replyTo = (mail: Mail) => ({
  to: [address(mail.from)],
  cc: (mail.cc ?? []).map(address),
  text: mail.draft?.text ?? "",
});

export default function KitMail({
  open: first = "m1",
  tab: view = "unread",
}: {
  open?: string | null;
  tab?: string;
}) {
  const toast = useToast();
  const compact = useCompact();
  const [folder, setFolder] = useState("inbox");
  const [folders, setFolders] = useState(false);
  const [tab, setTab] = useState(view);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(first);
  const [done, setDone] = useState<string[]>([]);
  const [read, setRead] = useState<string[]>(first ? [first] : []);
  const [replied, setReplied] = useState<string[]>([]);
  const [focus, setFocus] = useState(0);
  const [replies, setReplies] = useState<
    Record<string, ReturnType<typeof replyTo>>
  >({});

  const inbox = MAIL.filter((mail) => !done.includes(mail.id));
  const unread = inbox.filter((mail) => mail.unread && !read.includes(mail.id));
  const shown = (tab === "unread" ? unread : inbox).filter((mail) =>
    `${mail.from.name} ${mail.subject} ${mail.preview}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const mail = MAIL.find((one) => one.id === open);
  const at = shown.findIndex((one) => one.id === open);
  const reply = mail ? (replies[mail.id] ?? replyTo(mail)) : undefined;

  const show = (id: string | null) => {
    setOpen(id);
    if (id) setRead((all) => [...new Set([...all, id])]);
  };
  const step = (by: number) => {
    const next = shown[Math.min(shown.length - 1, Math.max(0, at + by))];
    if (next) show(next.id);
  };
  const markDone = (id: string) => {
    const next = shown[at + 1] ?? shown[at - 1];
    setDone((all) => [...all, id]);
    show(next && next.id !== id ? next.id : null);
    toast({
      title: "Marked done",
      action: {
        title: "Undo",
        onPress: () => setDone((all) => all.filter((one) => one !== id)),
      },
    });
  };
  const send = () => {
    if (!mail || !reply?.to.length || !reply.text.trim()) return;
    const id = mail.id;
    setReplied((all) => [...all, id]);
    if (tab === "unread") step(1);
    toast({
      title: `Sent to ${names([mail.from, ...(mail.cc ?? [])])}`,
      description: mail.subject,
      tone: "success",
      action: {
        title: "Undo",
        onPress: () => {
          setReplied((all) => all.filter((one) => one !== id));
          show(id);
        },
      },
    });
  };

  useShortcuts({
    j: () => (open ? step(1) : shown[0] && show(shown[0].id)),
    k: () => step(-1),
    e: () => mail && markDone(mail.id),
    r: () => mail && setFocus((n) => n + 1),
    u: () => mail && setRead((all) => all.filter((one) => one !== mail.id)),
    "mod+enter": send,
    escape: () => show(null),
  });

  const menu: MenuEntry[] = mail
    ? [
        {
          title: "Mark unread",
          icon: "mail",
          shortcut: "U",
          onPress: () => setRead((all) => all.filter((one) => one !== mail.id)),
        },
        { title: "Forward", icon: "forward", onPress: () => {} },
        {
          title: "Move to",
          icon: "folder-input",
          items: [
            { title: "Archive", onPress: () => {} },
            { title: "Spam", onPress: () => {} },
          ],
        },
        { divider: true },
        {
          title: "Delete",
          icon: "trash-2",
          tone: "danger",
          onPress: () => markDone(mail.id),
        },
      ]
    : [];

  const rows = (group: string, all: Mail[]): ReactNode => {
    const here = all.filter((one) => one.group === group);
    if (!here.length) return null;
    return (
      <List key={group} title={group} plain>
        {here.map((one) => (
          <Item
            key={one.id}
            leading={<Avatar name={one.from.name} email={one.from.email} />}
            title={one.from.name}
            subtitle={domain(one.from)}
            meta={one.time}
            headline={one.subject}
            description={one.preview}
            footer={
              one.chips.length || replied.includes(one.id) ? (
                <>
                  {replied.includes(one.id) ? (
                    <Badge tone="success" dot>
                      Replied
                    </Badge>
                  ) : (
                    one.chips.map(chip)
                  )}
                </>
              ) : undefined
            }
            unread={one.unread && !read.includes(one.id)}
            selected={one.id === open}
            onPress={() => show(one.id)}
            menu={[
              {
                title: "Mark done",
                icon: "check",
                shortcut: "E",
                onPress: () => markDone(one.id),
              },
              {
                title: "Mark unread",
                icon: "mail",
                onPress: () =>
                  setRead((all) => all.filter((id) => id !== one.id)),
              },
            ]}
            drag={one.id}
          />
        ))}
      </List>
    );
  };

  const page = (
    <Page
      title="Inbox"
      subtitle={compact ? undefined : ines.email}
      search={{ placeholder: "Search mail", value: query, onChange: setQuery }}
      actions={
        <>
          <Tabs
            items={[
              { value: "unread", label: "Unread", count: unread.length },
              { value: "all", label: "All", count: inbox.length },
            ]}
            value={tab}
            onChange={setTab}
          />
          <IconButton
            icon="square-pen"
            label="Write"
            onPress={() => toast({ title: "New message" })}
          />
        </>
      }
      inspector={
        mail && reply
          ? {
              title: `${tab === "unread" ? "Unread" : "Inbox"} · ${at + 1} of ${shown.length}`,
              wide: true,
              actions: (
                <>
                  <IconButton
                    icon="chevron-up"
                    label="Previous"
                    onPress={() => step(-1)}
                    disabled={at <= 0}
                  />
                  <IconButton
                    icon="chevron-down"
                    label="Next"
                    onPress={() => step(1)}
                    disabled={at >= shown.length - 1}
                  />
                  <IconButton
                    icon="check"
                    label="Mark done"
                    onPress={() => markDone(mail.id)}
                  />
                  <IconButton
                    icon="alarm-clock"
                    label="Remind me"
                    onPress={() =>
                      toast({
                        title: "Reminds you tomorrow at 9:00",
                        action: { title: "Undo", onPress: () => {} },
                      })
                    }
                  />
                  <Menu label="More" items={menu} />
                </>
              ),
              content: (
                <Reading
                  key={mail.id}
                  mail={mail}
                  focus={focus}
                  reply={reply}
                  setReply={(values) =>
                    setReplies((all) => ({ ...all, [mail.id]: values }))
                  }
                  send={send}
                />
              ),
              onClose: () => show(null),
            }
          : undefined
      }
    >
      {shown.length ? (
        GROUPS.map((group) => rows(group, shown))
      ) : (
        <Empty>{query ? "No messages match" : "Nothing unread"}</Empty>
      )}
      <Stack direction="row" gap={6} align="center">
        <Kbd keys="j" />
        <Kbd keys="k" />
        <Text size="sm" tone="muted">
          move
        </Text>
        <Kbd keys="e" />
        <Text size="sm" tone="muted">
          done
        </Text>
        <Kbd keys="/" />
        <Text size="sm" tone="muted">
          search
        </Text>
      </Stack>
    </Page>
  );

  return (
    <Split
      label="Mail"
      actions={
        <IconButton
          icon="square-pen"
          label="Write"
          onPress={() => toast({ title: "New message" })}
        />
      }
      list={
        <Folders
          folder={folder}
          choose={(id) => {
            setFolder(id);
            setFolders(false);
          }}
        />
      }
      detail={page}
      open={!folders}
      onBack={() => setFolders(true)}
    />
  );
}
