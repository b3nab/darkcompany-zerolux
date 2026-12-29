import { useEffect } from "react";
import { kernelUrl, request } from "./client";
import { sharedAnswer, sharedRead, useSharedRead } from "./shared-read";

/** One of a plan's limits, as its provider's server gives it. */
export interface PlanLimit {
  /** `session`, `weekly_all` or `weekly_scoped`. */
  kind: string;
  /** `session` or `weekly`. */
  group: string;
  /** The model a scoped limit is for. */
  label: string | null;
  percent: number;
  /** When the window starts again, in milliseconds. */
  resets_at: number | null;
  /** The server's reading: `normal`, `warning` or `critical`; null when it gives none. */
  severity: string | null;
  /** The limit the server shows first; null when it says nothing. */
  active: boolean | null;
  /** How long its window is; a session's is five hours and a week's a week when not said. */
  window_minutes?: number | null;
  /** The most of the week's limit it may take, for a model counted in the week too. */
  of_week?: number | null;
  /** What took it, by its provider's products, as shares of the limit. */
  parts?: { id: string; name: string; percent: number }[] | null;
}

/** What used a plan from this computer's sessions, as Claude Code counts it: about, and overlapping. */
export interface PlanDrivers {
  /** How the work was done: `long_context`, `subagent_heavy`, `high_parallel`, `cache_miss`, `cron`. */
  habits: { id: string; percent: number }[];
  /** What did it. */
  items: {
    kind: "agent" | "skill" | "plugin" | "mcp_server";
    name: string;
    percent: number;
  }[];
}

/** A plan's tokens by day, as its provider counts them. */
export interface PlanActivity {
  /** Each day with its date, `2026-12-28`, the oldest first; days without use may be missing. */
  days: { date: string; tokens: number }[];
  peak: number | null;
  streak: number | null;
}

/** An earned reset of a plan's limits. */
export interface ResetCredit {
  id: string;
  /** What it resets, as its provider names it. */
  kind?: string | null;
  title: string | null;
  description: string | null;
  expires_at: number | null;
}

/** A subscription of the person on the kernel's computer: how much of its plan is used. */
export interface Subscription {
  id: string;
  provider: "claude" | "chatgpt";
  /** The provider's own id for the plan: `max`, `prolite`, `plus`… */
  plan: string | null;
  /** The plan as its provider shows it to the person: "Ultra", "Pro 100". */
  plan_name?: string | null;
  account: string | null;
  /** Whether the plan can be used now; null when unknown. */
  allowed: boolean | null;
  limits: PlanLimit[];
  /** Usage beyond the plan, in cents. */
  extra_usage: {
    enabled: boolean;
    used: number | null;
    limit: number | null;
    currency: string | null;
    percent: number | null;
    /** What is left of the credits bought. */
    balance?: number | null;
  } | null;
  /** Null where the plan has none. */
  credits: { balance: string | null; unlimited: boolean } | null;
  resets: { available: number; credits: ResetCredit[] } | null;
  updated_at: number;
  error: string | null;
}

/** A plan looked at closer: read only then, as going through a week of sessions takes a while. */
export interface PlanDetails {
  drivers: { day: PlanDrivers; week: PlanDrivers } | null;
  activity: PlanActivity | null;
}

export type ResetOutcome =
  | "reset"
  | "nothing_to_reset"
  | "no_credit"
  | "already_redeemed";

export const providerNames: Record<Subscription["provider"], string> = {
  claude: "Claude",
  chatgpt: "ChatGPT",
};

/** A plan as its provider shows it, else its id made readable: `pro_lite` is "Pro Lite". */
export const planTitle = (of: {
  plan: string | null;
  plan_name?: string | null;
}) =>
  of.plan_name ||
  (of.plan ?? "")
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");

/** A limit's name in a line: "Session", "Week", "Week · Opus". */
export const limitName = (limit: PlanLimit) =>
  [limit.group === "session" ? "Session" : "Week", limit.label]
    .filter(Boolean)
    .join(" · ");

const MONTHLY = 20 * 24 * 60;

/** A limit as its provider's own page calls it: "Current session", "All models"; "5-hour limit", "Weekly limit". */
export const limitTitle = (
  provider: Subscription["provider"],
  limit: PlanLimit,
) => {
  if (provider === "claude")
    return limit.group === "session"
      ? "Current session"
      : (limit.label ?? "All models");
  const name =
    limit.group === "session"
      ? "5-hour limit"
      : (limit.window_minutes ?? 0) > MONTHLY
        ? "Monthly limit"
        : "Weekly limit";
  return limit.label ? `${limit.label}, ${name.toLowerCase()}` : name;
};

