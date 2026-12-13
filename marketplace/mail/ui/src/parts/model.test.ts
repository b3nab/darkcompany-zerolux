import { expect, test } from "bun:test";
import {
  accountState,
  addDays,
  addressed,
  answer,
  blankDraft,
  holds,
  changes,
  complete,
  composeOf,
  daysOf,
  eventsOn,
  folderIcon,
  formOf,
  fromDraft,
  inputOf,
  accountName,
  audienceOf,
  calendarLine,
  changedConfig,
  failedStep,
  isAddress,
  providers,
  securityFields,
  serverField,
  serverFields,
  serverLine,
  stepBefore,
  stepsOf,
  usualPorts,
  withAudience,
  withMember,
  monthOf,
  neutralised,
  newForm,
  onDay,
  ordered,
  prefixed,
  quoted,
  step,
  weekOf,
  written,
} from "./model";
import type { Account, CalendarEvent, Folder, Message, Sharing } from "./model";

const own = "aspen@example.com";

const message = (fields: Partial<Message> = {}): Message => ({
  id: "m1",
  account: "a1",
  folder: "INBOX",
  from: { name: "Birch", email: "birch@example.com" },
  to: [{ name: "Aspen", email: own }],
  cc: [],
  bcc: [],
  reply_to: [],
  subject: "Plans",
  date: new Date(2026, 10, 3, 9, 30).getTime(),
  preview: "",
  unread: false,
  flagged: false,
  draft: false,
  has_attachments: false,
  size: 100,
  text: "First line\n\nThird line\n",
  attachments: [],
  message_id: null,
  ...fields,
});

const event = (fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "e1",
  account: "a1",
  calendar: "c1",
  title: "Standup",
  start: new Date(2026, 10, 3, 9).toISOString(),
  end: new Date(2026, 10, 3, 10).toISOString(),
  all_day: false,
  location: "",
  description: "",
  attendees: [],
  organizer: null,
  recurring: false,
  url: null,
  ...fields,
});

const folder = (name: string, role: Folder["role"] = null): Folder => ({
  id: name,
  name,
  role,
  unread: null,
  total: null,
});

test("an account says what keeps it from working", () => {
  const account = {
    signed_in: true,
    error: null,
  } as Account;
  expect(accountState(account)).toBe("");
  expect(accountState({ ...account, signed_in: false })).not.toBe("");
  expect(accountState({ ...account, error: "Refused" })).toBe("Refused");
});

test("only a server of the person's own shows its servers before sharing", () => {
  expect(stepsOf("server")).toEqual([
    "provider",
    "sign_in",
    "servers",
    "sharing",
  ]);
  expect(stepsOf("icloud")).not.toContain("servers");
  expect(stepsOf("google")).not.toContain("servers");
  expect(stepBefore(stepsOf("server"), "sharing")).toBe("servers");
  expect(stepBefore(stepsOf("icloud"), "sharing")).toBe("sign_in");
  expect(stepBefore(stepsOf("icloud"), "provider")).toBe("provider");
});

test("servers are looked for only once an address is whole", () => {
  expect(isAddress(" ada@acme.example ")).toBe(true);
  expect(isAddress("ada@acme")).toBe(false);
  expect(isAddress("ada@acme.")).toBe(false);
  expect(isAddress("ada")).toBe(false);
});

test("servers read in one line, with the ports their security takes", () => {
  const config = { imap_host: "mail.example.org", imap_security: "starttls" };
  expect(serverLine(config, "imap")).toBe("mail.example.org · 143 · STARTTLS");
  // Outgoing mail goes through the incoming server when it names none.
  expect(serverLine(config, "smtp")).toBe("mail.example.org · 465 · TLS");
  expect(serverLine({ ...config, smtp_port: "2525" }, "smtp")).toContain(
    "2525",
  );
  expect(serverLine({}, "imap")).toBe("");
  expect(calendarLine(config, true)).toBe("https://mail.example.org");
  expect(
    calendarLine({ ...config, caldav_url: "https://dav.example.org" }, true),
  ).toBe("https://dav.example.org");
  expect(calendarLine(config, false)).toBe("");
});

