import { Switch as SystemSwitch } from "react-native";
import type { SwitchProps } from "react-native";
import { useCSSVariable } from "uniwind";

/** The system's switch, lit in the theme's own colour. */
export function Switch(props: SwitchProps) {
  const [on, off] = useCSSVariable(["--color-agent", "--color-input"]).map(
    String,
  );
  return (
    <SystemSwitch
      trackColor={{ true: on, false: off }}
      thumbColor="#ffffff"
      ios_backgroundColor={off}
      {...({ activeThumbColor: "#ffffff" } as object)}
      {...props}
    />
  );
}
