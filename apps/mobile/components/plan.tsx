import { Link } from "expo-router";
import { Coming } from "@/components/coming";
import { ArrowUpRightIcon, RotateCwIcon } from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import type { ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  activityBars,
  ago,
  amountOf,
  dayAndTime,
  driverKinds,
  errorMessage,
  headline,
  kernelUrl,
  limitGroups,
  limitTitle,
  pace,
  planHabits,
  planNews,
  planPages,
  planTitle,
  providerNames,
  redeemReset,
  rereadSubscriptions,
  resetSays,
  resetsAt,
  resetsIn,
  severityOf,
  stale,
  useSubscriptions,
  usePlanDetails,
} from "@zerolux/chat";
import type { PlanLimit, Subscription, PlanDetails } from "@zerolux/chat";
import { HarnessMark } from "@/components/harness-mark";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const fills: Record<string, string> = {
  normal: "bg-foreground/60",
  warning: "bg-human",
  critical: "bg-destructive",
};
const inks: Record<string, string> = {
  warning: "text-human",
  critical: "text-destructive",
};
const newsInk = {
  bad: "text-destructive",
  warn: "text-human",
  quiet: "text-faint",
};
const shades = [
  "bg-foreground/70",
  "bg-foreground/45",
  "bg-foreground/30",
  "bg-foreground/20",
];
const limitKey = (limit: PlanLimit) => `${limit.kind}:${limit.label ?? ""}`;

const PlanMark = ({ plan, size }: { plan: Subscription; size: number }) => (
  <HarnessMark
    harness={plan.provider === "claude" ? "claude-code" : "codex"}
    size={size}
  />
);

/** A limit as a line: how far it is and, on a week, where an even pace would be. */
function LimitLine({
  limit,
  name,
  now,
  thin,
}: {
  limit: PlanLimit;
  name: string;
  now: number;
  thin?: boolean;
}) {
  const even = pace(limit, now)?.expected;
  const severity = severityOf(limit);
  const parts = severity === "normal" ? limit.parts : undefined;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={name}
      accessibilityValue={{ now: Math.round(limit.percent), min: 0, max: 100 }}
      className={cn("justify-center", thin ? "h-1" : "h-3")}
    >
      <View
        className={cn(
          "overflow-hidden rounded-full bg-foreground/10",
          thin ? "h-1" : "h-1.5",
        )}
      >
        <View
          style={{ width: `${Math.min(100, limit.percent)}%` }}
          className={cn(
            "h-full flex-row gap-px overflow-hidden rounded-full",
            !parts?.length && fills[severity],
          )}
        >
          {parts?.map((part, i) => (
            <View
              key={part.id}
              style={{ flexGrow: part.percent }}
              className={shades[i % shades.length]}
            />
          ))}
        </View>
      </View>
      {even !== undefined && !thin ? (
        <View
          style={{ start: `${even}%` }}
          className="absolute inset-y-0 w-px bg-foreground/50"
        />
      ) : null}
    </View>
  );
}

/** Each plan in a few signs: its name, its limits, the one that matters most. */
export function PlanLines() {
  const { subscriptions: plans } = useSubscriptions();
  const now = Date.now();
  if (plans && !plans.length)
    return (
      <Text className="px-4 pt-1 pb-4 text-[14.5px] text-faint">
        No plan on this computer.
      </Text>
    );
  return (
    <View className="gap-4 px-4 pb-4">
      {plans?.map((plan) => {
        const main = headline(plan);
        return (
          <Link
            key={plan.id}
            href={{ pathname: "/usage", params: { plan: plan.id } }}
            asChild
          >
            <Pressable
              accessibilityRole="button"
              className="gap-2 active:opacity-60"
            >
              <View className="flex-row items-center gap-2.5">
                <PlanMark plan={plan} size={17} />
                <Text numberOfLines={1} className="flex-1 text-[15px]">
                  {providerNames[plan.provider]} {planTitle(plan)}
                </Text>
                {main ? (
                  <Text className={cn("text-[15px]", inks[severityOf(main)])}>
                    {Math.round(main.percent)}%
                  </Text>
                ) : null}
              </View>
              <View className="gap-1">
                {plan.limits.map((limit) => (
                  <LimitLine
                    key={limitKey(limit)}
                    limit={limit}
                    name={limitTitle(plan.provider, limit)}
                    now={now}
                    thin
                  />
                ))}
              </View>
            </Pressable>
          </Link>
        );
      })}
    </View>
  );
}

