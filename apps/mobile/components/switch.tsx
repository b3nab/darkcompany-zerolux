import { Platform, Switch as SystemSwitch } from "react-native";
import type { SwitchProps } from "react-native";
import { useCSSVariable } from "uniwind";

/** The system's switch, lit in the theme's own colour. */
export function Switch(props: SwitchProps) {
  const [on, off] = useCSSVariable(["--color-agent", "--color-input"]).map(
    String,
  );
  return (
    <SystemSwitch
      // Unlit, iOS draws its own better than over a colour.
      trackColor={
        Platform.OS === "ios" ? { true: on } : { true: on, false: off }
      }
      thumbColor="#ffffff"
      {...({ activeThumbColor: "#ffffff" } as object)}
      {...props}
      accessibilityRole="switch"
      accessibilityState={{
        ...props.accessibilityState,
        checked: !!props.value,
        disabled: props.disabled,
      }}
      // On iOS a switch stands at the top of its row unless told.
      style={[{ alignSelf: "center" }, props.style]}
    />
  );
}
