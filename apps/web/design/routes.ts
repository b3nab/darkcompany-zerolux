// What the design's kernel answers at each address of the real one's API.
import { changeHarness, commandsOf, harnessOf } from "./harness";
import type { SessionEvent } from "@zerolux/chat";
import { Kernel, type Scenario } from "./kernel";
import { act, actions } from "./extensions";
import { readFor } from "./host";
import { announce, coming } from "./livekit";

export const scenario = (window.name.split(":")[1] || "full") as Scenario;
export const kernel = new Kernel(scenario);
const k = kernel,
  now = () => Date.now(),
  H = 3_600_000,
  uid = () => crypto.randomUUID();
const MODELS = {
  "claude-code": [
    ["claude-opus-5-5", "Opus 5.5"],
    ["claude-sonnet-5-6", "Sonnet 5.6"],
    ["claude-haiku-5", "Haiku 5"],
  ],
  codex: [
    ["astra-6.2", "Astra 6.2"],
    ["astra-6.2-mini", "Astra 6.2 mini"],
  ],
  pi: [
    ["claude-opus-5-6", "Claude Opus 5.6"],
    ["claude-sonnet-5-6", "Claude Sonnet 5.6"],
    ["claude-fable-5-2", "Claude Fable 5.2"],
    ["astra-6.2", "Astra 6.2"],
  ],
} as const;
const models = (h: keyof typeof MODELS) =>
  MODELS[h].map(([value, label], i) => ({
    value,
    label,
    description: null,
    default: i === 0,
    resolved_model: value,
    efforts: ["low", "medium", "high", "xhigh"],
    default_effort: "high",
  }));
const editable = {
  "claude-code": ["model", "effort", "permission_mode"],
  codex: [
    "model",
    "effort",
    "approval_policy",
    "sandbox",
    "collaboration_mode",
  ],
  pi: ["model", "effort"],
} as const;
const chosen = new Map<string, Record<string, string | null>>();
const settings = (sid: string) => {
  const s = k.sessions.find((x) => x.id === sid)!;
  return {
    values: chosen.get(sid) ?? {
      model: MODELS[s.harness][0][0],
      effort: "high",
      permission_mode: s.harness === "claude-code" ? "default" : null,
      approval_policy: s.harness === "codex" ? "on-request" : null,
      sandbox: s.harness === "codex" ? "workspace-write" : null,
      collaboration_mode: s.harness === "codex" ? "default" : null,
    },
    models: models(s.harness),
    editable: editable[s.harness],
  };
};
const EXT = (
  eid: string,
  name: string,
  description: string,
  spaces: any[] = [],
  over = {},
) => ({
  id: eid,
  name,
  version: "0.0.1",
  publisher: "zerolux",
  description,
  source: "marketplace",
  dev: false,
  enabled: true,
  running: true,
  error: null,
  dependencies: {},
  parts: ["kernel", "interface"],
  settings: [],
  contributes: { ui: spaces, actions: [], events: [] },
  installed_at: now(),
  updated_at: now(),
  proposed_by: null,
  card: null,
  ...over,
});
const page = (name: string, title: string, icon: string) => ({
  space: "page",
  name,
  title,
  icon,
  view: { kind: "native", entry: `ui/native/${name}.js` },
});
const offNow = new Set<string>(),
  had = new Map<string, any>();
let proposed = true;
const ZL = "https://zerolux.dev/marketplace/index.json",
  DC = "https://extensions.darkcompany.os/index.json",
  OPEN = "https://openshelf.dev/index.json",
  HERE = "file:///Users/ben/.zerolux/marketplace/index.json";
const markets = [
  {
    url: ZL,
    name: "ZeroLux",
    added_at: null as number | null,
    computer: false,
  },
  {
    url: DC,
    name: "Dark Company",
    added_at: now() - 40 * 24 * H,
    computer: false,
  },
  {
    url: OPEN,
    name: "Open Shelf",
    added_at: now() - 9 * 24 * H,
    computer: false,
  },
  { url: HERE, name: null as string | null, added_at: null, computer: true },
];
const card = (summary: string, category: string, keywords: string[] = []) => ({
  summary,
  categories: [category],
  keywords,
  license: "MIT",
  links: null,
  icon: null,
  icon_dark: null,
  media: [],
  readme: null,
  changelog: null,
});
type Offer = [
  index: string,
  id: string,
  name: string,
  about: string,
  category: string,
];
const OFFERS: Offer[] = [
  [
    ZL,
    "zerolux.linear",
    "Linear",
    "Projects in Linear workspaces, live: their teams and issues",
    "projects-tasks",
  ],
  [
    ZL,
    "zerolux.clickup",
    "ClickUp",
    "Projects in ClickUp, live: the lists of its spaces and folders, and their tasks",
    "projects-tasks",
  ],
  [
    ZL,
    "zerolux.plane",
    "Plane",
    "Projects in Plane workspaces, cloud or self-hosted, live: their projects and work items",
    "projects-tasks",
  ],
  [
    ZL,
    "zerolux.drive",
    "Google Drive",
    "Storage locations in Google Drive, live: My Drive, its folders and shared drives",
    "files-storage",
  ],
  [
    ZL,
    "zerolux.s3",
    "S3",
    "Storage locations in S3 buckets, live: Amazon S3, Cloudflare R2, MinIO and the like",
    "files-storage",
  ],
  [
    ZL,
    "zerolux.projects",
    "Tasks",
    "Tasks for people and agents, kept here or in a tracker",
    "projects-tasks",
  ],
  [
    ZL,
    "zerolux.mail",
    "Mail",
    "Email and calendars for people and agents",
    "communication",
  ],
  [
    ZL,
    "zerolux.git",
    "Git",
    "What changed in a session's folder",
    "development",
  ],
  [
    DC,
    "darkcompany.customers",
    "Customers",
    "Who our customers are, what they pay and who wrote to them last",
    "customers-business",
  ],
  [
    DC,
    "darkcompany.releases",
    "Release notes",
    "Writes what changed from the commits, and waits for a yes before it goes out",
    "development",
  ],
  [
    DC,
    "darkcompany.reviews",
    "App reviews",
    "New reviews of our apps, with an answer ready for each",
    "customers-business",
  ],
  [
    OPEN,
    "nori.sentry",
    "Sentry",
    "New errors as they come, each a press away from a session that looks into it",
    "development",
  ],
  [
    OPEN,
    "nori.postgres",
    "Postgres",
    "Ask a database in plain words; your agents can too, reading only",
    "data-analytics",
  ],
  [
    OPEN,
    "lume.notion",
    "Notion",
    "Pages and databases of a Notion workspace, found and read from here",
    "knowledge",
  ],
  [
    OPEN,
    "kite.figma",
    "Figma",
    "Frames beside the session that builds them, and what changed since",
    "development",
  ],
  [
    OPEN,
    "kite.focus",
    "Focus",
    "Holds notices for a while, and tells what came meanwhile",
    "calendar-time",
  ],
  [
    OPEN,
    "ferro.stripe",
    "Stripe",
    "Payments, refunds and disputes, with a widget for the day's total",
    "customers-business",
  ],
  [
    OPEN,
    "ferro.n8n",
    "n8n",
    "Starts your workflows from a message, and tells how they ended",
    "automation",
  ],
];
const made: any[] = [];
const extensions = () =>
  [
    ...base().filter((one) => !had.has(one.id)),
    ...had.values(),
    ...made,
    ...(proposed && k.scenario !== "first" && k.scenario !== "empty"
      ? [
          EXT(
            "ben.standup",
            "Standup",
            "Each morning, what everyone did yesterday, in the Team chat",
            [],
            {
              publisher: "ben",
              enabled: false,
              running: false,
              proposed_by: "zero",
              card: card("", "communication"),
              parts: ["process"],
            },
          ),
        ]
      : []),
  ].map((one) =>
    offNow.has(one.id) ? { ...one, enabled: false, running: false } : one,
  );
