import { useState } from "react";
import { View } from "react-native";
import Svg, { Circle, G, Line, Path } from "react-native-svg";
import { useCSSVariable } from "uniwind";
import { LINE_DAY, placeOnLine } from "@zerolux/chat";
import type { Stroke } from "@zerolux/chat";
import { mirror } from "@/src/direction";
import { cn } from "@/lib/utils";

/**
 * One line of the day: thin while it rests, full where it worked, green where it works now,
 * orange from when it stopped for the person. It parts a row from the next.
 */
export function DayTrack({
  strokes = [],
  said = [],
  unread = 0,
  people = 0,
  now,
  height = 11,
  className,
}: {
  strokes?: Stroke[];
  said?: number[];
  unread?: number;
  /** In a room: a rail for each one in it. */
  people?: number;
  now: number;
  height?: number;
  className?: string;
}) {
  const [width, setWidth] = useState(0);
  const [ink, live, asks, bad, ground] = useCSSVariable([
    "--color-foreground",
    "--color-agent",
    "--color-human",
    "--color-destructive",
    "--color-background",
  ]).map(String);
  const from = now - LINE_DAY;
  const all = strokes.filter((s) => (s.to ?? now) > from);
  const talk = said.filter((at) => at > from);
  const x = (at: number) => 5 + placeOnLine(at, now) * (width - 10);
  const y = height / 2;
  const last = Math.max(0, ...all.map((s) => s.to ?? now), ...talk);
  return (
    <View
      accessible={false}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ height }}
      className={cn("justify-center", className)}
    >
      {width ? (
        <Svg style={mirror} width={width} height={height} strokeLinecap="round">
          <Line
            x1={0}
            x2={width}
            y1={y}
            y2={y}
            stroke={ink}
            strokeOpacity={0.09}
            strokeWidth={1}
          />
          {last ? (
            <Line
              x1={x(Math.min(...all.map((s) => s.from), ...talk))}
              x2={x(last)}
              y1={y}
              y2={y}
              stroke={ink}
              strokeOpacity={0.22}
              strokeWidth={1.25}
            />
          ) : null}
          {all.map((s, i) => {
            const a = x(s.from);
            const b = x(s.to ?? now);
            if (s.kind === "failed")
              return (
                <Path
                  key={i}
                  d={`M${a - 3.2} ${y - 3.2}l6.4 6.4M${a + 3.2} ${y - 3.2}l-6.4 6.4`}
                  stroke={bad}
                  strokeWidth={1.9}
                />
              );
            if (s.kind === "asks")
              return (
                <G key={i}>
                  <Line
                    x1={a}
                    x2={b}
                    y1={y}
                    y2={y}
                    stroke={asks}
                    strokeWidth={2}
                    strokeDasharray="0.1 5"
                  />
                  <Circle
                    cx={a}
                    cy={y}
                    r={3.6}
                    fill={ground}
                    stroke={asks}
                    strokeWidth={2}
                  />
                </G>
              );
            const rails = s.kind === "meeting" ? Math.min(3, people) : 1;
            return Array.from({ length: rails }, (_, n) => (
              <Line
                key={`${i}.${n}`}
                x1={a}
                x2={Math.max(b, a + 1)}
                y1={y + (n - (rails - 1) / 2) * 3.4}
                y2={y + (n - (rails - 1) / 2) * 3.4}
                stroke={s.kind === "meeting" || s.to === null ? live : ink}
                strokeOpacity={s.kind === "meeting" || s.to === null ? 1 : 0.6}
                strokeWidth={s.kind === "meeting" ? 1.6 : 2.2}
              />
            ));
          })}
          {talk.map((at, i) => (
            <Circle
              key={at}
              cx={x(at)}
              cy={y}
              r={i >= talk.length - unread ? 3.2 : 2.3}
              fill={i >= talk.length - unread ? asks : ink}
              fillOpacity={i >= talk.length - unread ? 1 : 0.5}
            />
          ))}
        </Svg>
      ) : null}
    </View>
  );
}
