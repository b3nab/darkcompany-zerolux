import { useRouter } from "expo-router";
import type { Href } from "expo-router";
import { ChevronRightIcon, UsersIcon } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Animated, Pressable, ScrollView, View } from "react-native";
import type {
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollViewInstance,
} from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { useCSSVariable } from "uniwind";
import { sessionName, useDayLines, useMeetings } from "@zerolux/chat";
import type { Actor, ChatSession, Stroke } from "@zerolux/chat";
import { HarnessMark } from "@/components/harness-mark";
import { ActorMark } from "@/components/member";
import { Segmented } from "@/components/segmented";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "@/src/kernel";
import { preference } from "@/src/saved";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NAMES = 132;
const ROW = 36;
const HEAD = 44;
/** After now: the present stands clear of the edge. */
const AFTER = 28;
const zooms = { hours: 118, days: 34, weeks: 9 } as const;
type Zoom = keyof typeof zooms;
/** The actors whose sessions are folded; this phone keeps them. */
const folded = preference<string[]>(
  "timeline-folded",
  [],
  (value): value is string[] => Array.isArray(value),
);

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const dayName = (at: number, now: number) => {
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  return days === 0
    ? "Today"
    : days === 1
      ? "Yesterday"
      : new Date(at).toLocaleDateString(undefined, {
          weekday: "short",
          day: "numeric",
          month: "short",
        });
};

/** How many worked at once, as steps: the line of someone with several sessions is as thick. */
function together(all: Stroke[], now: number) {
  const edges = all
    .filter((one) => one.kind === "working" || one.kind === "meeting")
    .flatMap((one) => [
      { at: one.from, by: 1 },
      { at: one.to ?? now, by: -1 },
    ])
    .sort((a, b) => a.at - b.at || a.by - b.by);
  const steps: { from: number; to: number; many: number }[] = [];
  let many = 0;
  edges.forEach(({ at, by }, i) => {
    many += by;
    const next = edges[i + 1];
    if (many > 0 && next && next.at > at)
      steps.push({ from: at, to: next.at, many });
  });
  return steps;
}

interface Lane {
  key: string;
  mark: ReactNode;
  title: string;
  to: Href;
  strokes: Stroke[];
  said?: number[];
  /** An actor's: its sessions are under it. */
  whole?: boolean;
  under?: number;
}

/**
 * What everyone did and when, along one line of time that goes back as far as one scrolls:
 * people, their agents and each session of theirs, up to now.
 */
