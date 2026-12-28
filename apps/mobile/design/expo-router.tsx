// @ts-nocheck
// The system's sheets, which a browser does not have: a page over the one before, its top
// round, the rest of the screen dim and pressed to leave it.
import { Children, cloneElement, isValidElement } from "react";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { router, Stack as RealStack } from "expo-router/build/index";

export * from "expo-router/build/index";
const sheets = ["modal", "formSheet"];

function Sheet({ options, children }: { options: any; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const ground = String(useCSSVariable("--color-background"));
  const low = options.kind === "formSheet";
  const detent = options.detents;
  return (
    <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.32)" }}>
      <Pressable
        accessibilityLabel="Close"
        onPress={() => router.back()}
        style={
          low
            ? detent === "fitToContents"
              ? { flex: 1, minHeight: 80 }
              : { height: `${(1 - detent[0]) * 100}%` }
            : { height: insets.top - 4 }
        }
      />
      <View
        style={{
          ...(low && detent === "fitToContents"
            ? { maxHeight: "88%" }
            : { flex: 1 }),
          borderTopLeftRadius: 34,
          borderTopRightRadius: 34,
          overflow: "hidden",
          backgroundColor: ground,
        }}
      >
        {low ? (
          <View
            style={{
              position: "absolute",
              zIndex: 5,
              top: 7,
              alignSelf: "center",
              width: 36,
              height: 5,
              borderRadius: 3,
              backgroundColor: "rgba(128,128,128,0.4)",
            }}
          />
        ) : null}
        <SafeAreaInsetsContext.Provider
          value={{ ...insets, top: low ? 14 : 8 }}
        >
          {children}
        </SafeAreaInsetsContext.Provider>
      </View>
    </View>
  );
}
const map = (children: ReactNode): ReactNode =>
  Children.map(children, (child) => {
    if (!isValidElement(child)) return child;
    const { options, children: inside } = child.props as any;
    if (inside) return cloneElement(child, {}, map(inside));
    if (!options || !sheets.includes(options.presentation)) return child;
    return cloneElement(child, {
      options: {
        ...options,
        presentation: "transparentModal",
        contentStyle: { backgroundColor: "transparent" },
        kind: options.presentation,
        detents: options.sheetAllowedDetents ?? [0.6],
      },
    } as any);
  });
export const Stack = Object.assign(
  ({ children, ...props }: any) => (
    <RealStack
      {...props}
      screenLayout={({ options, children: page }: any) =>
        options.kind ? <Sheet options={options}>{page}</Sheet> : page
      }
    >
      {map(children)}
    </RealStack>
  ),
  RealStack,
);
