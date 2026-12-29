import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** One choice among a few; the optional empty choice clears an explicit setting. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  none,
  disabled = false,
}: {
  label: string;
  options: Partial<Record<T, string>>;
  value: T | "";
  onChange: (next: T | "") => void;
  none?: string;
  disabled?: boolean;
}) {
  const chip = (key: T | "", text: string) => (
    <Pressable
      key={key}
      onPress={() => onChange(key)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: value === key, disabled }}
      className={cn(
        "min-h-9 max-w-full justify-center rounded-full px-3.5",
        value === key
          ? "bg-foreground"
          : "bg-foreground/6 active:bg-foreground/12",
        disabled && "opacity-50",
      )}
    >
      <Text
        numberOfLines={1}
        className={cn("text-[14.5px]", value === key && "text-background")}
      >
        {text}
      </Text>
    </Pressable>
  );
  return (
    <View className="gap-2">
      <Text className="text-[14px] text-faint">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {none ? chip("", none) : null}
        {(Object.keys(options) as T[]).map((key) => chip(key, options[key]!))}
      </View>
    </View>
  );
}