export function Timeline() {
  const { chat, actors } = useSession();
  const router = useRouter();
  const closed = folded.use();
  const [zoom, setZoom] = useState<Zoom>("days");
  const [weeks, setWeeks] = useState(1);
  const days = weeks * 7;
  const { lines, now } = useDayLines(chat, true, days * DAY);
  const { meetings } = useMeetings(true);
  const start = midnight(now) - (days - 1) * DAY;
  const perHour = zooms[zoom];
  const width = ((now - start) / HOUR) * perHour;
  const x = (at: number) => ((Math.max(start, at) - start) / HOUR) * perHour;
  const [ink, live, asks, bad, ground, faint] = useCSSVariable([
    "--color-foreground",
    "--color-agent",
    "--color-human",
    "--color-destructive",
    "--color-background",
    "--color-faint",
  ]).map(String);
  const view = useRef<ScrollViewInstance>(null);
  const scrolled = useRef(new Animated.Value(0)).current;
  const at = useRef({ left: 0, room: 1, width });
  const [away, setAway] = useState(false);
  const [from, setFrom] = useState(0);
  const placed = useRef(false);

  const lanes = useMemo(() => {
    const of = (session: ChatSession) => lines.sessions[session.id] ?? [];
    const latest = (s: ChatSession) => s.output_at ?? s.created_at;
    const shown = chat.sessions
      .filter((s) => !s.archived_at || of(s).length)
      .sort((a, b) => latest(b) - latest(a));
    const actorLanes = (actor: Actor, own: ChatSession[]): Lane[] => [
      {
        key: `actor:${actor.id}`,
        mark: <ActorMark kind={actor.kind} name={actor.name} size="xs" />,
        title: actor.name,
        to: `/member/${actor.id}`,
        strokes: own.flatMap(of),
        whole: true,
        under: own.length,
      },
      ...(closed.includes(`actor:${actor.id}`)
        ? []
        : own.map((s): Lane => ({
            key: s.id,
            mark: <HarnessMark harness={s.harness} size={15} quiet />,
            title: s.title || sessionName(s, actors),
            to: `/session/${s.id}`,
            strokes: of(s),
          }))),
    ];
    return [
      ...actors
        .filter((actor) => actor.kind === "human")
        .flatMap((person) => [
          ...actorLanes(
            person,
            shown.filter((s) => s.owner_id === person.id && !s.actor_id),
          ),
          ...actors
            .filter((a) => a.owner_id === person.id)
            .flatMap((agent) =>
              actorLanes(
                agent,
                shown.filter((s) => s.actor_id === agent.id),
              ),
            ),
        ]),
      ...chat.conversations
        .filter(
          (c) => c.kind === "group" || meetings.some((m) => m.chat_id === c.id),
        )
        .map((c): Lane => {
          const meeting = meetings.find((m) => m.chat_id === c.id);
          return {
            key: `chat:${c.id}`,
            mark: <UsersIcon color={faint} size={15} strokeWidth={1.8} />,
            title: c.title,
            to: meeting ? `/meetings?room=${meeting.id}` : `/chat/${c.id}`,
            strokes: meeting
              ? [{ kind: "meeting", from: meeting.started_at, to: null }]
              : [],
            said: lines.chats[c.id],
          };
        }),
    ];
  }, [chat, actors, lines, closed, meetings, faint]);

  const ticks = useMemo(() => {
    const every = zoom === "hours" ? 1 : zoom === "days" ? 4 : 24;
    const list: { at: number; day: boolean }[] = [];
    for (let day = start; day < now; day += DAY)
      for (let h = 0; h < 24; h += every) {
        const time = midnight(day + HOUR) + h * HOUR;
        if (time <= now) list.push({ at: time, day: h === 0 });
      }
    return list;
  }, [zoom, start, now]);
  // Only what is near the screen is drawn: weeks of lines are many.
  const near = (a: number, b: number) => b > from - 500 && a < from + 1_400;

  const toNow = (animated = true) =>
    view.current?.scrollTo({ x: width + AFTER, animated });
  const look = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement } = event.nativeEvent;
    at.current = {
      left: contentOffset.x,
      room: layoutMeasurement.width,
      width,
    };
    setAway(contentOffset.x + layoutMeasurement.width < width - 60);
    if (Math.abs(contentOffset.x - from) > 300) setFrom(contentOffset.x);
    // Near its beginning, another week comes in before it.
    if (contentOffset.x < 60 && weeks < 8 && placed.current)
      setWeeks(weeks + 1);
  };
  // What is in sight stays in sight as the scale or how far back it goes changes.
  const sized = (next: number) => {
    const was = at.current;
    if (!placed.current) {
      if (!next) return;
      placed.current = true;
      setFrom(next);
      return toNow(false);
    }
    if (Math.abs(was.width - width) < 40) return;
    const end = was.left + was.room >= was.width - 60;
    const back = (was.width - was.left) / was.width;
    at.current = { ...was, width };
    if (end) toNow(false);
    else
      view.current?.scrollTo({
        x:
          weeks > 1 && was.left < 60
            ? width - (was.width - was.left)
            : width - back * width,
        animated: false,
      });
  };
  const y = ROW / 2;
  return (
    <View className="flex-1">
      <View className="flex-row items-center gap-3 px-4 pb-1.5">
        <View className="flex-1">
          <Segmented
            options={[
              ["hours", "Hours"],
              ["days", "Days"],
              ["weeks", "Weeks"],
            ]}
            value={zoom}
            choose={setZoom}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Now"
          accessibilityState={{ disabled: !away }}
          disabled={!away}
          onPress={() => toNow()}
          className={cn(
            "h-9 justify-center rounded-full px-3 active:bg-accent",
            !away && "opacity-35",
          )}
        >
          <Text className="text-[15px] font-medium">Now</Text>
        </Pressable>
      </View>
      {/* The hours stay as one goes down; they go with the lines as one goes back. */}
      <View
        className="flex-row border-b border-border"
        style={{ height: HEAD }}
      >
        <View style={{ width: NAMES }} />
        <View className="flex-1 overflow-hidden">
          <Animated.View
            style={{
              width: width + AFTER,
              height: HEAD,
              transform: [{ translateX: Animated.multiply(scrolled, -1) }],
            }}
          >
            {ticks
              .filter((tick) => near(x(tick.at), x(tick.at)))
              .map((tick) => (
                <View
                  key={tick.at}
                  style={{ position: "absolute", left: x(tick.at), bottom: 5 }}
                >
                  {tick.day ? (
                    <Text className="absolute bottom-4.5 left-0 w-40 text-[13px] font-medium">
                      {dayName(tick.at, now)}
                    </Text>
                  ) : null}
                  {zoom !== "weeks" && x(now) - x(tick.at) > 46 ? (
                    <Text
                      className={cn(
                        "w-12 text-[12px] text-faint",
                        !tick.day && "-ml-4.5",
                      )}
                    >
                      {clock(tick.at)}
                    </Text>
                  ) : null}
                </View>
              ))}
            <Text
              style={{
                position: "absolute",
                left: x(now) - 38,
                bottom: 5,
                width: 40,
              }}
              className="text-right text-[12.5px] font-semibold"
            >
              {clock(now)}
            </Text>
          </Animated.View>
        </View>
      </View>
      <ScrollView
        contentContainerClassName="pb-10"
        contentInsetAdjustmentBehavior="automatic"
      >
        <View className="flex-row">
          <View style={{ width: NAMES }} className="pt-1">
            {lanes.map((lane) => (
              <View
                key={lane.key}
                style={{ height: ROW }}
                className={cn("flex-row items-center", !lane.whole && "pl-6")}
              >
                {lane.whole ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${lane.title}'s sessions`}
                    accessibilityState={{
                      expanded: !closed.includes(lane.key),
                    }}
                    disabled={!lane.under}
                    hitSlop={6}
                    onPress={() =>
                      folded.set(
                        closed.includes(lane.key)
                          ? closed.filter((key) => key !== lane.key)
                          : [...closed, lane.key],
                      )
                    }
                    style={{
                      transform: [
                        {
                          rotate: closed.includes(lane.key) ? "0deg" : "90deg",
                        },
                      ],
                    }}
                    className={cn(
                      "h-full w-6 items-center justify-center",
                      !lane.under && "opacity-0",
                    )}
                  >
                    <ChevronRightIcon color={faint} size={14} strokeWidth={2} />
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(lane.to)}
                  className="h-full min-w-0 flex-1 flex-row items-center gap-2 pr-2 active:opacity-60"
                >
                  {lane.mark}
                  <Text
                    numberOfLines={1}
                    className={cn(
                      "min-w-0 flex-1 text-[13.5px]",
                      lane.whole ? "font-semibold" : "text-muted-foreground",
                    )}
                  >
                    {lane.title}
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
          <Animated.ScrollView
            ref={view as never}
            horizontal
            testID="timeline"
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onContentSizeChange={sized}
            onScroll={Animated.event(
              [{ nativeEvent: { contentOffset: { x: scrolled } } }],
              { useNativeDriver: true, listener: look as never },
            )}
            className="flex-1"
          >
            <View style={{ width: width + AFTER }} className="pt-1">
              {ticks
                .filter((tick) => near(x(tick.at), x(tick.at)))
                .map((tick) => (
                  <View
                    key={tick.at}
                    style={{ left: x(tick.at) }}
                    className={cn(
                      "absolute inset-y-0 w-px",
                      tick.day ? "bg-foreground/14" : "bg-foreground/5",
                    )}
                  />
                ))}
              <View
                style={{ left: x(now) }}
                className="absolute inset-y-0 w-px bg-foreground/45"
              />
              {lanes.map((lane) => (
                <Pressable
                  key={lane.key}
                  accessibilityRole="button"
                  accessibilityLabel={`${lane.title}: open`}
                  onPress={() => router.push(lane.to)}
                  style={{ height: ROW }}
                >
                  <Svg width={width + AFTER} height={ROW}>
                    {lane.whole
                      ? together(lane.strokes, now)
                          .filter(
                            (s) => s.to > start && near(x(s.from), x(s.to)),
                          )
                          .map((s) => (
                            <Line
                              key={s.from}
                              x1={x(s.from)}
                              x2={Math.max(x(s.to), x(s.from) + 1.5)}
                              y1={y}
                              y2={y}
                              stroke={ink}
                              strokeOpacity={0.24}
                              strokeWidth={3 + Math.min(4, s.many) * 3}
                            />
                          ))
                      : lane.strokes
                          .filter(
                            (s) =>
                              (s.to ?? now) > start &&
                              near(x(s.from), x(s.to ?? now)),
                          )
                          .map((s) => {
                            const a = x(s.from);
                            return s.kind === "failed" ? (
                              <Path
                                key={`f${s.from}`}
                                d={`M${a - 3.4} ${y - 3.4}l6.8 6.8M${a + 3.4} ${y - 3.4}l-6.8 6.8`}
                                stroke={bad}
                                strokeWidth={2}
                                strokeLinecap="round"
                              />
                            ) : (
                              <Line
                                key={`${s.kind}${s.from}`}
                                x1={a}
                                x2={Math.max(x(s.to ?? now), a + 1.5)}
                                y1={y}
                                y2={y}
                                strokeLinecap="round"
                                strokeWidth={s.kind === "asks" ? 3 : 3.5}
                                stroke={
                                  s.kind === "asks"
                                    ? asks
                                    : s.to === null
                                      ? live
                                      : ink
                                }
                                strokeOpacity={
                                  s.kind === "asks" || s.to === null ? 1 : 0.6
                                }
                              />
                            );
                          })}
                    {lane.said
                      ?.filter((time) => time > start && near(x(time), x(time)))
                      .map((time) => (
                        <Circle
                          key={time}
                          cx={x(time)}
                          cy={y}
                          r={2.6}
                          fill={ink}
                          fillOpacity={0.5}
                          stroke={ground}
                          strokeWidth={0.5}
                        />
                      ))}
                  </Svg>
                </Pressable>
              ))}
            </View>
          </Animated.ScrollView>
        </View>
      </ScrollView>
    </View>
  );
}
