import * as Haptics from "expo-haptics";
import { CheckIcon, ChevronDownIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Switch } from "@/components/switch";
import { useCSSVariable } from "uniwind";
import {
  agentModelOption,
  agentModelValue,
  agentSettingFields,
  approvalWords,
  claudeModes,
  codexApprovalPolicies,
  codexSandboxes,
  modeWords,
  planMode,
  sandboxWords,
  settingChoices,
} from "@zerolux/chat";
import type {
  AgentSettings,
  ChatSession,
  HarnessNow,
  useSessionSettings,
} from "@zerolux/chat";
import { longSheet, LowSheet, SheetRows } from "@/components/low-sheet";
import { SearchField } from "@/components/search-field";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type Settings = ReturnType<typeof useSessionSettings>;
interface ControlProps {
  session: ChatSession;
  settings: Settings;
}

/** Its sheet, which a command written in the box opens too. */
interface OpenProps {
  open: boolean;
  setOpen: (open: boolean) => void;
}

/** A setting of the session by its value, beside "+". */
function Chip({
  label,
  value,
  expanded,
  note,
  loud,
  onPress,
}: {
  label: string;
  value: string;
  expanded: boolean;
  note?: string;
  /** Out of the ordinary: it does all by itself. */
  loud?: boolean;
  onPress: () => void;
}) {
  const [muted, attention] = useCSSVariable([
    "--color-muted-foreground",
    "--color-attention",
  ]).map(String);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      accessibilityValue={{ text: [value, note].filter(Boolean).join(", ") }}
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      className="min-h-9 min-w-0 shrink flex-row items-center gap-1 rounded-full px-2 active:bg-accent"
    >
      <Text
        numberOfLines={1}
        className={cn("shrink text-[14.5px]", loud && "text-attention")}
      >
        {value}
      </Text>
      {note ? (
        <Text
          numberOfLines={1}
          className="shrink-0 text-[14.5px] text-muted-foreground"
        >
          {note}
        </Text>
      ) : null}
      <ChevronDownIcon
        color={loud ? attention : muted}
        size={14}
        strokeWidth={2}
      />
    </Pressable>
  );
}

/** One of several, said by what it does; the one chosen has its check. */
function Pick({
  title,
  about,
  on,
  disabled,
  onPress,
}: {
  title: string;
  about?: string;
  on: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const ink = String(useCSSVariable("--color-foreground"));
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      className={cn(
        "min-h-12 flex-row items-center gap-3 px-5 py-1.5 active:bg-accent",
        disabled && "opacity-50",
      )}
    >
      <View className="min-w-0 flex-1">
        <Text className="text-[16px]">{title}</Text>
        {about ? (
          <Text className="text-[13.5px] leading-[18px] text-faint">
            {about}
          </Text>
        ) : null}
      </View>
      {on ? <CheckIcon color={ink} size={19} strokeWidth={2.2} /> : null}
    </Pressable>
  );
}

function Toggle({
  title,
  about,
  on,
  disabled,
  change,
}: {
  title: string;
  about?: string;
  on: boolean;
  disabled?: boolean;
  change: (on: boolean) => void;
}) {
  return (
    <View className="min-h-13 flex-row items-center gap-4 px-5 py-1.5">
      <View className="min-w-0 flex-1">
        <Text className="text-[16px]">{title}</Text>
        {about ? (
          <Text className="text-[13.5px] leading-[18px] text-faint">
            {about}
          </Text>
        ) : null}
      </View>
      <Switch
        accessibilityLabel={title}
        value={on}
        disabled={disabled}
        onValueChange={change}
      />
    </View>
  );
}
const Name = ({ children }: { children: string }) => (
  <Text className="px-5 pt-4 pb-1.5 text-[13.5px] text-faint">{children}</Text>
);

/** What a change did not do, and reading it again. */
const Failed = ({ settings }: { settings: Settings }) =>
  settings.error ? (
    <View className="gap-2.5 px-5 pt-3">
      <Text accessibilityRole="alert" className="text-[14.5px] text-attention">
        {settings.error}
      </Text>
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        disabled={settings.pending || settings.loading}
        onPress={settings.recheck}
      >
        <Text>Read again</Text>
      </Button>
    </View>
  ) : null;

