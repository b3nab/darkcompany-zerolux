import { useEffect, useState } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import {
  kernelUrl,
  limitName,
  pace,
  planTitle,
  providerNames,
  readSubscriptions,
  resetsIn,
  severityOf,
  stale,
} from "@zerolux/chat";
import type { PlanLimit, Subscription } from "@zerolux/chat";
import { stored } from "./stored";

/** The person's plans, read again every few minutes and as one looks. */
export function usePlans(enabled = true) {
  const [plans, setPlans] = useState<Subscription[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const read = () =>
      void readSubscriptions(kernelUrl(), false).then(setPlans, () => {});
    read();
    const timer = setInterval(read, 5 * 60_000);
    return () => clearInterval(timer);
  }, [enabled]);
  return plans;
}

/** One of a plan's limits as a line: how far it is, where an even pace would be, when it starts over. */
export function Limit({
  limit,
  now,
  wide,
}: {
  limit: PlanLimit;
  now: number;
  /** With room for its name and its end in full. */
  wide?: boolean;
}) {
  const severity = severityOf(limit);
  const even = pace(limit, now)?.expected;
  const ends = limit.resets_at
    ? `Starts over in ${resetsIn(limit.resets_at, now)}`
    : undefined;
  return (
    <span
      title={[`${limitName(limit)}: ${Math.round(limit.percent)}% used`, ends]
        .filter(Boolean)
        .join("\n")}
      className="flex min-w-0 flex-1 items-center gap-2"
    >
      <span className={cn("shrink-0", !wide && "@max-md:hidden")}>
        {limitName(limit)}
      </span>
      <span
        role="meter"
        aria-label={limitName(limit)}
        aria-valuenow={Math.round(limit.percent)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="relative h-[3px] min-w-8 flex-1 rounded-full bg-foreground/10"
      >
        <span
          style={{ width: `${Math.min(100, limit.percent)}%` }}
          className={cn(
            "absolute inset-y-0 left-0 rounded-full bg-foreground/55 transition-[width] duration-500",
            severity === "warning" && "bg-human",
            severity === "critical" && "bg-destructive",
          )}
        />
        {even !== undefined && (
          <span
            title="An even pace"
            style={{ left: `${even}%` }}
            className="absolute -inset-y-[3px] w-px bg-foreground/45"
          />
        )}
      </span>
      <span
        className={cn(
          "shrink-0 text-foreground tabular-nums",
          severity === "critical" && "text-destructive",
        )}
      >
        {Math.round(limit.percent)}%
      </span>
      {limit.resets_at && (
        <span
          className={cn("shrink-0 tabular-nums", !wide && "@max-xl:hidden")}
        >
          {resetsIn(limit.resets_at, now)}
        </span>
      )}
    </span>
  );
}

const shownAt = stored<boolean>(
  "zerolux-plans",
  true,
  (kept): kept is boolean => typeof kept === "boolean",
);
export const planBar = shownAt;

/** The foot of the window: each plan apart, all the way across, each of its limits a line. */
export function PlanBar() {
  const plans = usePlans();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  if (!shownAt.use() || !plans.length) return null;
  return (
    <footer
      aria-label="Plans"
      className="flex h-7 shrink-0 divide-x border-t bg-sidebar text-[12px] text-faint"
    >
      {plans.map((plan) => (
        <Link
          key={plan.id}
          to="/usage"
          className="@container flex min-w-0 flex-1 items-center transition-colors hover:bg-accent"
        >
          <span className="flex min-w-0 flex-1 items-center gap-5 px-4">
            <span
              className={cn(
                "shrink-0 text-muted-foreground",
                stale(plan, now) && "opacity-60",
              )}
            >
              {providerNames[plan.provider]} {planTitle(plan)}
            </span>
            {plan.error ? (
              <span className="truncate text-attention">{plan.error}</span>
            ) : (
              plan.limits.map((limit) => (
                <Limit
                  key={limit.kind + (limit.label ?? "")}
                  limit={limit}
                  now={now}
                />
              ))
            )}
          </span>
        </Link>
      ))}
    </footer>
  );
}
