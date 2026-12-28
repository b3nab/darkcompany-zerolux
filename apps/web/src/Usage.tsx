import { useEffect, useState } from "react";
import { RefreshCwIcon } from "lucide-react";
import { errorMessage, kernelUrl, readSubscriptions } from "@zerolux/chat";
import type { Subscription } from "@zerolux/chat";
import { PageHead } from "./panes";
import { TrayPlan } from "./TrayPanel";
import { Button } from "@/components/ui/button";

/** The person's plans, and how much of each is used, as the menu bar shows them. */
export function Usage() {
  const [plans, setPlans] = useState<Subscription[]>();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const read = async (again = true) => {
    setReading(true);
    try {
      setPlans(await readSubscriptions(kernelUrl(), again));
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setReading(false);
    }
  };
  useEffect(() => void read(false), []);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHead title="Plans and usage">
        <Button
          variant="ghost"
          size="sm"
          disabled={reading}
          onClick={() => void read()}
        >
          <RefreshCwIcon className={reading ? "animate-spin" : undefined} />
          Read again
        </Button>
      </PageHead>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4">
        <div className="mx-auto max-w-xl">
          {error && <p className="text-sm text-destructive">{error}</p>}
          {plans?.map((plan) => (
            <TrayPlan
              key={plan.id}
              subscription={plan}
              kernel={kernelUrl()}
              now={Date.now()}
              read={() => read()}
            />
          ))}
          {plans?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No plan on this computer.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
