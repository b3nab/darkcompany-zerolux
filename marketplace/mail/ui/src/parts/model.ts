/**
 * Mail's accounts, messages, calendars and events, as its actions give them. Every action is
 * the same for people, agents and the API; the views call them by name.
 *
 * Accounts
 * - `kinds` {} → {kinds: Kind[]}
 * - `discover` {address, provider?} → Discovery: where an address's servers are
 * - `accounts` {} → {accounts: Account[]}: those the caller may use
 * - `add_account` {name, kind, config, ...Sharing} → {account, sign_in: {url} | null}
 * - `change_account` {id, name?, config?, ...Partial<Sharing>} → {account, sign_in}
 * - `sign_in` {id} → {sign_in: {url}}
 * - `check_account` {id} → {mail: string | null, calendar: string | null}: what went wrong
 * - `remove_account` {id} → {removed}
 *
 * Mail
 * - `folders` {account} → {folders: Folder[]}
 * - `messages` {account, folder?, query?, unread?, cursor?, limit?}
 *   → {messages: Summary[], next: string | null, total: number | null}; the inbox by default
 * - `threads` {account, folder?, query?, unread?, cursor?, limit?} → {threads: Conversation[],
 *   next, total}: a page of a folder's conversations, as `messages` pages it, the account's sent
 *   answers joined to them
 * - `thread` {account, id} → {thread: Conversation}: the whole conversation a message is in
 * - `message` {account, id, images?} → {message: Message}; with `images`, its remote images
 *   are carried in its HTML as `data:`
 * - `needs_you` {} → {messages: Summary[]}: what waits for a person, in the caller's accounts:
 *   messages a note marks so, and drafts agents wrote
 * - `annotate` {account, id, summary?, chips?, needs_you?, clear?} → {}: a note on a message,
 *   kept in ZeroLux (agents write them: a summary, chips such as "Reply before Thursday")
 * - `mark` {account, ids, read?, flagged?} → {}
 * - `move` {account, ids, folder, from?} → {moved: {id: new id}, folder}: `folder` is a folder's
 *   id or a role; moving the new ids back to where they were undoes it
 * - `delete` {account, ids} → {moved, folder}: to the trash (what moved, as `move` says), or for
 *   good from it
 * - `send` Compose & {delay?, queue?} → {sent: true}, or {cancelled: true}: with `delay`
 *   (seconds, up to 30) it waits that long before it goes, and `cancel_send` {queued: queue}
 *   → {} stops it meanwhile; the view names `queue` and does not wait for `send` to say Undo
 * - `save_draft` Compose → {draft: string}: a draft's message id
 * - `upload` (a file, with `name`) → {upload: Upload}: for Compose's `uploads`
 * - `attachment` {account, id, index} → the file
 * - `save_attachment` {account, id, index, location?, path?} → Storage's entry
 * - `unread` {} → {count}: unread in the inboxes the caller may use
 * - `contacts` {query?, limit?} → {contacts: Address[]}: people the accounts write with
 *
 * Calendar
 * - `calendars` {account?} → {calendars: Calendar[], errors: Failure[]}
 * - `events` {from, to, account?, calendar?, query?} → {events: CalendarEvent[], errors: Failure[]}
 * - `create_event` EventInput & {account, calendar?} → {event}
 * - `update_event` Partial<EventInput> & {account, calendar, id} → {event}
 * - `delete_event` {account, calendar, id} → {}
 * - `respond` {account, calendar, id, answer: "accepted" | "tentative" | "declined"} → {event}
 * - `annotate_event` {account, calendar, id, summary?, chips?, clear?} → {}: a note on an event
 *
 * Events published: `changed` (accounts, folders or messages changed) and `received` (new mail).
 */

import type {
  CalendarEvent as GridEvent,
  PaletteColor,
  Suggestion,
} from "@zerolux/ui";

/** A field an account of a kind asks for. */
export interface Field {
  key: string;
  label: string;
  type: "text" | "secret" | "choice" | "boolean";
  required?: boolean;
  description?: string;
  placeholder?: string;
  options?: { value: string; label: string }[];
}

/** What accounts can be: a mail server with IMAP, SMTP and CalDAV, or Google. */
export interface Kind {
  kind: "imap" | "google";
  title: string;
  description: string;
  fields: Field[];
  /** The person signs in at the service's page once the account is added. */
  sign_in: boolean;
  /**
   * Google's: the address the person's Google OAuth client must allow, as their device reached
   * the kernel; null where Google would not take it (not HTTPS, nor this computer).
   */
  redirect_uri?: string | null;
}

/** Where an address's servers are, as `discover` finds them. */
export interface Discovery {
  /** `google` when the address is Google's and signing in with Google is best. */
  kind: "imap" | "google";
  /** A known provider (`icloud`, `fastmail`, `gmail`, `yahoo`); null for any other server. */
  provider: string | null;
  /** The servers found, as the mail server kind's fields. */
  config: Record<string, string>;
  /** Whether servers were found; when not, the person gives them. */
  found: boolean;
  /** Whether its calendars can be used this way. */
  calendar: boolean;
  /** What the person should know to sign in, as to use an app password. */
  hint: string | null;
  /** Where the provider makes app passwords. */
  password_url: string | null;
}

/** What agents may do with an account. */
export interface AgentRights {
  /** Read only, write drafts for a person to send, or send. */
  mail: "read" | "draft" | "send";
  /** Read only, or add, change and delete events. */
  calendar: "read" | "write";
}

/** Who uses an account and how, as given to `add_account` and `change_account`. */
export interface Sharing {
  /** Used for mail. */
  mail: boolean;
  /** Used for calendars. */
  calendar: boolean;
  /** Everyone in the workspace may use it; else its owner and `members`. */
  everyone: boolean;
  /** People and agents, by actor id, who may use it besides its owner. */
  members: string[];
  agents: AgentRights;
  /** An agent told of each new message in the inbox, by actor id. */
  notify: string | null;
}

export interface Account extends Sharing {
  id: string;
  name: string;
  kind: Kind["kind"];
  /** Its email address. */
  address: string;
  /** Its fields without secrets, as the settings show them. */
  config: Record<string, unknown>;
  /** The person who added it, by actor id: who changes and removes it. */
  owner: string;
  /** Whether the caller is its owner. */
  mine: boolean;
  signed_in: boolean;
  /** What went wrong last, until it works again. */
  error: string | null;
  created_at: number;
}

