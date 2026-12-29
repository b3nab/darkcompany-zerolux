import * as Haptics from "expo-haptics";
import { useNavigation } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Animated,
  I18nManager,
  PanResponder,
  Platform,
  Pressable,
  useWindowDimensions,
  View,
} from "react-native";
import { useCSSVariable } from "uniwind";
import type { RowAction } from "@zerolux/ui";
import { rowActions } from "@zerolux/ui/host";
import { Text } from "@/components/ui/text";
import { lucideIcon } from "@/components/ui-icon";
import { useHoldScroll } from "@/components/view-scroll";
import { cn } from "@/lib/utils";
import { useBack } from "@/src/back";

const direction = I18nManager.isRTL ? -1 : 1;

/** Each action's room once the row is left open. */
const ROOM = 76;
/** Past this share of the row, letting go does the action at that edge. */
const FULL = 0.55;

interface Look {
  ground: string;
  ink: string;
  /** The ink's token, for the icon. */
  color: string;
}

/** A swipe's colors: the danger in its own, the others in the strong ink, then the quiet one. */
const looks = (actions: RowAction[]): Look[] => {
  let plain = 0;
  return actions.map((action) =>
    action.tone === "danger"
      ? {
          ground: "bg-destructive",
          ink: "text-destructive-foreground",
          color: "--color-destructive-foreground",
        }
      : plain++ % 2
        ? {
            ground: "bg-muted-foreground",
            ink: "text-background",
            color: "--color-background",
          }
        : {
            ground: "bg-primary",
            ink: "text-primary-foreground",
            color: "--color-primary-foreground",
          },
  );
};

