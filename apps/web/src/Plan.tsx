import { useState } from "react";
import type { ReactNode } from "react";
import { ArrowUpRightIcon, RotateCwIcon } from "lucide-react";
import { cn } from "cn";
import {
  ago,
  dayAndTime,
  errorMessage,
  limitGroups,
  limitTitle,
  pace,
  planPages,
  planStatus,
  planTitle,
  providerNames,
  redeemReset,
  rereadSubscriptions,
  resetsAt,
  resetsIn,
  severityOf,
  stale,
  kernelUrl,
} from "@zerolux/chat";
import type {
  PlanLimit,
  PlanStatus,
  ResetOutcome,
  Subscription,
} from "@zerolux/chat";
import RubberSegment from "./bits/RubberSegment";
import { HarnessMark } from "@/components/profile";
import { Button } from "@/components/ui/button";

export const PlanMark = ({
  plan,
  className,
}: {
  plan: Subscription;
  className?: string;
}) => (
  <HarnessMark
    harness={plan.provider === "claude" ? "claude-code" : "codex"}
    className={className}
  />
);

const fills = {
  normal: "bg-foreground/60",
  warning: "bg-human",
  critical: "bg-destructive",
} as Record<string, string>;
const inks = { warning: "text-human", critical: "text-destructive" } as Record<
  string,
  string
>;
export const inkOf = (limit: PlanLimit) => inks[severityOf(limit)];
export const limitKey = (limit: PlanLimit) =>
  `${limit.kind}:${limit.label ?? ""}`;

/** A limit as a line: how far it is and, on a week, where an even pace would be. */
export function LimitLine({
  limit,
  name,
  now,
  className,
}: {
  limit: PlanLimit;
  /** Said to who cannot see it; none where the words are beside it. */
  name?: string;
  now: number;
  className?: string;
}) {
  const even = pace(limit, now)?.expected;
  const severity = severityOf(limit);
  const parts = severity === "normal" ? limit.parts : undefined;
  return (
    <span
      role="meter"
      aria-label={name}
      aria-valuenow={Math.round(limit.percent)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn(
        "relative block h-1 rounded-full bg-foreground/10",
        className,
      )}
    >
      <span
        style={{ width: `${Math.min(100, limit.percent)}%` }}
        className={cn(
          "absolute inset-y-0 left-0 flex gap-px overflow-hidden rounded-full transition-[width] duration-500",
          !parts?.length && fills[severity],
        )}
      >
        {parts?.map((part, i) => (
          <span
            key={part.id}
            style={{ flexGrow: part.percent }}
            className={shades[i % shades.length]}
          />
        ))}
      </span>
      {even !== undefined && (
        <span
          title="An even pace"
          style={{ left: `${even}%` }}
          className="absolute -inset-y-[3px] w-px bg-foreground/50"
        />
      )}
    </span>
  );
}
const shades = [
  "bg-foreground/70",
  "bg-foreground/45",
  "bg-foreground/30",
  "bg-foreground/20",
];

/** What a plan's one status says, in a line. */
export function planLine(plan: Subscription, now: number) {
  const { kind, limit, at }: PlanStatus = planStatus(plan, now);
  const name = limit && limitTitle(plan.provider, limit);
  if (kind === "reached")
    return {
      text: [
        name ? `${name} used up` : "Used up",
        at && `back in ${resetsIn(at, now)}`,
      ]
        .filter(Boolean)
        .join(", "),
      tone: "text-destructive",
    };
  if (kind === "runs_out" && at)
    return {
      text: `${name} runs out ${dayAndTime(at)} at this pace`,
      tone: "text-human",
    };
  if (kind === "lasts")
    return { text: "At this pace it lasts the week", tone: "text-faint" };
}