export type Role =
  | "inbox"
  | "drafts"
  | "sent"
  | "archive"
  | "junk"
  | "trash"
  | "flagged"
  | "important"
  | "all";

export interface Folder {
  /** How the server knows it: an IMAP mailbox's name, a Gmail label's id. */
  id: string;
  /** As people read it, with the folders above it: `Work / Clients`. */
  name: string;
  role: Role | null;
  unread: number | null;
  total: number | null;
}

export interface Address {
  name: string;
  email: string;
}

/** A chip a note puts on a message or an event. */
export interface Chip {
  text: string;
  tone?:
    | "agent"
    | "human"
    | "attention"
    | "warning"
    | "success"
    | "accent"
    | "muted";
}

/** What an agent (or a person) noted on a message or an event, kept in ZeroLux. */
export interface Note {
  summary: string | null;
  chips: Chip[];
  /** It waits for a person. */
  needs_you: boolean;
  /** Who wrote it, by actor id. */
  by: string | null;
  at: number;
}

/** A message as a list shows it. */
export interface Summary {
  /** Opaque: give it back as it is. */
  id: string;
  account: string;
  folder: string;
  from: Address | null;
  to: Address[];
  subject: string;
  /** When it arrived, in milliseconds. */
  date: number;
  /** The start of its text, where the service gives it; else empty. */
  preview: string;
  unread: boolean;
  flagged: boolean;
  draft: boolean;
  has_attachments: boolean;
  size: number;
  /** Its Message-ID, where it has one. */
  message_id?: string | null;
  /** The workspace's agent that wrote it as a draft, or sent it. */
  agent?: { id: string; did: "drafted" | "sent" } | null;
  /** What was noted on it. */
  note?: Note | null;
  /** Where its conversation began, as far as it says (Gmail: its thread). */
  thread?: string | null;
  in_reply_to?: string | null;
  references?: string[];
  cc?: Address[];
}

export interface Attachment {
  /** Its place among the message's attachments, for `attachment`. */
  index: number;
  name: string;
  content_type: string;
  size: number;
}

/** A message, whole. */
export interface Message extends Summary {
  cc: Address[];
  bcc: Address[];
  reply_to: Address[];
  /** Its text: the plain part, or the HTML part as text. */
  text: string;
  /** Its own HTML, inline images carried in it as `data:`; none for a plain message. */
  html?: string | null;
  attachments: Attachment[];
  message_id: string | null;
}

/** A file uploaded to go with a message. */
export interface Upload {
  id: string;
  name: string;
  size: number;
  content_type: string;
}

/** A message to send or keep as a draft. */
export interface Compose {
  account: string;
  /** Addresses as `Name <a@b.c>` or `a@b.c`; a string may hold several, with commas. */
  to: string[] | string;
  cc?: string[] | string;
  bcc?: string[] | string;
  subject?: string;
  text: string;
  /** The message answered, by id: its sender, subject and thread go with the answer. */
  reply_to?: string;
  /** With `reply_to`: its other recipients too. */
  reply_all?: boolean;
  /** The message forwarded, by id: its attachments go with it. */
  forward?: string;
  /** Files uploaded with `upload`, by id. */
  uploads?: string[];
  /** Files in Storage. */
  files?: { location: string; path: string }[];
  /** The draft this replaces, by message id: sent or kept, it goes. */
  draft?: string;
}

export interface Calendar {
  /** How the server knows it: a CalDAV collection, a Google calendar's id. */
  id: string;
  account: string;
  name: string;
  /** `#rrggbb`, where the server gives one. */
  color: string | null;
  writable: boolean;
  primary: boolean;
}

export interface Attendee {
  email: string;
  name: string;
  /** `accepted`, `declined`, `tentative` or `needs-action`. */
  status: string;
}

export interface CalendarEvent {
  /** Opaque: give it back as it is. */
  id: string;
  account: string;
  calendar: string;
  title: string;
  /**
   * A timed event's start and end as instants, `2026-11-03T09:00:00Z`; an all-day event's as
   * days, `2026-11-03`, its end the day after its last.
   */
  start: string;
  end: string;
  all_day: boolean;
  location: string;
  description: string;
  attendees: Attendee[];
  organizer: Address | null;
  /** One of a series: a change or a deletion applies to all of it. */
  recurring: boolean;
  /** Where the service shows it, if it does. */
  url: string | null;
  /** Where it is joined online: a meeting's link. */
  link?: string | null;
  /** The account's own answer to the invitation, where it is invited. */
  answer?: string | null;
  /** Whether the account organises it (or nobody does). */
  mine?: boolean;
  /** What was noted on it. */
  note?: Note | null;
}

/** An event to add, or what changes in one. */
export interface EventInput {
  title: string;
  /** Instants with their offset (`2026-11-03T10:00:00+01:00`), or days when all-day. */
  start: string;
  end?: string;
  all_day?: boolean;
  location?: string;
  description?: string;
  /** Email addresses invited. */
  attendees?: string[];
  /** For a start or end without an offset: an IANA zone, the kernel's by default. */
  time_zone?: string;
}

/** An account that could not be read. */
export interface Failure {
  account: string;
  error: string;
}

/** An action run from a tap: what went wrong shows in its `error`, nothing more is thrown. */
export const tap = (work: Promise<unknown>) => void work.catch(() => undefined);

/** An account's state, in a few words; none when it works. */
export function accountState(account: Account) {
  if (!account.signed_in) return "Not signed in";
  return account.error ?? "";
}

/** Who uses an account and how, as its settings change it. */
export const sharingOf = (account?: Account): Sharing =>
  account
    ? {
        mail: account.mail,
        calendar: account.calendar,
        everyone: account.everyone,
        members: account.members,
        agents: account.agents,
        notify: account.notify,
      }
    : {
        mail: true,
        calendar: true,
        everyone: false,
        members: [],
        agents: { mail: "draft", calendar: "read" },
        notify: null,
      };

/** Where an account starts from: Google, a provider whose servers are known, or a server. */
export interface Provider {
  id: "google" | "icloud" | "fastmail" | "server";
  title: string;
  subtitle: string;
  icon: string;
  /** The preset `discover` is asked for, whatever the address's domain. */
  preset: string | null;
}