/** The model, how hard it thinks and how fast: one chip, its choices in one sheet. */
export function ModelChip({
  session,
  settings,
  harness,
  open,
  setOpen,
}: ControlProps & OpenProps & { harness: HarnessNow }) {
  const [query, setQuery] = useState("");
  const values = settings.data?.values ?? {};
  const models = settings.data?.models ?? [];
  const editable = settings.data?.editable ?? [];
  const refresh = settings.refresh;
  useEffect(() => {
    if (open) refresh();
    else setQuery("");
  }, [open, refresh]);
  if (!editable.length) return null;
  const value = agentModelValue(models, values.model);
  const model = agentModelOption(models, values.model);
  const efforts = model?.efforts ?? [];
  const near = harness.state?.ways.filter((way) => way.near) ?? [];
  // While a change starts it again, the next one waits; stopped, it takes one as it is.
  const disabled = settings.pending || session.status === "connecting";
  const change = (to: AgentSettings) => void settings.apply(to).catch(() => {});
  // Where the harness takes a model by its id, what is written is a choice too.
  const custom = agentSettingFields(session.harness).find(
    (field) => field.key === "model",
  )?.custom;
  return (
    <>
      <Chip
        expanded={open}
        label="Model"
        value={model?.label ?? values.model ?? "Model"}
        note={
          near.some((way) => way.key === "fast" && way.value)
            ? "fast"
            : session.harness === "pi"
              ? (values.effort ?? undefined)
              : undefined
        }
        onPress={() => setOpen(true)}
      />
      <LowSheet
        open={open}
        close={() => setOpen(false)}
        title="Model"
        onBack={query ? () => setQuery("") : undefined}
        scroll={!longSheet(models.length)}
      >
        {custom || models.length > 6 ? (
          <View className="px-4 pb-1.5">
            <SearchField
              value={query}
              onChange={setQuery}
              label={custom ? "Find a model, or write its id" : "Find a model"}
            />
          </View>
        ) : null}
        <SheetRows
          rows={settingChoices(
            Object.fromEntries(models.map((one) => [one.value, one.label])),
            query,
            custom,
          )}
          count={models.length}
          id={(one) => one.value}
          row={(one) => (
            <Pick
              title={one.label}
              on={one.value === value}
              disabled={disabled || !editable.includes("model")}
              onPress={() => change({ model: one.value })}
            />
          )}
          after={
            <>
              {efforts.length > 1 ? (
                <>
                  <Name>Effort</Name>
                  <View className="px-4 pb-1">
                    <Segmented
                      options={efforts.map((effort) => [effort, effort])}
                      value={values.effort ?? ""}
                      choose={(effort) => {
                        if (!disabled && editable.includes("effort"))
                          change({ effort });
                      }}
                    />
                  </View>
                </>
              ) : null}
              {near.length ? <View className="h-2.5" /> : null}
              {near.map((way) => (
                <Toggle
                  key={way.key}
                  title={way.label}
                  about={way.about}
                  on={way.value === true}
                  change={(on) =>
                    void harness.change({ way: way.key, value: on })
                  }
                />
              ))}
              <Failed settings={settings} />
            </>
          }
        />
      </LowSheet>
    </>
  );
}

/** How much it does by itself: what it asks first, or a plan before anything. */
export function ModeChip({
  session,
  settings,
  open,
  setOpen,
}: ControlProps & OpenProps) {
  const values = settings.data?.values ?? {};
  const editable = settings.data?.editable ?? [];
  if (session.harness === "pi" || !editable.length) return null;
  const plan = planMode(session.harness, values, editable);
  const disabled = settings.pending || session.status === "connecting";
  const change = (to: AgentSettings) => void settings.apply(to).catch(() => {});
  const claude = session.harness === "claude-code";
  const mode = (values.permission_mode ??
    "default") as keyof typeof claudeModes;
  const approval = values.approval_policy as
    | keyof typeof codexApprovalPolicies
    | undefined;
  const sandbox = values.sandbox as keyof typeof codexSandboxes | undefined;
  const label = plan?.on
    ? "Plan"
    : claude
      ? mode === "default"
        ? "Asks first"
        : claudeModes[mode]
      : approval
        ? codexApprovalPolicies[approval]
        : "Permissions";
  const list = <K extends string>(
    names: Record<K, string>,
    about: Record<K, string>,
    now: K | undefined,
    take: (key: K) => void,
  ) =>
    (Object.keys(names) as K[]).map((key) => (
      <Pick
        key={key}
        title={names[key]}
        about={about[key]}
        on={now === key}
        disabled={disabled}
        onPress={() => take(key)}
      />
    ));
  return (
    <>
      <Chip
        expanded={open}
        label="What it asks first"
        value={label}
        loud={
          !plan?.on &&
          (mode === "bypassPermissions" || sandbox === "danger-full-access")
        }
        onPress={() => setOpen(true)}
      />
      <LowSheet
        open={open}
        close={() => setOpen(false)}
        title={claude ? "What it asks first" : "Permissions"}
      >
        {claude ? (
          list(claudeModes, modeWords, mode, (key) =>
            change({ permission_mode: key }),
          )
        ) : (
          <>
            {plan ? (
              <Toggle
                title="Plan first"
                about={modeWords.plan}
                on={plan.on}
                disabled={disabled}
                change={(on) => change(plan.change(on))}
              />
            ) : null}
            <Name>When it asks</Name>
            {list(codexApprovalPolicies, approvalWords, approval, (key) =>
              change({ approval_policy: key }),
            )}
            <Name>What it can change</Name>
            {list(codexSandboxes, sandboxWords, sandbox, (key) =>
              change({ sandbox: key }),
            )}
          </>
        )}
        <Failed settings={settings} />
      </LowSheet>
    </>
  );
}
