import { useEffect } from "react";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useCSSVariable } from "uniwind";
import type { RowState } from "@zerolux/chat";

const names: Record<RowState, string> = {
  asks: "Asks you",
  failed: "Failed",
  running: "Working",
  unseen: "Finished, not seen",
  idle: "",
};

/** Where a session stands: a stop that is open, a run, an end. */
export function StateMark({
  state,
  size = 18,
}: {
  state: RowState;
  size?: number;
}) {
  const [asks, bad, live, ground] = useCSSVariable([
    "--color-human",
    "--color-destructive",
    "--color-agent",
    "--color-foreground",
  ]).map(String);
  const turn = useSharedValue(0);
  const still = useReducedMotion();
  const runs = state === "running" && !still;
  useEffect(() => {
    if (!runs) return;
    turn.value = 0;
    turn.value = withRepeat(
      withTiming(360, { duration: 1500, easing: Easing.linear }),
      -1,
    );
    return () => cancelAnimation(turn);
  }, [runs, turn]);
  const turning = useAnimatedStyle(() => ({
    transform: [{ rotate: `${turn.value}deg` }],
  }));
  if (state === "idle") return null;
  const box = {
    width: size,
    height: size,
    viewBox: "-9 -9 18 18",
    fill: "none",
  };
  return (
    <View accessibilityRole="image" accessibilityLabel={names[state]}>
      {state === "running" ? (
        <Animated.View style={turning}>
          <Svg {...box}>
            <Circle
              r={6.7}
              stroke={ground}
              strokeOpacity={0.13}
              strokeWidth={2}
            />
            <Circle
              r={6.7}
              stroke={live}
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray="27 60"
            />
          </Svg>
        </Animated.View>
      ) : state === "asks" ? (
        <Svg {...box}>
          <Circle
            r={6.7}
            stroke={asks}
            strokeWidth={2}
            strokeDasharray="3.4 3.62"
          />
        </Svg>
      ) : (
        <Svg {...box} strokeLinecap="round" strokeLinejoin="round">
          <Circle
            r={7}
            stroke={state === "failed" ? bad : asks}
            strokeWidth={1.8}
          />
          <Path
            d={
              state === "failed"
                ? "M-2.4-2.4l4.8 4.8M2.4-2.4l-4.8 4.8"
                : "M-3 .3l2.1 2.1L3-2"
            }
            stroke={state === "failed" ? bad : asks}
            strokeWidth={1.8}
          />
        </Svg>
      )}
    </View>
  );
}
