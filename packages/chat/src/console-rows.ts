import { folderName } from "./chat";
import type { Approval, ChatSession, DiscoveredSession } from "./chat";
import {
  nestDelegates,
  sessionAttention,
  sessionOutputAt,
  sessionStateLabels,
} from "./presence";
import type { Attention } from "./presence";
import { requestLine } from "./requests";
import { plainLine } from "./tool-view";
import type { Harness } from "./client";
import type { Chat } from "./useChat";

/** The short mark of each harness, beside a row's title in every client. */
export const harnessMarks: Record<Harness, string> = {
  "claude-code": "CC",
  codex: "CX",
  pi: "pi",
};

/** The mark beside a Console row's title. */
export type RowState = "running" | "asks" | "failed" | "unseen" | "idle";
const states: Record<Attention, RowState> = {
  approval: "asks",
  input: "asks",
  working: "running",
  failed: "failed",
  unseen: "unseen",
  idle: "idle",
};
export const rowState = (attention: Attention) => states[attention];

/** The groups of the Console's Live view, in display order. */
export type ConsoleGroup =
  | "pinned"
  | "running"
  | "today"
  | "yesterday"
  | "week"
  | "older";
export const consoleGroups: ConsoleGroup[] = [
  "pinned",
  "running",
  "today",
  "yesterday",
  "week",
  "older",
];
export const consoleGroupLabels: Record<ConsoleGroup, string> = {
  pinned: "Pinned",
  running: "Running",
  today: "Today",
  yesterday: "Yesterday",
  week: "Last 7 days",
  older: "Older",
};

const dayStart = (time: number) => new Date(time).setHours(0, 0, 0, 0);
/** How many calendar days ago a time was: 0 today. */
const daysAgo = (time: number, now: number) =>
  Math.round((dayStart(now) - dayStart(time)) / 86_400_000);

/** The day a time falls in, as the Console groups it; one with no time is the oldest. */
export function dayGroup(
  time: number | undefined,
  now = Date.now(),
): Extract<ConsoleGroup, "today" | "yesterday" | "week" | "older"> {
  if (time === undefined) return "older";
  const days = daysAgo(time, now);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return days < 7 ? "week" : "older";
}

/**
 * A row's time, at its right: minutes or hours today, Yesterday, the weekday within a week,
 * the day and month before that, with the year when it is another year's.
 */