test("a server's field shows a port only where one is given, not the usual one", () => {
  const usual = usualPorts({
    imap_host: "mail.example.org",
    imap_port: "993",
    imap_security: "tls",
    smtp_port: "1025",
    smtp_security: "starttls",
  });
  expect(usual).toMatchObject({ imap_port: "", smtp_port: "1025" });
  expect(serverField(usual, "imap")).toBe("mail.example.org");
  expect(serverField({ ...usual, imap_port: "1143" }, "imap")).toBe(
    "mail.example.org:1143",
  );
  expect(serverField({ smtp_port: "2525" }, "smtp")).toBe("");
});

test("a port typed after a host is kept apart, and a host alone takes its security's", () => {
  expect(serverFields("smtp", " mail.example.org:2525 ")).toEqual({
    smtp_host: "mail.example.org",
    smtp_port: "2525",
  });
  expect(serverFields("imap", "mail.example.org")).toEqual({
    imap_host: "mail.example.org",
    imap_port: "",
  });
  expect(serverFields("imap", "[::1]:1143")).toEqual({
    imap_host: "[::1]",
    imap_port: "1143",
  });
});

test("a new security takes its own port, unless one was given", () => {
  const usual = { imap_security: "tls", imap_port: "993" };
  expect(securityFields(usual, "imap", "starttls")).toEqual({
    imap_security: "starttls",
    imap_port: "",
  });
  expect(
    securityFields({ ...usual, imap_port: "1143" }, "imap", "starttls"),
  ).toMatchObject({ imap_port: "1143" });
});

test("a refused sign-in points at the password, a server that fails at the servers", () => {
  expect(failedStep("IMAP: The server refused the sign-in: NO")).toBe(
    "sign_in",
  );
  expect(failedStep("CalDAV: The calendar server refused the sign-in")).toBe(
    "sign_in",
  );
  expect(failedStep("SMTP: mail.example.org:465 cannot be reached")).toBe(
    "servers",
  );
  expect(failedStep("Give the password")).toBeNull();
});

test("who can use an account is one choice: only its owner, everyone, or those chosen", () => {
  const sharing: Sharing = {
    mail: true,
    calendar: true,
    everyone: false,
    members: [],
    agents: { mail: "draft", calendar: "read" },
    notify: null,
  };
  expect(audienceOf(sharing)).toBe("me");
  expect(audienceOf(withAudience(sharing, "everyone"))).toBe("everyone");
  const chosen = {
    ...withAudience(sharing, "chosen"),
    members: ["a1"],
    notify: "a1",
  };
  expect(audienceOf(chosen)).toBe("chosen");
  // Someone taken away is no longer told of its mail.
  expect(withMember(chosen, "a1", false)).toMatchObject({
    members: [],
    notify: null,
  });
  expect(withMember(chosen, "a2", true).members).toEqual(["a1", "a2"]);
  // Back to its owner alone: nobody else is told of its mail.
  expect(withAudience(chosen, "me")).toMatchObject({
    members: [],
    notify: null,
  });
});

test("a new account is named by its provider, or its address's domain", () => {
  const icloud = providers.find((each) => each.id === "icloud");
  const server = providers.find((each) => each.id === "server");
  expect(accountName(icloud, "ada@me.com")).toBe("iCloud");
  expect(accountName(server, "ada@acme.example")).toBe("Acme");
});

test("settings send what changed, and secrets only when typed anew", () => {
  const before = { imap_host: "a.example", sender: "Ada" };
  expect(
    changedConfig(
      before,
      { imap_host: "b.example", sender: "Ada", password: "" },
      ["password"],
    ),
  ).toEqual({ imap_host: "b.example" });
  expect(
    changedConfig(before, { ...before, password: "new" }, ["password"]),
  ).toEqual({
    password: "new",
  });
});

test("folders with a role come first, in mail's order, then the rest by name", () => {
  const sorted = ordered([
    folder("Work"),
    folder("Trash", "trash"),
    folder("Archive"),
    folder("INBOX", "inbox"),
    folder("Sent", "sent"),
  ]);
  expect(sorted.map((f) => f.name)).toEqual([
    "INBOX",
    "Sent",
    "Trash",
    "Archive",
    "Work",
  ]);
  expect(folderIcon(folder("Work"))).toBe("folder");
  expect(folderIcon(folder("Sent", "sent"))).toBe("send");
});

test("Markdown images stay words, so nothing loads from outside", () => {
  expect(
    neutralised("![x](https://example.com/t.png) and ![y](z)"),
  ).not.toContain("![");
  expect(neutralised("plain [link](https://example.com)")).toBe(
    "plain [link](https://example.com)",
  );
});

