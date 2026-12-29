import { Pressable, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * One of a few choices side by side, as iOS's segmented control, with a tick you can feel;
 * a choice may say how many things it holds.
 */
export function Segmented<T extends string>({
  options,
  value,
  choose,
}: {
  options: [T, string, number?][];
  value: T;
  choose: (value: T) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      className="flex-row rounded-[11px] bg-foreground/7 p-[3px]"
    >
      {options.map(([id, label, count]) => (
        <Pressable
          key={id}
          onPress={() => {
            if (id === value) return;
            void Haptics.selectionAsync();
            choose(id);
          }}
          accessibilityRole="tab"
          accessibilityLabel={label}
          accessibilityValue={
            count === undefined ? undefined : { text: String(count) }
          }
          accessibilityState={{ selected: value === id }}
          className={cn(
            "min-h-8 min-w-0 flex-1 flex-row flex-wrap content-center items-center justify-center gap-x-1.5 rounded-[9px]",
            value === id && "bg-card shadow-xs dark:bg-foreground/14",
          )}
        >
          <Text
            className={cn(
              "shrink text-center text-[13.5px] font-medium",
              value === id ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {label}
          </Text>
          {count === undefined ? null : (
            <Text className="text-[12.5px] text-faint">{count}</Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}