export const providers: Provider[] = [
  {
    id: "google",
    title: "Google",
    subtitle: "Gmail and Google Calendar",
    icon: "mail",
    preset: null,
  },
  {
    id: "icloud",
    title: "iCloud",
    subtitle: "iCloud Mail and Calendar",
    icon: "cloud",
    preset: "icloud",
  },
  {
    id: "fastmail",
    title: "Fastmail",
    subtitle: "Mail and calendars",
    icon: "zap",
    preset: "fastmail",
  },
  {
    id: "server",
    title: "Other",
    subtitle: "Stalwart or any IMAP server",
    icon: "server",
    preset: null,
  },
];

/** A step of adding an account. */
export type Step = "provider" | "sign_in" | "servers" | "sharing";

export const stepNames: Record<Step, string> = {
  provider: "Provider",
  sign_in: "Sign in",
  servers: "Servers",
  sharing: "Sharing",
};

/** The steps for a provider: only a server of the person's own shows the servers it found. */
export const stepsOf = (provider?: Provider["id"]): Step[] =>
  provider === "server"
    ? ["provider", "sign_in", "servers", "sharing"]
    : ["provider", "sign_in", "sharing"];

/** The step before one, or the same at the first. */
export const stepBefore = (steps: Step[], at: Step) =>
  steps[Math.max(steps.indexOf(at) - 1, 0)]!;

/** An address servers can be looked for at. */
export const isAddress = (text: string) =>
  /^[^@\s]+@[^@\s]+\.[^@\s.]+$/.test(text.trim());

const securityNames: Record<string, string> = {
  tls: "TLS",
  starttls: "STARTTLS",
  none: "No encryption",
};

/** The security choices, each with the port it usually takes. */
export const securities = (kind: "imap" | "smtp") => [
  { value: "tls", label: `TLS (port ${kind === "imap" ? 993 : 465})` },
  {
    value: "starttls",
    label: `STARTTLS (port ${kind === "imap" ? 143 : 587})`,
  },
  { value: "none", label: "No encryption" },
];

/** The port a server takes when none is given. */
export function defaultPort(kind: "imap" | "smtp", security: string) {
  if (kind === "imap") return security === "tls" || !security ? "993" : "143";
  return security === "tls" || !security ? "465" : "587";
}

const field = (config: Record<string, unknown>, key: string) =>
  String(config[key] ?? "").trim();

/** A server in one line: `mail.example.org · 993 · TLS`. */
export function serverLine(
  config: Record<string, unknown>,
  kind: "imap" | "smtp",
) {
  const host =
    field(config, `${kind}_host`) ||
    (kind === "smtp" ? field(config, "imap_host") : "");
  if (!host) return "";
  const security = field(config, `${kind}_security`) || "tls";
  const port = field(config, `${kind}_port`) || defaultPort(kind, security);
  return [host, port, securityNames[security] ?? security].join(" · ");
}

/** Where calendars are, in one line: the address given, or the incoming server's. */
export function calendarLine(
  config: Record<string, unknown>,
  calendar: boolean,
) {
  if (!calendar) return "";
  const given = field(config, "caldav_url");
  if (given) return given;
  const host = field(config, "imap_host");
  return host ? `https://${host}` : "";
}

/** Fields with the ports their security takes left out, as the kernel takes them when empty. */
export function usualPorts(config: Record<string, string>) {
  const usual = { ...config };
  for (const kind of ["imap", "smtp"] as const) {
    const security = field(config, `${kind}_security`) || "tls";
    if (field(config, `${kind}_port`) === defaultPort(kind, security))
      usual[`${kind}_port`] = "";
  }
  return usual;
}

/** A server as its field shows it: its host, and its port after a colon when one is given. */
export function serverField(
  config: Record<string, unknown>,
  kind: "imap" | "smtp",
) {
  const host = field(config, `${kind}_host`);
  const port = field(config, `${kind}_port`);
  return host && port ? `${host}:${port}` : host;
}

/** A server's field read back: `host:port` gives both; a host alone, its security's port. */
export function serverFields(kind: "imap" | "smtp", text: string) {
  const typed = text.trim();
  const [, host = typed, port = ""] = /^(.*[^:]):(\d+)$/.exec(typed) ?? [];
  return { [`${kind}_host`]: host, [`${kind}_port`]: port };
}

/** A new security: a port it took by default follows it; one given stays. */
export function securityFields(
  config: Record<string, unknown>,
  kind: "imap" | "smtp",
  security: string,
) {
  const port = field(config, `${kind}_port`);
  const was = field(config, `${kind}_security`) || "tls";
  return {
    [`${kind}_security`]: security,
    [`${kind}_port`]: port === defaultPort(kind, was) ? "" : port,
  };
}

/**
 * Where an account that could not be added or changed can be fixed, by what went wrong: its
 * password for a refused sign-in, its servers for one that did not answer.
 */
export function failedStep(error: string): "sign_in" | "servers" | null {
  if (error.includes("refused the sign-in")) return "sign_in";
  return /^(IMAP|SMTP|CalDAV): /.test(error) ? "servers" : null;
}

/** Who can use an account, as one choice. */
export type Audience = "me" | "everyone" | "chosen";

export const audienceOf = (sharing: Sharing): Audience =>
  sharing.everyone ? "everyone" : sharing.members.length ? "chosen" : "me";

/** Who uses an account once one of the choices is made. */
export function withAudience(sharing: Sharing, audience: Audience): Sharing {
  if (audience === "everyone") return { ...sharing, everyone: true };
  if (audience === "me")
    return { ...sharing, everyone: false, members: [], notify: null };
  return { ...sharing, everyone: false };
}

/** Someone added to those who use an account, or taken away and no longer told of its mail. */
export const withMember = (
  sharing: Sharing,
  id: string,
  on: boolean,
): Sharing => {
  const others = sharing.members.filter((each) => each !== id);
  return {
    ...sharing,
    members: on ? [...others, id] : others,
    notify: !on && sharing.notify === id ? null : sharing.notify,
  };
};

/** A name for a new account: its provider's, or its address's domain, as `Work`. */
export function accountName(provider: Provider | undefined, address: string) {
  if (provider && provider.id !== "server") return provider.title;
  const domain = address.split("@")[1]?.split(".")[0] ?? "";
  return domain ? domain[0]!.toUpperCase() + domain.slice(1) : "Mail";
}

