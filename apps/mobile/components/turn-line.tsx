import * as Haptics from "expo-haptics";
import { useMemo } from "react";
import { Pressable, View } from "react-native";
import type { SessionBlock } from "@zerolux/chat";
import { cn } from "@/lib/utils";

interface Turn {
  at: number;
  words: string;
  from: number;
  /** Null while it runs. */
  to: number | null;
  failed: boolean;
}

/** The session's turns: what one wrote, and how long it was worked on. */
function turnsOf(blocks: SessionBlock[], working: boolean): Turn[] {
  const turns: Turn[] = [];
  for (const block of blocks) {
    const time = Date.parse(("time" in block && block.time) || "");
    if (block.kind === "input")
      turns.push({
        at: Number(block.key.split(".")[0]),
        words: block.text.trim().split("\n")[0]!,
        from: time,
        to: null,
        failed: false,
      });
    else {
      const last = turns.at(-1);
      if (!last) continue;
      if (time) last.to = Math.max(time, last.from);
      if (block.kind === "turn") last.failed = block.status === "error";
    }
  }
  const last = turns.at(-1);
  if (last && working) last.to = null;
  return turns;
}

/**
 * The session's own line, under its name: a stretch for each thing one asked, as long as it
 * took. A press goes there.
 */
export function TurnLine({
  blocks,
  working,
  asks,
  go,
}: {
  blocks: SessionBlock[];
  working: boolean;
  asks: boolean;
  /** Shows what was asked at a place of the record. */
  go: (at: number) => void;
}) {
  const turns = useMemo(() => turnsOf(blocks, working), [blocks, working]);
  const now = Date.now();
  if (!turns.length) return null;
  return (
    <View
      accessibilityLabel="Turns"
      className="h-4 flex-row items-center gap-[3px] px-4"
    >
      {turns.map((turn, i) => {
        const live = turn.to === null;
        const long = Math.max(1, ((turn.to ?? now) - turn.from) / 60_000 || 1);
        return (
          <Pressable
            key={turn.at}
            accessibilityRole="button"
            accessibilityLabel={turn.words}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={() => {
              void Haptics.selectionAsync();
              go(turn.at);
            }}
            style={{ flexGrow: Math.sqrt(long), flexBasis: 0, minWidth: 6 }}
            className="h-4 justify-center"
          >
            <View
              className={cn(
                "h-[3px] rounded-full",
                turn.failed
                  ? "bg-destructive/60"
                  : live && working
                    ? asks
                      ? "bg-human"
                      : "bg-agent"
                    : i === turns.length - 1
                      ? "bg-foreground/60"
                      : "bg-foreground/18",
              )}
            />
          </Pressable>
        );
      })}
    </View>
  );
}
