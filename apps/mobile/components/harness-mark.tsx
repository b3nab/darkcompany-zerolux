import type { ReactNode } from "react";
import { View } from "react-native";
import Svg, { G, Path } from "react-native-svg";
import { useCSSVariable } from "uniwind";
import type { Harness } from "@zerolux/chat";
import { cn } from "@/lib/utils";

/** Each harness by its own sign, in the ink around it. */
const glyphs: Record<Harness, ReactNode> = {
  // Rays from a center.
  "claude-code": (
    <Path
      strokeWidth={2.1}
      d="M12 3v6M12 15v6M3 12h6M15 12h6M5.6 5.6l4.2 4.2M14.2 14.2l4.2 4.2M18.4 5.6l-4.2 4.2M9.8 14.2l-4.2 4.2"
    />
  ),
  // A prompt in a ring.
  codex: (
    <G strokeWidth={2}>
      <Path d="M8.2 4.1a4.6 4.6 0 0 1 7.6 0 4.6 4.6 0 0 1 4.6 6.1 4.6 4.6 0 0 1-1.2 7.4 4.6 4.6 0 0 1-7.2 2.6 4.6 4.6 0 0 1-7.2-2.6 4.6 4.6 0 0 1-1.2-7.4 4.6 4.6 0 0 1 4.6-6.1Z" />
      <Path d="m8.8 9.6 2.6 2.4-2.6 2.4M13 14.6h2.8" />
    </G>
  ),
  pi: (
    <Path
      strokeWidth={2.4}
      d="M4.5 8.2c.6-1.6 1.6-2.2 3.2-2.2h11.8M9.2 6v12.4M15.6 6v9.4c0 2 .9 3 3 3"
    />
  ),
};

/** A session without an agent goes by its harness's sign. */
export function HarnessMark({
  harness,
  size = 20,
  quiet,
  className,
}: {
  harness: Harness;
  size?: number;
  /** Not of the workspace yet. */
  quiet?: boolean;
  className?: string;
}) {
  const ink = String(
    useCSSVariable(quiet ? "--color-faint" : "--color-foreground"),
  );
  return (
    <View className={cn("items-center justify-center", className)}>
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={ink}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {glyphs[harness]}
      </Svg>
    </View>
  );
}
