import { useEffect, useState } from "react";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import { cn } from "cn";
import {
  agentModelOption,
  agentModelValue,
  claudeModes,
  codexApprovalPolicies,
  codexSandboxes,
  planMode,
  useSessionSettings,
} from "@zerolux/chat";
import type { AgentSettings, ChatSession } from "@zerolux/chat";
import type { HarnessNow } from "./harness";
import RubberSegment from "./bits/RubberSegment";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";

const chip =
  "h-7 min-w-0 shrink gap-1 px-2 text-[13px] font-normal text-muted-foreground aria-expanded:bg-accent aria-expanded:text-foreground";
const row =
  "flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13.5px] transition-colors hover:bg-accent disabled:opacity-50";

/** What each way of asking means, in the words of what happens. */
const modes: Record<keyof typeof claudeModes, string> = {
  default: "Asks before it edits or runs",
  acceptEdits: "Edits by itself, asks before it runs",
  plan: "Reads and thinks, then shows its plan",
  auto: "Asks only for what looks risky",
  dontAsk: "Never asks: what is not allowed is refused",
  bypassPermissions: "Never asks: does everything",
};
const approvals: Record<keyof typeof codexApprovalPolicies, string> = {
  untrusted: "Asks for all but known safe commands",
  "on-request": "Asks when it needs to leave its sandbox",
  never: "Never asks",
};
const sandboxes: Record<keyof typeof codexSandboxes, string> = {
  "read-only": "Changes nothing",
  "workspace-write": "Changes its folder only",
  "danger-full-access": "The whole computer, and the network",
};
/** The order ⇧Tab goes through them, as in the harness's own terminal. */
const turns = ["default", "acceptEdits", "plan", "auto"] as const;

export function useControls(session: ChatSession) {
  return useSessionSettings(
    session.id,
    `${session.status}:${session.activity}`,
  );
}
type Controls = ReturnType<typeof useControls>;

