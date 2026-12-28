// @ts-nocheck
// An iPhone's own margins: the island above, the home bar below.
import { useContext } from "react";
import type { ReactNode } from "react";
import { View } from "react-native";
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
} from "react-native-safe-area-context/lib/module/SafeAreaContext";

export * from "react-native-safe-area-context/lib/module/index";
const phone = window.name.includes(":phone");
const insets = {
  top: phone ? 59 : 0,
  bottom: phone ? 34 : 0,
  left: 0,
  right: 0,
};
export function SafeAreaProvider({
  children,
  style,
}: {
  children?: ReactNode;
  style?: object;
}) {
  // One inside another keeps what its place has.
  const outer = useContext(SafeAreaInsetsContext);
  return (
    <SafeAreaFrameContext.Provider
      value={{ x: 0, y: 0, width: innerWidth, height: innerHeight }}
    >
      <SafeAreaInsetsContext.Provider
        value={outer && (outer.top || !phone) ? outer : insets}
      >
        <View
          style={[
            { flex: 1 },
            style,
            (style as any)?.flex === 0 && ({ flex: "none" } as object),
          ]}
        >
          {children}
        </View>
      </SafeAreaInsetsContext.Provider>
    </SafeAreaFrameContext.Provider>
  );
}
