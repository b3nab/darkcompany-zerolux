import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useCSSVariable } from "uniwind";
import { talkOpen, talkState } from "@zerolux/chat";
import type { Talk, Talks } from "@zerolux/chat";

/** Whoever one talks with, there: its light grows with the voice that has the turn. */
export function Presence({
  talk,
  talks,
  size,
  onPress,
}: {
  talk: Talk;
  talks: Talks;
  size: number;
  working?: boolean;
  onPress?: () => void;
}) {
  const speaks = talk.turn === "speaking";
  const moves = speaks || (talk.turn === "hearing" && talkOpen(talk));
  const color = String(
    useCSSVariable(
      speaks
        ? "--color-agent"
        : talkOpen(talk)
          ? "--color-human"
          : "--color-faint",
    ),
  );
  const at = useSharedValue(0);
  useEffect(() => {
    if (!moves) {
      at.value = withTiming(0);
      return;
    }
    const timer = setInterval(() => {
      at.value = withTiming(talks.level(), { duration: 90 });
    }, 80);
    return () => clearInterval(timer);
  }, [moves, talks, at]);
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: 0.72 + at.value * 0.28 }],
  }));
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? "button" : "image"}
      accessibilityLabel={onPress ? "Stop reading" : talkState(talk)}
      style={{ width: size, height: size }}
      className="items-center justify-center"
    >
      <Animated.View
        style={[
          { width: size, height: size, backgroundColor: color, opacity: 0.25 },
          style,
        ]}
        className="absolute rounded-full"
      />
      <View
        style={{
          width: size * 0.66,
          height: size * 0.66,
          backgroundColor: color,
        }}
        className="rounded-full"
      />
    </Pressable>
  );
}