/** The model, how hard it thinks and how fast: one chip, one press each. */
export function ModelChip({
  session,
  controls,
  harness,
}: {
  session: ChatSession;
  controls: Controls;
  harness: HarnessNow;
}) {
  const [query, setQuery] = useState("");
  const values = controls.data?.values ?? {};
  const models = controls.data?.models ?? [];
  const editable = controls.data?.editable ?? [];
  const value = agentModelValue(models, values.model);
  const model = agentModelOption(models, values.model);
  const efforts = model?.efforts ?? [];
  const disabled = controls.pending || session.status === "connecting";
  const change = (to: AgentSettings) => void controls.apply(to).catch(() => {});
  const near = harness.state?.ways.filter((way) => way.near) ?? [];
  const typed = query.trim().toLowerCase();
  const found = models.filter((one) =>
    `${one.label} ${one.value}`.toLowerCase().includes(typed),
  );
  return (
    <Popover
      onOpenChange={(open) => {
        setQuery("");
        if (open) controls.refresh();
      }}
    >
      <PopoverTrigger
        render={
          <Button type="button" variant="ghost" size="sm" className={chip} />
        }
      >
        <span className="truncate text-foreground">
          {model?.label ?? values.model ?? "Model"}
        </span>
        {values.effort && (
          <span className="shrink-0 max-sm:hidden">{values.effort}</span>
        )}
        {/* Only what is out of the ordinary. */}
        {near.map(({ key, value }) =>
          key === "fast" && value ? (
            <span key={key} className="shrink-0">
              fast
            </span>
          ) : key === "thinking" && !value ? (
            <span key={key} className="shrink-0 max-sm:hidden">
              no thinking
            </span>
          ) : null,
        )}
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="flex w-80 flex-col gap-0 p-0"
      >
        {models.length > 6 && (
          <label className="flex h-10 items-center gap-2.5 border-b px-3.5 text-faint">
            <SearchIcon className="size-4 shrink-0" />
            <input
              aria-label="Find a model"
              placeholder="Find a model"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground outline-none placeholder:text-faint"
            />
          </label>
        )}
        <div
          role="radiogroup"
          aria-label="Model"
          className="max-h-60 overflow-y-auto p-1.5"
        >
          {found.map((one) => (
            <button
              key={one.value}
              type="button"
              role="radio"
              aria-checked={one.value === value}
              disabled={disabled || !editable.includes("model")}
              onClick={() => change({ model: one.value })}
              className={row}
            >
              <span className="min-w-0 flex-1 truncate">{one.label}</span>
              {one.value === value && <CheckIcon className="size-4 shrink-0" />}
            </button>
          ))}
          {!found.length && (
            <p className="px-2 py-1.5 text-[13px] text-faint">
              No model by that name.
            </p>
          )}
        </div>
        {(efforts.length > 0 || near.length > 0) && (
          <div className="flex flex-col gap-2.5 border-t p-3.5">
            {efforts.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-[13px] text-muted-foreground">
                  Effort
                </span>
                <RubberSegment
                  aria-label="Effort"
                  size="sm"
                  radius={7}
                  inset={2}
                  equalSlots
                  items={efforts.map((effort) => ({
                    value: effort,
                    label: effort,
                  }))}
                  value={values.effort ?? undefined}
                  onChange={(effort) => change({ effort })}
                  disabled={disabled || !editable.includes("effort")}
                  trackColor="color-mix(in oklab, var(--color-foreground) 7%, transparent)"
                  thumbColor="var(--color-background)"
                  textColor="var(--color-foreground)"
                  activeTextColor="var(--color-foreground)"
                  className="w-full shadow-none!"
                />
              </div>
            )}
            {near.map((way) => (
              <label
                key={way.key}
                className="flex items-center gap-3 text-[13.5px]"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  {way.label}
                  <span className="text-[12.5px] text-faint">{way.about}</span>
                </span>
                <Switch
                  checked={way.value === true}
                  onCheckedChange={(on) =>
                    void harness.change({ way: way.key, value: on })
                  }
                />
              </label>
            ))}
          </div>
        )}
        {controls.error && (
          <p role="alert" className="border-t p-3.5 text-[13px] text-attention">
            {controls.error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** How much it does by itself: what it asks first, or a plan before anything. */
export function ModeChip({
  session,
  controls,
}: {
  session: ChatSession;
  controls: Controls;
}) {
  const values = controls.data?.values ?? {};
  const editable = controls.data?.editable ?? [];
  const plan = planMode(session.harness, values, editable);
  const disabled = controls.pending || session.status === "connecting";
  const change = (to: AgentSettings) => void controls.apply(to).catch(() => {});
  const claude = session.harness === "claude-code";
  const mode = (values.permission_mode ?? "default") as keyof typeof modes;
  // ⇧Tab goes through them from the box, as in the terminal.
  useEffect(() => {
    if (!plan || disabled) return;
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !e.shiftKey || e.defaultPrevented) return;
      const box = (e.target as Element).closest?.(
        "[data-session-pane] textarea",
      );
      if (!box) return;
      e.preventDefault();
      if (!claude) return change(plan.change(!plan.on));
      const at = turns.indexOf(mode as (typeof turns)[number]);
      change({ permission_mode: turns[(at + 1) % turns.length] });
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
    // Its values and its session decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, plan?.on, disabled, claude]);
  if (session.harness === "pi" || !controls.data) return null;
  const approval = values.approval_policy as keyof typeof approvals | undefined;
  const sandbox = values.sandbox as keyof typeof sandboxes | undefined;
  const label = plan?.on
    ? "Plan"
    : claude
      ? mode === "default"
        ? "Asks first"
        : claudeModes[mode]
      : [
          approval && codexApprovalPolicies[approval],
          sandbox && codexSandboxes[sandbox],
        ]
          .filter(Boolean)
          .join(", ") || "Permissions";
  const free =
    !plan?.on &&
    (mode === "bypassPermissions" || sandbox === "danger-full-access");
  const list = <K extends string>(
    title: string,
    names: Record<K, string>,
    about: Record<K, string>,
    now: K | undefined,
    take: (key: K) => void,
  ) => (
    <div role="radiogroup" aria-label={title} className="flex flex-col p-1.5">
      {title && (
        <span className="px-2 pt-1 pb-1.5 text-[12.5px] text-faint">
          {title}
        </span>
      )}
      {(Object.keys(names) as K[]).map((key) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={now === key}
          disabled={disabled}
          onClick={() => take(key)}
          className={cn(row, "py-1.5")}
        >
          <span className="flex min-w-0 flex-1 flex-col">
            {names[key]}
            <span className="text-[12.5px] leading-4.5 text-faint">
              {about[key]}
            </span>
          </span>
          {now === key && <CheckIcon className="size-4 shrink-0" />}
        </button>
      ))}
    </div>
  );
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title={plan ? "What it asks first  ⇧Tab" : "What it asks first"}
            className={cn(
              chip,
              plan?.on && "bg-foreground/9 text-foreground",
              free && "text-attention",
            )}
          />
        }
      >
        <span className="truncate">{label}</span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="flex max-h-[70vh] w-84 flex-col gap-0 divide-y overflow-y-auto p-0"
      >
        {claude ? (
          list("What it asks first", claudeModes, modes, mode, (key) =>
            change({ permission_mode: key }),
          )
        ) : (
          <>
            {plan && (
              <label className="flex items-center gap-3 px-3.5 py-3 text-[13.5px]">
                <span className="flex min-w-0 flex-1 flex-col">
                  Plan first
                  <span className="text-[12.5px] text-faint">{modes.plan}</span>
                </span>
                <Switch
                  checked={plan.on}
                  disabled={disabled}
                  onCheckedChange={(on) => change(plan.change(on))}
                />
              </label>
            )}
            {list(
              "When it asks",
              codexApprovalPolicies,
              approvals,
              approval,
              (key) => change({ approval_policy: key }),
            )}
            {list(
              "What it can change",
              codexSandboxes,
              sandboxes,
              sandbox,
              (key) => change({ sandbox: key }),
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