/** What changed in an account's fields: secrets only when a new one is typed. */
export function changedConfig(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  secrets: string[],
) {
  const config: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(after)) {
    const text = String(value ?? "").trim();
    if (secrets.includes(key)) {
      if (text) config[key] = text;
    } else if (text !== String(before[key] ?? "").trim()) config[key] = text;
  }
  return config;
}

const roles: { role: Role; icon: string }[] = [
  { role: "inbox", icon: "inbox" },
  { role: "flagged", icon: "star" },
  { role: "important", icon: "bookmark" },
  { role: "drafts", icon: "file-pen" },
  { role: "sent", icon: "send" },
  { role: "archive", icon: "archive" },
  { role: "all", icon: "mails" },
  { role: "junk", icon: "shield-alert" },
  { role: "trash", icon: "trash-2" },
];

const rank = (folder: Folder) => {
  const at = roles.findIndex((each) => each.role === folder.role);
  return at < 0 ? roles.length : at;
};

/** A folder's icon, by its role. */
export const folderIcon = (folder: Folder) =>
  roles.find((each) => each.role === folder.role)?.icon ?? "folder";

/** A folder's name as people read it: the inbox is the Inbox, whatever the server calls it. */
export const folderName = (folder: Folder) =>
  folder.role === "inbox" ? "Inbox" : folder.name;

/** Folders with a role first, in the order mail apps show them, then the rest by name. */
export const ordered = (folders: Folder[]) =>
  [...folders].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );

/** Whose a message is in a list: its sender, or where it goes for what was sent or drafted. */
export const sentLike = (folder: Folder | undefined) =>
  folder?.role === "sent" || folder?.role === "drafts";

/** A name, or the address where there is none. */
export const who = (address: Address) => address.name || address.email;

export const names = (addresses: Address[]) => addresses.map(who).join(", ");

/** An address as a composer's field takes it: `Name <a@b.c>`, quoted where the name has a comma. */
export function written(address: Address) {
  if (!address.name) return address.email;
  const name = /[,;<>"]/.test(address.name)
    ? `"${address.name.replaceAll('"', '\\"')}"`
    : address.name;
  return `${name} <${address.email}>`;
}

const writtenAll = (addresses: Address[]) => addresses.map(written).join(", ");

/** Markdown that loads nothing from outside: images stay as their words. */
export const neutralised = (text: string) => text.replaceAll("![", "!\\[");

/** When something happened, as a short time: today's hour, or the day. */
export function when(at: number, now = new Date()) {
  const date = new Date(at);
  if (dayOf(date) === dayOf(now))
    return date.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** A size in bytes as people read it. */
export function size(bytes: number) {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit && value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** What the composer holds: addresses as typed, and the message it answers or replaces. */
export interface Draft {
  account: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
  reply_to?: string;
  reply_all?: boolean;
  forward?: string;
  draft?: string;
}

export const blankDraft = (account: string): Draft => ({
  account,
  to: "",
  cc: "",
  bcc: "",
  subject: "",
  text: "",
});

/** A subject with `Re: ` or `Fwd: ` before it, once. */
export function prefixed(subject: string, prefix: "Re: " | "Fwd: ") {
  const trimmed = subject.trim();
  const has = prefix === "Re: " ? /^re:/i : /^fwd?:/i;
  return has.test(trimmed) ? trimmed : prefix + trimmed;
}

/** A message's text under who wrote it and when, each line quoted. */
export function quoted(message: Message) {
  const date = new Date(message.date).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const name = message.from ? who(message.from) : "Unknown";
  const lines = message.text
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => (line ? `> ${line}` : ">"));
  return `\n\nOn ${date}, ${name} wrote:\n${lines.join("\n")}`;
}

const same = (a: Address, b: Address) =>
  a.email.toLowerCase() === b.email.toLowerCase();

/** Addresses once each, without the account's own. */
const others = (addresses: Address[], own: string) =>
  addresses.filter(
    (address, at) =>
      !same(address, { name: "", email: own }) &&
      addresses.findIndex((each) => same(each, address)) === at,
  );

/**
 * An answer to a message: a reply goes to whom it asks replies to, else its sender, or, for
 * a message the account sent, to whom it went; a reply to all adds its other recipients.
 */
export function answer(
  message: Message,
  how: "reply" | "reply_all" | "forward",
  own: string,
): Draft {
  const blank = { ...blankDraft(message.account), text: quoted(message) };
  if (how === "forward")
    return {
      ...blank,
      subject: prefixed(message.subject, "Fwd: "),
      forward: message.id,
    };
  const sender = message.reply_to.length
    ? message.reply_to
    : message.from
      ? [message.from]
      : [];
  const ours = sender.every((each) => same(each, { name: "", email: own }));
  const all = how === "reply_all";
  const to = others(
    [...(ours ? message.to : sender), ...(all ? message.to : [])],
    own,
  );
  const cc = all
    ? others(message.cc, own).filter((each) => !to.some((t) => same(t, each)))
    : [];
  return {
    ...blank,
    subject: prefixed(message.subject, "Re: "),
    to: writtenAll(to),
    cc: writtenAll(cc),
    reply_to: message.id,
    ...(all ? { reply_all: true } : {}),
  };
}

/** A draft as the composer opens it again, to replace it. */
export const fromDraft = (message: Message): Draft => ({
  account: message.account,
  to: writtenAll(message.to),
  cc: writtenAll(message.cc),
  bcc: writtenAll(message.bcc),
  subject: message.subject,
  text: message.text,
  draft: message.id,
});

/** What `send` and `save_draft` take from the composer. */
export function composeOf(draft: Draft, uploads: string[]): Compose {
  const { cc, bcc, ...rest } = draft;
  return {
    ...rest,
    ...(cc.trim() ? { cc } : {}),
    ...(bcc.trim() ? { bcc } : {}),
    ...(uploads.length ? { uploads } : {}),
  };
}

/** A day as `YYYY-MM-DD`, read in the local calendar. */
export const dayOf = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** A day's local midnight. */
export const dateOf = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, month! - 1, date);
};

export const addDays = (day: string, days: number) => {
  const date = dateOf(day);
  date.setDate(date.getDate() + days);
  return dayOf(date);
};

/** Days from `from` up to, not with, `to`. */
export interface Range {
  from: string;
  to: string;
}

/** The week a day is in, Monday first. */
export function weekOf(day: string): Range {
  const from = addDays(day, -((dateOf(day).getDay() + 6) % 7));
  return { from, to: addDays(from, 7) };
}