function LimitRow({
  plan,
  limit,
  now,
  full,
}: {
  plan: Subscription;
  limit: PlanLimit;
  now: number;
  /** With what took it, in words too. */
  full?: boolean;
}) {
  const name = limitTitle(plan.provider, limit);
  const used = Math.round(limit.percent);
  const parts = full ? limit.parts?.filter((part) => part.percent > 0) : [];
  return (
    <li className="flex flex-col gap-1.5">
      <span className="flex items-baseline gap-2 text-[13.5px]">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className={cn("tabular-nums", inkOf(limit))}>{used}% used</span>
      </span>
      <LimitLine
        limit={limit}
        name={name}
        now={now}
        className={full ? "my-0.5 h-1.5" : undefined}
      />
      <span className="flex gap-2 text-[12.5px] text-faint tabular-nums">
        <span
          title={limit.resets_at ? resetsAt(limit.resets_at) : undefined}
          className="min-w-0 flex-1 truncate"
        >
          {limit.resets_at
            ? limit.group === "session"
              ? `Resets in ${resetsIn(limit.resets_at, now)}`
              : `Resets ${dayAndTime(limit.resets_at)}, in ${resetsIn(limit.resets_at, now)}`
            : "Starts with the next message"}
        </span>
        {/* As each says it: ChatGPT counts what is left, Claude what a model may take of the week. */}
        {plan.provider === "chatgpt" && <span>{100 - used}% left</span>}
        {full && !!limit.of_week && (
          <span>Up to {limit.of_week}% of the week</span>
        )}
      </span>
      {!!parts?.length && (
        <ul
          aria-label={`What took ${name}`}
          className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground tabular-nums"
        >
          {parts.map((part) => (
            <li key={part.id} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={cn(
                  "size-2 rounded-[2px]",
                  shades[limit.parts!.indexOf(part) % shades.length],
                )}
              />
              {part.name}
              <span className="text-faint">{Math.round(part.percent)}%</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const Part = ({
  title,
  end,
  children,
}: {
  title: string;
  end?: ReactNode;
  children: ReactNode;
}) => (
  <section aria-label={title} className="flex flex-col gap-3">
    <h3 className="flex h-6 items-center text-[13px] text-faint">
      <span className="flex-1">{title}</span>
      {end}
    </h3>
    {children}
  </section>
);

const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <a
    href={to}
    target="_blank"
    rel="noopener noreferrer"
    className="inline-flex shrink-0 items-center gap-0.5 text-[13px] text-muted-foreground hover:text-foreground"
  >
    {children}
    <ArrowUpRightIcon className="size-3.5" />
  </a>
);

/** What an amount of money or credits is, from its cents. */
const amount = (cents: number, currency: string | null) =>
  new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currency ?? "USD",
  }).format(cents / 100);

const outcomes: Record<ResetOutcome, string> = {
  reset: "Your limits are full again",
  nothing_to_reset: "Nothing to reset now: it stays yours",
  no_credit: "No reset left",
  already_redeemed: "Already used",
};

/** The resets a plan has to use: what each takes back to full and until when it is good. */
function Resets({ plan, now }: { plan: Subscription; now: number }) {
  const [asking, setAsking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean }>();
  // Claude gives its own only on its site, and says nothing of them to Claude Code.
  if (plan.provider === "claude")
    return (
      <Part title="Limit resets">
        <p className="flex items-baseline gap-3 text-[13.5px] text-muted-foreground">
          <span className="flex-1">Claude keeps them on its own site</span>
          <Out to={planPages.claude}>See them</Out>
        </p>
      </Part>
    );
  if (!plan.resets) return null;
  const { available, credits } = plan.resets;
  const rows = credits.length
    ? credits
    : available
      ? [{ id: "", title: null, description: null, expires_at: null }]
      : [];
  const covers = plan.limits
    .filter((limit) => !limit.label)
    .map((limit) => limitTitle(plan.provider, limit).toLowerCase())
    .join(" and ");
  const use = async (id: string) => {
    setBusy(true);
    try {
      const outcome = await redeemReset(plan.id, id || undefined, kernelUrl());
      setNote({ text: outcomes[outcome], bad: outcome === "no_credit" });
      await rereadSubscriptions();
    } catch (error) {
      setNote({ text: errorMessage(error), bad: true });
    } finally {
      setBusy(false);
      setAsking(undefined);
    }
  };
  return (
    <Part
      title="Usage limit resets"
      end={
        available > 0 && (
          <span className="tabular-nums">{available} available</span>
        )
      }
    >
      {rows.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg ring-1 ring-border">
          {rows.map((credit) => (
            <li key={credit.id} className="flex flex-col gap-2.5 px-3.5 py-3">
              <span className="flex items-center gap-3">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[13.5px]">
                    {credit.title ?? "Full reset"}
                  </span>
                  <span
                    title={
                      credit.expires_at
                        ? resetsAt(credit.expires_at)
                        : undefined
                    }
                    className={cn(
                      "text-[12.5px] text-faint tabular-nums",
                      credit.expires_at &&
                        credit.expires_at - now < 48 * 3_600_000 &&
                        "text-human",
                    )}
                  >
                    {credit.expires_at
                      ? `Expires ${resetsAt(credit.expires_at)}`
                      : credit.id
                        ? "Does not expire"
                        : `Takes the ${covers} back to full`}
                  </span>
                </span>
                {asking !== credit.id && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setAsking(credit.id);
                      setNote(undefined);
                    }}
                  >
                    Use
                  </Button>
                )}
              </span>
              {asking === credit.id && (
                <span className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="min-w-48 flex-1 text-muted-foreground">
                    The {covers} {covers.includes(" and ") ? "go" : "goes"} back
                    to full and starts over from now. It cannot be undone.
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setAsking(undefined)}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void use(credit.id)}
                  >
                    Use this reset
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!rows.length && !note && (
        <p className="text-[13.5px] text-muted-foreground">None now</p>
      )}
      {note && (
        <p
          role="status"
          className={cn(
            "text-[13px]",
            note.bad ? "text-destructive" : "text-success",
          )}
        >
          {note.text}
        </p>
      )}
    </Part>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <span className="flex items-baseline gap-3 text-[13.5px]">
    <span className="flex-1 text-muted-foreground">{name}</span>
    <span className="tabular-nums">{children}</span>
  </span>
);

/** What goes on when a limit is used up. */
function Credits({ plan, now }: { plan: Subscription; now: number }) {
  const extra = plan.extra_usage;
  const page = <Out to={planPages[plan.provider]}>Change</Out>;
  if (plan.provider === "claude") {
    if (!extra) return null;
    if (!extra.enabled)
      return (
        <Part title="Usage credits" end={page}>
          <p className="text-[13.5px] text-muted-foreground">
            Off: work waits for the reset
          </p>
        </Part>
      );
    const line =
      extra.limit && extra.used !== null
        ? {
            kind: "month",
            group: "month",
            label: null,
            percent: (extra.used / extra.limit) * 100,
            resets_at: null,
            severity: null,
            active: null,
          }
        : undefined;
    return (
      <Part title="Usage credits" end={page}>
        <div className="flex flex-col gap-2">
          <Fact name="Spent this month">
            {amount(extra.used ?? 0, extra.currency)}
            <span className="text-faint">
              {extra.limit
                ? ` of ${amount(extra.limit, extra.currency)}`
                : ", no limit"}
            </span>
          </Fact>
          {line && (
            <LimitLine
              limit={line}
              name="Usage credits"
              now={now}
              className="mb-1 h-1.5"
            />
          )}
          {extra.balance != null && (
            <Fact name="Balance">{amount(extra.balance, extra.currency)}</Fact>
          )}
        </div>
      </Part>
    );
  }
  const { credits } = plan;
  return (
    <Part title="Credits" end={page}>
      {credits ? (
        <Fact name="Used once a limit is reached">
          {credits.unlimited
            ? "Unlimited"
            : Number(credits.balance ?? 0).toLocaleString()}
        </Fact>
      ) : (
        <p className="text-[13.5px] text-muted-foreground">
          None: work waits for the reset
        </p>
      )}
    </Part>
  );
}

const segment = {
  size: "sm",
  radius: 7,
  inset: 2,
  trackColor: "color-mix(in oklab, var(--color-foreground) 7%, transparent)",
  thumbColor: "var(--color-background)",
  textColor: "var(--color-foreground)",
  activeTextColor: "var(--color-foreground)",
  className: "shadow-none!",
} as const;

const habits: Record<string, string> = {
  long_context: "Long conversations",
  subagent_heavy: "Many subagents",
  high_parallel: "Several sessions at once",
  cache_miss: "Back after a pause",
  cron: "On a schedule",
};
const kinds = {
  agent: "Subagent",
  skill: "Skill",
  plugin: "Plugin",
  mcp_server: "MCP server",
};

/** What the plan went to, from the sessions on this computer. */
function Drivers({ plan }: { plan: Subscription }) {
  const [span, setSpan] = useState<"day" | "week">("week");
  if (!plan.drivers) return null;
  const { habits: how, items } = plan.drivers[span];
  const row = (name: string, about: string | undefined, percent: number) => (
    <li
      key={name}
      className="grid grid-cols-[minmax(0,1fr)_5rem_2.5rem] items-center gap-3 text-[13.5px]"
    >
      <span className="truncate">
        {name}
        {about && (
          <span className="ml-2 text-[12.5px] text-faint">{about}</span>
        )}
      </span>
      <span aria-hidden className="h-1 rounded-full bg-foreground/10">
        <span
          style={{ width: `${percent}%` }}
          className="block h-full rounded-full bg-foreground/45"
        />
      </span>
      <span className="text-right text-muted-foreground tabular-nums">
        {percent}%
      </span>
    </li>
  );
  return (
    <Part
      title="What used it, on this computer"
      end={
        <RubberSegment
          {...segment}
          aria-label="Since when"
          items={[
            { value: "day", label: "24 hours" },
            { value: "week", label: "7 days" },
          ]}
          value={span}
          onChange={(next) => setSpan(next as typeof span)}
        />
      }
    >
      {how.length + items.length ? (
        <div className="flex flex-col gap-4">
          {how.length > 0 && (
            <ul aria-label="How" className="flex flex-col gap-2">
              {[...how]
                .sort((a, b) => b.percent - a.percent)
                .map((one) =>
                  row(habits[one.id] ?? one.id, undefined, one.percent),
                )}
            </ul>
          )}
          {items.length > 0 && (
            <ul aria-label="With what" className="flex flex-col gap-2">
              {[...items]
                .sort((a, b) => b.percent - a.percent)
                .slice(0, 6)
                .map((one) => row(one.name, kinds[one.kind], one.percent))}
            </ul>
          )}
        </div>
      ) : (
        <p className="text-[13.5px] text-muted-foreground">Nothing yet</p>
      )}
    </Part>
  );
}

const tokens = (count: number) =>
  new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(count);

/** The plan's tokens, a day or a week at a time. */
function Activity({ plan }: { plan: Subscription }) {
  const [by, setBy] = useState<"day" | "week">("day");
  const kept = plan.activity;
  if (!kept?.days.length) return null;
  const counts = new Map(kept.days.map((day) => [day.date, day.tokens]));
  const last = new Date();
  const many = by === "day" ? 30 : 12;
  const bars = Array.from({ length: many }, (_, i) => {
    const back = many - 1 - i;
    const span = by === "day" ? 1 : 7;
    let count = 0;
    let from = "";
    for (let d = span - 1; d >= 0; d--) {
      const at = new Date(last);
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
  const most = Math.max(...bars.map((bar) => bar.count), 1);
  return (
    <Part
      title="Tokens"
      end={
        <RubberSegment
          {...segment}
          aria-label="Tokens by"
          items={[
            { value: "day", label: "Days" },
            { value: "week", label: "Weeks" },
          ]}
          value={by}
          onChange={(next) => setBy(next as typeof by)}
        />
      }
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex h-16 items-end gap-[3px]">
          {bars.map((bar) => (
            <span
              key={bar.from}
              title={`${by === "week" ? "Week of " : ""}${bar.from}: ${tokens(bar.count)}`}
              className="group/day flex h-full flex-1 items-end"
            >
              <span
                style={{ height: `${Math.max(2, (bar.count / most) * 100)}%` }}
                className="w-full rounded-[2px] bg-foreground/30 group-hover/day:bg-foreground/60"
              />
            </span>
          ))}
        </div>
        <span className="flex justify-between text-[12px] text-faint">
          <span>{bars[0]!.from}</span>
          <span>{by === "day" ? "Today" : "This week"}</span>
        </span>
      </div>
      <div className="flex flex-col gap-2">
        {kept.peak !== null && (
          <Fact name="Most in a day">{tokens(kept.peak)}</Fact>
        )}
        {kept.streak !== null && (
          <Fact name="Days in a row">{kept.streak}</Fact>
        )}
      </div>
    </Part>
  );
}

const Heading = ({ plan, big }: { plan: Subscription; big?: boolean }) => (
  <span className="flex min-w-0 items-center gap-2.5">
    <PlanMark plan={plan} className={big ? "size-7" : "size-5"} />
    <span className="flex min-w-0 flex-1 flex-col">
      <span className={cn("truncate font-medium", big && "text-[16px]")}>
        {providerNames[plan.provider]} {planTitle(plan)}
      </span>
      {big && plan.account && (
        <span className="truncate text-[12.5px] text-faint">
          {plan.account}
        </span>
      )}
    </span>
  </span>
);

/** A reading that failed or is old says so. */
const Old = ({ plan, now }: { plan: Subscription; now: number }) =>
  stale(plan, now) && (
    <p className="flex items-center gap-2 text-[12.5px] text-human">
      <span className="min-w-0 flex-1">
        {[plan.error, `Read ${ago(plan.updated_at, now)}`]
          .filter(Boolean)
          .join(". ")}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Read again"
        title="Read again"
        onClick={() => void rereadSubscriptions()}
      >
        <RotateCwIcon />
      </Button>
    </p>
  );

/** A plan at a glance, over the bar: its limits, and what is there to use. */
export function PlanGlance({ plan, now }: { plan: Subscription; now: number }) {
  const line = planLine(plan, now);
  const extra = plan.extra_usage;
  const more = [
    plan.resets?.available &&
      `${plan.resets.available} ${plan.resets.available === 1 ? "reset" : "resets"} to use`,
    extra?.enabled &&
      `${amount(extra.used ?? 0, extra.currency)} in credits this month`,
    plan.credits &&
      `${plan.credits.unlimited ? "Unlimited" : Number(plan.credits.balance ?? 0).toLocaleString()} credits`,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-3.5 p-4">
      <Heading plan={plan} />
      <Old plan={plan} now={now} />
      <ul className="flex flex-col gap-3.5">
        {plan.limits.map((limit) => (
          <LimitRow key={limitKey(limit)} plan={plan} limit={limit} now={now} />
        ))}
      </ul>
      {(line || more.length > 0) && (
        <p className="flex flex-col gap-1 border-t pt-3 text-[13px] text-muted-foreground">
          {line && <span className={line.tone}>{line.text}</span>}
          {more.map((one) => (
            <span key={one as string}>{one}</span>
          ))}
        </p>
      )}
    </div>
  );
}

/** A plan whole, in the parts and with the names of its provider's own page. */
export function PlanWhole({ plan, now }: { plan: Subscription; now: number }) {
  const line = planLine(plan, now);
  return (
    <article
      id={`plan-${plan.id}`}
      aria-label={`${providerNames[plan.provider]} ${planTitle(plan)}`}
      className="flex min-w-0 scroll-mt-5 flex-col gap-7 rounded-xl bg-card p-5 ring-1 ring-border"
    >
      <header className="flex flex-col gap-2.5">
        <span className="flex items-start gap-3">
          <span className="min-w-0 flex-1">
            <Heading plan={plan} big />
          </span>
          <Out to={planPages[plan.provider]}>
            {plan.provider === "claude" ? "claude.ai" : "chatgpt.com"}
          </Out>
        </span>
        <Old plan={plan} now={now} />
        {line && <p className={cn("text-[13.5px]", line.tone)}>{line.text}</p>}
      </header>
      {limitGroups(plan).map((group) => (
        <Part key={group.title} title={group.title}>
          <ul className="flex flex-col gap-5">
            {group.limits.map((limit) => (
              <LimitRow
                key={limitKey(limit)}
                plan={plan}
                limit={limit}
                now={now}
                full
              />
            ))}
          </ul>
        </Part>
      ))}
      <Resets plan={plan} now={now} />
      <Credits plan={plan} now={now} />
      <Drivers plan={plan} />
      <Activity plan={plan} />
    </article>
  );
}
