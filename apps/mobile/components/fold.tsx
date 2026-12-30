import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import * as Haptics from "expo-haptics";
import Animated, { FadeIn } from "react-native-reanimated";
import { useOpen } from "../src/density";

/**
 * A line that opens what it folds on a tap, like the web's details, with a light tap you can
 * feel. Open as the density says (detailed opens every step) until you choose; closed, a long
 * session keeps only what is open on screen.
 */
export function Fold({
  id,
  holds,
  summary,
  running,
  children,
}: {
  /** What it is, for it to stay as its reader left it wherever it is drawn next. */
  id?: string;
  /** What stood on its own before it was in this. */
  holds?: string[];
  summary: (open: boolean) => ReactNode;
  /** What it folds is to be seen now: open until closed. */
  running?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useOpen(running, id, holds);
  return (
    <View>
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={4}
        className="active:opacity-70"
      >
        {summary(open)}
      </Pressable>
      {open ? (
        <Animated.View entering={FadeIn.duration(160)}>
          {children}
        </Animated.View>
      ) : null}
    </View>
  );
}