/** A plan's limits in the groups of its provider's own page. */
export function limitGroups(subscription: Subscription) {
  const { provider, limits } = subscription;
  if (provider !== "claude") return [{ title: "Usage limits", limits }];
  return [
    {
      title: "Plan usage limits",
      limits: limits.filter((limit) => limit.group === "session"),
    },
    {
      title: "Weekly limits",
      limits: limits.filter((limit) => limit.group !== "session"),
    },
  ].filter((group) => group.limits.length);
}

/** The person's own page of a plan, at its provider. */
export const planPages: Record<Subscription["provider"], string> = {
  claude: "https://claude.ai/settings/usage",
  chatgpt: "https://chatgpt.com/codex/settings/usage",
};

/** The limit shown when only one is: the server's choice, else the nearest to its end. */
export const headline = (subscription: Subscription) =>
  subscription.limits.find((limit) => limit.active) ??
  [...subscription.limits].sort((a, b) => b.percent - a.percent)[0];

/** How near its end a limit is, as the server says or, when it does not, by its percentage. */
export const severityOf = (limit: PlanLimit) =>
  limit.severity ??
  (limit.percent >= 90
    ? "critical"
    : limit.percent >= 75
      ? "warning"
      : "normal");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * A week's use against an even pace: where it would be now, and when it runs out at this rate
 * if that comes before the reset. Nothing for a session, or in the week's first day, when a
 * few hours' use says nothing of the week.
 */
export function pace(limit: PlanLimit, now = Date.now()) {
  if (limit.group !== "weekly" || !limit.resets_at) return undefined;
  const elapsed = now - (limit.resets_at - WEEK);
  if (elapsed < DAY || elapsed > WEEK) return undefined;
  const expected = (elapsed / WEEK) * 100;
  const end =
    limit.percent > 0
      ? now + ((100 - limit.percent) / limit.percent) * elapsed
      : Infinity;
  return { expected, runsOut: end < limit.resets_at ? end : undefined };
}

/** How a plan stands, by the limit that decides it. */
export interface PlanStatus {
  /**
   * `reached`: a limit is used up. `runs_out`: a week's limit ends before its reset at this
   * rate. `lasts`: none does. `unknown`: nothing says yet.
   */
  kind: "reached" | "runs_out" | "lasts" | "unknown";
  limit?: PlanLimit;
  /** When the reached limit starts again, the one running out ends, or the lasting one resets. */
  at?: number;
}

/** A plan's one status: of the limits running out, the first to end decides. */
export function planStatus(
  subscription: Subscription,
  now = Date.now(),
): PlanStatus {
  const reached =
    subscription.limits.find((limit) => limit.percent >= 100) ??
    (subscription.allowed === false ? headline(subscription) : undefined);
  if (reached || subscription.allowed === false)
    return {
      kind: "reached",
      limit: reached,
      at: reached?.resets_at ?? undefined,
    };
  const paced = subscription.limits.flatMap((limit) => {
    const at = pace(limit, now);
    return at ? [{ limit, runsOut: at.runsOut }] : [];
  });
  const ending = paced
    .filter((one) => one.runsOut !== undefined)
    .sort((a, b) => a.runsOut! - b.runsOut!)[0];
  if (ending)
    return { kind: "runs_out", limit: ending.limit, at: ending.runsOut };
  const nearest = paced.sort((a, b) => b.limit.percent - a.limit.percent)[0];
  return nearest
    ? {
        kind: "lasts",
        limit: nearest.limit,
        at: nearest.limit.resets_at ?? undefined,
      }
    : { kind: "unknown" };
}

/** What a plan's one status says, in a line; nothing while it is unknown. */
export function planNews(
  subscription: Subscription,
  now = Date.now(),
): { text: string; tone: "bad" | "warn" | "quiet" } | undefined {
  const { kind, limit, at } = planStatus(subscription, now);
  const name = limit && limitTitle(subscription.provider, limit);
  if (kind === "reached")
    return {
      text: [
        name ? `${name} used up` : "Used up",
        at && `back in ${resetsIn(at, now)}`,
      ]
        .filter(Boolean)
        .join(", "),
      tone: "bad",
    };
  if (kind === "runs_out" && at)
    return {
      text: `${name} runs out ${dayAndTime(at)} at this pace`,
      tone: "warn",
    };
  return kind === "lasts"
    ? { text: "At this pace it lasts the week", tone: "quiet" }
    : undefined;
}

/** An amount in cents, whole with its cents. */
export const amountOf = (cents: number, currency: string | null) =>
  new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currency ?? "USD",
  }).format(cents / 100);