test("a subject is prefixed once, whatever its case", () => {
  expect(prefixed("Plans", "Re: ")).toBe("Re: Plans");
  expect(prefixed("RE: Plans", "Re: ")).toBe("RE: Plans");
  expect(prefixed("Fw: Plans", "Fwd: ")).toBe("Fw: Plans");
  expect(prefixed("Re: Plans", "Fwd: ")).toBe("Fwd: Re: Plans");
});

test("a quote names its writer and quotes every line", () => {
  const lines = quoted(message()).trim().split("\n");
  expect(lines[0]).toContain("Birch");
  expect(lines.slice(1)).toEqual(["> First line", ">", "> Third line"]);
});

test("a name with a comma is quoted, so addresses split on commas", () => {
  expect(written({ name: "Birch, Cedar", email: "b@example.com" })).toBe(
    '"Birch, Cedar" <b@example.com>',
  );
  expect(written({ name: "", email: "b@example.com" })).toBe("b@example.com");
});

test("a reply goes to the sender, or where replies are asked to go", () => {
  const reply = answer(message(), "reply", own);
  expect(reply.to).toBe("Birch <birch@example.com>");
  expect(reply.cc).toBe("");
  expect(reply.reply_to).toBe("m1");
  expect(reply.reply_all).toBeUndefined();
  expect(reply.subject).toBe("Re: Plans");
  const asked = answer(
    message({ reply_to: [{ name: "", email: "list@example.com" }] }),
    "reply",
    own,
  );
  expect(asked.to).toBe("list@example.com");
});

test("a reply to all adds the other recipients, without the account's own address", () => {
  const reply = answer(
    message({
      to: [
        { name: "Aspen", email: "ASPEN@example.com" },
        { name: "Cedar", email: "cedar@example.com" },
      ],
      cc: [
        { name: "", email: "maple@example.com" },
        { name: "", email: "birch@example.com" },
      ],
    }),
    "reply_all",
    own,
  );
  expect(reply.to).toBe("Birch <birch@example.com>, Cedar <cedar@example.com>");
  expect(reply.cc).toBe("maple@example.com");
  expect(reply.reply_all).toBe(true);
});

test("a reply to a message the account sent goes to whom it went", () => {
  const reply = answer(
    message({
      from: { name: "Aspen", email: own },
      to: [{ name: "", email: "olive@example.com" }],
    }),
    "reply",
    own,
  );
  expect(reply.to).toBe("olive@example.com");
});

test("a forward carries the message and has no recipients yet", () => {
  const forward = answer(message(), "forward", own);
  expect(forward).toMatchObject({
    forward: "m1",
    to: "",
    subject: "Fwd: Plans",
  });
  expect(forward.reply_to).toBeUndefined();
});

test("a draft opens to replace itself, and empty fields are not sent", () => {
  const draft = fromDraft(message({ draft: true, id: "d1" }));
  expect(draft.draft).toBe("d1");
  const compose = composeOf(draft, []);
  expect(compose).not.toHaveProperty("cc");
  expect(compose).not.toHaveProperty("uploads");
  expect(
    composeOf({ ...draft, bcc: "olive@example.com" }, ["u1"]),
  ).toMatchObject({ bcc: "olive@example.com", uploads: ["u1"], draft: "d1" });
});

test("a week starts on Monday and a month on its first day", () => {
  expect(weekOf("2026-11-04")).toEqual({
    from: "2026-11-02",
    to: "2026-11-09",
  });
  expect(weekOf("2026-11-08")).toEqual({
    from: "2026-11-02",
    to: "2026-11-09",
  });
  expect(weekOf("2026-11-09").from).toBe("2026-11-09");
  expect(monthOf("2026-12-15")).toEqual({
    from: "2026-12-01",
    to: "2027-01-01",
  });
  expect(daysOf(weekOf("2026-12-30"))).toHaveLength(7);
  expect(daysOf(monthOf("2026-02-10"))).toHaveLength(28);
  expect(step("month", "2026-12-15", 1)).toBe("2027-01-01");
  expect(step("week", "2026-11-04", -1)).toBe("2026-10-28");
  expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
});