function Shown({
  action,
  look,
  onPress,
}: {
  action: RowAction;
  look: Look;
  onPress: () => void;
}) {
  const color = String(useCSSVariable(look.color));
  const Drawn = lucideIcon(action.icon);
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      onPress={onPress}
      className={cn(
        "h-full items-center justify-center gap-1 px-1.5",
        look.ground,
      )}
      style={{ width: ROOM }}
    >
      <Drawn color={color} size={20} strokeWidth={1.75} />
      {fontScale <= 1.3 ? (
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          className={cn("text-[13.5px] font-medium", look.ink)}
        >
          {action.label}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** Rows with swipes on each screen. */
const swiped = new WeakMap<object, number>();

/**
 * While a screen holds rows that swipe, its back swipe is left to its edge, as Apple Mail's:
 * iOS 26's back swipe from anywhere would take a row's leading swipe first.
 */
function useEdgeBack() {
  const navigation = useNavigation();
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const rows = (swiped.get(navigation) ?? 0) + 1;
    swiped.set(navigation, rows);
    if (rows === 1) navigation.setOptions({ fullScreenGestureEnabled: false });
    return () => {
      const left = (swiped.get(navigation) ?? 1) - 1;
      swiped.set(navigation, left);
      if (!left) navigation.setOptions({ fullScreenGestureEnabled: undefined });
    };
  }, [navigation]);
}

/**
 * A row whose actions a swipe shows, as Apple Mail's: the first from the leading edge, the
 * others from the trailing one, the first of them at the edge. Swiped far enough, letting go
 * does the action at that edge; less, the row stays open on its buttons until a tap.
 */
export function SwipeRow({
  actions,
  children,
}: {
  actions: RowAction[];
  children: ReactNode;
}) {
  const {
    shown,
    leading: [leading],
    trailing,
  } = rowActions(actions);
  const colors = looks(shown);
  const hold = useHoldScroll();
  useEdgeBack();
  const x = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const [open, setOpen] = useState(0);
  const [full, setFull] = useState<"leading" | "trailing">();
  // What the gesture reads while it runs, so its handlers are made once.
  const now = useRef({ open: 0, width: 0, full: undefined as typeof full });
  now.current.width = width;

  const settle = (to: number) => {
    now.current.open = to;
    setOpen(to);
    Animated.spring(x, {
      toValue: to,
      useNativeDriver: true,
      bounciness: 0,
      speed: 18,
    }).start();
  };
  const run = (action: RowAction, to: number) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Animated.timing(x, {
      toValue: to,
      duration: 160,
      useNativeDriver: true,
    }).start(() => {
      action.onPress();
      // The row may stay, as one marked read does: it comes back closed.
      settle(0);
    });
  };
  const press = (action: RowAction) => {
    settle(0);
    action.onPress();
  };
  useBack(!!open, () => settle(0));
  const ends = useRef({ leading, trailing });
  ends.current = { leading, trailing };

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, { dx, dy }) =>
          Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          hold?.(true);
          x.stopAnimation();
        },
        onPanResponderMove: (_, { dx }) => {
          const { leading, trailing } = ends.current;
          const { open, width } = now.current;
          let at = open + direction * dx;
          if (!leading) at = Math.min(at, 0);
          if (!trailing.length) at = Math.max(at, 0);
          x.setValue(at);
          const past =
            at > width * FULL
              ? "leading"
              : at < -width * FULL
                ? "trailing"
                : undefined;
          if (past !== now.current.full) {
            now.current.full = past;
            setFull(past);
            if (past)
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          }
        },
        onPanResponderRelease: (_, { dx, vx }) => {
          hold?.(false);
          const { leading, trailing } = ends.current;
          const { open, width, full } = now.current;
          now.current.full = undefined;
          setFull(undefined);
          const at = open + direction * dx;
          if (full === "leading" && leading) return run(leading, width);
          if (full === "trailing" && trailing[0])
            return run(trailing[0], -width);
          const fling = Math.abs(vx) > 0.5 ? direction * Math.sign(vx) : 0;
          if (leading && (at > ROOM / 2 || (fling > 0 && at > 0)))
            return settle(ROOM);
          const room = trailing.length * ROOM;
          if (trailing.length && (at < -room / 2 || (fling < 0 && at < 0)))
            return settle(-room);
          settle(0);
        },
        onPanResponderTerminate: () => {
          hold?.(false);
          now.current.full = undefined;
          setFull(undefined);
          settle(0);
        },
      }),
    // `x` and `hold` hold for the row's life; the rest is read from `now` and `ends`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  if (!leading) return <>{children}</>;
  const shownLeading = x.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const shownTrailing = x.interpolate({
    inputRange: [-1, 0],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  return (
    <View
      className="overflow-hidden"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <Animated.View
        pointerEvents={open > 0 ? "auto" : "none"}
        accessibilityElementsHidden={open <= 0}
        importantForAccessibility={open > 0 ? "auto" : "no-hide-descendants"}
        className={cn("absolute inset-0 flex-row", colors[0]!.ground)}
        style={{ opacity: shownLeading }}
      >
        <Shown
          action={leading}
          look={colors[0]!}
          onPress={() => press(leading)}
        />
      </Animated.View>
      {trailing.length ? (
        <Animated.View
          pointerEvents={open < 0 ? "auto" : "none"}
          accessibilityElementsHidden={open >= 0}
          importantForAccessibility={open < 0 ? "auto" : "no-hide-descendants"}
          className="absolute inset-0 flex-row justify-end"
          style={{ opacity: shownTrailing }}
        >
          {full === "trailing" ? (
            <View className={cn("flex-1 items-end", colors[1]!.ground)}>
              <Shown
                action={trailing[0]!}
                look={colors[1]!}
                onPress={() => press(trailing[0]!)}
              />
            </View>
          ) : (
            // The first of them at the edge, as the one a full swipe does.
            trailing
              .map((action, at) => (
                <Shown
                  key={action.label}
                  action={action}
                  look={colors[at + 1]!}
                  onPress={() => press(action)}
                />
              ))
              .reverse()
          )}
        </Animated.View>
      ) : null}
      <Animated.View
        {...pan.panHandlers}
        style={{
          transform: [
            { translateX: direction === 1 ? x : Animated.multiply(x, -1) },
          ],
        }}
      >
        <View
          accessibilityElementsHidden={!!open}
          importantForAccessibility={open ? "no-hide-descendants" : "auto"}
        >
          {children}
        </View>
        {open ? (
          // Open, a tap anywhere on the row closes it.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close actions"
            onPress={() => settle(0)}
            className="absolute inset-0"
          />
        ) : null}
      </Animated.View>
    </View>
  );
}