function LimitRow({
  plan,
  limit,
  now,
}: {
  plan: Subscription;
  limit: PlanLimit;
  now: number;
}) {
  const name = limitTitle(plan.provider, limit);
  const used = Math.round(limit.percent);
  const parts = limit.parts?.filter((part) => part.percent > 0);
  return (
    <View className="gap-1">
      <View className="flex-row items-baseline gap-2">
        <Text numberOfLines={1} className="flex-1 text-[15.5px]">
          {name}
        </Text>
        <Text className={cn("text-[15px]", inks[severityOf(limit)])}>
          {used}% used
        </Text>
      </View>
      <LimitLine limit={limit} name={name} now={now} />
      <View className="flex-row gap-3">
        <Text numberOfLines={1} className="flex-1 text-[13.5px] text-faint">
          {limit.resets_at
            ? limit.group === "session"
              ? `Resets in ${resetsIn(limit.resets_at, now)}`
              : `Resets ${dayAndTime(limit.resets_at)}, in ${resetsIn(limit.resets_at, now)}`
            : "Starts with the next message"}
        </Text>
        {plan.provider === "chatgpt" ? (
          <Text className="text-[13.5px] text-faint">{100 - used}% left</Text>
        ) : limit.of_week ? (
          <Text className="text-[13.5px] text-faint">
            Up to {limit.of_week}% of the week
          </Text>
        ) : null}
      </View>
      {parts?.length ? (
        <View className="flex-row flex-wrap gap-x-4 gap-y-1 pt-0.5">
          {parts.map((part) => (
            <View key={part.id} className="flex-row items-center gap-1.5">
              <View
                className={cn(
                  "size-2 rounded-[2px]",
                  shades[limit.parts!.indexOf(part) % shades.length],
                )}
              />
              <Text className="text-[13.5px] text-muted-foreground">
                {part.name}
              </Text>
              <Text className="text-[13.5px] text-faint">
                {Math.round(part.percent)}%
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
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
  <View className="gap-3">
    <View className="min-h-6 flex-row items-center gap-3">
      <Text
        accessibilityRole="header"
        className="flex-1 text-[13.5px] text-faint"
      >
        {title}
      </Text>
      {end}
    </View>
    {children}
  </View>
);

function Out({ to, children }: { to: string; children: string }) {
  const muted = String(useCSSVariable("--color-muted-foreground"));
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={10}
      onPress={() => void Linking.openURL(to)}
      className="flex-row items-center gap-0.5 active:opacity-60"
    >
      <Text className="text-[14.5px] text-muted-foreground">{children}</Text>
      <ArrowUpRightIcon color={muted} size={15} strokeWidth={1.8} />
    </Pressable>
  );
}

/** The resets a plan has to use: what each takes back to full and until when it is good. */
function Resets({ plan, now }: { plan: Subscription; now: number }) {
  const [asking, setAsking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean }>();
  // Claude gives its own only on its site, and says nothing of them to Claude Code.
  if (plan.provider === "claude")
    return (
      <Part title="Limit resets">
        <View className="flex-row items-center gap-3">
          <Text className="flex-1 text-[15px] text-muted-foreground">
            Claude keeps them on its own site
          </Text>
          <Out to={planPages.claude}>See them</Out>
        </View>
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
      void Haptics.notificationAsync();
      setNote({ text: resetSays[outcome], bad: outcome === "no_credit" });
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
        available ? (
          <Text className="text-[13.5px] text-faint">
            {available} available
          </Text>
        ) : null
      }
    >
      {rows.map((credit) => (
        <View
          key={credit.id}
          className="gap-3 rounded-xl border border-border px-3.5 py-3"
        >
          <View className="flex-row items-center gap-3">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-[15px]">
                {credit.title ?? "Full reset"}
              </Text>
              <Text
                className={cn(
                  "text-[13.5px] text-faint",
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
              </Text>
            </View>
            {asking === credit.id ? null : (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onPress={() => {
                  setAsking(credit.id);
                  setNote(undefined);
                }}
              >
                <Text>Use</Text>
              </Button>
            )}
          </View>
          {asking === credit.id ? (
            <View className="gap-3">
              <Text className="text-[14px] leading-5 text-muted-foreground">
                The {covers} {covers.includes(" and ") ? "go" : "goes"} back to
                full and starts over from now. It cannot be undone.
              </Text>
              <View className="flex-row gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onPress={() => void use(credit.id)}
                >
                  <Text>Use this reset</Text>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onPress={() => setAsking(undefined)}
                >
                  <Text>Cancel</Text>
                </Button>
              </View>
            </View>
          ) : null}
        </View>
      ))}
      {!rows.length && !note ? (
        <Text className="text-[15px] text-muted-foreground">None now</Text>
      ) : null}
      {note ? (
        <Text
          accessibilityLiveRegion="polite"
          className={cn(
            "text-[14px]",
            note.bad ? "text-destructive" : "text-success",
          )}
        >
          {note.text}
        </Text>
      ) : null}
    </Part>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <View className="flex-row items-baseline gap-3">
    <Text className="flex-1 text-[15px] text-muted-foreground">{name}</Text>
    <Text className="text-[15px]">{children}</Text>
  </View>
);

/** What goes on when a limit is used up. */
function Credits({ plan, now }: { plan: Subscription; now: number }) {
  const extra = plan.extra_usage;
  const change = <Out to={planPages[plan.provider]}>Change</Out>;
  if (plan.provider === "claude") {
    if (!extra) return null;
    return (
      <Part title="Usage credits" end={change}>
        {extra.enabled ? (
          <View className="gap-1.5">
            <Fact name="Spent this month">
              {amountOf(extra.used ?? 0, extra.currency)}
              <Text className="text-[15px] text-faint">
                {extra.limit
                  ? ` of ${amountOf(extra.limit, extra.currency)}`
                  : ", no limit"}
              </Text>
            </Fact>
            {extra.limit && extra.used !== null ? (
              <LimitLine
                name="Usage credits"
                now={now}
                limit={{
                  kind: "month",
                  group: "month",
                  label: null,
                  percent: (extra.used / extra.limit) * 100,
                  resets_at: null,
                  severity: null,
                  active: null,
                }}
              />
            ) : null}
            {extra.balance != null ? (
              <Fact name="Balance">
                {amountOf(extra.balance, extra.currency)}
              </Fact>
            ) : null}
          </View>
        ) : (
          <Text className="text-[15px] text-muted-foreground">
            Off: work waits for the reset
          </Text>
        )}
      </Part>
    );
  }
  return (
    <Part title="Credits" end={change}>
      {plan.credits ? (
        <Fact name="Used once a limit is reached">
          {plan.credits.unlimited
            ? "Unlimited"
            : Number(plan.credits.balance ?? 0).toLocaleString()}
        </Fact>
      ) : (
        <Text className="text-[15px] text-muted-foreground">
          None: work waits for the reset
        </Text>
      )}
    </Part>
  );
}

function Share({
  name,
  about,
  percent,
}: {
  name: string;
  about?: string;
  percent: number;
}) {
  return (
    <View className="flex-row items-center gap-3">
      <Text numberOfLines={1} className="min-w-0 flex-1 text-[15px]">
        {name}
        {about ? (
          <Text className="text-[13.5px] text-faint">{`  ${about}`}</Text>
        ) : null}
      </Text>
      <View className="h-1 w-18 overflow-hidden rounded-full bg-foreground/10">
        <View
          style={{ width: `${percent}%` }}
          className="h-full rounded-full bg-foreground/45"
        />
      </View>
      <Text className="min-w-10 text-right text-[14px] text-muted-foreground">
        {percent}%
      </Text>
    </View>
  );
}

/** What one sees of a plan only by looking closer, as it comes. */
function Details({ plan }: { plan: Subscription }) {
  const { details, reading, error } = usePlanDetails(plan.id);
  if (reading) return <Coming rows={3} />;
  if (!details) return <Text className="text-[14px] text-faint">{error}</Text>;
  return (
    <>
      <Drivers drivers={details.drivers} />
      <Activity kept={details.activity} />
    </>
  );
}

/** What the plan went to, from the sessions on the kernel's computer. */
function Drivers({ drivers }: { drivers: PlanDetails["drivers"] }) {
  const [span, setSpan] = useState<"day" | "week">("week");
  if (!drivers) return null;
  const { habits, items } = drivers[span];
  return (
    <Part title="What used it, on that computer">
      <Segmented
        options={[
          ["day", "24 hours"],
          ["week", "7 days"],
        ]}
        value={span}
        choose={setSpan}
      />
      <View className="gap-2.5">
        {[...habits]
          .sort((a, b) => b.percent - a.percent)
          .map((one) => (
            <Share
              key={one.id}
              name={planHabits[one.id] ?? one.id}
              percent={one.percent}
            />
          ))}
      </View>
      <View className="gap-2.5 pt-1">
        {[...items]
          .sort((a, b) => b.percent - a.percent)
          .slice(0, 6)
          .map((one) => (
            <Share
              key={one.name}
              name={one.name}
              about={driverKinds[one.kind]}
              percent={one.percent}
            />
          ))}
      </View>
    </Part>
  );
}

const tokens = (count: number) =>
  new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(count);

/** The plan's tokens, a day or a week at a time; a bar pressed says its own. */
function Activity({ kept }: { kept: PlanDetails["activity"] }) {
  const [by, setBy] = useState<"day" | "week">("day");
  const [at, setAt] = useState<number>();
  if (!kept?.days.length) return null;
  const bars = activityBars(kept, by);
  const most = Math.max(...bars.map((bar) => bar.count), 1);
  const shown = at === undefined ? undefined : bars[at];
  return (
    <Part
      title="Tokens"
      end={
        shown ? (
          <Text className="text-[13.5px] text-muted-foreground">
            {shown.from}: {tokens(shown.count)}
          </Text>
        ) : null
      }
    >
      <Segmented
        options={[
          ["day", "Days"],
          ["week", "Weeks"],
        ]}
        value={by}
        choose={(next) => {
          setAt(undefined);
          setBy(next);
        }}
      />
      <View className="gap-1.5">
        <View className="h-18 flex-row items-end gap-[3px]">
          {bars.map((bar, i) => (
            <Pressable
              key={bar.from}
              accessibilityRole="button"
              accessibilityState={{ selected: at === i }}
              accessibilityLabel={`${bar.from}: ${tokens(bar.count)}`}
              onPress={() => setAt(at === i ? undefined : i)}
              className="h-full flex-1 justify-end"
            >
              <View
                style={{ height: `${Math.max(2, (bar.count / most) * 100)}%` }}
                className={cn(
                  "rounded-[2px]",
                  at === i ? "bg-foreground/75" : "bg-foreground/30",
                )}
              />
            </Pressable>
          ))}
        </View>
        <View className="flex-row justify-between">
          <Text className="text-[12.5px] text-faint">{bars[0]!.from}</Text>
          <Text className="text-[12.5px] text-faint">
            {by === "day" ? "Today" : "This week"}
          </Text>
        </View>
      </View>
      {kept.peak !== null ? (
        <Fact name="Most in a day">{tokens(kept.peak)}</Fact>
      ) : null}
      {kept.streak !== null ? (
        <Fact name="Days in a row">{kept.streak}</Fact>
      ) : null}
    </Part>
  );
}

/** A plan whole, in the parts and with the names of its provider's own page. */
export function PlanWhole({ plan, now }: { plan: Subscription; now: number }) {
  const news = planNews(plan, now);
  const muted = String(useCSSVariable("--color-muted-foreground"));
  return (
    <View className="gap-7 px-5">
      <View className="gap-2.5">
        <View className="flex-row items-center gap-3">
          <PlanMark plan={plan} size={24} />
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="text-[18px] font-semibold">
              {providerNames[plan.provider]} {planTitle(plan)}
            </Text>
            {plan.account ? (
              <Text numberOfLines={1} className="text-[13.5px] text-faint">
                {plan.account}
              </Text>
            ) : null}
          </View>
          <Out to={planPages[plan.provider]}>
            {plan.provider === "claude" ? "claude.ai" : "chatgpt.com"}
          </Out>
        </View>
        {stale(plan, now) ? (
          <View className="flex-row items-center gap-2">
            <Text className="flex-1 text-[14px] text-human">
              {[plan.error, `Read ${ago(plan.updated_at, now)}`]
                .filter(Boolean)
                .join(". ")}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Read again"
              hitSlop={10}
              onPress={() => void rereadSubscriptions().catch(() => {})}
            >
              <RotateCwIcon color={muted} size={17} strokeWidth={1.8} />
            </Pressable>
          </View>
        ) : null}
        {news ? (
          <Text className={cn("text-[14.5px]", newsInk[news.tone])}>
            {news.text}
          </Text>
        ) : null}
      </View>
      {limitGroups(plan).map((group) => (
        <Part key={group.title} title={group.title}>
          <View className="gap-5">
            {group.limits.map((limit) => (
              <LimitRow
                key={limitKey(limit)}
                plan={plan}
                limit={limit}
                now={now}
              />
            ))}
          </View>
        </Part>
      ))}
      <Resets plan={plan} now={now} />
      <Credits plan={plan} now={now} />
      <Details plan={plan} />
    </View>
  );
}