/** The month a day is in. */
export function monthOf(day: string): Range {
  const date = dateOf(day);
  return {
    from: dayOf(new Date(date.getFullYear(), date.getMonth(), 1)),
    to: dayOf(new Date(date.getFullYear(), date.getMonth() + 1, 1)),
  };
}

/** A day a week or a month away, before or after. */
export function step(view: "week" | "month", day: string, by: number) {
  if (view === "week") return addDays(day, 7 * by);
  const date = dateOf(day);
  return dayOf(new Date(date.getFullYear(), date.getMonth() + by, 1));
}

export function daysOf(range: Range) {
  const days: string[] = [];
  for (let day = range.from; day < range.to; day = addDays(day, 1))
    days.push(day);
  return days;
}

/** Whether an event is on a day: all-day ones end the day before their end. */
export function onDay(event: CalendarEvent, day: string) {
  if (event.all_day)
    return (
      event.start <= day &&
      day < (event.end > event.start ? event.end : addDays(event.start, 1))
    );
  const start = Date.parse(event.start);
  const end = Math.max(Date.parse(event.end), start + 1);
  return (
    start < dateOf(addDays(day, 1)).getTime() && end > dateOf(day).getTime()
  );
}

/** A day's events, all-day ones first, then by when they start. */
export const eventsOn = (events: CalendarEvent[], day: string) =>
  events
    .filter((event) => onDay(event, day))
    .sort(
      (a, b) =>
        Number(b.all_day) - Number(a.all_day) ||
        Date.parse(a.start) - Date.parse(b.start) ||
        a.title.localeCompare(b.title),
    );

/** An instant's hour, as the device writes it. */
export const time = (instant: string) =>
  new Date(instant).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });

/** When an event is on its day: all day, or from and to. */
export const eventTime = (event: CalendarEvent) =>
  event.all_day ? "All day" : `${time(event.start)} – ${time(event.end)}`;

const dayText = (day: string, options: Intl.DateTimeFormatOptions) =>
  dateOf(day).toLocaleDateString(undefined, options);

/** A day in full: `Monday, November 2`. */
export const dayTitle = (day: string) =>
  dayText(day, { weekday: "long", month: "long", day: "numeric" });

/** What a page shows: `November 2026`, or `Nov 2 – 8, 2026`. */
export function rangeTitle(view: "week" | "month", range: Range) {
  if (view === "month")
    return dayText(range.from, { month: "long", year: "numeric" });
  const last = addDays(range.to, -1);
  const [from, to] = [dateOf(range.from), dateOf(last)];
  const month = (day: string) => dayText(day, { month: "short" });
  if (from.getFullYear() !== to.getFullYear())
    return `${month(range.from)} ${from.getDate()}, ${from.getFullYear()} – ${month(last)} ${to.getDate()}, ${to.getFullYear()}`;
  const end =
    from.getMonth() === to.getMonth()
      ? `${to.getDate()}`
      : `${month(last)} ${to.getDate()}`;
  return `${month(range.from)} ${from.getDate()} – ${end}, ${to.getFullYear()}`;
}

/** When an event is, in words: `Thursday 10 December, 11:00 – 12:00`. */
export function eventWhen(event: CalendarEvent) {
  const long = { weekday: "long", month: "long", day: "numeric" } as const;
  if (event.all_day) {
    const last = addDays(
      event.end > event.start ? event.end : addDays(event.start, 1),
      -1,
    );
    return last === event.start
      ? dayText(event.start, long)
      : `${dayText(event.start, long)} – ${dayText(last, long)}`;
  }
  const [start, end] = [new Date(event.start), new Date(event.end)];
  return dayOf(start) === dayOf(end)
    ? `${dayText(dayOf(start), long)}, ${eventTime(event)}`
    : `${dayText(dayOf(start), long)}, ${time(event.start)} – ${dayText(dayOf(end), long)}, ${time(event.end)}`;
}

/** An hour as a time input takes it: `09:30`. */
export const clock = (date: Date) =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

/** An event as its sheet edits it: days and hours on the device's calendar. */
export interface EventForm {
  title: string;
  all_day: boolean;
  start_day: string;
  start_time: string;
  end_day: string;
  end_time: string;
  location: string;
  description: string;
  /** Email addresses, with commas. */
  attendees: string;
}

/** A new event on a day: the next hour when it is today, else nine. */
export function newForm(day: string, now = new Date()): EventForm {
  const hour = day === dayOf(now) ? Math.min(now.getHours() + 1, 23) : 9;
  const at = (h: number) => `${String(h).padStart(2, "0")}:00`;
  return {
    title: "",
    all_day: false,
    start_day: day,
    start_time: at(hour),
    end_day: day,
    end_time: hour < 23 ? at(hour + 1) : "23:59",
    location: "",
    description: "",
    attendees: "",
  };
}

export function formOf(event: CalendarEvent): EventForm {
  const rest = {
    title: event.title,
    all_day: event.all_day,
    location: event.location,
    description: event.description,
    attendees: event.attendees.map((each) => each.email).join(", "),
  };
  if (event.all_day) {
    const end = event.end > event.start ? addDays(event.end, -1) : event.start;
    return {
      ...rest,
      start_day: event.start,
      start_time: "09:00",
      end_day: end,
      end_time: "10:00",
    };
  }
  const [start, end] = [new Date(event.start), new Date(event.end)];
  return {
    ...rest,
    start_day: dayOf(start),
    start_time: clock(start),
    end_day: dayOf(end),
    end_time: clock(end),
  };
}

const instant = (day: string, time: string) =>
  new Date(`${day}T${time.padStart(5, "0")}`).toISOString();

/** An event's start and end: UTC instants from the device's day and hour, or days. */
export function inputOf(form: EventForm): EventInput {
  return {
    title: form.title.trim(),
    all_day: form.all_day,
    start: form.all_day
      ? form.start_day
      : instant(form.start_day, form.start_time),
    end: form.all_day
      ? addDays(form.end_day, 1)
      : instant(form.end_day, form.end_time),
    location: form.location.trim(),
    description: form.description,
    attendees: form.attendees
      .split(",")
      .map((each) => each.trim())
      .filter(Boolean),
  };
}

