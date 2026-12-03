import { expect, test } from "bun:test";
import {
  headline,
  pace,
  planStatus,
  planTitle,
  severityOf,
  stale,
  type PlanLimit,
  type Subscription,
} from "./subscriptions";

const HOUR = 3_600_000;
const limit = (fields: Partial<PlanLimit>): PlanLimit => ({
  kind: "weekly_all",
  group: "weekly",
  label: null,
  percent: 50,
  resets_at: null,
  severity: null,
  active: null,
  ...fields,
});

test("the headline is the server's, else the limit nearest its end", () => {
  const plan = (limits: PlanLimit[]) => ({ limits }) as Subscription;
  const week = limit({ percent: 61 });
  const session = limit({ group: "session", percent: 90 });
  expect(headline(plan([week, session]))).toBe(session);
  expect(
    headline(plan([limit({ ...week, active: true }), session]))!.percent,
  ).toBe(61);
  expect(severityOf(limit({ percent: 80 }))).toBe("warning");
  expect(severityOf(limit({ percent: 80, severity: "normal" }))).toBe("normal");
});

test("a week's pace says when it runs out at this rate, if before its reset", () => {
  const now = Date.UTC(2026, 9, 23, 12);
  // Half the week gone and 74% used: it ends a day and a half before the reset.
  const fast = pace(limit({ percent: 74, resets_at: now + 84 * HOUR }), now)!;
  expect(fast.expected).toBeCloseTo(50);
  expect(fast.runsOut).toBeCloseTo(now + (26 / 74) * 84 * HOUR);
  expect(
    pace(limit({ percent: 30, resets_at: now + 84 * HOUR }), now)!.runsOut,
  ).toBeUndefined();
  // The week's first day, or a session: no pace.
  expect(
    pace(limit({ percent: 11, resets_at: now + 163 * HOUR }), now),
  ).toBeUndefined();
  expect(pace(limit({ resets_at: now + 145 * HOUR }), now)).toBeUndefined();
  expect(pace(limit({ resets_at: now + 143 * HOUR }), now)).toBeDefined();
  expect(
    pace(limit({ group: "session", resets_at: now + HOUR }), now),
  ).toBeUndefined();
});

test("a plan has one status, decided by the limit that ends first", () => {
  const now = Date.UTC(2026, 9, 23, 12);
  const plan = (limits: PlanLimit[], allowed: boolean | null = true) =>
    ({ limits, allowed }) as Subscription;
  const reset = now + 84 * HOUR;
  const slow = limit({ percent: 30, resets_at: reset });
  const fast = limit({ percent: 74, resets_at: reset, label: "Opus" });
  const faster = limit({ percent: 90, resets_at: reset, label: "Fable" });

  expect(planStatus(plan([slow]), now)).toEqual({
    kind: "lasts",
    limit: slow,
    at: reset,
  });
  const ending = planStatus(plan([slow, fast, faster]), now);
  expect(ending.kind).toBe("runs_out");
  expect(ending.limit).toBe(faster);
  expect(ending.at).toBe(pace(faster, now)!.runsOut);

  // A limit used up decides before any pace, and says when it starts again.
  const session = limit({
    group: "session",
    percent: 100,
    resets_at: now + HOUR,
  });
  expect(planStatus(plan([fast, session]), now)).toEqual({
    kind: "reached",
    limit: session,
    at: now + HOUR,
  });
  expect(planStatus(plan([slow], false), now).kind).toBe("reached");

  // Five hours into the week, a session alone, or no limits: nothing says yet.
  const early = limit({ percent: 11, resets_at: now + 163 * HOUR });
  expect(planStatus(plan([early]), now)).toEqual({ kind: "unknown" });
  expect(
    planStatus(plan([limit({ group: "session", resets_at: now + HOUR })]), now)
      .kind,
  ).toBe("unknown");
  expect(planStatus(plan([]), now).kind).toBe("unknown");
});

test("a plan shows its provider's name for it, else its id made readable", () => {
  expect(planTitle({ plan: "prolite", plan_name: "Pro 100" })).toBe("Pro 100");
  expect(planTitle({ plan: "pro_lite", plan_name: null })).toBe("Pro Lite");
  expect(planTitle({ plan: "max" })).toBe("Max");
  expect(planTitle({ plan: null })).toBe("");
});

test("a reading is old when it failed or was taken over ten minutes ago", () => {
  const now = Date.UTC(2026, 9, 23, 12);
  const read = (fields: Partial<Subscription>) =>
    ({ error: null, updated_at: now, ...fields }) as Subscription;
  expect(stale(read({}), now)).toBe(false);
  expect(stale(read({ updated_at: now - 9 * 60_000 }), now)).toBe(false);
  expect(stale(read({ updated_at: now - 11 * 60_000 }), now)).toBe(true);
  expect(stale(read({ error: "unreachable" }), now)).toBe(true);
});
