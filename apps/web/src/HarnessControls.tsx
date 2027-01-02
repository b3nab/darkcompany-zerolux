import { useEffect } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { cn } from "cn";
import {
  agentModelOption,
  agentSettingFields,
  approvalWords as approvals,
  claudeModes,
  codexApprovalPolicies,
  codexSandboxes,
  modeWords as modes,
  planMode,
  sandboxWords as sandboxes,
  useSessionSettings,
} from "@zerolux/chat";
import type { AgentSettings, ChatSession } from "@zerolux/chat";
import type { HarnessNow } from "./harness";
import RubberSegment from "./bits/RubberSegment";
import { Button } from "@/components/ui/button";
import { CatalogStatus, ModelChoices } from "@/components/model-select";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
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

/** How many efforts the menu's row holds with their names whole; more are a list. */
const ROW = 5;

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
  open,
  onOpen,
}: {
  session: ChatSession;
  controls: Controls;
  harness: HarnessNow;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const values = controls.data?.values ?? {};
  const models = controls.data?.models ?? [];
  const editable = controls.data?.editable ?? [];
  const model = agentModelOption(models, values.model);
  const efforts = model?.efforts ?? [];
  const disabled = controls.pending || session.status === "connecting";
  const change = (to: AgentSettings) => void controls.apply(to).catch(() => {});
  const near = harness.state?.ways.filter((way) => way.near) ?? [];
  const { refresh } = controls;
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);
  return (
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger
        render={
          <Button type="button" variant="ghost" size="sm" className={chip} />
        }
      >
        <span className="truncate text-foreground">
          {model?.label ?? values.model ?? "Model"}
        </span>
        {values.effort && (
          <span className="shrink-0 max-sm:hidden @max-[27rem]/box:hidden">
            {values.effort}
          </span>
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
        <ModelChoices
          models={models}
          value={values.model ?? ""}
          custom={
            agentSettingFields(session.harness).find(
              (field) => field.key === "model",
            )?.custom
          }
          disabled={disabled || !editable.includes("model")}
          onChange={(model) => change({ model })}
        />
        {(efforts.length > 1 || near.length > 0) && (
          <div className="flex flex-col gap-2.5 border-t p-3.5">
            {efforts.length > 1 && (
              <div className="flex flex-col gap-2">
                <span className="text-[13px] text-muted-foreground">
                  Effort
                </span>
                {efforts.length > ROW ? (
                  <NativeSelect
                    size="sm"
                    aria-label="Effort"
                    value={
                      efforts.includes(values.effort ?? "")
                        ? values.effort!
                        : ""
                    }
                    onChange={(event) => change({ effort: event.target.value })}
                    disabled={disabled || !editable.includes("effort")}
                    className="w-full"
                  >
                    {!efforts.includes(values.effort ?? "") && (
                      <NativeSelectOption value="" disabled>
                        {values.effort ?? "As it is set"}
                      </NativeSelectOption>
                    )}
                    {efforts.map((effort) => (
                      <NativeSelectOption key={effort} value={effort}>
                        {effort}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                ) : (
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
                )}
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
        <CatalogStatus
          catalog={controls}
          retry={controls.recheck}
          disabled={controls.pending}
        />
      </PopoverContent>
    </Popover>
  );
}

/** How much it does by itself: what it asks first, or a plan before anything. */
export function ModeChip({
  session,
  controls,
  open,
  onOpen,
}: {
  session: ChatSession;
  controls: Controls;
  open: boolean;
  onOpen: (open: boolean) => void;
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
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-loud={free || plan?.on || undefined}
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