/** Whether a form makes an event: a title, hours as `HH:MM`, and an end after its start. */
export function complete(form: EventForm) {
  if (!form.title.trim() || !form.start_day || !form.end_day) return false;
  if (form.all_day) return form.end_day >= form.start_day;
  const hour = /^([01]?\d|2[0-3]):[0-5]\d$/;
  if (!hour.test(form.start_time) || !hour.test(form.end_time)) return false;
  const { start, end } = inputOf(form);
  return Date.parse(end!) > Date.parse(start);
}

/** What changed from one form to the other, as `update_event` takes it. */
export function changes(before: EventForm, after: EventForm) {
  const [was, now] = [inputOf(before), inputOf(after)];
  const changed: Partial<EventInput> = {};
  for (const key of Object.keys(now) as (keyof EventInput)[])
    if (JSON.stringify(was[key]) !== JSON.stringify(now[key]))
      Object.assign(changed, { [key]: now[key] });
  return changed;
}

/** An event or a calendar by its account too: ids are only unique in one. */
export const keyOf = (...parts: string[]) => parts.join("\n");

/** One of the palette's six colours, the same for the same key (a calendar) wherever it shows. */
export function paletteOf(key: string): PaletteColor {
  // FNV-1a: small, and the same on every device.
  let hash = 0x811c9dc5;
  for (const char of key) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % 6) as PaletteColor;
}

/** An address's domain: `example.org`. */
export const domainOf = (address: Address | null | undefined) =>
  address?.email.split("@")[1] ?? "";

/**
 * The day weeks start on where the device is, as `getDay` counts (0 Sunday … 6 Saturday):
 * the locale's, Monday where it cannot say.
 */
export function weekStart(): number {
  try {
    const locale = new Intl.Locale(
      Intl.DateTimeFormat().resolvedOptions().locale,
    ) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const first = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay;
    return first ? first % 7 : 1;
  } catch {
    // Intl.Locale is missing on some engines (Hermes).
    return 1;
  }
}

/**
 * Where a message falls in a list: Today, Yesterday, Earlier this week, Last week, then its
 * month. Weeks start on `first` (as `getDay` counts), the locale's by default.
 */
