// The system's tab bar, drawn as iOS 26 draws it: a floating bar of glass over the page.
import { router, Tabs } from "expo-router";
import * as Lucide from "lucide-react-native";
import { Children, isValidElement } from "react";
import type { ReactElement, ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { useUnreadElsewhere, WorkspaceMark } from "@/components/workspace-mark";
import { keptName, useKernel } from "../src/kernel";

const Label = (_: { children?: ReactNode }) => null;
const Icon = (_: { sf?: unknown; md?: string }) => null;
const Badge = (_: { children?: ReactNode }) => null;
const Trigger = Object.assign(
  (_: {
    name: string;
    hidden?: boolean;
    role?: string;
    disabled?: boolean;
    listeners?: { tabPress?: (event: object) => void };
    children?: ReactNode;
  }) => null,
  { Label, Icon, Badge },
);
const glyphs: Record<string, keyof typeof Lucide> = {
  house: "HouseIcon",
  "moon.stars": "MoonStarIcon",
  "sun.max": "SunIcon",
  terminal: "SquareTerminalIcon",
  cpu: "CpuIcon",
  "bubble.left.and.bubble.right": "MessagesSquareIcon",
  "person.2": "UsersIcon",
  checklist: "ListTodoIcon",
  folder: "FolderIcon",
  envelope: "MailIcon",
  calendar: "CalendarDaysIcon",
  ellipsis: "EllipsisIcon",
  "square.grid.2x2": "LayoutGridIcon",
  "puzzlepiece.extension": "BlocksIcon",
  storefront: "StoreIcon",
  sparkles: "SparklesIcon",
  magnifyingglass: "SearchIcon",
  "arrow.triangle.branch": "GitBranchIcon",
  phone: "PhoneIcon",
};
const all = (children: ReactNode) =>
  Children.toArray(children).filter(isValidElement) as ReactElement<any>[];
const part = (trigger: ReactElement<any>, of: unknown) =>
  all(trigger.props.children).find((child) => child.type === of)?.props;

/** A count on a tab. */
function Count({
  color,
  left,
  top = -5,
  children,
}: {
  color: string;
  left: number;
  top?: number;
  children: ReactNode;
}) {
  return (
    <View
      style={{
        position: "absolute",
        top,
        left,
        minWidth: 17,
        height: 17,
        paddingHorizontal: 4.5,
        borderRadius: 9,
        backgroundColor: color,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>
        {children}
      </Text>
    </View>
  );
}

/** The one the system sets on a surface of its own, at the end of the bar. */
function Apart({
  trigger,
  glass,
}: {
  trigger: ReactElement<any>;
  glass: object;
}) {
  const { current } = useKernel();
  const count = String(useCSSVariable("--color-attention"));
  const badge = useUnreadElsewhere();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={trigger.props.accessibilityLabel}
      onPress={() => trigger.props.listeners?.tabPress?.({})}
      style={{
        ...glass,
        width: 62,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {current ? (
        <WorkspaceMark id={current.id} name={keptName(current)} size="sm" />
      ) : null}
      {badge ? (
        <Count left={36} top={8} color={count}>
          {badge}
        </Count>
      ) : null}
    </Pressable>
  );
}

function Bar({ state, triggers }: any) {
  const insets = useSafeAreaInsets();
  const [ink, muted, glass, line, count, pill] = useCSSVariable([
    "--color-foreground",
    "--color-muted-foreground",
    "--color-card",
    "--color-border",
    "--color-destructive",
    "--color-accent",
  ]).map(String);
  // The glass of the system.
  const surface = {
    height: 62,
    borderRadius: 31,
    borderWidth: 0.5,
    borderColor: line,
    backgroundColor: `${glass}d9`,
    backdropFilter: "blur(22px) saturate(1.6)",
    boxShadow: "0 8px 30px rgb(0 0 0 / .13)",
  } as object;
  const apart = triggers.find((one: ReactElement<any>) => one.props.disabled);
  return (
    <View
      style={{
        position: "absolute",
        left: 21,
        right: 21,
        bottom: Math.max(insets.bottom - 13, 10),
        flexDirection: "row",
        gap: 8,
      }}
    >
      <View style={{ ...surface, flex: 1, flexDirection: "row", padding: 4 }}>
        {triggers
          .filter((one: ReactElement<any>) => one !== apart)
          .map((one: ReactElement<any>) => {
            const route = state.routes.find(
              (r: any) => r.name === one.props.name,
            );
            const on = state.routes[state.index]?.name === one.props.name;
            const icon = part(one, Icon);
            const sf =
              typeof icon?.sf === "string" ? icon.sf : icon?.sf?.default;
            const Glyph = Lucide[glyphs[sf] ?? "CircleIcon"] as any;
            const badge = part(one, Badge)?.children;
            return (
              <Pressable
                key={one.props.name}
                accessibilityRole="tab"
                aria-selected={on}
                accessibilityLabel={String(part(one, Label)?.children ?? "")}
                onPress={() =>
                  router.navigate(
                    route.name === "index" ? "/" : `/${route.name}`,
                  )
                }
                style={{
                  flex: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 2,
                  borderRadius: 27,
                  backgroundColor: on ? pill : "transparent",
                }}
              >
                <View>
                  <Glyph
                    size={23}
                    strokeWidth={on ? 2.1 : 1.7}
                    color={on ? ink : muted}
                  />
                  {badge ? (
                    <Count left={15} color={count}>
                      {badge}
                    </Count>
                  ) : null}
                </View>
                <Text
                  // The system lets a long one out of its place rather than cut it.
                  style={
                    {
                      whiteSpace: "nowrap",
                      fontSize: 10,
                      fontWeight: on ? "600" : "500",
                      color: on ? ink : muted,
                      fontFamily: "-apple-system, system-ui",
                    } as object
                  }
                >
                  {part(one, Label)?.children}
                </Text>
              </Pressable>
            );
          })}
      </View>
      {apart ? <Apart trigger={apart} glass={surface} /> : null}
    </View>
  );
}

function Native({ children }: { children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const triggers = all(children).filter(
    (child) => child.type === Trigger && !child.props.hidden,
  );
  return (
    // What scrolls goes under the bar and ends above it, as the system's insets do.
    <SafeAreaInsetsContext.Provider
      value={{ ...insets, bottom: Math.max(insets.bottom - 13, 10) + 62 }}
    >
      <Tabs
        screenOptions={{ headerShown: false }}
        tabBar={(props) => (
          <SafeAreaInsetsContext.Provider value={insets}>
            <Bar {...props} triggers={triggers} />
          </SafeAreaInsetsContext.Provider>
        )}
      >
        {triggers.map((one) => (
          <Tabs.Screen key={one.props.name} name={one.props.name} />
        ))}
      </Tabs>
    </SafeAreaInsetsContext.Provider>
  );
}
export const NativeTabs = Object.assign(Native, { Trigger });
