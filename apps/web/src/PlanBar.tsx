import { useEffect, useState } from "react";
import { Link } from "react-router";
import { cn } from "cn";
import {
  headline,
  planTitle,
  providerNames,
  rereadSubscriptions,
  resetsIn,
  stale,
  useSubscriptions,
} from "@zerolux/chat";
import { inkOf, limitKey, LimitLine, PlanGlance, PlanMark } from "./Plan";
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@/components/ui/preview-card";

/** The foot of the window: each plan in a few signs, and the rest of it as one points at it. */
export function PlanBar() {
  const { subscriptions: plans } = useSubscriptions();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    const reading = setInterval(
      () => void rereadSubscriptions().catch(() => {}),
      5 * 60_000,
    );
    return () => {
      clearInterval(clock);
      clearInterval(reading);
    };
  }, []);
  if (!plans?.length) return null;
  return (
    <footer
      aria-label="Plans"
      className="@container flex h-7 shrink-0 items-stretch gap-1 border-t bg-sidebar px-2 text-[12px] text-muted-foreground"
    >
      {plans.map((plan) => {
        const main = headline(plan);
        const spent = !!main && main.percent >= 100;
        return (
          <PreviewCard key={plan.id}>
            <PreviewCardTrigger
              delay={120}
              closeDelay={120}
              render={
                <Link
                  to={`/usage?plan=${encodeURIComponent(plan.id)}`}
                  aria-label={`${providerNames[plan.provider]} ${planTitle(plan)}${main ? `, ${Math.round(main.percent)}% used` : ""}`}
                  className={cn(
                    "flex min-w-0 items-center gap-2 rounded-md px-2 transition-colors hover:bg-accent hover:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground",
                    stale(plan, now) && "opacity-60",
                  )}
                />
              }
            >
              <PlanMark plan={plan} className="size-4" />
              <span className="truncate @max-3xl:hidden">
                {providerNames[plan.provider]} {planTitle(plan)}
              </span>
              {/* Every limit of it, one under the other. */}
              <span
                aria-hidden
                className="flex w-9 shrink-0 flex-col gap-[2px]"
              >
                {plan.limits.slice(0, 4).map((limit) => (
                  <LimitLine
                    key={limitKey(limit)}
                    limit={{ ...limit, parts: null, group: "glance" }}
                    now={now}
                    className="h-[2.5px]"
                  />
                ))}
              </span>
              {main && (
                <span className={cn("shrink-0 tabular-nums", inkOf(main))}>
                  {spent && main.resets_at
                    ? `${main.label ? `${main.label} back` : "Back"} in ${resetsIn(main.resets_at, now)}`
                    : `${Math.round(main.percent)}%`}
                </span>
              )}
              {!main && plan.error && <span>Not read</span>}
            </PreviewCardTrigger>
            <PreviewCardContent
              side="top"
              align="start"
              sideOffset={8}
              className="w-80 p-0"
            >
              <PlanGlance plan={plan} now={now} />
            </PreviewCardContent>
          </PreviewCard>
        );
      })}
    </footer>
  );
}
