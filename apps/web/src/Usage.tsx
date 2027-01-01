import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { RefreshCwIcon } from "lucide-react";
import { cn } from "cn";
import {
  errorMessage,
  rereadSubscriptions,
  useSubscriptions,
} from "@zerolux/chat";
import { PlanWhole } from "./Plan";
import { PageHead } from "./panes";
import { Button } from "@/components/ui/button";

/** The person's plans, one beside the other, each told as its provider tells it. */
export function Usage() {
  const { subscriptions: plans, error } = useSubscriptions();
  const [failed, setFailed] = useState("");
  const [reading, setReading] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [params] = useSearchParams();
  const asked = params.get("plan");
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  // The one asked for comes in sight, where there are more than fit.
  const ready = !!plans;
  useEffect(() => {
    if (asked && ready)
      document
        .getElementById(`plan-${asked}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [asked, ready]);
  const read = () => {
    setReading(true);
    setFailed("");
    rereadSubscriptions()
      .catch((e: unknown) => setFailed(errorMessage(e)))
      .finally(() => {
        setNow(Date.now());
        setReading(false);
      });
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHead title="Plans and usage" column="max-w-6xl">
        <Button variant="ghost" size="sm" disabled={reading} onClick={read}>
          <RefreshCwIcon className={reading ? "animate-spin" : undefined} />
          Read again
        </Button>
      </PageHead>
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-6 pt-5 pb-16 max-md:px-4">
          {(failed || error) && (
            <p role="alert" className="mb-4 text-[13.5px] text-destructive">
              {failed || error}
            </p>
          )}
          <div
            className={cn(
              "grid items-start gap-4",
              (plans?.length ?? 2) > 1
                ? "@3xl:grid-cols-2"
                : "mx-auto max-w-2xl",
            )}
          >
            {plans?.map((plan) => (
              <PlanWhole key={plan.id} plan={plan} now={now} />
            ))}
            {!plans &&
              !error &&
              [0, 1].map((i) => (
                <div
                  key={i}
                  className="h-96 rounded-xl bg-card ring-1 ring-border"
                />
              ))}
          </div>
          {plans?.length === 0 && (
            <p className="text-[14px] text-muted-foreground">
              No subscription on this computer: sign in to Claude Code or Codex
              with yours, and it shows here.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
