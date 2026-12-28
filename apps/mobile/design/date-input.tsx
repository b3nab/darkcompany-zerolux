// The system's calendar: the browser's, here.
import { View } from "react-native";
import type { DateInputProps } from "@zerolux/ui";
import { Text } from "@/components/ui/text";

export const DateInput = ({
  value,
  onChange,
  label,
  disabled,
}: DateInputProps) => (
  <View className="gap-1.5">
    {label ? <Text className="text-sm font-medium">{label}</Text> : null}
    <View className="h-10 justify-center rounded-md border border-input px-3">
      <input
        type="date"
        aria-label={label}
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || null)}
        style={{
          font: "inherit",
          fontSize: 15,
          color: "inherit",
          background: "none",
          border: 0,
        }}
      />
    </View>
  </View>
);
