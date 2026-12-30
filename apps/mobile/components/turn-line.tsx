import { LegendList } from "@legendapp/list/react-native";
import type { LegendListRef } from "@legendapp/list/react-native";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { turnWeight, turnWidths } from "@zerolux/chat";
import type { Turn } from "@zerolux/chat";
import { StateMark } from "@/components/state-mark";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * Where in a session's record one is reading, none at its end. Only its line follows it: the
 * session is not drawn again as one scrolls.
 */
export function readingAt() {
  let at: number | undefined;
  const heard = new Set<() => void>();
  return {
    get: () => at,
    set(now: number | undefined) {
      if (now === at) return;
      at = now;
      heard.forEach((hear) => hear());
    },
    subscribe(hear: () => void) {
      heard.add(hear);
      return () => void heard.delete(hear);
    },
  };
}

const GAP = 3;
const EDGE = 16;

/**
 * The session's own line, under its name: a stretch for each thing one asked, as long as it
 * took. Where one reads is full. More than fit go on past its edge. A press goes there.
 */
export function TurnLine({
  turns,
  working,
  asks,
  reading,
  going,
  go,
}: {
  turns: Turn[];
  working: boolean;
  asks: boolean;
  reading: ReturnType<typeof readingAt>;
  /** The turn one goes to, while the work before it is read. */
  going?: number;
  /** Shows what was asked at a place of the record. */
  go: (at: number) => void;
}) {
  const { width } = useWindowDimensions();
  const place = useSyncExternalStore(reading.subscribe, reading.get);
  const list = useRef<LegendListRef>(null);
  const last = turns.length - 1;
  const at = going ?? place;
  const here =
    at === undefined
      ? last
      : Math.max(
          0,
          turns.findLastIndex((turn) => turn.at <= at),
        );
  const now = Date.now();
  const widths = turnWidths(
    turns.map((turn) => turnWeight(turn, now)),
    Math.max(0, width - 2 * EDGE - GAP * last),
  );
  // Where one reads stays in sight, among more turns than fit.
  const whole = widths.reduce((sum, w) => sum + w + GAP, 2 * EDGE - GAP);
  const middle =
    widths.slice(0, here).reduce((sum, w) => sum + w + GAP, EDGE) +
    (widths[here] ?? 0) / 2;
  const drawn = useRef(0);
  useEffect(() => {
    const offset = Math.max(0, Math.min(middle - width / 2, whole - width));
    void list.current?.scrollToOffset({
      offset,
      animated: drawn.current === turns.length,
    });
    drawn.current = turns.length;
    // Not at every stretch of the one that runs: only once one reads elsewhere, or more come.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here, turns.length, width]);
  if (!turns.length) return null;
  const sought = going === undefined ? undefined : turns[here];
  return (
    <View style={{ zIndex: 10 }}>
      <LegendList
        ref={list}
        data={turns}
        extraData={{ widths, working, asks, here }}
        keyExtractor={(turn) => String(turn.at)}
        getFixedItemSize={(_, i) => widths[i]}
        horizontal
        initialScrollAtEnd
        showsHorizontalScrollIndicator={false}
        style={{ height: 16, flexGrow: 0 }}
        contentContainerStyle={{
          gap: GAP,
          paddingLeft: EDGE,
          paddingRight: EDGE,
        }}
        accessibilityLabel="Turns"
        renderItem={({ item: turn, index: i }) => {
          const live = turn.to === null && working;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={turn.words || `Turn ${i + 1}`}
              accessibilityState={{ busy: live, selected: i === here }}
              hitSlop={{ top: 8, bottom: 8 }}
              onPress={() => {
                void Haptics.selectionAsync();
                go(turn.at);
              }}
              style={{ width: widths[i] }}
              className="h-4 justify-center"
            >
              <View
                className={cn(
                  "h-[3px] rounded-full",
                  live
                    ? asks
                      ? "bg-human"
                      : "bg-agent"
                    : turn.failed
                      ? i === here
                        ? "bg-destructive"
                        : "bg-destructive/60"
                      : i === here
                        ? "bg-foreground/60"
                        : "bg-foreground/18",
                )}
              />
            </Pressable>
          );
        }}
      />
      {sought ? (
        <Animated.View
          entering={FadeIn.duration(120)}
          exiting={FadeOut.duration(120)}
          pointerEvents="none"
          style={{ position: "absolute", top: 18, start: EDGE, end: EDGE }}
        >
          <View
            accessibilityLiveRegion="polite"
            className="max-w-full flex-row items-center gap-2 self-center rounded-full border border-border bg-card px-3.5 py-2"
          >
            <StateMark state="running" size={14} />
            <Text numberOfLines={1} className="shrink text-[13.5px]">
              {sought.words || "Reading earlier work"}
            </Text>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}