export function groupOf(at: number, now = new Date(), first = weekStart()) {
  const day = dayOf(new Date(at));
  const today = dayOf(now);
  if (day >= today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  const thisWeek = addDays(today, -((now.getDay() - first + 7) % 7));
  if (day >= thisWeek) return "Earlier this week";
  if (day >= addDays(thisWeek, -7)) return "Last week";
  const date = new Date(at);
  return date.toLocaleDateString(undefined, {
    month: "long",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Items in their groups, in the order they come. */
export function grouped<T>(items: T[], group: (item: T) => string) {
  const groups: { title: string; items: T[] }[] = [];
  for (const item of items) {
    const title = group(item);
    const last = groups.at(-1);
    if (last?.title === title) last.items.push(item);
    else groups.push({ title, items: [item] });
  }
  return groups;
}

/** A message's chips: the agent that drafted or sent it, then what its note says. */
export function chipsOf(
  summary: Summary,
  nameOf: (actor: string) => string | undefined,
): Chip[] {
  const agent = summary.agent;
  const chips: Chip[] = agent
    ? [
        {
          text: `${agent.did === "drafted" ? "Drafted" : "Sent"} by ${nameOf(agent.id) ?? "an agent"}`,
          tone: "agent",
        },
      ]
    : [];
  for (const chip of summary.note?.chips ?? [])
    if (!chips.some((each) => each.text === chip.text)) chips.push(chip);
  return chips;
}

/** Addresses as written in one field, split at commas and semicolons outside quotes and `<…>`. */
export function addressList(text: string) {
  const values: string[] = [];
  let current = "";
  let quoted = false;
  let angled = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (char === "<" && !quoted) angled = true;
    else if (char === ">" && !quoted) angled = false;
    if (!quoted && !angled && /[,;\n]/.test(char)) {
      values.push(current);
      current = "";
    } else current += char;
  }
  values.push(current);
  return values.map((value) => value.trim()).filter(Boolean);
}

/** People the accounts write with, as a TokenInput offers them. */
export const suggestionsOf = (contacts: Address[]): Suggestion[] =>
  contacts.map((contact) => ({
    value: written(contact),
    label: who(contact),
    ...(contact.name ? { detail: contact.email } : {}),
  }));

/** A name for a message `send` holds back, so `cancel_send` can stop it. */
export const queueId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** An answer written under the message itself: its recipients, an empty text. */
export const inlineReply = (
  message: Message,
  how: "reply" | "reply_all" | "forward",
  own: string,
): Draft => ({ ...answer(message, how, own), text: "" });

/**
 * What an answer sends: a draft as it is; a reply or a forward written under the message
 * with the message quoted after it, as the composer quotes it.
 */
export const outgoing = (draft: Draft, message: Message | undefined): Draft =>
  draft.draft ||
  !message ||
  (draft.reply_to !== message.id && draft.forward !== message.id)
    ? draft
    : { ...draft, text: draft.text.trimEnd() + quoted(message) };

/** An event as a time grid and a month draw it: an all-day one's last day is its own. */
export function gridEvent(
  event: CalendarEvent,
  key: string,
  color: PaletteColor,
): GridEvent {
  const end = event.all_day
    ? event.end > event.start
      ? addDays(event.end, -1)
      : event.start
    : event.end;
  const status =
    event.answer === "tentative" || event.answer === "declined"
      ? event.answer
      : event.answer === "needs-action" && invited(event)
        ? ("invited" as const)
        : undefined;
  return {
    id: key,
    title: event.title || "No title",
    ...(event.location ? { subtitle: event.location } : {}),
    start: event.start,
    end,
    allDay: event.all_day,
    color,
    ...(event.note?.needs_you ? { tone: "attention" as const } : {}),
    ...(status ? { status } : {}),
    // Someone else's invitation moves only where its organiser moves it.
    ...(invited(event) ? { fixed: true } : {}),
  };
}

/** Minutes as people say them: `45 min`, `1 h 30 min`. */
export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** How far an event is from now: `Starts in 18 min`, `Ends in 25 min`, `Tomorrow`, `In 3 days`, `Ended`. */
export function startsIn(event: CalendarEvent, now = new Date()) {
  const start = event.all_day ? dateOf(event.start) : new Date(event.start);
  const end = event.all_day
    ? dateOf(event.end > event.start ? event.end : addDays(event.start, 1))
    : new Date(event.end);
  const minutes = (at: Date) =>
    Math.max(1, Math.round((at.getTime() - now.getTime()) / 60_000));
  if (now >= end) return "Ended";
  if (now >= start)
    return event.all_day ? "Today" : `Ends in ${duration(minutes(end))}`;
  const until = minutes(start);
  if (until < 12 * 60) return `Starts in ${duration(until)}`;
  // Further off, by the days on the calendar: tomorrow, or in so many days.
  const days = Math.round(
    (dateOf(dayOf(start)).getTime() - dateOf(dayOf(now)).getTime()) /
      86_400_000,
  );
  return days <= 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
}

/** Whether the account is asked to answer the event: invited, and not its organiser. */
export const invited = (event: CalendarEvent) =>
  event.answer != null && !event.mine;

/** The next timed event that has not ended, the earliest first. */
export const upNext = (events: CalendarEvent[], now = new Date()) =>
  events
    .filter((event) => !event.all_day && Date.parse(event.end) > now.getTime())
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];

/** A meeting's link as a web address: `meet.example.org/x` gets `https://`. */
export const joinAddress = (link: string) =>
  /^[a-z][a-z\d+.-]*:/i.test(link.trim())
    ? link.trim()
    : `https://${link.trim()}`;

/**
 * A new event over a slot of a time grid: moments on the device's clock, or days, the last
 * its own, from the all-day row.
 */
export function slotForm(start: string, end: string): EventForm {
  const blank = newForm(start.slice(0, 10));
  if (/^\d{4}-\d{2}-\d{2}$/.test(start))
    return { ...blank, all_day: true, start_day: start, end_day: end };
  const [from, to] = [new Date(start), new Date(end)];
  return {
    ...blank,
    start_day: dayOf(from),
    start_time: clock(from),
    end_day: dayOf(to),
    end_time: clock(to),
  };
}

/** How a calendar shows: a day, a week (three days on a phone), a month, or what comes. */
export type CalendarView = "day" | "week" | "month" | "agenda";

/** The days a view shows, whole weeks for a month, from one day in them. */
export function rangeFor(view: CalendarView, day: string, compact = false) {
  if (view === "day") return { from: day, to: addDays(day, 1) };
  if (view === "week")
    return compact ? { from: day, to: addDays(day, 3) } : weekOf(day);
  if (view === "agenda") return { from: day, to: addDays(day, 14) };
  const month = monthOf(day);
  return {
    from: weekOf(month.from).from,
    to: weekOf(addDays(month.to, -1)).to,
  };
}

/** A day a view's arrows move to, before or after. */
export function moveBy(
  view: CalendarView,
  day: string,
  by: number,
  compact = false,
) {
  if (view === "month") return step("month", day, by);
  const days = view === "day" ? 1 : view === "agenda" ? 14 : compact ? 3 : 7;
  return addDays(day, by * days);
}

/**
 * What a calendar's page says it shows: its month and year, `December 2026`, or both months
 * where a week crosses them, `Nov – Dec 2026`; a day in full.
 */
export function viewTitle(view: CalendarView, day: string, range: Range) {
  if (view === "day")
    return dayText(day, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  if (view === "month") return rangeTitle("month", monthOf(day));
  const [from, last] = [range.from, addDays(range.to, -1)];
  if (from.slice(0, 7) === last.slice(0, 7))
    return rangeTitle("month", monthOf(from));
  const month = (each: string) => dayText(each, { month: "short" });
  const year = (each: string) => each.slice(0, 4);
  return year(from) === year(last)
    ? `${month(from)} – ${month(last)} ${year(last)}`
    : `${month(from)} ${year(from)} – ${month(last)} ${year(last)}`;
}

/** A day as a list of what comes names it: `Today`, `Tomorrow`, else `Wed 9 Dec`, its year if not this one's. */
export function dayLabel(day: string, today: string) {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  return dayText(day, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });
}

/**
 * What comes in the next `days` days, by day: each day's events that have not ended, all-day
 * ones first; today always, later days only with something on them.
 */
export function upcoming(events: CalendarEvent[], now = new Date(), days = 7) {
  const today = dayOf(now);
  return daysOf({ from: today, to: addDays(today, days) })
    .map((day) => ({
      day,
      events: eventsOn(events, day).filter(
        (event) => event.all_day || Date.parse(event.end) > now.getTime(),
      ),
    }))
    .filter((group) => group.day === today || group.events.length);
}

/**
 * A calendar's name, short: its own, without the address servers add to it; the account's
 * address where it is only "Calendar", "Default" or the server's name for one.
 */
export function calendarName(calendar: Calendar, address: string) {
  const name = calendar.name.replace(/\s*\([^()]*@[^()]*\)\s*$/, "").trim();
  const generic = /^(?:\S+\s+)?calendar$|^(?:default|home|personal)$/i;
  return !name || (address && generic.test(name)) ? address || name : name;
}

/** A form's day and hours in one line: `Thu 10 Dec · 11:00 – 12:00`, or `All day`. */
export function formWhen(form: EventForm) {
  const day = (each: string) =>
    dayText(each, { weekday: "short", day: "numeric", month: "short" });
  if (form.all_day)
    return form.end_day > form.start_day
      ? `${day(form.start_day)} – ${day(form.end_day)} · All day`
      : `${day(form.start_day)} · All day`;
  const hour = (at: string) =>
    time(new Date(`${form.start_day}T${at}`).toISOString());
  return form.end_day > form.start_day
    ? `${day(form.start_day)} ${hour(form.start_time)} – ${day(form.end_day)} ${hour(form.end_time)}`
    : `${day(form.start_day)} · ${hour(form.start_time)} – ${hour(form.end_time)}`;
}

/** A form moved to a slot the grid gives: its hours, or its days for one all day. */
export function formAt(form: EventForm, start: string, end: string) {
  const slot = slotForm(start, end);
  return {
    ...form,
    all_day: slot.all_day,
    start_day: slot.start_day,
    start_time: slot.start_time,
    end_day: slot.end_day,
    end_time: slot.end_time,
  };
}

/** Where the mailbox is: what needs a person, every account's inbox, or one account's folder. */
export type Place =
  | { kind: "needs" }
  | { kind: "inboxes" }
  | {
      kind: "folder";
      account: string;
      /** The folder by id; `""` for the inbox. */
      folder: string;
    };

/**
 * Where the mailbox opens: the inbox (every inbox, with several accounts); what needs a
 * person only while the inbox is empty and something waits.
 */
export function firstPlace(
  accounts: Account[],
  inboxTotal: number | null | undefined,
  waiting: number,
): Place | undefined {
  const first = accounts[0];
  if (!first) return undefined;
  if (inboxTotal === 0 && waiting > 0) return { kind: "needs" };
  return accounts.length > 1
    ? { kind: "inboxes" }
    : { kind: "folder", account: first.id, folder: "" };
}

export const samePlace = (a: Place | undefined, b: Place | undefined) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Lists from one source or several as one, the newest first, each message once. */
export function merged(lists: Summary[][]) {
  const seen = new Set<string>();
  return lists
    .flat()
    .filter((message) => {
      const key = keyOf(message.account, message.id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.date - a.date);
}

/** A folder's count as its page says it: what is unread, else how many there are. */
export function countLine(folder: Folder | undefined) {
  if (!folder) return "";
  if (folder.unread) return `${folder.unread} unread`;
  if (!folder.total) return "";
  return folder.total === 1 ? "1 message" : `${folder.total} messages`;
}

/** The mailbox's keys, as its shortcuts sheet lists them. */
export const shortcuts: { title: string; keys: [string, string][] }[] = [
  {
    title: "Move",
    keys: [
      ["j", "Next message"],
      ["k", "Previous message"],
      ["enter", "Open"],
      ["escape", "Back to the list"],
      ["/", "Search"],
    ],
  },
  {
    title: "Act",
    keys: [
      ["e", "Archive"],
      ["u", "Mark read or unread"],
      ["s", "Flag"],
      ["#", "Delete"],
    ],
  },
  {
    title: "Write",
    keys: [
      ["c", "New message"],
      ["r", "Reply"],
      ["a", "Reply all"],
      ["f", "Forward"],
      ["mod+enter", "Send"],
    ],
  },
];

/** Someone who wrote in a conversation; `me` for the account itself. */
export interface Writer extends Address {
  me?: boolean;
}

/** A conversation, as `threads` and `thread` give it. */
export interface Conversation {
  /** Where it began: the same on every page that shows it. */
  id: string;
  account: string;
  subject: string;
  /** Its latest message's. */
  date: number;
  unread: boolean;
  flagged: boolean;
  has_attachments: boolean;
  /** Its messages but drafts. */
  count: number;
  participants: Writer[];
  latest: Summary;
  /** Oldest first, the account's sent answers and drafts among them. */
  messages: Summary[];
}

/** A message alone as a conversation, as Needs you lists them until it is read whole. */
export const single = (message: Summary): Conversation => ({
  id: message.thread || message.message_id || message.id,
  account: message.account,
  subject: message.subject,
  date: message.date,
  unread: message.unread,
  flagged: message.flagged,
  has_attachments: message.has_attachments,
  count: 1,
  participants: message.from ? [message.from] : [],
  latest: message,
  messages: [message],
});

/** A conversation wherever it is: its account, then its id. */
export const conversationKey = (conversation: Conversation) =>
  keyOf(conversation.account, conversation.id);

/**
 * Conversations from pages and accounts as one list, the latest first: one read on several
 * pages is shown once, with all its messages.
 */
export function joined(lists: Conversation[][]) {
  const kept = new Map<string, Conversation>();
  for (const conversation of lists.flat()) {
    const key = conversationKey(conversation);
    const was = kept.get(key);
    if (!was) {
      kept.set(key, conversation);
      continue;
    }
    const messages = [...was.messages];
    for (const message of conversation.messages)
      if (!messages.some((each) => each.id === message.id))
        messages.push(message);
    messages.sort((a, b) => a.date - b.date);
    const newer = conversation.date > was.date ? conversation : was;
    kept.set(key, {
      ...newer,
      messages,
      count: messages.filter((each) => !each.draft).length,
    });
  }
  return [...kept.values()].sort((a, b) => b.date - a.date);
}

/** Who wrote in a conversation, in a few words: `Marco Ruiz, me`. */
export function writersLine(conversation: Conversation) {
  const names = conversation.participants.map((each) =>
    each.me ? "me" : who(each),
  );
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

/** The messages of a conversation in a folder: what archiving it there moves. */
export const inFolder = (conversation: Conversation, folder: string) =>
  conversation.messages.filter((each) => each.folder === folder);

/** A conversation's chips: each message's, once. */
export function conversationChips(
  conversation: Conversation,
  nameOf: (actor: string) => string | undefined,
) {
  const chips: Chip[] = [];
  for (const message of [...conversation.messages].reverse())
    for (const chip of chipsOf(message, nameOf))
      if (!chips.some((each) => each.text === chip.text)) chips.push(chip);
  return chips;
}

/** What a search found, as its page says it: `5 results for "Seats"`. */
export function resultsLine(count: number, more: boolean, query: string) {
  const found = `${count}${more ? "+" : ""}`;
  return `${found} ${count === 1 && !more ? "result" : "results"} for \u201c${query}\u201d`;
}

/** The line a reply puts before what it quotes, in the languages mail is written in. */
const QUOTE_HEAD =
  /^(On|Le|Il|Am|El|Em|Op)\s.{4,160}(wrote|a écrit|ha scritto|schrieb|escribió|escreveu|schreef)\s?:\s*$/i;

/**
 * A message's own words, apart from what it quotes of earlier ones: from the line that says
 * who wrote them (`On … wrote:`), or from where only `>` lines follow.
 */
export function ownWords(text: string): { own: string; quoted: string } {
  const lines = text.split(/\r?\n/);
  const quoting = (from: number) =>
    lines.slice(from).every((line) => !line.trim() || line.startsWith(">"));
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    const starts =
      (QUOTE_HEAD.test(line.trim()) && quoting(at + 1)) ||
      (line.startsWith(">") && quoting(at));
    if (!starts) continue;
    const own = lines.slice(0, at).join("\n").trimEnd();
    if (!own) break;
    return { own, quoted: lines.slice(at).join("\n").trim() };
  }
  return { own: text, quoted: "" };
}

/** A message's start as a line shows it, without what it quotes. */
export const snippet = (preview: string) =>
  preview
    .replace(
      /\s(On|Le|Il|Am|El|Em|Op)\s.{4,160}?(wrote|a écrit|ha scritto|schrieb|escribió|escreveu|schreef)\s?:.*$/i,
      "",
    )
    .replace(/\s>\s.*$/, "")
    .trim();