test("an event is on the days it covers: all-day ones end the day before their end", () => {
  const trip = event({
    all_day: true,
    start: "2026-11-03",
    end: "2026-11-05",
  });
  expect(onDay(trip, "2026-11-02")).toBe(false);
  expect(onDay(trip, "2026-11-03")).toBe(true);
  expect(onDay(trip, "2026-11-04")).toBe(true);
  expect(onDay(trip, "2026-11-05")).toBe(false);
  const night = event({
    start: new Date(2026, 10, 3, 22).toISOString(),
    end: new Date(2026, 10, 4, 2).toISOString(),
  });
  expect(onDay(night, "2026-11-03")).toBe(true);
  expect(onDay(night, "2026-11-04")).toBe(true);
  expect(onDay(event(), "2026-11-04")).toBe(false);
  const midnight = event({
    start: new Date(2026, 10, 3, 23).toISOString(),
    end: new Date(2026, 10, 4).toISOString(),
  });
  expect(onDay(midnight, "2026-11-04")).toBe(false);
});

test("a day's events list all-day ones first, then by start", () => {
  const late = event({
    id: "late",
    start: new Date(2026, 10, 3, 15).toISOString(),
    end: new Date(2026, 10, 3, 16).toISOString(),
  });
  const day = event({
    id: "day",
    all_day: true,
    start: "2026-11-03",
    end: "2026-11-04",
  });
  expect(eventsOn([late, event(), day], "2026-11-03").map((e) => e.id)).toEqual(
    ["day", "e1", "late"],
  );
});

test("an event's times go as UTC instants of the device's day and hour; all-day ends the day after", () => {
  const timed = inputOf({ ...newForm("2026-11-03"), title: " Standup " });
  expect(timed.title).toBe("Standup");
  expect(timed.start).toBe(new Date(2026, 10, 3, 9).toISOString());
  expect(timed.end).toBe(new Date(2026, 10, 3, 10).toISOString());
  const allDay = inputOf({
    ...newForm("2026-11-03"),
    title: "Trip",
    all_day: true,
    end_day: "2026-11-04",
  });
  expect(allDay).toMatchObject({
    start: "2026-11-03",
    end: "2026-11-05",
    all_day: true,
  });
});

test("a form is complete with a title and an end after its start", () => {
  const form = { ...newForm("2026-11-03"), title: "Standup" };
  expect(complete(form)).toBe(true);
  expect(complete({ ...form, title: " " })).toBe(false);
  expect(complete({ ...form, end_time: "08:00" })).toBe(false);
  expect(complete({ ...form, start_time: "9h" })).toBe(false);
  expect(complete({ ...form, all_day: true, end_day: "2026-11-02" })).toBe(
    false,
  );
});

test("an edit sends only what changed", () => {
  const before = formOf(
    event({
      attendees: [{ email: "cedar@example.com", name: "", status: "accepted" }],
    }),
  );
  expect(changes(before, before)).toEqual({});
  expect(changes(before, { ...before, title: "Retro" })).toEqual({
    title: "Retro",
  });
  expect(
    Object.keys(changes(before, { ...before, end_time: "11:00" })),
  ).toEqual(["end"]);
  expect(
    changes(before, {
      ...before,
      attendees: "cedar@example.com, olive@example.com",
    }),
  ).toEqual({ attendees: ["cedar@example.com", "olive@example.com"] });
  expect(
    Object.keys(changes(before, { ...before, all_day: true })).sort(),
  ).toEqual(["all_day", "end", "start"]);
});

test("an all-day event edits with its last day, not the day after", () => {
  const form = formOf(
    event({ all_day: true, start: "2026-11-03", end: "2026-11-05" }),
  );
  expect(form.end_day).toBe("2026-11-04");
  expect(inputOf(form).end).toBe("2026-11-05");
});

test("a message goes to whoever it names, in To, Cc or Bcc", () => {
  const blank = blankDraft("a1");
  expect(addressed(blank)).toBe(false);
  expect(addressed({ ...blank, bcc: "bob@example.com" })).toBe(true);
  expect(addressed({ ...blank, cc: "Carl <carl@example.com>" })).toBe(true);
});

test("a message being written is kept when it holds anything", () => {
  const blank = blankDraft("a1");
  expect(holds(blank, [])).toBe(false);
  expect(holds({ ...blank, cc: "carl@example.com" }, [])).toBe(true);
  expect(holds({ ...blank, bcc: "bob@example.com" }, [])).toBe(true);
  expect(holds(blank, [{ id: "u1" }])).toBe(true);
});
