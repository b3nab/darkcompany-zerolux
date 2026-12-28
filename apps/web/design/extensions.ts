// What the extensions' actions give on the design's kernel: tasks, files, mail, calendars, git.
import { announce } from "./livekit";
const now = Date.now(),
  M = 60_000,
  H = 60 * M,
  D = 24 * H,
  uid = () => crypto.randomUUID();
const day = (d: number, h: number, m = 0) => {
  const at = new Date();
  at.setDate(at.getDate() + d);
  at.setHours(h, m, 0, 0);
  return at.toISOString();
};
const projects = [
  {
    id: "p1",
    source: "here",
    key: "LN",
    name: "Launch",
    description: "Everything for the first public day",
    archived: false,
    url: null,
  },
  {
    id: "p2",
    source: "here",
    key: "APP",
    name: "The app",
    description: "",
    archived: false,
    url: null,
  },
];
const task = (
  id: string,
  project_id: string,
  key: string,
  title: string,
  status: string,
  priority: string,
  assignee: string | null,
  due: string | null = null,
  labels: string[] = [],
) => ({
  id,
  source: "here",
  project_id,
  key,
  title,
  description: "What it is about, with links and files.",
  status,
  priority,
  assignee,
  people: [],
  labels,
  due,
  url: null,
  updated_at: now - H,
  comments: [
    {
      id: `${id}c`,
      by: assignee,
      text: "Started, first version today.",
      at: now - 3 * H,
    },
  ],
});
const tasks = [
  task(
    "t1",
    "p1",
    "LN-4",
    "Answer the first customers",
    "todo",
    "high",
    "nabu",
    day(3, 12).slice(0, 10),
    ["customers"],
  ),
  task(
    "t2",
    "p1",
    "LN-5",
    "Icon for the launch",
    "in_review",
    "medium",
    "marta",
    day(8, 12).slice(0, 10),
  ),
  task(
    "t3",
    "p2",
    "APP-12",
    "One sidebar",
    "in_progress",
    "urgent",
    "flux",
    day(1, 12).slice(0, 10),
    ["design"],
  ),
  task(
    "t4",
    "p2",
    "APP-13",
    "New models in open sessions",
    "in_progress",
    "high",
    "zero",
  ),
  task(
    "t5",
    "p2",
    "APP-9",
    "Main session for each agent",
    "done",
    "none",
    "zero",
  ),
  task("t6", "p1", "LN-2", "Launch page copy", "done", "none", "nabu"),
  task("t7", "p2", "APP-15", "Attachments over 25 MB", "backlog", "low", null),
];
const file = (
  path: string,
  size: number,
  content_type: string,
  created_by: string,
  ago: number,
) => ({
  id: `f:${path}`,
  name: path.split("/").at(-1)!,
  size,
  content_type,
  created_by,
  created_at: now - ago,
  updated_at: now - ago,
  conversation_id: null,
  location: "l1",
  path,
});
const files = [
  file("Press kit.pdf", 4_404_019, "application/pdf", "marta", 5 * D),
  file("sidebar.png", 223_232, "image/png", "flux", 2 * H),
  file("launch-page.md", 6_144, "text/markdown", "nabu", 6 * H),
  file("Brand/logo.svg", 2_048, "image/svg+xml", "marta", 9 * D),
  file("Brand/colors.md", 1_024, "text/markdown", "marta", 9 * D),
  file(
    "Contracts/Partner, second version.pdf",
    812_000,
    "application/pdf",
    "luca",
    1 * D,
  ),
];
const caps = [
  "read",
  "write",
  "share",
  "move",
  "copy",
  "delete",
  "folders",
  "search",
];
const locations = [
  {
    id: "l1",
    name: "ZeroLux HQ",
    provider: "folder",
    config: {},
    capabilities: caps,
    default: true,
    own: false,
    available: true,
  },
  {
    id: "l2",
    name: "Google Drive",
    provider: "drive",
    config: {},
    capabilities: caps,
    default: false,
    own: false,
    available: true,
    signed_in: true,
    account: "ben@darkcompany.os",
  },
];
const account = {
  id: "a1",
  name: "Ben",
  kind: "google",
  address: "ben@darkcompany.os",
  config: {},
  owner: "ben",
  mine: true,
  signed_in: true,
  error: null,
  created_at: now - 40 * D,
  mail: true,
  calendar: true,
  everyone: false,
  members: ["nabu"],
  agents: { mail: "send", calendar: "write" },
  notify: "nabu",
};
const me = { name: "Ben", email: "ben@darkcompany.os" };
const mail = (
  id: string,
  from: string,
  email: string,
  subject: string,
  text: string,
  ago: number,
  unread: boolean,
  over = {},
) => {
  const summary = {
    id: `${id}m`,
    account: "a1",
    folder: "inbox",
    thread: id,
    from: { name: from, email },
    to: [me],
    subject,
    preview: text.replace(/\s+/g, " ").slice(0, 120),
    draft: false,
    date: now - ago,
    unread,
    flagged: false,
    has_attachments: false,
    size: 4000,
    ...over,
  };
  return {
    conversation: {
      id,
      account: "a1",
      subject,
      date: now - ago,
      unread,
      flagged: false,
      has_attachments: false,
      count: 1,
      participants: [{ name: from, email }],
      latest: summary,
      messages: [summary],
      ...over,
    },
    message: {
      ...summary,
      cc: [],
      bcc: [],
      reply_to: [],
      text,
      html: null,
      attachments:
        id === "c1"
          ? [
              {
                index: 0,
                name: "numbers.xlsx",
                content_type: "application/vnd.ms-excel",
                size: 48_000,
              },
            ]
          : [],
      message_id: id,
    },
  };
};
/** Out of the inbox, wherever it went. */
const gone = (ids: string[] = []) => {
  for (const id of ids) {
    const at = mails.findIndex((m) => m.message.id === id);
    if (at >= 0) mails.splice(at, 1);
  }
  return {};
};
const mails = [
  mail(
    "c1",
    "Giulia Rossi",
    "giulia@studioverdi.it",
    "Can we start in January?",
    "Hello Ben,\n\nwe read the page and we would like to begin in the first week of January. Is that possible? The numbers we need are in the file.\n\nGiulia",
    5 * H,
    true,
    { has_attachments: true },
  ),
  mail(
    "c2",
    "Hetzner",
    "billing@hetzner.com",
    "Your invoice for December",
    "Your invoice for December 2026 is ready. Total: 48.20 EUR.",
    8 * H,
    true,
  ),
  mail(
    "c3",
    "Paolo Bianchi",
    "paolo@bianchi.it",
    "Contract, second version",
    "Here is the contract with the two changes we spoke about. If it is fine for you I will sign it tomorrow.",
    26 * H,
    false,
    { flagged: true },
  ),
  mail(
    "c4",
    "GitHub",
    "noreply@github.com",
    "Release published",
    "v0.0.1-alpha.20261227.1 was published.",
    30 * H,
    false,
  ),
];
const event = (
  id: string,
  title: string,
  start: string,
  end: string,
  calendar = "work",
  over = {},
) => ({
  id,
  account: "a1",
  calendar,
  title,
  start,
  end,
  all_day: false,
  location: "",
  description: "",
  attendees: [],
  organizer: me,
  recurring: false,
  url: null,
  link: null,
  answer: null,
  mine: true,
  note: null,
  ...over,
});
const events = [
  event("e1", "Launch check", day(0, 10), day(0, 10, 30), "work", {
    link: "zerolux:meeting",
    attendees: [
      { name: "Marta", email: "marta@darkcompany.os", status: "accepted" },
    ],
  }),
  event("e2", "Icon with Marta", day(0, 15), day(0, 16)),
  event("e3", "First customer", day(1, 11), day(1, 12), "work", {
    attendees: [
      {
        name: "Giulia Rossi",
        email: "giulia@studioverdi.it",
        status: "needsAction",
      },
    ],
  }),
  event("e4", "Numbers with Luca", day(2, 9, 30), day(2, 11)),
  event("e5", "Dentist", day(3, 17), day(3, 18), "home"),
  event("e6", "Release", day(-1, 14), day(-1, 15)),
];
const changes = [
  ["apps/web/src/Console.tsx", 41, 96],
  ["apps/web/src/attach.tsx", 18, 2],
  ["apps/web/src/session-images.test.tsx", 64, 0],
].map(([path, added, removed], i) => ({
  path,
  from: null,
  staged: i === 2 ? "A" : ".",
  unstaged: i === 2 ? "." : "M",
  added,
  removed,
  binary: false,
  conflict: false,
}));
const diff = `diff --git a/apps/web/src/Console.tsx b/apps/web/src/Console.tsx\nindex 1..2 100644\n--- a/apps/web/src/Console.tsx\n+++ b/apps/web/src/Console.tsx\n@@ -1646,6 +1646,10 @@ export function SessionView({\n   return (\n-    <div className="flex min-h-0 flex-1 flex-col">\n+    <div\n+      {...drop.target}\n+      data-dropping={drop.over || undefined}\n+      className="flex min-h-0 flex-1 flex-col"\n+    >\n       {record}\n`;
const commits = [
  ["Offer new models to open sessions", "zero", 5],
  ["Give each agent a main session", "zero", 20],
  ["Words go where you wrote them", "flux", 26],
].map(([subject, author, h], i) => ({
  oid: `${i}abc${i}def0123456789`,
  short: `9aa79${i}f`,
  subject,
  message: subject,
  author,
  at: now - (h as number) * H,
  pushed: i > 0,
  merge: false,
}));
type Do = (input: any) => unknown;
const does: Record<string, Record<string, Do>> = {
  "zerolux.projects": {
    projects: () => ({ projects, errors: [] }),
    sources: () => ({
      sources: [
        {
          id: "here",
          name: "Here",
          tracker: "here",
          config: {},
          own: true,
          available: true,
          capabilities: ["projects", "comments", "labels", "due"],
        },
      ],
    }),
    trackers: () => ({
      trackers: [
        ["linear", "Linear"],
        ["plane", "Plane"],
        ["clickup", "ClickUp"],
      ].map(([tracker, title]) => ({
        tracker,
        title,
        fields: [],
        sign_in: true,
        capabilities: [],
      })),
    }),
    tasks: (i) => ({
      errors: [],
      tasks: tasks.filter(
        (t) => !i.project_id || t.project_id === i.project_id,
      ),
    }),
    task: (i) => tasks.find((t) => t.id === i.id) ?? tasks[0],
    update_task: (i) =>
      Object.assign(
        tasks.find((t) => t.id === i.id)!,
        i,
      ),
    create_task: (i) => {
      const t = {
        ...task(
          uid(),
          i.project_id ?? "p1",
          `LN-${tasks.length + 3}`,
          i.title,
          i.status ?? "todo",
          i.priority ?? "none",
          i.assignee ?? null,
        ),
        comments: [],
      };
      tasks.push(t);
      return t;
    },
    comment: (i) => {
      const t = tasks.find((x) => x.id === i.id)!;
      t.comments.push({ id: uid(), by: "ben", text: i.text, at: Date.now() });
      return t;
    },
    delete_task: (i) => {
      tasks.splice(
        tasks.findIndex((t) => t.id === i.id),
        1,
      );
      return {};
    },
  },
  "zerolux.storage": {
    list: (i) => {
      const at = i.path ? `${i.path}/` : "",
        inside = files
          .filter((f) => f.path.startsWith(at))
          .map((f) => f.path.slice(at.length));
      return {
        entries: [
          ...new Set(
            inside.filter((x) => x.includes("/")).map((x) => x.split("/")[0]!),
          ),
        ]
          .map((name) => ({
            name,
            path: at + name,
            kind: "folder",
            modified: now - 9 * D,
          }))
          .concat(
            inside
              .filter((x) => !x.includes("/"))
              .map((name) => {
                const f = files.find((x) => x.path === at + name)!;
                return {
                  name,
                  path: f.path,
                  kind: "file",
                  size: f.size,
                  modified: f.updated_at,
                  content_type: f.content_type,
                } as never;
              }),
          ),
      };
    },
    create_folder: (i) => {
      files.push(file(`${i.path}/Read me.md`, 120, "text/markdown", "ben", 0));
      return {};
    },
    delete: (i) => {
      for (const path of i.paths ?? [i.path])
        for (let n = files.length - 1; n >= 0; n--)
          if (files[n]!.path === path || files[n]!.path.startsWith(`${path}/`))
            files.splice(n, 1);
      return {};
    },
    files: () => ({ files: [] }),
    locations: () => ({ locations }),
    providers: () => ({
      providers: [
        ["folder", "A folder on this computer"],
        ["drive", "Google Drive"],
        ["s3", "S3"],
      ].map(([provider, title]) => ({
        provider,
        extension: `zerolux.${provider}`,
        title,
        fields: [],
        sign_in: provider === "drive",
        capabilities: caps,
      })),
    }),
    search: (i) => ({
      entries: files
        .filter(
          (f) =>
            i.query && f.name.toLowerCase().includes(i.query.toLowerCase()),
        )
        .map((f) => ({
          name: f.name,
          path: f.path,
          kind: "file",
          size: f.size,
          modified: f.updated_at,
          content_type: f.content_type,
          location: "l1",
        })),
      errors: [],
      next: null,
    }),
  },
  "zerolux.mail": {
    accounts: () => ({ accounts: [account] }),
    kinds: () => ({
      kinds: [
        {
          kind: "google",
          title: "Google",
          description: "Gmail and Google Calendar",
          fields: [],
          sign_in: true,
        },
        {
          kind: "imap",
          title: "Other",
          description: "IMAP, SMTP and CalDAV",
          fields: [],
          sign_in: false,
        },
      ],
    }),
    folders: () => ({
      folders: [
        ["inbox", "Inbox", mails.filter((m) => m.conversation.unread).length],
        ["drafts", "Drafts", null],
        ["sent", "Sent", null],
        ["archive", "Archive", null],
        ["junk", "Spam", null],
        ["trash", "Trash", null],
      ].map(([role, name, unread]) => ({
        id: role,
        name,
        role,
        unread,
        total: null,
      })),
    }),
    threads: () => ({
      threads: mails.map((m) => m.conversation),
      next: null,
      total: mails.length,
      errors: [],
    }),
    thread: (i) => ({
      thread:
        mails.find((m) => m.conversation.id === (i.id ?? i.thread))
          ?.conversation ?? mails[0]!.conversation,
    }),
    message: (i) => ({
      message:
        mails.find((m) => m.message.id === i.id)?.message ?? mails[0]!.message,
    }),
    mark: (i) => {
      for (const m of mails.filter((m) => i.ids?.includes(m.message.id)))
        for (const one of [m.conversation, m.message, m.conversation.latest]) {
          if (i.read !== undefined) one.unread = !i.read;
          if (i.flagged !== undefined) one.flagged = i.flagged;
        }
      return {};
    },
    move: (i) => gone(i.ids),
    delete: (i) => gone(i.ids),
    contacts: () => ({ contacts: [] }),
    events: () => ({
      events,
      calendars: [
        {
          id: "work",
          account: "a1",
          name: "Work",
          color: "#1c93c8",
          writable: true,
          primary: true,
        },
        {
          id: "home",
          account: "a1",
          name: "Home",
          color: "#f59e0b",
          writable: true,
          primary: false,
        },
      ],
      errors: [],
    }),
    calendars: () => ({
      calendars: [
        {
          id: "work",
          account: "a1",
          name: "Work",
          color: "#1c93c8",
          writable: true,
          primary: true,
        },
        {
          id: "home",
          account: "a1",
          name: "Home",
          color: "#f59e0b",
          writable: true,
          primary: false,
        },
      ],
      errors: [],
    }),
  },
  "zerolux.voice": {
    voices: () => ({
      voices: [],
      defaults: {
        it: { voice: "it", name: "Italian", ready: true },
        en: { voice: "en", name: "English", ready: true },
      },
    }),
    standard_voices: () => ({ voices: [] }),
    transcribe: () => ({ text: "Tell me how the test went" }),
    speak: () => ({ audio: "", type: "audio/wav" }),
    design_voice: () => ({ voices: [] }),
  },
  "zerolux.git": {
    status: () => ({
      repo: true,
      unborn: false,
      remote: true,
      operation: null,
      branch: "main",
      head: "9aa796af",
      upstream: "origin/main",
      ahead: 1,
      behind: 0,
      reconcile: null,
      changes,
      discarded: [],
    }),
    count: () => ({ count: changes.length }),
    diff: () => ({ diff }),
    history: () => ({ commits, more: false, base: null }),
    branches: () => ({
      branches: [
        {
          name: "main",
          current: true,
          remote: false,
          at: now,
          subject: commits[0]!.subject,
        },
        {
          name: "one-sidebar",
          current: false,
          remote: false,
          at: now - D,
          subject: "One sidebar",
        },
      ],
    }),
    commit_files: () => ({
      files: changes.map((c) => ({
        path: c.path,
        from: null,
        letter: "M",
        added: c.added,
        removed: c.removed,
      })),
    }),
    pull_request: () => ({ pull_request: null, gh: "ok" }),
  },
};
export const act = (extension: string, name: string, input: any) => {
  const run = does[extension]?.[name];
  const result = run ? run(input ?? {}) : {};
  if (
    ![
      "files",
      "locations",
      "tasks",
      "projects",
      "sources",
      "status",
      "threads",
      "events",
      "accounts",
      "folders",
      "diff",
      "history",
      "count",
      "message",
      "thread",
      "task",
      "trackers",
      "providers",
      "kinds",
    ].includes(name)
  )
    announce({
      type: "extension.event",
      extension,
      event: "changed",
      payload: {},
    });
  return result;
};
const place = {
  type: "object",
  properties: { session_id: { type: "string" }, id: { type: "string" } },
};
export const actions = () =>
  Object.entries(does).flatMap(([extension, all]) =>
    Object.keys(all).map((name) => ({
      extension,
      name,
      title: name.replaceAll("_", " "),
      description: "",
      input: place,
      output: null,
      effects: "write",
    })),
  );