export function rowTime(time: number, now = Date.now()) {
  const days = daysAgo(time, now);
  if (days <= 0) {
    const minutes = Math.floor((now - time) / 60_000);
    if (minutes < 1) return "now";
    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`;
  }
  if (days === 1) return "Yesterday";
  const date = new Date(time);
  if (days < 7) return date.toLocaleDateString(undefined, { weekday: "short" });
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== new Date(now).getFullYear() && {
      year: "numeric",
    }),
  });
}

/**
 * What a session's Console row says under its title: what its open request asks, as the
 * request says it everywhere, why it failed, its latest words without their Markdown, that it
 * works, or else its folder. How its process runs stays inside.
 */
export const rowLine = (
  session: ChatSession,
  state: RowState,
  asks?: Approval,
) =>
  asks
    ? requestLine(asks)
    : (state === "failed" &&
        session.status === "attention" &&
        session.attention_reason) ||
      (session.summary && plainLine(session.summary)) ||
      (state === "running"
        ? sessionStateLabels.working
        : folderName(session.workspace));

/** When a session was last active: the last step its record has, else when it began. */
export const activityAt = (
  session: ChatSession,
  chat?: Pick<Chat, "outputs">,
) =>
  (chat ? sessionOutputAt(chat, session) : session.output_at) ??
  session.created_at;

/** A row of the Console: a session of the workspace, or one of the project's own, not in it yet. */
export type ConsoleRow = { key: string; state: RowState; depth: number } & (
  | {
      kind: "session";
      session: ChatSession;
      attention: Attention;
      /** When it was last active: always a time. */
      at: number;
      group?: ConsoleGroup;
    }
  | {
      kind: "native";
      native: DiscoveredSession;
      session?: undefined;
      at: number | undefined;
      group?: ConsoleGroup;
    }
);

/**
 * A Console list, the latest active first and, at a tie, the latest begun, each delegated
 * session right under its coordinator. `live` groups pinned sessions first, then running
 * sessions, then the rest by the day of their last activity. Delegates keep their coordinator's
 * group. The project's own sessions come in by their own last activity.
 */
export function consoleRows({
  sessions,
  approvals,
  chat,
  natives = [],
  live = false,
  now = Date.now(),
}: {
  sessions: ChatSession[];
  approvals: Approval[];
  chat?: Pick<Chat, "outputs">;
  natives?: DiscoveredSession[];
  live?: boolean;
  now?: number;
}): ConsoleRow[] {
  const grouped = (row: ConsoleRow): ConsoleRow => {
    if (!live) return row;
    if (row.kind === "session") {
      if (row.session.pinned_at) return { ...row, group: "pinned" };
      if (row.state === "asks" || row.state === "running")
        return { ...row, group: "running" };
    }
    return { ...row, group: dayGroup(row.at, now) };
  };
  const rows = [
    ...sessions.map((session): ConsoleRow => {
      const attention = sessionAttention(session, approvals);
      return {
        kind: "session",
        key: session.id,
        session,
        attention,
        state: rowState(attention),
        at: activityAt(session, chat),
        depth: 0,
      };
    }),
    ...natives.map((native): ConsoleRow => ({
      kind: "native",
      key: `native:${native.id}`,
      native,
      state: "idle",
      at: native.last_activity_at ?? undefined,
      depth: 0,
    })),
  ].map(grouped);
  const begun = (row: ConsoleRow) =>
    row.kind === "session" ? row.session.created_at : (row.at ?? 0);
  rows.sort(
    (a, b) =>
      consoleGroups.indexOf(a.group ?? "older") -
        consoleGroups.indexOf(b.group ?? "older") ||
      (b.at ?? 0) - (a.at ?? 0) ||
      begun(b) - begun(a),
  );
  let coordinator: ConsoleGroup | undefined;
  return nestDelegates(rows).map((row) => {
    if (!row.depth) coordinator = row.group;
    return row.depth ? { ...row, group: coordinator } : row;
  });
}

/** The sessions one started, as its row says them while they are folded under it. */
export interface Started {
  /** How many, at any depth. */
  count: number;
  /** The most pressing of their states: one that asks shows even when they are folded. */
  state: RowState;
  open: boolean;
}

// Most pressing first.
const pressing: RowState[] = ["asks", "failed", "running", "unseen", "idle"];

/** The rows that started a row, the nearest last: the ones to open to see it. */
export function startedAbove(rows: ConsoleRow[], key: string): string[] {
  const stack: ConsoleRow[] = [];
  for (const row of rows) {
    while (stack.length && stack.at(-1)!.depth >= row.depth) stack.pop();
    if (row.key === key) return stack.map((parent) => parent.key);
    stack.push(row);
  }
  return [];
}

/**
 * The rows a list shows with the sessions each one started folded under it: those under a
 * folded row are left out, and that row says how many it holds and the most pressing of their
 * states. `open` holds the rows opened; with `all` every row shows, as a search's results do.
 */
export function foldStarted(
  rows: ConsoleRow[],
  open: ReadonlySet<string>,
  all = false,
): (ConsoleRow & { started?: Started })[] {
  const above = new Map<string, string[]>();
  const started = new Map<string, Started>();
  const stack: ConsoleRow[] = [];
  for (const row of rows) {
    while (stack.length && stack.at(-1)!.depth >= row.depth) stack.pop();
    above.set(
      row.key,
      stack.map((parent) => parent.key),
    );
    for (const parent of stack) {
      const was = started.get(parent.key);
      started.set(parent.key, {
        count: (was?.count ?? 0) + 1,
        state:
          was && pressing.indexOf(was.state) <= pressing.indexOf(row.state)
            ? was.state
            : row.state,
        open: false,
      });
    }
    stack.push(row);
  }
  return rows
    .filter(
      (row) => all || (above.get(row.key) ?? []).every((key) => open.has(key)),
    )
    .map((row) => {
      const under = started.get(row.key);
      return under
        ? { ...row, started: { ...under, open: all || open.has(row.key) } }
        : row;
    });
}