const base = () =>
  k.scenario === "first"
    ? []
    : [
        EXT(
          "zerolux.projects",
          "Tasks",
          "Tasks for people and agents, kept here or in a tracker",
          [
            page("projects", "Tasks", "list-todo"),
            { ...page("tasks", "Tasks", "list-checks"), space: "session" },
            { ...page("message", "New task", "list-plus"), space: "message" },
          ],
        ),
        EXT(
          "zerolux.storage",
          "Storage",
          "The workspace's files where they are",
          [
            page("files", "Files", "folder"),
            { ...page("shared", "Files", "folder"), space: "chat" },
          ],
        ),
        EXT(
          "zerolux.mail",
          "Mail",
          "Email and calendars for people and agents",
          [
            page("mail", "Mail", "mail"),
            page("calendar", "Calendar", "calendar-days"),
          ],
        ),
        EXT("zerolux.git", "Git", "What changed in a session's folder", [
          {
            ...page("changes", "Git", "git-branch"),
            space: "session",
            badge: "count",
          },
        ]),
        EXT("zerolux.voice", "Voice", "Speech to text and agents' voices"),
      ];
/** What one says to the voice line, one after the other, and what it says back. */
const says = [
  "Try it with a longer task, then tell me what changed",
  "Good. And the phone?",
  "Yes, go on",
];
let said = 0;
const spoken = (what: string, input: { text?: string }) => {
  if (what === "transcribe") return { text: says[said++ % says.length] };
  if (what === "voices")
    return { voices: [], defaults: { en: true, it: true } };
  if (what === "speak_default")
    return {
      audio: "AA==",
      type: "audio/wav",
      language: "en",
      seconds: readFor(input.text ?? ""),
    };
  return {};
};
const host = (hid: string, name: string, over = {}) => ({
  id: hid,
  name,
  person_id: "ben",
  open: false,
  created_at: now(),
  seen_at: now(),
  here: false,
  joined: true,
  online: true,
  ...over,
});
const hosts = () => [
  host("mac", "MacBook-Pro", { here: true }),
  ...(k.scenario === "first" || k.scenario === "empty"
    ? []
    : [
        host("studio", "Studio Mac", { open: true }),
        host("linux", "Build box", { online: false, seen_at: now() - 5 * H }),
      ]),
];
const natives = () =>
  k.scenario === "first" || k.scenario === "empty"
    ? []
    : [
        {
          id: "nat1",
          harness: "claude-code",
          title: "Tidy the shell scripts",
          workspace: "/Users/ben/dotfiles",
          last_activity_at: now() - 4 * 60_000,
          native_session_id: "nn1",
          availability: "attachable",
          can_create_context: true,
          reason: null,
        },
        {
          id: "nat2",
          harness: "codex",
          title: "Port the parser",
          workspace: "/Users/ben/github/parser",
          last_activity_at: now() - 26 * H,
          native_session_id: "nn2",
          availability: "attachable",
          can_create_context: true,
          reason: null,
        },
      ];
const lanes = () => {
  const at = (h: number) => now() - h * H,
    seg = (kind: string, a: number, b: number | null) => ({
      kind,
      from: at(a),
      to: b === null ? null : at(b),
    });
  return k.scenario === "first" || k.scenario === "empty"
    ? {}
    : {
        zero: [
          seg("working", 14, 9),
          seg("asks", 9, 8.4),
          seg("working", 8.4, 5),
          seg("failed", 2.5, 2.3),
          seg("working", 1.2, null),
        ],
        flux: [
          seg("working", 11, 7),
          seg("idle", 7, 1.1),
          seg("working", 1.1, null),
        ],
        vega: [seg("working", 6, 1.6)],
        nabu: [seg("working", 7, 6), seg("asks", 0.2, null)],
        ben: [seg("working", 10, 6), seg("working", 1, null)],
      };
};
/** What each session did before its record begins, in hours ago, and what its record says. */
const PAST: Record<string, [number, number][]> = {
  drag: [
    [2.4, 1.9],
    [1.5, 1.2],
  ],
  models: [
    [13, 9.2],
    [8.6, 7.1],
    [6.2, 5.4],
    [3.6, 2.9],
    [2.2, 1.7],
  ],
  sidebar: [
    [9, 6.5],
    [5.1, 3.2],
    [2.6, 1.9],
  ],
  relink: [
    [4.4, 3.8],
    [1.3, 1.05],
  ],
  copy: [
    [7.4, 6.2],
    [5.4, 5.1],
  ],
  invoices: [[3.2, 2.7]],
  release: [
    [12, 11.4],
    [5.6, 4.9],
  ],
  phone: [
    [8, 5.9],
    [4.2, 3.1],
  ],
  landing: [[6.6, 5.8]],
  attach: [[9.6, 7.7]],
};
/** What each did on the days before: the same each time it is read. */
const HISTORY: Record<string, [bouts: number, nights: boolean]> = {
  drag: [2, false],
  models: [4, true],
  release: [2, true],
  sidebar: [3, false],
  tabs: [1, false],
  phone: [3, true],
  relink: [2, false],
  copy: [2, false],
  invoices: [1, false],
  landing: [2, false],
  attach: [1, false],
  tax: [1, false],
};
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
function before(sid: string, from: number) {
  const [bouts, nights] = HISTORY[sid] ?? [0, false];
  let seed = [...sid].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) >>> 0;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const list: { kind: string; from: number; to: number }[] = [];
  for (let day = 1; day <= 60; day++) {
    const base = midnight(k.began) - day * 24 * H;
    const weekend = [0, 6].includes(new Date(base).getDay());
    const many = Math.round(bouts * next() * (weekend ? 0.5 : 1.4));
    let at =
      base + (nights && next() > 0.5 ? next() * 5 : 8.5 + next() * 3) * H;
    for (let i = 0; i < many; i++) {
      const long = (0.2 + next() * next() * 3.4) * H;
      if (at + long > base + 24 * H) break;
      list.push({ kind: "working", from: at, to: at + long });
      if (next() > 0.8)
        list.push({
          kind: "asks",
          from: at + long,
          to: at + long + (0.1 + next() * 0.7) * H,
        });
      else if (next() > 0.93)
        list.push({ kind: "failed", from: at + long, to: at + long });
      at += long + (0.6 + next() * 3) * H;
    }
  }
  return list.filter((one) => one.to > from);
}
const strokes = (from = 0) => {
  const out: Record<
    string,
    { kind: string; from: number; to: number | null }[]
  > = {};
  for (const s of k.sessions) {
    const list: { kind: string; from: number; to: number | null }[] = (
      PAST[s.id] ?? []
    ).map(([a, b]) => ({
      kind: "working",
      from: k.began - a * H,
      to: k.began - b * H,
    }));
    let open: number | undefined;
    for (const e of k.records.get(s.id)?.events ?? []) {
      const at = Date.parse(e.time!);
      if (e.type === "turn_started") open ??= at;
      if (e.type === "turn_ended" && open !== undefined) {
        list.push({
          kind: "working",
          from: Math.max(open, at - 50 * 60_000),
          to: at,
        });
        if ((e as any).status === "error")
          list.push({ kind: "failed", from: at, to: at });
        open = undefined;
      }
    }
    const ask = k.approvals.find(
      (a) => a.session_id === s.id && a.status === "pending",
    );
    if (ask) {
      list.push(
        {
          kind: "working",
          from: Math.max(open ?? 0, ask.created_at - 35 * 60_000),
          to: ask.created_at,
        },
        { kind: "asks", from: ask.created_at, to: null },
      );
    } else if (s.activity === "working")
      list.push({
        kind: "working",
        from: Math.max(open ?? s.output_at ?? now(), now() - 40 * 60_000),
        to: null,
      });
    else if (s.last_turn === "error" && !list.some((x) => x.kind === "failed"))
      list.push({ kind: "failed", from: s.output_at!, to: s.output_at! });
    out[s.id] = [...before(s.id, from), ...list];
  }
  const chats: Record<string, number[]> = {};
  for (const [cid, list] of k.messages)
    chats[cid] = list.map((m) => m.created_at);
  for (const c of k.conversations)
    if (!chats[c.id]?.length && c.last_message)
      chats[c.id] = [c.last_message.created_at];
  return { sessions: out, chats };
};
const limit = (kind: string, percent: number, h: number | null, over = {}) => ({
  kind,
  group: kind === "session" ? "session" : "weekly",
  label: null as string | null,
  percent,
  resets_at: h === null ? null : now() + h * H,
  severity: percent >= 90 ? "critical" : percent >= 75 ? "warning" : "normal",
  active: null,
  ...over,
});
const plan = (
  sid: string,
  provider: string,
  name: string,
  limits: ReturnType<typeof limit>[],
  over = {},
) => ({
  id: sid,
  provider,
  plan: name.toLowerCase(),
  plan_name: name,
  account: "ben@darkcompany.os",
  allowed: true,
  limits,
  extra_usage: null as any,
  credits: null as any,
  resets: null as any,
  updated_at: now(),
  error: null as string | null,
  ...over,
});
const claudes = (all: number, code: number, chats: number, cowork: number) => ({
  parts: [
    { id: "claude_code", name: "Claude Code", percent: code },
    { id: "chat", name: "Chats", percent: chats },
    { id: "cowork", name: "Cowork", percent: cowork },
    { id: "other", name: "Other", percent: all - code - chats - cowork },
  ],
});
/** Ninety days of made-up tokens, fewer at the weekend. */
const dates = Array.from({ length: 90 }, (_, i) => {
  const at = new Date(now() - (89 - i) * 24 * H);
  const wave = 0.55 + 0.45 * Math.sin(i * 1.7) * Math.cos(i * 0.6);
  const rest = [0, 6].includes(at.getDay()) ? 0.18 : 1;
  return {
    date: [at.getFullYear(), at.getMonth() + 1, at.getDate()]
      .map((n) => String(n).padStart(2, "0"))
      .join("-"),
    tokens: Math.round(9_000_000 * wave * rest * (0.5 + i / 120)),
  };
});
const reset = (id: string, days: number) => ({
  id,
  kind: "codex_rate_limits",
  title: "Full reset",
  description: "Reset your current usage limits",
  expires_at: now() + days * 24 * H,
});
const PLANS = [
  plan(
    "claude",
    "claude",
    "Max",
    [
      limit("session", 62, 2, { active: true }),
      limit("weekly_all", 38, 70, claudes(38, 31, 4, 3)),
      limit("weekly_scoped", 21, 70, { label: "Fable", of_week: 50 }),
    ],
    {
      extra_usage: {
        enabled: true,
        used: 1240,
        limit: 5000,
        currency: "EUR",
        percent: 25,
        balance: 1860,
      },
      drivers: {
        day: {
          habits: [
            { id: "long_context", percent: 48 },
            { id: "subagent_heavy", percent: 12 },
          ],
          items: [
            { kind: "agent", name: "Explore", percent: 14 },
            { kind: "mcp_server", name: "zerolux", percent: 9 },
          ],
        },
        week: {
          habits: [
            { id: "long_context", percent: 41 },
            { id: "high_parallel", percent: 27 },
            { id: "cache_miss", percent: 11 },
          ],
          items: [
            { kind: "agent", name: "Explore", percent: 18 },
            { kind: "skill", name: "unslop", percent: 7 },
            { kind: "mcp_server", name: "zerolux", percent: 6 },
            { kind: "plugin", name: "figma", percent: 2 },
          ],
        },
      },
    },
  ),
  plan(
    "chatgpt",
    "chatgpt",
    "Pro 100",
    [limit("weekly_all", 44, 96, { window_minutes: 10_080 })],
    {
      resets: { available: 2, credits: [reset("r1", 1.6), reset("r2", 12)] },
      activity: { days: dates, peak: 11_800_000, streak: 23 },
    },
  ),
];
// As many as one can have, and each in another state: a second account, no five hours, a limit
// reached, a model's own limit, a reading that failed.
if (scenario === "many")
  PLANS.push(
    plan(
      "claude-work",
      "claude",
      "Ultra",
      [
        limit("weekly_all", 81, 30, claudes(81, 70, 8, 2)),
        limit("weekly_scoped", 100, 30, { label: "Fable", of_week: 50 }),
      ],
      {
        account: "studio@darkcompany.os",
        extra_usage: {
          enabled: false,
          used: null,
          limit: null,
          currency: null,
          percent: null,
        },
      },
    ),
    plan(
      "chatgpt-work",
      "chatgpt",
      "Plus",
      [
        limit("session", 100, 1.3, { window_minutes: 300 }),
        limit("weekly_all", 57, 60, { window_minutes: 10_080 }),
        limit("weekly_scoped", 12, 60, {
          label: "GPT-6.3 Astra",
          window_minutes: 10_080,
        }),
      ],
      {
        account: "studio@darkcompany.os",
        credits: { balance: "1240", unlimited: false },
        resets: { available: 0, credits: [] },
        activity: { days: dates.slice(-20), peak: 6_100_000, streak: 4 },
        updated_at: now() - 26 * 60_000,
        error: "ChatGPT did not answer",
      },
    ),
  );
