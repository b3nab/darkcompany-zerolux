import { LegendList } from "@legendapp/list/react-native";
import { CheckIcon, ChevronDownIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { settingChoices } from "@zerolux/chat";
import { LowSheet } from "@/components/low-sheet";
import { SearchField } from "@/components/search-field";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * Native choices, virtualized for a harness catalog, with model IDs where supported. Compact,
 * it is a pill named by its value, as under a session's box.
 */
export function SettingSelect({
  label,
  value,
  options,
  onChange,
  disabled = false,
  none,
  placeholder = "The harness's own default",
  compact = false,
  custom = false,
  onOpen,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange(value: string): void;
  disabled?: boolean;
  none?: string;
  placeholder?: string;
  compact?: boolean;
  custom?: boolean;
  onOpen?(): void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const choices = [
    ...(none && !search ? [{ value: "", label: none }] : []),
    ...settingChoices(options, search, custom),
  ];
  const [ink, faint] = useCSSVariable([
    "--color-foreground",
    "--color-faint",
  ]).map(String);
  const selected =
    options[value] ?? (!value ? none : undefined) ?? (value || placeholder);
  const choose = (next: string) => {
    if (disabled) return;
    onChange(next);
    setOpen(false);
  };
  return (
    <View className={compact ? "max-w-[48%]" : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: selected }}
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        onPress={() => {
          setSearch("");
          onOpen?.();
          setOpen(true);
        }}
        className={cn(
          "flex-row items-center gap-3",
          compact
            ? "min-h-9 rounded-full bg-foreground/6 px-3.5 active:bg-foreground/12"
            : "min-h-12.5 rounded-2xl border border-border bg-card px-4 active:bg-accent",
          disabled && "opacity-50",
        )}
      >
        {compact ? null : (
          <Text className="max-w-[45%] shrink text-[16px]">{label}</Text>
        )}
        <Text
          className={cn(
            "min-w-0 shrink text-muted-foreground",
            compact ? "text-[14.5px]" : "flex-1 text-right text-[15.5px]",
          )}
        >
          {selected}
        </Text>
        {compact ? null : (
          <ChevronDownIcon color={faint} size={16} strokeWidth={2} />
        )}
      </Pressable>
      <LowSheet
        open={open}
        close={() => setOpen(false)}
        onBack={search ? () => setSearch("") : undefined}
        title={label}
        scroll={false}
      >
        {custom ? (
          <View className="px-4 pb-1.5">
            <SearchField
              value={search}
              onChange={setSearch}
              label="Find one, or write its id"
            />
          </View>
        ) : null}
        <LegendList
          style={{ flex: 1 }}
          data={choices}
          keyExtractor={(item) => item.value}
          extraData={value}
          estimatedItemSize={48}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <Pressable
              key={item.value}
              accessibilityRole="radio"
              accessibilityLabel={item.label}
              accessibilityState={{ checked: value === item.value, disabled }}
              disabled={disabled}
              onPress={() => choose(item.value)}
              className="min-h-12 flex-row items-center gap-3 px-5 active:bg-accent"
            >
              <Text className="flex-1 text-[16px]">{item.label}</Text>
              {value === item.value ? (
                <CheckIcon color={ink} size={19} strokeWidth={2.2} />
              ) : null}
            </Pressable>
          )}
        />
      </LowSheet>
    </View>
  );
}