/** What using a reset did, in words. */
export const resetSays: Record<ResetOutcome, string> = {
  reset: "Your limits are full again",
  nothing_to_reset: "Nothing to reset now: it stays yours",
  no_credit: "No reset left",
  already_redeemed: "Already used",
};
export const planHabits: Record<string, string> = {
  long_context: "Long conversations",
  subagent_heavy: "Many subagents",
  high_parallel: "Several sessions at once",
  cache_miss: "Back after a pause",
  cron: "On a schedule",
};
export const driverKinds: Record<PlanDrivers["items"][number]["kind"], string> =
  {
    agent: "Subagent",
    skill: "Skill",
    plugin: "Plugin",
    mcp_server: "MCP server",
  };

/** A plan's tokens in bars, the last one today or this week. */
export function activityBars(activity: PlanActivity, by: "day" | "week") {
  const counts = new Map(activity.days.map((day) => [day.date, day.tokens]));
  const many = by === "day" ? 30 : 12;
  const span = by === "day" ? 1 : 7;
  return Array.from({ length: many }, (_, i) => {
    const back = many - 1 - i;
    let count = 0;
    let from = "";
    for (let d = span - 1; d >= 0; d--) {
      const at = new Date();
      at.setDate(at.getDate() - back * span - d);
      const date = [
        at.getFullYear(),
        String(at.getMonth() + 1).padStart(2, "0"),
        String(at.getDate()).padStart(2, "0"),
      ].join("-");
      from ||= at.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
      });
      count += counts.get(date) ?? 0;
    }
    return { from, count };
  });
}

/** A reading to be said old: it failed, or it was taken over ten minutes ago. */
export const stale = (subscription: Subscription, now = Date.now()) =>
  !!subscription.error || now - subscription.updated_at > 10 * 60_000;

/** How long until a window starts again, as the providers say it: "42m", "2h 10m", "6d 18h". */
export function resetsIn(at: number, now = Date.now()) {
  const left = at - now;
  if (left <= 60_000) return "now";
  const days = Math.floor(left / DAY);
  const hours = Math.floor((left % DAY) / HOUR);
  const minutes = Math.floor((left % HOUR) / 60_000);
  return (
    days
      ? [`${days}d`, hours && `${hours}h`]
      : [hours && `${hours}h`, minutes && `${minutes}m`]
  )
    .filter(Boolean)
    .join(" ");
}

/** A moment with its date: "Thu 10 Dec, 14:43". */
export const resetsAt = (at: number) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);

/** A moment within the week ahead: "Wed 21:00". */
export const dayAndTime = (at: number) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);

/** An amount in cents, in its currency. */
export const money = (cents: number, currency: string | null) =>
  new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currency ?? "USD",
    maximumFractionDigits: 0,
  }).format(cents / 100);

/** The subscriptions of the person on the kernel's computer; `refresh` reads them again now. */
export const readSubscriptions = (kernel = kernelUrl(), refresh = false) =>
  request<{ subscriptions: Subscription[] }>(
    kernel,
    `/subscriptions${refresh ? "?refresh=true" : ""}`,
  ).then((r) => r.subscriptions);

const readShared = (kernel: string) => readSubscriptions(kernel);

/** The person's plans, one reading for every screen that shows them. */
export function useSubscriptions(kernel = kernelUrl(), enabled = true) {
  const { read } = useSharedRead(readShared, kernel, enabled);
  useEffect(() => {
    if (enabled) void sharedRead(readShared, kernel, true);
  }, [kernel, enabled]);
  return { subscriptions: read?.items, error: read?.error ?? "" };
}

// A plan's own key, as a shared read has one: its kernel, then it.
const readDetails = (key: string) => {
  const at = key.lastIndexOf("\n");
  return request<PlanDetails>(
    key.slice(0, at),
    `/subscriptions/${encodeURIComponent(key.slice(at + 1))}/details`,
  );
};

/** What used a plan and how much each day, read as it shows; `reading` until it answers. */
export function usePlanDetails(subscription: string, kernel = kernelUrl()) {
  const key = `${kernel}\n${subscription}`;
  const { read } = useSharedRead(readDetails, key, true);
  useEffect(() => void sharedRead(readDetails, key, true), [key]);
  return {
    details: read?.items,
    reading: !read?.items && !read?.error,
    error: read?.error ?? "",
  };
}

/** Asks their providers again now, for every screen. */
export const rereadSubscriptions = async (kernel = kernelUrl()) =>
  sharedAnswer(readShared, kernel, await readSubscriptions(kernel, true));

/** Uses an earned reset, the one named or the next. */
export const redeemReset = (
  subscription: string,
  credit?: string,
  kernel = kernelUrl(),
) =>
  request<{ outcome: ResetOutcome }>(
    kernel,
    `/subscriptions/${encodeURIComponent(subscription)}/reset`,
    credit ? { credit_id: credit } : {},
  ).then((r) => r.outcome);