const subs = () => (["empty", "first"].includes(scenario) ? [] : PLANS);
/** A reset used: the limits it covers are full, and the week starts over from now. */
const redeem = (id: string, credit?: string) => {
  const one = PLANS.find((x) => x.id === id)!;
  if (!one.resets?.available) return { outcome: "no_credit" };
  const covered = one.limits.filter((x) => !x.label);
  if (covered.every((x) => x.percent === 0))
    return { outcome: "nothing_to_reset" };
  for (const x of covered)
    Object.assign(x, {
      percent: 0,
      severity: "normal",
      resets_at: now() + (x.group === "session" ? 5 : 7 * 24) * H,
    });
  one.resets = {
    available: one.resets.available - 1,
    credits: one.resets.credits.filter((x: any, i: number) =>
      credit ? x.id !== credit : i,
    ),
  };
  return { outcome: "reset" };
};
const FILES = [
  "apps/web/src/Console.tsx",
  "apps/web/src/attach.tsx",
  "apps/web/src/components/composer.tsx",
  "apps/web/src/session-images.test.tsx",
  "README.md",
  "packages/chat/src/chat.ts",
];
const find = (sid: string) => k.sessions.find((x) => x.id === sid);
const replies = [
  "I looked at it. The change is small and in one place; I made it and the tests pass.",
  "Done. I tried it from start to end and it holds.",
  "Two ways are possible. I took the simpler one, and left the other written down.",
];
let turn = 0;
/** The session as a page, as a harness that makes one of it would: its words. */
function pageOf(sid: string) {
  const title = find(sid)!.title;
  const words = (k.records.get(sid)?.events ?? []).flatMap((e: any) =>
    e.type === "input" || e.type === "text"
      ? [
          `<p${e.type === "input" ? ' class="you"' : ""}>${e.text.replace(/[&<]/g, (c: string) => (c === "&" ? "&amp;" : "&lt;"))}</p>`,
        ]
      : [],
  );
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:16px/1.6 system-ui;max-width:44rem;margin:3rem auto;white-space:pre-wrap}.you{font-weight:600}</style><h1>${title}</h1>${words.join("")}`;
}
/** What changing its harness does to its record besides. */
function changed(sid: string, to: any) {
  const s = find(sid)!,
    record = k.records.get(sid)!;
  if (to.aside) {
    const open = [...record.events]
      .reverse()
      .find((e) => e.type === "tool_call") as any;
    const command = open?.input?.command ?? "a command";
    record.add({
      type: "tool_result",
      id: open.id,
      output: "It goes on in the background.",
      error: false,
    } as any);
    k.background.set(sid, [
      ...(k.background.get(sid) ?? []),
      {
        id: uid(),
        session_id: sid,
        command,
        folder: s.workspace,
        status: "running",
        exit_code: null,
        started_at: now() - 6 * 60_000,
        ended_at: null,
        told_at: null,
        error: null,
      },
    ]);
    announce({
      type: "background_command.changed",
      session_id: sid,
      background_command_id: uid(),
      status: "running",
    });
    k.live.get(sid).items = [];
    k.answer(
      sid,
      "The tests go on beside. Meanwhile I am writing the line that shows where the images will go.",
    );
  }
  if (to.branch) {
    const next = changeHarness(sid, s.harness, to);
    record.add({ type: "input_edited", before: to.branch.at } as any);
    const at = record.end;
    const [ask, answer] =
      to.branch.to === 1
        ? [
            "Rename the invoices of December by date.",
            "All 31 are renamed by date. The names of the clients are not in them.",
          ]
        : [
            "Rename the invoices of December by date and client, and tell me what is missing.",
            "All 31 are renamed. Two are doubles of the same invoice, and **Rossi** has none for December, though there is one every other month.",
          ];
    record.add({ type: "input", text: ask, chat: null, delivery: null } as any);
    record.add({ type: "turn_started" } as any);
    record.add({ type: "text", text: answer } as any);
    record.add({ type: "turn_ended", status: "completed" } as any);
    k.tail(sid, { output_at: now(), summary: answer });
    next.branches = next.branches!.map((one) => ({ ...one, at }));
    return next;
  }
  return changeHarness(sid, s.harness, to);
}
/** Words given to a session: its record has them, and it answers. */
function input(sid: string, body: any) {
  const s = find(sid)!,
    live = k.live.get(sid);
  // A command of the person's own: it runs, and what came out stays in the record.
  if (body.text?.startsWith("!")) {
    const command = body.text.slice(1).trim(),
      call = uid();
    k.records.get(sid)!.add({
      type: "tool_call",
      id: call,
      name: "Bash",
      input: { command, description: "Run by you" },
    } as any);
    k.tail(sid, { output_at: now() });
    setTimeout(() => {
      k.records.get(sid)!.add({
        type: "tool_result",
        id: call,
        output: /status/.test(command)
          ? " M apps/web/src/Console.tsx\n M apps/web/src/attach.tsx\n?? apps/web/src/session-images.test.tsx"
          : "done",
        error: false,
      } as any);
      k.tail(sid, { output_at: now() });
    }, 700);
    return {};
  }
  if (
    s.activity === "working" &&
    body.mode !== "steer" &&
    body.mode !== "interrupt"
  ) {
    const item = {
      id: uid(),
      text: body.text,
      images: (body.images ?? []).map((i: any) => ({
        media_type: i.media_type,
      })),
      created_at: now(),
      author_id: "ben",
    };
    (k.queues.get(sid) ?? k.queues.set(sid, []).get(sid)!).push(item);
    announce({ type: "session.queue", session_id: sid });
    return { queued: item };
  }
  const kept = uid(),
    words = body.text ?? "";
  if (body.mode === "interrupt") {
    live.items = [];
  }
  k.records.get(sid)!.add({
    type: "input",
    text: words,
    images: body.images?.length,
    kept: [kept],
    chat: null,
    delivery: null,
  } as any);
  if (s.activity !== "working")
    k.records.get(sid)!.add({ type: "turn_started" } as any);
  Object.assign(s, { archived_at: null, last_error: null, last_failure: null });
  if (s.title === "New session")
    s.title = words.split("\n")[0].slice(0, 60) || "New session";
  k.answer(sid, replies[turn++ % replies.length]!, [
    { type: "thinking", text: "Look at what is there first." } as any,
  ]);
  return { kept };
}
const space = (wid: string, name: string) => ({
  id: wid,
  name,
  base: `/w/${wid}`,
  owner: true,
});
const account = {
  made: k.scenario !== "first",
  in: k.scenario !== "first" && k.scenario !== ("signin" as Scenario),
  user: { id: "u1", name: "Ben", email: "ben@darkcompany.os" },
  spaces:
    k.scenario === "first"
      ? ([] as ReturnType<typeof space>[])
      : [
          space("hq", k.name),
          space("shop", "Shopify apps"),
          space("book", "Book village"),
        ],
};
// Kept through a page's reload, as the real kernel keeps it.
const saved = JSON.parse(sessionStorage.getItem("design-account") ?? "null");
if (saved) {
  Object.assign(account, saved.account);
  k.name = saved.name;
  k.onboarding = false;
  k.actors[0]!.name = account.user.name;
}
const keepAccount = () =>
  sessionStorage.setItem(
    "design-account",
    JSON.stringify({ account, name: k.name }),
  );
type Handler = (m: string[], body: any, url: URL, method: string) => unknown;
if (scenario === "full" || scenario === "many")
  made.push({
    ...EXT(
      "ben.office",
      "Office hours",
      "Who is in the office today, and who comes tomorrow",
    ),
    version: "0.3.0",
    publisher: "ben",
    dev: true,
    source: "~/extensions/office",
    card: card("", "calendar-time"),
  });
const terminals: any[] = [];
const HOME = `design-home:${k.scenario}`;
let home: { revision: number; items: unknown[] | null } = JSON.parse(
  localStorage.getItem(HOME) ?? '{"revision":0,"items":null}',
);
const routes: [RegExp, Handler][] = [
  [
    /^\/health$/,
    () => ({
      status: "ok",
      version: "0.0.1-alpha.20261228.1",
      api_version: 1,
      capabilities: [
        "chat-v1",
        "people-v1",
        "byoh-v1",
        "owner-onboarding-v1",
        "meetings-v1",
        "workspaces-v1",
        "instance-auth-v1",
        "auth-v1",
      ],
      instance: { id: "design" },
      workspace: { id: "hq", name: k.name },
      computer: "MacBook-Pro",
      auth: { setup_required: !account.made },
    }),
  ],
  [
    /^\/auth\/get-session$/,
    () => (account.in ? { user: account.user, session: { id: "s1" } } : null),
  ],
  [
    /^\/auth\/(identity|claim)$/,
    () => ({
      user: account.user,
      setup_required: false,
      actor_id: "ben",
      owner: true,
    }),
  ],
  [
    /^\/auth\/sign-up\/email$/,
    (_, b) => {
      account.made = account.in = true;
      account.user = { id: "u1", name: b.name, email: b.email };
      k.actors[0]!.name = b.name;
      k.onboarding = false;
      return { user: account.user };
    },
  ],
  [
    /^\/auth\/sign-in\/email$/,
    () => {
      account.in = true;
      return { user: account.user };
    },
  ],
  [
    /^\/auth\/sign-out$/,
    () => {
      account.in = false;
      return {};
    },
  ],
  [
    /^\/auth\/list-sessions$/,
    () => [
      {
        id: "s1",
        token: "t1",
        userAgent: "Mozilla/5.0 (Macintosh) ZeroLux",
        createdAt: new Date(now() - 9e8),
        updatedAt: new Date(),
      },
      {
        id: "s2",
        token: "t2",
        userAgent: "ZeroLux iPhone",
        createdAt: new Date(now() - 5e8),
        updatedAt: new Date(now() - 4e6),
      },
    ],
  ],
  [
    /^\/auth\/invites\//,
    () => ({
      invitation: {
        workspace: { id: "hq", name: k.name },
        invited_by: "Marta",
        expires_at: null,
      },
    }),
  ],
  [
    /^\/workspaces$/,
    (_, b) => {
      if (b) {
        const w = {
          id: account.spaces.length ? uid() : "hq",
          name: b.name,
          base: "",
          owner: true,
        };
        w.base = `/w/${w.id}`;
        account.spaces.push(w);
        if (w.id === "hq") k.name = b.name;
        return { workspace: w };
      }
      return { workspaces: account.spaces };
    },
  ],
  [
    /^\/workspace$/,
    (_m, _b, url) => ({
      workspace: {
        id: "hq",
        name:
          (
            { shop: "Shopify apps", book: "Book village" } as Record<
              string,
              string
            >
          )[url.pathname.split("/")[2] ?? ""] ?? k.name,
        created_at: 0,
      },
      actors: k.actors,
      onboarding_required: k.onboarding,
    }),
  ],
  [
    /^\/onboarding\/owner$/,
    (_, b) => {
      k.actors[0]!.name = b.name;
      k.onboarding = false;
      return k.actors[0];
    },
  ],
  [/^\/livekit\/token$/, () => ({ url: "ws://design", token: "design" })],
  [
    /^\/sessions$/,
    (_, b) => {
      if (!b) return { sessions: k.sessions };
      const a =
        b.actor_id ??
        (b.name
          ? k.actors.push({
              ...k.actors[0]!,
              id: b.name,
              name: b.name,
              kind: "agent",
              owner_id: "ben",
              harness: b.harness,
              folder: b.workspace,
            } as any) && b.name
          : null);
      const s = k.session({
        id: uid(),
        harness: b.harness,
        title: "New session",
        workspace: b.workspace,
        actor_id: a,
        created_at: now(),
        output_at: null,
        seen_at: now(),
        last_turn: null,
        summary: null,
      } as any);
      if (b.model)
        chosen.set(s.id, {
          ...settings(s.id).values,
          model: b.model,
          effort: b.effort ?? "high",
        });
      announce({ type: "session.changed", session_id: s.id });
      return { session: s, actor: k.actors.find((x) => x.id === a) ?? null };
    },
  ],
  [
    /^\/sessions\/(native|discover)$/,
    () => ({ sessions: natives(), errors: [] }),
  ],
  [
    /^\/sessions\/native\/([^/]+)\/(events|output).*$/,
    (m) => ({
      session_id: m[1],
      harness: "claude-code",
      events: [
        {
          at: 100,
          time: new Date(now() - 6e5).toISOString(),
          type: "input",
          text: "Tidy the shell scripts.",
          chat: null,
          delivery: null,
        },
        {
          at: 200,
          time: new Date(now() - 5e5).toISOString(),
          type: "text",
          text: "They are in one folder now, each with a line saying what it does.",
        },
      ],
      first: 0,
      next: 300,
      end: 300,
    }),
  ],
  [
    /^\/sessions\/attach$/,
    (_, b) => {
      const nat = natives().find((x) => x.id === b.discovered_session_id)!;
      const s =
        find(`at-${nat.id}`) ??
        k.session({
          id: `at-${nat.id}`,
          harness: nat.harness as any,
          title: nat.title,
          workspace: nat.workspace,
          origin: "attached",
        });
      announce({ type: "session.changed", session_id: s.id });
      return { actor: null, session: s };
    },
  ],
  [
    /^\/sessions\/catalog/,
    (_, __, url) => {
      const h = (url.searchParams.get("harness") ??
        "claude-code") as keyof typeof MODELS;
      return { models: models(h), editable: editable[h], capabilities: [] };
    },
  ],
  [
    /^\/sessions\/search/,
    (_, __, url) => {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      return {
        truncated: false,
        next: null,
        results: k.sessions
          .flatMap((s) =>
            k.records
              .get(s.id)!
              .events.filter(
                (e: any) =>
                  ["input", "text"].includes(e.type) &&
                  e.text.toLowerCase().includes(q),
              )
              .map((e: any) => ({
                session_id: s.id,
                title: s.title,
                harness: s.harness,
                at: e.at,
                time: e.time,
                kind: e.type,
                snippet: e.text.slice(0, 140),
              })),
          )
          .slice(0, 30),
      };
    },
  ],
  [
    /^\/sessions\/([^/]+)\/events(?:\/(\d+))?$/,
    (m, _, url) => {
      const r = k.records.get(m[1]!),
        all = r?.events ?? [],
        after = Number(url.searchParams.get("after") ?? -1);
      const events: SessionEvent[] =
        after > 0 ? all.filter((e) => e.at >= after) : all;
      return {
        session_id: m[1],
        harness: find(m[1]!)?.harness,
        events,
        first: 0,
        next: r?.end ?? 0,
        end: r?.end ?? 0,
      };
    },
  ],
  [/^\/sessions\/([^/]+)\/live$/, (m) => k.live.get(m[1]!)],
  [
    /^\/sessions\/([^/]+)\/queue$/,
    (m) => ({
      queue: k.queues.get(m[1]!) ?? [],
      items: k.queues.get(m[1]!) ?? [],
    }),
  ],
  [
    /^\/sessions\/([^/]+)\/queue\/order$/,
    (m, b) => {
      const q = k.queues.get(m[1]!)!;
      k.queues.set(
        m[1]!,
        (b.order ?? b.ids ?? [])
          .map((i: string) => q.find((x) => x.id === i))
          .filter(Boolean),
      );
      announce({ type: "session.queue", session_id: m[1] });
      return {};
    },
  ],
  [
    /^\/sessions\/([^/]+)\/queue\/([^/]+)(\/send)?$/,
    (m, b, _, method) => {
      const q = k.queues.get(m[1]!)!,
        i = q.findIndex((x) => x.id === m[2]);
      if (method === "PATCH" || b?.text) q[i] = { ...q[i], text: b.text };
      else {
        const [one] = q.splice(i, 1);
        if (m[3] && one) input(m[1]!, { text: one.text, mode: "steer" });
      }
      announce({ type: "session.queue", session_id: m[1] });
      return {};
    },
  ],
  [/^\/sessions\/([^/]+)\/input$/, (m, b) => input(m[1]!, b)],
  [
    /^\/sessions\/([^/]+)\/interrupt$/,
    (m) => {
      k.live.get(m[1]!).items = [];
      k.records
        .get(m[1]!)!
        .add({ type: "turn_ended", status: "interrupted" } as any);
      k.tail(m[1]!, { activity: "idle", last_turn: "interrupted" });
      return {};
    },
  ],
  [
    /^\/sessions\/([^/]+)\/settings$/,
    (m, b) => {
      if (b) {
        chosen.set(m[1]!, { ...settings(m[1]!).values, ...b });
        announce({ type: "session.changed", session_id: m[1] });
      }
      return settings(m[1]!);
    },
  ],
  [
    /^\/sessions\/([^/]+)\/produced$/,
    (m) => ({
      files:
        m[1] === "drag"
          ? [
              {
                path: "apps/web/src/Console.tsx",
                change: "modified",
                at: now() - 24 * 60_000,
                session_id: "drag",
                folder: "/Users/ben/github/zerolux",
              },
            ]
          : m[1] === "sidebar"
            ? [
                {
                  path: "design/sidebar.md",
                  change: "added",
                  at: now() - 70 * 60_000,
                  session_id: "sidebar",
                  folder: "/Users/ben/github/zerolux",
                },
              ]
            : [],
      complete: true,
    }),
  ],
  [
    /^\/sessions\/([^/]+)\/subagents$/,
    (m) => ({
      subagents:
        m[1] === "drag"
          ? [
              {
                id: "sub1",
                name: null,
                description: "Find who else listens for a drop",
                kind: "Explore",
                tool_call_id: null,
                parent_id: null,
                updated_at: now() - 5 * 60_000,
              },
            ]
          : [],
    }),
  ],
  [
    /^\/background-commands\/([^/]+)$/,
    (m, _, url) => {
      const one = [...k.background.values()].flat().find((x) => x.id === m[1]);
      const after = Number(url.searchParams.get("after") ?? 0);
      const output = /storybook/.test(one?.command)
        ? "Storybook is ready\n  http://localhost:6006\n"
        : /--watch/.test(one?.command)
          ? "✓ one image over the messages [31ms]\n✓ two images keep their order [28ms]\n"
          : "ready in 212 ms\n  http://localhost:5173\n";
      return {
        background_command: one,
        output: {
          start: after,
          text: output.slice(after),
          next: output.length,
          end: output.length,
        },
      };
    },
  ],
  [
    /^\/background-commands\/([^/]+)\/stop$/,
    (m) => {
      const one = [...k.background.values()].flat().find((x) => x.id === m[1]);
      Object.assign(one, { status: "stopped", ended_at: now() });
      return { background_command: one };
    },
  ],
  [
    /^\/sessions\/([^/]+)\/background-commands$/,
    (m, b) =>
      b
        ? (k.background.set(m[1]!, [
            ...(k.background.get(m[1]!) ?? []),
            {
              id: uid(),
              session_id: m[1],
              command: b.command,
              folder: find(m[1]!)!.workspace,
              status: "running",
              exit_code: null,
              started_at: now(),
              ended_at: null,
              told_at: null,
              error: null,
            },
          ]),
          { background_command: k.background.get(m[1]!)!.at(-1) })
        : {
            commands: k.background.get(m[1]!) ?? [],
            background_commands: k.background.get(m[1]!) ?? [],
          },
  ],
  [/^\/sessions\/([^/]+)\/schedules$/, () => ({ schedules: [] })],
  [/^\/sessions\/([^/]+)\/triggers$/, () => ({ triggers: [] })],
  [/^\/schedules$/, () => ({ schedules: [] })],
  [
    /^\/sessions\/([^/]+)\/commands$/,
    (m) => ({ commands: commandsOf(m[1]!, find(m[1]!)!.harness) }),
  ],
  [
    /^\/sessions\/([^/]+)\/harness$/,
    (m, b) => (b ? changed(m[1]!, b) : harnessOf(m[1]!, find(m[1]!)!.harness)),
  ],
  [/^\/sessions\/([^/]+)\/harness\/page$/, (m) => ({ text: pageOf(m[1]!) })],
  [
    /^\/sessions\/([^/]+)\/files$/,
    (_, __, url) => ({
      files: FILES.filter((x) =>
        x
          .toLowerCase()
          .includes((url.searchParams.get("query") ?? "").toLowerCase()),
      ),
      truncated: false,
    }),
  ],
  [
    /^\/sessions\/([^/]+)\/file$/,
    (_, __, url) => ({
      path: url.searchParams.get("path"),
      text: "export function useDrop(add: (files: File[]) => void) {\n  // The whole session takes them.\n}\n",
      size: 90,
      truncated: false,
    }),
  ],
  [
    /^\/sessions\/([^/]+)\/terminals$/,
    (m, b) => {
      if (b)
        terminals.push({
          id: uid(),
          session_id: m[1]!,
          folder: find(m[1]!)?.workspace ?? "~",
          cols: b.cols ?? 80,
          rows: b.rows ?? 24,
          end: 0,
          exit_code: null,
          ended: false,
          text: "web % ",
        });
      const mine = terminals.filter((one) => one.session_id === m[1]);
      return b ? { terminal: mine.at(-1) } : { terminals: mine };
    },
  ],
  [
    /^\/terminals\/([^/]+)(?:\/(input|resize))?$/,
    (m, b, url, method) => {
      const one = terminals.find((x) => x.id === m[1])!;
      if (method === "DELETE") {
        terminals.splice(terminals.indexOf(one), 1);
        return {};
      }
      if (m[2] === "resize") return { terminal: Object.assign(one, b) };
      if (m[2] === "input") {
        const said = String(b.data);
        one.text +=
          said === "\r"
            ? `\r\n${/ls\s*$/.test(one.text) ? "package.json  src  design\r\n" : ""}web % `
            : said === "\x7f"
              ? "\b \b"
              : said;
        one.end = one.text.length;
        announce({
          type: "terminal.output",
          terminal_id: one.id,
          session_id: one.session_id,
          end: one.end,
          ended: false,
        });
        return { sent: true };
      }
      const after = Number(url.searchParams.get("after") ?? 0);
      one.end = one.text.length;
      return {
        output: {
          start: 0,
          data: btoa(one.text.slice(after)),
          next: one.end,
          ended: false,
        },
      };
    },
  ],
  [
    /^\/hosts\/([^/]+)\/accounts\/claude-code\/login(\/code)?$/,
    (m) => (m[2] ? {} : { url: "https://claude.ai/oauth/authorize" }),
  ],
  [
    /^\/hosts\/([^/]+)\/accounts\/codex$/,
    (_, b) =>
      b?.device_code
        ? {
            verification_url: "https://auth.openai.com/codex/device",
            user_code: "HXKD-4QPL",
          }
        : {},
  ],
  [
    /^\/hosts\/([^/]+)\/accounts\/pi\/([^/]+)\/login(\/answer)?$/,
    (m) => ({
      login: {
        provider: m[2],
        state: "waiting",
        steps: [{ type: "auth_url", url: "https://console.anthropic.com" }],
        prompt: { kind: "manual_code", message: "Paste the code it shows" },
      },
    }),
  ],
  [
    /^\/sessions\/([^/]+)\/subagents\/([^/]+)\/events$/,
    () => {
      const at = new Date(now() - 5 * 60_000).toISOString();
      const events = [
        {
          type: "input",
          text: "Find who else listens for a drop in the session's page.",
          chat: null,
          delivery: null,
        },
        {
          type: "tool_call",
          id: "s1",
          name: "Grep",
          input: { pattern: "onDrop" },
        },
        {
          type: "tool_result",
          id: "s1",
          output: "apps/web/src/Console.tsx\napps/web/src/attach.tsx",
          error: false,
        },
        {
          type: "text",
          text: "Two places listen: the box, and the side panel. Nothing else takes a drop.",
        },
      ].map((one, i) => ({ ...one, at: i * 10, time: at }));
      return { events, first: 0, next: 40, end: 40, complete: true };
    },
  ],
  [
    /^\/sessions\/([^/]+)\/seen$/,
    (m, b) => {
      find(m[1]!)!.seen_at = b.at;
      return {};
    },
  ],
  [/^\/sessions\/([^/]+)\/goal$/, (m) => ({ goal: k.live.get(m[1]!).goal })],
  [
    /^\/sessions\/([^/]+)\/fork$/,
    (m, b) => {
      const s = find(m[1]!)!;
      const f = k.session({
        ...s,
        id: uid(),
        title: `${s.title}, another way`,
        pinned_at: null,
        activity: "idle",
        created_at: now(),
        actor_id: b?.actor_id ?? s.actor_id,
      });
      k.records.get(f.id)!.events = [...k.records.get(s.id)!.events];
      announce({ type: "session.changed", session_id: f.id });
      return { session: f, actor: null };
    },
  ],
  [
    /^\/sessions\/([^/]+)$/,
    (m, b) => {
      const s = find(m[1]!);
      if (b && s) {
        const { pinned, archived, ...rest } = b;
        Object.assign(
          s,
          rest,
          pinned === undefined ? {} : { pinned_at: pinned ? now() : null },
          archived === undefined
            ? {}
            : { archived_at: archived ? now() : null },
        );
        announce({ type: "session.changed", session_id: s.id });
      }
      return { session: s };
    },
  ],
  [/^\/chat\/approvals$/, () => ({ approvals: k.approvals })],
  [
    /^\/chat\/approvals\/([^/]+)\/(decision|answer)$/,
    (m, b) => {
      const a = k.approvals.find((x) => x.id === m[1])!;
      Object.assign(a, {
        status: "resolved",
        decision: b.decision ?? null,
        scope: b.scope ?? null,
        reason: b.reason ?? null,
        answer: b.answers || b.action || b.declined ? b : null,
      });
      announce({ type: "approval.changed", approval_id: a.id });
      const s = find(a.session_id)!;
      s.waiting = 0;
      k.answer(
        s.id,
        b.decision === "deny"
          ? "All right, I will not run it. I can read the timings of the last build instead."
          : a.kind === "question"
            ? "Thank you. The date is in the page now, in both languages."
            : "One test alone links in 0.4 seconds. The rest is 41 binaries, so putting them in one would save almost all of it.",
      );
      return { approval: a };
    },
  ],
  [
    /^\/conversations$/,
    (_, b) => {
      if (!b) return { conversations: k.conversations };
      const cid = uid(),
        c: any = {
          id: cid,
          kind: b.kind ?? "group",
          title:
            b.title ||
            k.actors.find((a) => a.id === b.actor_id)?.name ||
            "New chat",
          paused: false,
          members: [
            { actor_id: "ben", session_id: null },
            ...(
              b.members ??
              (b.actor_ids ?? []).map((actor_id: string) => ({ actor_id }))
            ).map((one: { actor_id: string }) => ({
              actor_id: one.actor_id,
              session_id: null,
            })),
          ],
          last_seq: 0,
          read_seq: 0,
          parent_id: null,
          root_message_id: null,
          closed_at: null,
          last_message: null,
        };
      k.conversations.push(c);
      k.messages.set(cid, []);
      announce({ type: "conversation.changed", conversation_id: cid });
      return { conversation: c };
    },
  ],
  [
    /^\/conversations\/([^/]+)\/messages$/,
    (m, b, url) => {
      if (b) {
        const sent = k.post(m[1]!, "ben", b.text, b.id),
          c = k.conversations.find((x) => x.id === m[1])!;
        const who = c.members
          .map((x) => k.actors.find((a) => a.id === x.actor_id)!)
          .filter(
            (a) =>
              a?.kind === "agent" &&
              (c.kind === "dm" || b.text.includes(`@${a.name}`)),
          );
        for (const a of who)
          setTimeout(
            () => k.post(c.id, a.id, replies[turn++ % replies.length]!),
            2600,
          );
        return sent;
      }
      const after = Number(url.searchParams.get("after") ?? 0),
        list = (k.messages.get(m[1]!) ?? []).filter((x) => x.seq > after);
      return {
        messages: list,
        next_cursor: list.at(-1)?.seq ?? after,
        has_more: false,
      };
    },
  ],
  [
    /^\/conversations\/([^/]+)\/read$/,
    (m, b) => {
      k.conversations.find((x) => x.id === m[1])!.read_seq = b.seq;
      return {};
    },
  ],
  [
    /^\/conversations\/([^/]+)\/pause$/,
    (m, b) => {
      const c = k.conversations.find((x) => x.id === m[1])!;
      c.paused = b.paused;
      announce({ type: "conversation.changed", conversation_id: c.id });
      return c;
    },
  ],
  [
    /^\/conversations\/([^/]+)\/threads$/,
    (m) => ({
      conversations: k.conversations.filter((c) => c.parent_id === m[1]),
      threads: k.conversations.filter((c) => c.parent_id === m[1]),
    }),
  ],
  [
    /^\/conversations\/([^/]+)\/(close|members)$/,
    (m, b) => {
      const c = k.conversations.find((x) => x.id === m[1])!;
      if (m[2] === "close") c.closed_at = now();
      else c.members.push({ actor_id: b.actor_id, session_id: null });
      announce({ type: "conversation.changed", conversation_id: c.id });
      return c;
    },
  ],
  [
    /^\/meetings$/,
    (_, b) => {
      if (b) {
        const from = k.conversations.find((x) => x.id === b.conversation_id);
        // A meeting's own conversation, or a chat that had one: the same goes on.
        const had = k.meetings.find(
          (x) =>
            from && (x.chat_id === from.id || x.conversation_id === from.id),
        );
        if (had || from?.kind === "meeting") {
          const mt: any = had ?? {
            id: uid(),
            title: from!.title,
            conversation_id: null,
            chat_id: from!.id,
            started_by: "ben",
            invited: [],
          };
          if (!had) k.meetings.push(mt);
          if (mt.ended_at !== null)
            Object.assign(mt, {
              again: true,
              started_at: now(),
              ended_at: null,
              participants: ["ben"],
              invited: from!.members
                .map((m: any) => m.actor_id)
                .filter(
                  (id: string) =>
                    k.actors.find((a) => a.id === id)?.kind === "agent",
                ),
            });
          mt.invited.forEach((id: string, i: number) =>
            coming(id, 1500 + i * 700),
          );
          announce({ type: "meeting.changed", meeting_id: mt.id });
          return { meeting: mt };
        }
        const c = k.chat(b.title || from?.title || "Meeting", from);
        const mt = {
          id: uid(),
          title: c.title,
          conversation_id: b.conversation_id ?? null,
          chat_id: c.id,
          started_by: "ben",
          started_at: now(),
          ended_at: null,
          participants: ["ben"],
          invited: from
            ? from.members
                .map((m: any) => m.actor_id)
                .filter(
                  (id: string) =>
                    k.actors.find((a) => a.id === id)?.kind === "agent",
                )
            : [],
        };
        mt.invited.forEach((id: string, i: number) =>
          coming(id, 1500 + i * 700),
        );
        k.meetings.push(mt);
        return { meeting: mt };
      }
      return { meetings: k.meetings.filter((one) => !one.ended_at) };
    },
  ],
  [
    /^\/meetings\/([^/]+)\/(join|end|invite)$/,
    (m, b) => {
      const mt = k.meetings.find((x) => x.id === m[1])!;
      if (m[2] === "invite") {
        mt.invited = [...new Set([...mt.invited, b.actor_id])];
        coming(b.actor_id);
        announce({ type: "meeting.changed", meeting_id: mt.id });
      }
      // Its agents are in the room as long as it lasts.
      if (m[2] === "join" && (mt.again || mt.id !== "mt1"))
        mt.invited.forEach((id: string, i: number) =>
          coming(id, 1200 + i * 700),
        );
      if (m[2] === "end") {
        mt.ended_at = now();
        announce({ type: "meeting.changed", meeting_id: mt.id });
      }
      return {
        url: mt.id === "mt1" && !mt.again ? "ws://meeting" : "ws://again",
        token: "design",
        meeting: mt,
      };
    },
  ],
  [
    /^\/actors\/([^/]+)\/thread$/,
    (m) => {
      const mine = k.sessions
        .filter((s) => s.actor_id === m[1] && !s.archived_at)
        .sort((a, b) => (a.output_at ?? 0) - (b.output_at ?? 0));
      const main = k.actors.find((a) => a.id === m[1])?.main_session_id;
      return {
        chapters: mine.map((s) => ({
          session_id: s.id,
          folder: s.workspace,
          harness: s.harness,
          status: s.status,
          stopped: false,
          started_at: s.created_at,
          last_at: s.output_at,
          title: s.title,
        })),
        current: main ?? mine.at(-1)?.id ?? null,
      };
    },
  ],
  [
    /^\/actors\/([^/]+)\/input$/,
    (m, b) => {
      const a = k.actors.find((x) => x.id === m[1])!;
      const s =
        (!b.new &&
          (find(a.main_session_id ?? "") ??
            k.sessions.find((x) => x.actor_id === a.id))) ||
        k.session({
          id: uid(),
          harness: a.harness!,
          title: "New session",
          workspace: b.folder ?? a.folder ?? "/Users/ben/github/zerolux",
          actor_id: a.id,
        } as any);
      return { ...(input(s.id, b) as object), session: s, created: false };
    },
  ],
  [
    /^\/actors\/([^/]+)\/main-session$/,
    (m, b) => {
      const a = k.actors.find((x) => x.id === m[1])!;
      a.main_session_id = b?.session_id ?? null;
      return { actor: a };
    },
  ],
  [/^\/actors\/([^/]+)\/produced$/, () => ({ files: [], complete: true })],
  [
    /^\/actors\/([^/]+)\/settings$/,
    (m, b) => {
      const a: any = k.actors.find((x) => x.id === m[1])!;
      if (b) Object.assign(a, b);
      return {
        actor: a,
        models: models(a.harness ?? "pi"),
        editable: editable[(a.harness ?? "pi") as keyof typeof editable],
      };
    },
  ],
  [
    /^\/actors\/([^/]+)\/name$/,
    (m, b) => {
      const a = k.actors.find((x) => x.id === m[1])!;
      a.name = b.name;
      return { actor: a };
    },
  ],
  [/^\/hosts$/, () => ({ hosts: hosts() })],
  [
    /^\/hosts\/([^/]+)\/network$/,
    () => ({
      access: true,
      interfaces: [{ name: "Wi-Fi", addresses: ["192.168.0.118"] }],
      name: "macbook-pro.local",
      port: 4310,
      public_origin: null,
      public_livekit_url: null,
      changeable: true,
    }),
  ],
  [
    /^\/hosts\/([^/]+)\/accounts$/,
    () => ({
      accounts: {
        claude: {
          method: "subscription",
          signed_in:
            k.scenario !== "signedout" && !location.search.includes("out=1"),
          email: "ben@darkcompany.os",
          plan: "max",
          plan_name: "Max",
          signing_in: false,
          error: null,
        },
        codex: {
          signed_in: true,
          method: "chatgpt",
          email: "ben@darkcompany.os",
          plan: "pro",
          plan_name: "Pro",
          error: null,
        },
        pi: {
          providers: ["anthropic", "openai"],
          accounts: [
            {
              provider: "anthropic",
              name: "Anthropic",
              method: "oauth",
              status: location.search.includes("out=1")
                ? "signed_out"
                : "ready",
              subscription: true,
            },
          ],
        },
      },
    }),
  ],
  [
    /^\/folders$/,
    (_, __, url) => ({
      path: url.searchParams.get("path") || "/Users/ben",
      parent: "/Users",
      home: "/Users/ben",
      folders: ["github", "notes", "work", "Desktop", "Documents"].map(
        (name) => ({
          name,
          path: `${url.searchParams.get("path") || "/Users/ben"}/${name}`,
        }),
      ),
    }),
  ],
  [
    /^\/shift$/,
    (_, __, url) => ({
      from: Number(url.searchParams.get("from")),
      to: Number(url.searchParams.get("to")),
      now: now(),
      lanes: lanes(),
      lines: strokes(Number(url.searchParams.get("from")) || 0),
    }),
  ],
  [/^\/subscriptions$/, () => ({ subscriptions: structuredClone(subs()) })],
  [
    /^\/subscriptions\/([^/]+)\/details$/,
    (m) => {
      const one: any = subs().find(
        (plan: any) => plan.id === decodeURIComponent(m[1]!),
      );
      return { drivers: one?.drivers ?? null, activity: one?.activity ?? null };
    },
  ],
  [
    /^\/subscriptions\/([^/]+)\/reset$/,
    (m, b) => redeem(decodeURIComponent(m[1]!), b.credit_id),
  ],
  [
    /^\/invites$/,
    (_, b) =>
      b !== undefined
        ? {
            invite: { id: uid(), created_at: now() },
            url: "http://macbook-pro.local:4310/join?invite=K7QF22MN",
            token: "K7QF22MN",
          }
        : { invites: [] },
  ],
  [
    /^\/ext\/zerolux\.voice\/([^/]+)$/,
    (m, b) => ({ result: spoken(m[1]!, b.input ?? b) }),
  ],
  [/^\/ext\/([^/]+)\/([^/]+)$/, (m, b) => ({ result: act(m[1]!, m[2]!, b) })],
  [
    /^\/extensions\/([^/]+)\/ui$/,
    (m, b) => ({ url: `/ext/${m[1]}/${b.entry}` }),
  ],
  [
    /^\/actions$/,
    () => ({
      actions:
        k.scenario === "first"
          ? []
          : [
              ...actions(),
              ...["voices", "transcribe", "speak_default", "prepare"].map(
                (name) => ({ extension: "zerolux.voice", name }),
              ),
            ],
    }),
  ],
  [/^\/extensions$/, () => ({ extensions: extensions() })],
  [
    /^\/extensions\/marketplace$/,
    () => {
      const now_ = new Map(extensions().map((one) => [one.id, one]));
      return {
        offers: OFFERS.map(([index, id, name, description, category]) => ({
          index,
          id,
          name,
          description,
          publisher: id.split(".")[0],
          version: id === "zerolux.mail" ? "0.0.2" : "0.0.1",
          installed: now_.get(id)?.version ?? null,
          current: now_.get(id)?.dev ? null : true,
          parts: ["kernel"],
          uses: [],
          card: card(description, category),
        })),
        errors: [],
        marketplaces: markets.map((one) => ({
          index: one.url,
          name: one.name ?? "This computer",
        })),
      };
    },
  ],
  [
    /^\/extensions\/marketplace\/install$/,
    (_, b) => {
      const [, id, name, about, category] = OFFERS.find(
        (one) => one[1] === b.id,
      )!;
      const was = base().find((one) => one.id === id);
      const one = {
        ...(was ?? EXT(id, name, about)),
        version: b.version,
        card: card(about, category),
      };
      had.set(id, one);
      announce({ type: "extension.changed", extension_id: id });
      return { extension: one };
    },
  ],
  [
    /^\/extensions\/([^/]+)\/(enable|disable)$/,
    (m) => {
      const id = decodeURIComponent(m[1]!);
      if (id === "ben.standup") {
        proposed = false;
        had.set(
          id,
          EXT(
            id,
            "Standup",
            "Each morning, what everyone did yesterday, in the Team chat",
            [],
            { publisher: "ben", parts: ["process"] },
          ),
        );
      }
      if (m[2] === "enable") offNow.delete(id);
      else offNow.add(id);
      announce({ type: "extension.changed", extension_id: id });
      return { extension: extensions().find((one) => one.id === id) };
    },
  ],
  [
    /^\/extensions\/ben\.standup$/,
    () => {
      proposed = false;
      announce({ type: "extension.changed", extension_id: "ben.standup" });
      return { removed: true };
    },
  ],
  [
    /^\/marketplaces$/,
    (_, b, __, method) => {
      if (method === "DELETE") {
        markets.splice(
          markets.findIndex((one) => one.url === b.url),
          1,
        );
        for (let i = OFFERS.length - 1; i >= 0; i--)
          if (OFFERS[i]![0] === b.url) OFFERS.splice(i, 1);
        return {};
      }
      if (b) {
        const host = new URL(b.url).host;
        const one = {
          url: b.url,
          name: host,
          added_at: now(),
          computer: false,
        };
        markets.splice(-1, 0, one);
        OFFERS.push([
          b.url,
          `${host.split(".")[0]}.hello`,
          "Hello",
          "The first extension of this marketplace",
          "other",
        ]);
        return { marketplace: one };
      }
      return { marketplaces: markets, administers: true };
    },
  ],
  [
    /^\/extensions\/(new|folder)$/,
    (_, b) => {
      const id = b.id ?? `ben.${b.folder.split("/").at(-1)}`;
      const name = b.name ?? b.folder.split("/").at(-1);
      const was = made.find((one) => one.source === b.folder || one.id === id);
      if (was) return { extension: was };
      const icons: Record<string, string> = {
        page: "sparkles",
        home: "layout-grid",
        session: "panel-right",
        message: "message-square-plus",
      };
      const one = {
        ...EXT(
          id,
          name,
          "",
          (b.brings ?? [])
            .filter((x: string) => icons[x])
            .map((space: string) => ({
              ...page("main", name, icons[space]!),
              space,
              view: { kind: "native", entry: "ui/native/projects.js" },
            }))
            .filter((x: any) => x.space !== "page"),
        ),
        version: "0.1.0",
        publisher: "ben",
        dev: true,
        source: b.folder ?? `~/extensions/${id.split(".")[1]}`,
        card: card("", "other"),
      };
      made.push(one);
      return { extension: one };
    },
  ],
  [
    /^\/home$/,
    (_, b) => {
      if (b) {
        home = { revision: b.revision + 1, items: b.items };
        localStorage.setItem(HOME, JSON.stringify(home));
      }
      return home;
    },
  ],
  [
    /^\/extensions\/draft$/,
    () => ({
      folder: `/Users/ben/extensions/new-extension-${made.length + 1}`,
    }),
  ],
  [
    /^\/extensions\/shares$/,
    () => ({
      places: [
        { index: HERE, name: null, computer: true },
        ...markets
          .filter((one) => one.name === "Dark Company")
          .map((one) => ({ index: one.url, name: one.name, computer: false })),
      ],
    }),
  ],
  [
    /^\/extensions\/([^/]+)\/share$/,
    (m, b) => {
      const one = made.find((x) => x.id === decodeURIComponent(m[1]!))!;
      if (!OFFERS.some(([index, id]) => index === b.index && id === one.id))
        OFFERS.push([
          b.index,
          one.id,
          one.name,
          one.description || "Made by Ben",
          "other",
        ]);
      return {};
    },
  ],
];
const real = globalThis.fetch.bind(globalThis);
const slow = scenario === "loading" ? 6_000 : 30;
globalThis.fetch = (async (what: any, init?: RequestInit) => {
  const url = new URL(
      typeof what === "string" ? what : (what.url ?? what),
      location.origin,
    ),
    path = url.pathname.replace(/^\/w\/[^/]+/, "");
  if (!path.startsWith("/api/")) return real(what, init);
  if (scenario === "offline" && performance.now() > 2500) {
    await new Promise((ok) => setTimeout(ok, 200));
    throw new TypeError("Failed to fetch");
  }
  // Who one is comes at once: what is slow is what the app shows, not the way into it.
  const way = /^\/api\/(auth|health|workspaces?|instance|setup)\b/.test(path);
  await new Promise((ok) => setTimeout(ok, way ? 30 : slow));
  // The menu bar's panel hears every workspace: only the first has what the design has.
  if (
    window.name.includes(":tray") &&
    !/^\/w\/hq\//.test(url.pathname) &&
    path === "/api/chat/approvals"
  )
    return Response.json({ approvals: [] });
  const p = decodeURI(path.slice(4)),
    body = init?.body
      ? JSON.parse(String(init.body))
      : init?.method && init.method !== "GET"
        ? {}
        : undefined;
  for (const [pattern, answer] of routes) {
    const m = pattern.exec(p);
    if (m) {
      const json = answer(m, body, url, init?.method ?? "GET");
      if (body && /^\/(auth|workspaces)/.test(p)) keepAccount();
      return new Response(JSON.stringify(json === undefined ? {} : json), {
        headers: { "content-type": "application/json" },
      });
    }
  }
  ((window as any).unknownRoutes ??= new Set()).add(
    `${init?.method ?? "GET"} ${p}`,
  );
  return new Response(JSON.stringify({ error: "Not in the design" }), {
    status: 404,
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;
