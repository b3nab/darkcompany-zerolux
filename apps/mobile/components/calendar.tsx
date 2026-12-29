import { useScreenReader } from "@/src/screen-reader";
import * as Haptics from "expo-haptics";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  I18nManager,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import type { GestureResponderEvent, ScrollViewInstance } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  addDays,
  addMonths,
  atMinutes,
  DAY_MINUTES,
  dayOf,
  endedAt,
  layoutBars,
  layoutDay,
  layoutWeek,
  minutesIn,
  momentOf,
  monthOf,
  movedTo,
  toDate,
  weekOf,
  weeksOf,
} from "@zerolux/ui";
import type {
  CalendarEvent,
  Day,
  MiniMonthProps,
  MonthGridProps,
  Placed,
  TimeGridProps,
} from "@zerolux/ui";
import { ChoicePill } from "@/components/action-menu";
import { FieldScroll } from "@/components/field-scroll";
import { PageSheet } from "@/components/page-sheet";
import { TimeField } from "@/components/time-field";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useHoldScroll } from "@/components/view-scroll";
import { cn } from "@/lib/utils";
import { useBack } from "@/src/back";
import { mirror } from "@/src/direction";

/** What a long press without a drag makes, in minutes. */
const PRESS_LENGTH = 30;
/** How long a finger rests before it starts making an event, or takes one to move it. */
const HOLD_MS = 350;
/** The foot of an event a long press there takes to drag its end, in points. */
const FOOT = 12;

const time = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const hourName = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const narrowWeekday = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
const monthName = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
});
const fullDay = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
});

const dayNumber = (day: Day) => String(Number(day.slice(8)));
const span = (event: CalendarEvent) =>
  event.allDay
    ? "All day"
    : `${time.format(toDate(event.start))} – ${time.format(toDate(event.end))}`;

/** An event's words for those who hear the screen: what, when, how it was answered. */
const spoken = (event: CalendarEvent) =>
  [
    event.title,
    span(event),
    event.status &&
      { tentative: "maybe", declined: "declined", invited: "not answered" }[
        event.status
      ],
  ]
    .filter(Boolean)
    .join(", ");

/** Not answered yet: a dot in the attention tone at its corner, ringed in its fill. */
function Invited({ event, ring }: { event: CalendarEvent; ring: string }) {
  if (event.status !== "invited") return null;
  return (
    <View
      pointerEvents="none"
      className="absolute top-[3px] end-[3px] size-2 rounded-full border-2 bg-attention"
      style={{ borderColor: ring }}
    />
  );
}

/** How an event's answer draws it: a Maybe's dashed edge, a declined one faded. */
const answered = (event: CalendarEvent, ink: Ink, selected = false) =>
  event.status === "tentative" && !selected
    ? { borderWidth: 1, borderStyle: "dashed" as const, borderColor: ink.bar }
    : null;

/** Two colors of the theme mixed, `share` of the first: the web's color-mix, by hand. */
function mix(one: string, other: string, share: number) {
  const rgb = (hex: string) => {
    const digits = /^#([\da-f]{3}|[\da-f]{6})([\da-f]{2})?$/i.exec(hex.trim());
    if (!digits) return undefined;
    const six =
      digits[1]!.length === 3
        ? [...digits[1]!].map((c) => c + c).join("")
        : digits[1]!;
    const n = parseInt(six, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = rgb(one);
  const b = rgb(other);
  if (!a || !b) return one;
  return `#${a
    .map((value, at) =>
      Math.round(value * share + b[at]! * (1 - share))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** An event's colors, as the web draws them: its bar, its fill and its words. */
interface Ink {
  bar: string;
  fill: string;
  text: string;
}

/** Each event's colors, from its calendar's place in the palette or from whom it is for. */
function useInks() {
  const [background, foreground, agent, human, attention, ...authors] =
    useCSSVariable([
      "--color-background",
      "--color-foreground",
      "--color-agent",
      "--color-human",
      "--color-attention",
      "--color-author-0",
      "--color-author-1",
      "--color-author-2",
      "--color-author-3",
      "--color-author-4",
      "--color-author-5",
    ]).map(String);
  return useMemo(() => {
    const tones = { agent, human, attention };
    return (event: CalendarEvent, selected = false): Ink => {
      const bar = event.tone
        ? tones[event.tone]!
        : authors[Math.min(5, Math.max(0, Math.round(event.color ?? 0)))]!;
      // A Maybe is barely filled: its dashed edge says it.
      const share = event.status === "tentative" ? 0.07 : 0.18;
      return {
        bar,
        fill: selected ? bar : mix(bar, background!, share),
        text: selected ? background! : mix(bar, foreground!, 0.55),
      };
    };
    // The colors, by what they are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [background, foreground, agent, human, attention, authors.join()]);
}

/** Now, from the prop or the clock, read again every half minute. */
function useNow(now: string | null | undefined) {
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (now !== undefined) return;
    const tick = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(tick);
  }, [now]);
  if (now === null) return null;
  return now === undefined ? clock : toDate(now);
}

/** A press made into an event: where it started, and the time it covers now. */
interface Making {
  at: number;
  anchor: number;
  from: number;
  to: number;
}

/** An event a long press took: moved whole, or its end dragged; where it would go now. */
interface Moving {
  event: CalendarEvent;
  how: "move" | "end";
  /** Where it was: its day's column, its minutes, and where the finger first was. */
  from: number;
  begin: number;
  end: number;
  x: number;
  y: number;
  /** Where it goes: the day's column, and its first minute, or its last for its end. */
  at: number;
  minute: number;
}

/** Allow the columns to grow with system text instead of clipping the days. */
function Grid({
  label,
  minWidth,
  setWidth,
  actions,
  held,
  children,
}: {
  label: string;
  minWidth: number;
  setWidth: (width: number) => void;
  actions?: ReactNode;
  held?: boolean;
  children: ReactNode;
}) {
  return (
    <View>
      {actions}
      <ScrollView
        horizontal
        scrollEnabled={!held}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <View
          style={{ flex: 1, minWidth }}
          accessibilityLabel={label}
          onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
          className="overflow-hidden rounded-lg border border-border bg-background"
        >
          {children}
        </View>
      </ScrollView>
    </View>
  );
}

const movable = ({ event, before, after }: Placed) =>
  !event.fixed && !before && !after;

/** The same times as the grid, without needing to hold a finger still or drag. */
function useTimeActions({
  days,
  placed,
  startHour = 8,
  onCreate,
  onMove,
}: Pick<TimeGridProps, "days" | "startHour" | "onCreate" | "onMove"> & {
  placed: Placed[][];
}) {
  const reader = useScreenReader();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState<string>();
  const [day, setDay] = useState(days[0]!);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const moving = !!onMove;
  const choices = useMemo(
    () => (moving ? placed.flat().filter(movable) : []),
    [placed, moving],
  );
  if (!days.length || (!onCreate && !choices.length)) return {};
  const one = choices.find((item) => item.event.id === id);
  const name = (item: Placed) =>
    `${spoken(item.event)}, ${fullDay.format(toDate(item.event.start))}`;
  const pick = (item?: Placed) => {
    setOpen(true);
    const start =
      item?.start ?? Math.min(startHour * 60, DAY_MINUTES - PRESS_LENGTH);
    setId(item?.event.id);
    setDay(item ? dayOf(toDate(item.event.start)) : days[0]!);
    setFrom(start);
    setTo(item?.end ?? start + PRESS_LENGTH);
  };
  const save = () => {
    if (one) {
      const target = movedTo(one.event, day, from);
      const next =
        to - from === one.end - one.start
          ? target
          : endedAt({ ...one.event, ...target }, day, to);
      onMove?.(one.event.id, next.start, next.end);
    } else
      onCreate?.(momentOf(atMinutes(day, from)), momentOf(atMinutes(day, to)));
    setOpen(false);
  };
  const field = (
    label: string,
    value: number,
    set: (minute: number) => void,
  ) => (
    <View className="flex-row flex-wrap items-center justify-between gap-2">
      <Text>{label}</Text>
      <TimeField
        label={label}
        hour={Math.floor(value / 60) % 24}
        minute={value % 60}
        minuteOnly={false}
        change={(hour, minute) => set(hour * 60 + minute)}
      />
    </View>
  );
  // What a finger draws or drags on the hours, asked in words where the screen is read aloud.
  const actions = (
    <>
      {reader ? (
        <Button
          size="sm"
          variant="ghost"
          accessibilityState={{ expanded: open }}
          onPress={() => pick(onCreate ? undefined : choices[0])}
        >
          <Text>
            {onCreate
              ? choices.length
                ? "Add or change a time"
                : "Add event"
              : "Change a time"}
          </Text>
        </Button>
      ) : null}
      {open && (
        <PageSheet open onClose={() => setOpen(false)}>
          <FieldScroll
            contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 56 }}
          >
            <Button variant="ghost" onPress={() => setOpen(false)}>
              <Text>Cancel</Text>
            </Button>
            <ChoicePill
              label="Event"
              value={one ? name(one) : "New event"}
              items={[
                ...(onCreate
                  ? [
                      {
                        title: "New event",
                        checked: !id,
                        onPress: () => pick(),
                      },
                    ]
                  : []),
                ...choices.map((item) => ({
                  title: name(item),
                  checked: item === one,
                  onPress: () => pick(item),
                })),
              ]}
            />
            <ChoicePill
              label="Day"
              value={fullDay.format(toDate(day))}
              items={days.map((date) => ({
                title: fullDay.format(toDate(date)),
                checked: date === day,
                onPress: () => setDay(date),
              }))}
            />
            {field("Starts", from, (minute) => {
              if (one || to <= minute)
                setTo(minute + (one ? to - from : PRESS_LENGTH));
              setFrom(minute);
            })}
            {field(to >= DAY_MINUTES ? "Ends next day" : "Ends", to, (minute) =>
              setTo(minute || DAY_MINUTES),
            )}
            <Button
              disabled={
                !days.includes(day) ||
                (to < from + 15 &&
                  !(one && to - from === one.end - one.start)) ||
                (id !== undefined && !one)
              }
              onPress={save}
            >
              <Text>{one ? "Save" : "Add event"}</Text>
            </Button>
            {onCreate && id === undefined && (
              <Button
                variant="outline"
                disabled={!days.includes(day)}
                onPress={() => {
                  onCreate(day, day);
                  setOpen(false);
                }}
              >
                <Text>Add all day</Text>
              </Button>
            )}
          </FieldScroll>
        </PageSheet>
      )}
    </>
  );
  return { actions, pick };
}

/**
 * Days as columns and hours as rows: the days' names and the events all day long on top,
 * then the hours, opened an hour before now (or at the working day), with now's line across
 * today. A finger resting on empty time and then dragged makes an event there; resting on an
 * event, it moves it, or by its foot its end, on the quarter hour; the grid scrolls otherwise.
 */
export function TimeGrid({
  days,
  events,
  startHour = 8,
  endHour = 18,
  now,
  selected,
  onPressEvent,
  onPressDay,
  onCreate,
  onMove,
}: TimeGridProps) {
  const inks = useInks();
  const clock = useNow(now);
  const today = clock ? dayOf(clock) : null;
  const { height: screen, fontScale } = useWindowDimensions();
  const scale = Math.max(1, fontScale);
  const HOUR = 52 * scale,
    SHORTEST = 18 * scale,
    GUTTER = 44 * scale,
    LANE = 22 * scale;
  const scroll = useRef<ScrollViewInstance>(null);
  const opened = useRef(false);
  const [width, setWidth] = useState(0);
  const column = width ? (width - GUTTER) / Math.max(1, days.length) : 0;
  const bars = useMemo(() => layoutBars(events, days), [events, days]);
  const lanes = bars.reduce((most, bar) => Math.max(most, bar.lane + 1), 0);
  const placed = useMemo(
    () => days.map((day) => layoutDay(events, day)),
    [events, days],
  );
  const { actions, pick } = useTimeActions({
    days,
    placed,
    startHour,
    onCreate,
    onMove,
  });
  const narrow = days.length > 3;
  const nowMinute =
    clock && today && days.includes(today) ? minutesIn(clock, today) : null;

  // Making an event: the grid and the page stay still while the finger draws it.
  const [making, setMaking] = useState<Making | null>(null);
  const holdPage = useHoldScroll();
  const press = useRef<{
    at: number;
    y: number;
    page: number;
    timer?: ReturnType<typeof setTimeout>;
    making?: Making;
  } | null>(null);
  const draw = (next: Making | null) => {
    if (press.current) press.current.making = next ?? undefined;
    setMaking(next);
  };
  const letGo = () => {
    clearTimeout(press.current?.timer);
    press.current = null;
    setMaking(null);
    holdPage?.(false);
  };
  useEffect(() => () => clearTimeout(press.current?.timer), []);

  // Moving an event: taken by a long press, it follows the finger until it is let go.
  const [moving, setMoving] = useState<Moving | null>(null);
  const taken = useRef<Moving | null>(null);
  const follow = (next: Moving | null) => {
    taken.current = next;
    setMoving(next);
  };
  const cancel = () => {
    follow(null);
    letGo();
  };
  useBack(!!making || !!moving, cancel);
  const take =
    (
      one: { event: CalendarEvent; start: number; end: number },
      at: number,
      height: number,
    ) =>
    (event: GestureResponderEvent) => {
      const { locationY, pageX, pageY } = event.nativeEvent;
      const how = locationY > height - FOOT ? "end" : "move";
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      holdPage?.(true);
      follow({
        event: one.event,
        how,
        from: at,
        begin: one.start,
        end: one.end,
        x: pageX,
        y: pageY,
        at,
        minute: how === "end" ? one.end : one.start,
      });
    };
  const drag = (event: GestureResponderEvent) => {
    const held = taken.current;
    if (!held) return;
    const steps =
      Math.round((((event.nativeEvent.pageY - held.y) / HOUR) * 60) / 15) * 15;
    const next =
      held.how === "end"
        ? {
            at: held.at,
            minute: Math.min(
              DAY_MINUTES,
              Math.max(held.begin + 15, held.end + steps),
            ),
          }
        : {
            at: Math.min(
              days.length - 1,
              Math.max(
                0,
                held.from +
                  Math.round(
                    ((event.nativeEvent.pageX - held.x) *
                      (I18nManager.isRTL ? -1 : 1)) /
                      (column || 1),
                  ),
              ),
            ),
            minute: Math.min(DAY_MINUTES - 15, Math.max(0, held.begin + steps)),
          };
    if (next.at === held.at && next.minute === held.minute) return;
    void Haptics.selectionAsync();
    follow({ ...held, ...next });
  };
  const drop = () => {
    const held = taken.current;
    if (!held) return;
    follow(null);
    holdPage?.(false);
    const still =
      held.how === "end"
        ? held.minute === held.end
        : held.minute === held.begin && held.at === held.from;
    if (still) return;
    const day = days[held.at]!;
    const to =
      held.how === "end"
        ? endedAt(held.event, day, held.minute)
        : movedTo(held.event, day, held.minute);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onMove?.(held.event.id, to.start, to.end);
  };
  /** Where the moved event would be drawn now, in its new day's column. */
  const shadow = moving
    ? moving.how === "end"
      ? { at: moving.at, from: moving.begin, to: moving.minute }
      : {
          at: moving.at,
          from: moving.minute,
          to: Math.min(DAY_MINUTES, moving.minute + moving.end - moving.begin),
        }
    : null;
  // Its hours' window, and where it opens: an hour before now where today shows, else at the
  // working day, never past the day's end.
  const seen = Math.min(24 * HOUR, Math.max(360, screen - 320));
  const opening =
    nowMinute === null ? startHour * 60 : Math.max(0, nowMinute - 60);

  const minuteAt = (y: number) =>
    Math.min(DAY_MINUTES, Math.max(0, (y / HOUR) * 60));
  const begin = (at: number) => (event: GestureResponderEvent) => {
    const { locationY, pageY } = event.nativeEvent;
    clearTimeout(press.current?.timer);
    press.current = {
      at,
      y: locationY,
      page: pageY,
      timer: setTimeout(() => {
        if (!press.current) return;
        const anchor = Math.floor(minuteAt(press.current.y) / 15) * 15;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        holdPage?.(true);
        draw({ at, anchor, from: anchor, to: anchor + PRESS_LENGTH });
      }, HOLD_MS),
    };
  };
  const move = (event: GestureResponderEvent) => {
    const held = press.current;
    if (!held) return;
    const moved = event.nativeEvent.pageY - held.page;
    if (!held.making) {
      // A finger that moves first is scrolling.
      if (Math.abs(moved) > 8) clearTimeout(held.timer);
      return;
    }
    const minute = minuteAt(held.y + moved);
    const { anchor } = held.making;
    const from = Math.max(0, Math.min(anchor, Math.floor(minute / 15) * 15));
    const to = Math.min(
      DAY_MINUTES,
      Math.max(anchor + 15, Math.ceil(minute / 15) * 15),
    );
    if (from === held.making.from && to === held.making.to) return;
    void Haptics.selectionAsync();
    draw({ ...held.making, from, to });
  };
  const end = () => {
    const made = press.current?.making;
    letGo();
    if (!made) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const day = days[made.at]!;
    onCreate?.(
      momentOf(atMinutes(day, made.from)),
      momentOf(atMinutes(day, made.to)),
    );
  };

  return (
    <Grid
      minWidth={GUTTER + days.length * (narrow ? 36 : 78) * scale}
      setWidth={setWidth}
      held={!!making || !!moving}
      label={days.length === 1 ? fullDay.format(toDate(days[0]!)) : "Week"}
      actions={actions}
    >
      <View className="flex-row border-b border-border">
        <View style={{ width: GUTTER }} />
        {days.map((day) => {
          const isToday = day === today;
          return (
            <Pressable
              key={day}
              accessibilityRole="button"
              accessibilityLabel={fullDay.format(toDate(day))}
              accessibilityState={{ disabled: !onPressDay }}
              disabled={!onPressDay}
              onPress={() => {
                void Haptics.selectionAsync();
                onPressDay?.(day);
              }}
              className={cn(
                "flex-1 items-center justify-center gap-1 py-2 active:bg-accent",
                !narrow && "flex-row gap-1.5",
              )}
            >
              <Text
                className={cn(
                  "text-[12px]",
                  isToday
                    ? "font-medium text-destructive"
                    : "text-muted-foreground",
                )}
              >
                {(narrow ? narrowWeekday : weekday).format(toDate(day))}
              </Text>
              <View
                className={cn(
                  "min-h-6 min-w-6 items-center justify-center rounded-full px-1",
                  isToday && "bg-destructive",
                )}
              >
                <Text
                  className={cn(
                    "text-[14px] font-semibold",
                    isToday && "text-destructive-foreground",
                  )}
                >
                  {dayNumber(day)}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      {lanes > 0 || onCreate ? (
        <View className="flex-row border-b border-border">
          <View style={{ width: GUTTER }} className="items-end pt-1.5 pr-1.5">
            <Text className="font-mono text-[9px] text-faint">All day</Text>
          </View>
          <View
            className="flex-1"
            style={{ height: Math.max(1, lanes) * LANE + 6 }}
          >
            {days.map((day, at) => (
              <Pressable
                key={day}
                accessibilityLabel={`All day, ${fullDay.format(toDate(day))}`}
                accessibilityRole="button"
                accessibilityState={{ disabled: !onCreate }}
                disabled={!onCreate}
                onPress={() => onCreate?.(day, day)}
                delayLongPress={HOLD_MS}
                onLongPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  onCreate?.(day, day);
                }}
                className="absolute inset-y-0 border-s border-border"
                style={{ start: at * column, width: column }}
              />
            ))}
            {column
              ? bars.map((bar) => {
                  const ink = inks(bar.event, bar.event.id === selected);
                  return (
                    <Pressable
                      key={bar.event.id}
                      accessibilityRole="button"
                      accessibilityLabel={spoken(bar.event)}
                      disabled={!onPressEvent}
                      accessibilityState={{
                        selected: bar.event.id === selected,
                        disabled: !onPressEvent,
                      }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onPressEvent?.(bar.event.id);
                      }}
                      className={cn(
                        "absolute justify-center rounded-xs px-1.5",
                        bar.before && "rounded-s-none",
                        bar.after && "rounded-e-none",
                        bar.event.status === "declined" && "opacity-50",
                      )}
                      style={{
                        top: 3 + bar.lane * LANE,
                        height: LANE - 2,
                        start: bar.first * column + 2,
                        width: (bar.last - bar.first + 1) * column - 4,
                        backgroundColor: ink.fill,
                        ...answered(bar.event, ink, bar.event.id === selected),
                      }}
                    >
                      <Invited event={bar.event} ring={ink.fill} />
                      <Text
                        numberOfLines={1}
                        className={cn(
                          "text-[11.5px] font-medium",
                          bar.event.status === "declined" && "line-through",
                        )}
                        style={{ color: ink.text }}
                      >
                        {bar.event.title}
                      </Text>
                    </Pressable>
                  );
                })
              : null}
          </View>
        </View>
      ) : null}

      <ScrollView
        nestedScrollEnabled
        scrollEnabled={!making && !moving}
        showsVerticalScrollIndicator={false}
        ref={scroll}
        onContentSizeChange={() => {
          if (opened.current || !scroll.current) return;
          opened.current = true;
          scroll.current.scrollTo({
            animated: false,
            y: Math.min(
              24 * HOUR - seen,
              Math.max(0, (opening / 60) * HOUR - 8),
            ),
          });
        }}
        style={{ height: seen }}
      >
        <View className="flex-row" style={{ height: 24 * HOUR }}>
          <View style={{ width: GUTTER }}>
            {Array.from({ length: 23 }, (_, at) => at + 1).map((at) => {
              // Now's time takes the place of an hour it would cover.
              const near =
                nowMinute !== null && Math.abs(nowMinute - at * 60) < 15;
              return near ? null : (
                <Text
                  key={at}
                  className="absolute end-1.5 font-mono text-[10px] text-faint"
                  style={{ top: at * HOUR - 7 }}
                >
                  {hourName.format(atMinutes(days[0] ?? "2026-01-01", at * 60))}
                </Text>
              );
            })}
            {nowMinute !== null && clock ? (
              <View
                className="absolute end-0.5 z-10 rounded-sm bg-destructive px-1"
                style={{ top: (nowMinute / 60) * HOUR - 8 }}
              >
                <Text className="font-mono text-[10px] font-medium text-destructive-foreground">
                  {time.format(clock)}
                </Text>
              </View>
            ) : null}
          </View>
          {days.map((day, at) => {
            const weekend = [0, 6].includes(toDate(day).getDay());
            const ghost =
              making?.at === at ? making : shadow?.at === at ? shadow : null;
            return (
              <View
                key={day}
                accessibilityLabel={fullDay.format(toDate(day))}
                className="flex-1 border-s border-border"
                onStartShouldSetResponder={() => !!onCreate}
                onResponderGrant={begin(at)}
                onResponderMove={move}
                onResponderRelease={end}
                onResponderTerminationRequest={() => !press.current?.making}
                onResponderTerminate={letGo}
              >
                {/* Outside the working day, and on weekends, a shade. */}
                {weekend ? (
                  <View
                    pointerEvents="none"
                    className="absolute inset-0 bg-muted/45"
                  />
                ) : (
                  <>
                    <View
                      pointerEvents="none"
                      className="absolute inset-x-0 top-0 bg-muted/45"
                      style={{ height: startHour * HOUR }}
                    />
                    <View
                      pointerEvents="none"
                      className="absolute inset-x-0 bottom-0 bg-muted/45"
                      style={{ top: endHour * HOUR }}
                    />
                  </>
                )}
                {Array.from({ length: 24 }, (_, hour) => (
                  <View key={hour} pointerEvents="none">
                    {hour ? (
                      <View
                        className="absolute inset-x-0 h-px bg-border"
                        style={{ top: hour * HOUR }}
                      />
                    ) : null}
                    <View
                      className="absolute inset-x-0 h-px bg-border/40"
                      style={{ top: hour * HOUR + HOUR / 2 }}
                    />
                  </View>
                ))}
                {column
                  ? placed[at]!.map((one) => {
                      const isSelected = one.event.id === selected;
                      const ink = inks(one.event, isSelected);
                      const top = (one.start / 60) * HOUR;
                      const height = Math.max(
                        SHORTEST,
                        ((one.end - one.start) / 60) * HOUR - 2,
                      );
                      const width = (one.span / one.columns) * column - 2;
                      // Wide enough for words; narrower, its color alone, its name heard.
                      const worded = width >= 26 * scale;
                      const wide = width >= 60 * scale;
                      const roomy = height >= 34 * scale && worded;
                      const declined = one.event.status === "declined";
                      const canMove = !!onMove && movable(one);
                      return (
                        <Pressable
                          key={one.event.id}
                          accessibilityRole="button"
                          accessibilityLabel={spoken(one.event)}
                          accessibilityState={{
                            selected: isSelected,
                            disabled: !canMove && !onPressEvent,
                          }}
                          disabled={!canMove && !onPressEvent}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            if (onPressEvent) onPressEvent(one.event.id);
                            else if (canMove) pick?.(one);
                          }}
                          delayLongPress={HOLD_MS}
                          onLongPress={
                            canMove ? take(one, at, height) : undefined
                          }
                          onTouchMove={canMove ? drag : undefined}
                          onTouchEnd={canMove ? drop : undefined}
                          onTouchCancel={canMove ? cancel : undefined}
                          className={cn(
                            "absolute overflow-hidden rounded-xs border-s-[3px]",
                            wide ? "px-1" : "px-0.5",
                            roomy ? "py-0.5" : "justify-center",
                            declined && "opacity-50",
                            moving?.event.id === one.event.id && "opacity-40",
                            isSelected && "z-2 shadow-md shadow-black/20",
                          )}
                          style={{
                            top: top + 1,
                            height,
                            start: (one.column / one.columns) * column + 1,
                            width,
                            backgroundColor: ink.fill,
                            ...answered(one.event, ink, isSelected),
                            borderStartWidth: 3,
                            borderStartColor: ink.bar,
                          }}
                        >
                          <Invited event={one.event} ring={ink.fill} />
                          {worded ? (
                            <Text
                              numberOfLines={
                                roomy && wide
                                  ? Math.max(
                                      1,
                                      Math.floor((height / scale - 20) / 14),
                                    )
                                  : 1
                              }
                              ellipsizeMode={wide ? "tail" : "clip"}
                              className={cn(
                                "text-[11.5px] leading-[14px] font-medium",
                                declined && "line-through",
                              )}
                              style={{ color: ink.text }}
                            >
                              {one.event.title}
                              {roomy || !wide ? null : (
                                <Text className="text-[11.5px] font-normal opacity-75">
                                  {`  ${time.format(toDate(one.event.start))}`}
                                </Text>
                              )}
                            </Text>
                          ) : null}
                          {roomy ? (
                            <Text
                              numberOfLines={1}
                              ellipsizeMode="clip"
                              className="text-[10.5px] opacity-75"
                              style={{ color: ink.text }}
                            >
                              {wide
                                ? span(one.event)
                                : time.format(toDate(one.event.start))}
                            </Text>
                          ) : null}
                          {roomy &&
                          wide &&
                          one.event.subtitle &&
                          height >= 76 * scale ? (
                            <Text
                              numberOfLines={1}
                              className="text-[10.5px] opacity-75"
                              style={{ color: ink.text }}
                            >
                              {one.event.subtitle}
                            </Text>
                          ) : null}
                        </Pressable>
                      );
                    })
                  : null}
                {ghost ? (
                  <View
                    pointerEvents="none"
                    className="absolute inset-x-0.5 z-3 rounded-sm border border-dashed border-ring bg-ring/15 px-1 py-0.5"
                    style={{
                      top: (ghost.from / 60) * HOUR + 1,
                      height: Math.max(
                        SHORTEST,
                        ((ghost.to - ghost.from) / 60) * HOUR - 2,
                      ),
                    }}
                  >
                    <Text
                      numberOfLines={2}
                      className="text-[10.5px] font-medium"
                    >
                      {`${time.format(atMinutes(day, ghost.from))} – ${time.format(atMinutes(day, ghost.to))}`}
                    </Text>
                  </View>
                ) : null}
                {nowMinute !== null ? (
                  <View
                    pointerEvents="none"
                    className={cn(
                      "absolute inset-x-0 z-4",
                      day === today
                        ? "h-0.5 bg-destructive"
                        : "h-px bg-destructive/35",
                    )}
                    style={{ top: (nowMinute / 60) * HOUR }}
                  >
                    {day === today ? (
                      <View className="absolute -top-[3px] -start-1 size-2 rounded-full bg-destructive" />
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </Grid>
  );
}

/** The week's days' names, from its first day. */
const weekdays = (weekStart: number, format: Intl.DateTimeFormat) =>
  weekOf("2026-01-07", weekStart).map((day) => format.format(toDate(day)));

/**
 * A month as its weeks, each day with the events that fit as small pills, and "+N" for the
 * rest; a day pressed shows it, an event pressed opens it.
 */
export function MonthGrid({
  month,
  events,
  selectedDay,
  selected,
  onPressDay,
  onPressEvent,
  weekStart = 1,
  now,
}: MonthGridProps) {
  const inks = useInks();
  const today = dayOf(useNow(now)!);
  const [width, setWidth] = useState(0);
  const scale = Math.max(1, useWindowDimensions().fontScale);
  const DAY_HEAD = 26 * scale,
    LINE = 17 * scale,
    WEEK = 86 * scale;
  const cell = width / 7;
  const rows = Math.floor((WEEK - DAY_HEAD - 4) / LINE);
  const weeks = useMemo(() => weeksOf(month, weekStart), [month, weekStart]);
  const layouts = useMemo(
    () => weeks.map((week) => layoutWeek(week, events, rows)),
    [weeks, events, rows],
  );
  const pressDay = (day: Day) => {
    void Haptics.selectionAsync();
    onPressDay?.(day);
  };
  const pressEvent = (id: string) => {
    void Haptics.selectionAsync();
    onPressEvent?.(id);
  };
  return (
    <Grid
      minWidth={7 * 38 * scale}
      label={monthName.format(toDate(`${month}-01`))}
      setWidth={setWidth}
    >
      <View className="flex-row border-b border-border">
        {weekdays(weekStart, weekday).map((name) => (
          <Text
            key={name}
            className="flex-1 py-1.5 text-center text-[11px] text-muted-foreground"
          >
            {name}
          </Text>
        ))}
      </View>
      {weeks.map((week, row) => (
        <View
          key={week[0]}
          className={cn("flex-row", row > 0 && "border-t border-border")}
          style={{ height: WEEK }}
        >
          {week.map((day, at) => {
            const inMonth = monthOf(day) === month;
            const { items, more } = layouts[row]!.days[at]!;
            return (
              <View
                key={day}
                className={cn(
                  "flex-1",
                  at > 0 && "border-s border-border",
                  !inMonth && "bg-muted/45",
                  day === selectedDay && "bg-accent",
                )}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[
                    fullDay.format(toDate(day)),
                    more ? `${more} more` : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  accessibilityState={{
                    selected: day === selectedDay,
                    disabled: !onPressDay,
                  }}
                  disabled={!onPressDay}
                  onPress={() => pressDay(day)}
                  className="absolute inset-0"
                >
                  <View
                    className="items-center justify-center"
                    style={{ height: DAY_HEAD }}
                  >
                    <View
                      className={cn(
                        "min-h-[22px] min-w-[22px] items-center justify-center rounded-full px-1",
                        day === today && "bg-destructive",
                      )}
                    >
                      <Text
                        className={cn(
                          "text-[12.5px]",
                          inMonth ? "text-foreground" : "text-faint",
                          day === today &&
                            "font-semibold text-destructive-foreground",
                        )}
                      >
                        {dayNumber(day)}
                      </Text>
                    </View>
                  </View>
                </Pressable>
                {items.map(({ event, slot }) => {
                  const ink = inks(event, event.id === selected);
                  return (
                    <Pressable
                      key={event.id}
                      accessibilityRole="button"
                      accessibilityLabel={spoken(event)}
                      disabled={!onPressEvent}
                      accessibilityState={{
                        selected: event.id === selected,
                        disabled: !onPressEvent,
                      }}
                      onPress={() => pressEvent(event.id)}
                      className={cn(
                        "absolute inset-x-0.5 justify-center rounded-xs px-1",
                        event.status === "declined" && "opacity-50",
                      )}
                      style={{
                        top: DAY_HEAD + slot * LINE,
                        height: LINE - 2,
                        backgroundColor: ink.fill,
                        ...answered(event, ink, event.id === selected),
                      }}
                    >
                      <Invited event={event} ring={ink.fill} />
                      <Text
                        numberOfLines={1}
                        className={cn(
                          "text-[10px] font-medium",
                          event.status === "declined" && "line-through",
                        )}
                        style={{ color: ink.text }}
                      >
                        {event.title}
                      </Text>
                    </Pressable>
                  );
                })}
                {more > 0 ? (
                  <Text
                    pointerEvents="none"
                    accessible={false}
                    className="absolute inset-x-1 text-[10px] font-medium text-muted-foreground"
                    style={{ top: DAY_HEAD + (rows - 1) * LINE + 1 }}
                  >
                    {`+${more}`}
                  </Text>
                ) : null}
              </View>
            );
          })}
          {cell
            ? layouts[row]!.bars.map((bar) => {
                const ink = inks(bar.event, bar.event.id === selected);
                return (
                  <Pressable
                    key={bar.event.id}
                    accessibilityRole="button"
                    accessibilityLabel={spoken(bar.event)}
                    disabled={!onPressEvent}
                    accessibilityState={{
                      selected: bar.event.id === selected,
                      disabled: !onPressEvent,
                    }}
                    onPress={() => pressEvent(bar.event.id)}
                    className={cn(
                      "absolute justify-center rounded-xs px-1",
                      bar.before && "rounded-s-none",
                      bar.after && "rounded-e-none",
                    )}
                    style={{
                      top: DAY_HEAD + bar.lane * LINE,
                      height: LINE - 2,
                      start: bar.first * cell + 2,
                      width: (bar.last - bar.first + 1) * cell - 4,
                      backgroundColor: ink.fill,
                      ...answered(bar.event, ink, bar.event.id === selected),
                    }}
                  >
                    <Invited event={bar.event} ring={ink.fill} />
                    <Text
                      numberOfLines={1}
                      className="text-[10px] font-medium"
                      style={{ color: ink.text }}
                    >
                      {bar.event.title}
                    </Text>
                  </Pressable>
                );
              })
            : null}
        </View>
      ))}
    </Grid>
  );
}

/** A small month to pick a day: today marked, the picked day filled, days with events dotted. */
export function MiniMonth({
  value,
  onChange,
  month,
  onMonth,
  marked,
  range,
  weekStart = 1,
  now,
}: MiniMonthProps) {
  const today = dayOf(useNow(now)!);
  const ink = String(useCSSVariable("--color-muted-foreground"));
  const [own, setOwn] = useState(monthOf(value ?? today));
  const shown = month ?? own;
  // Picked elsewhere, it shows the picked day's month.
  useEffect(() => {
    if (value) setOwn(monthOf(value));
  }, [value]);
  const show = (next: string) => {
    void Haptics.selectionAsync();
    setOwn(next);
    onMonth?.(next);
  };
  const weeks = useMemo(() => {
    const all = weeksOf(shown, weekStart);
    // Always six rows: its height stays as months change.
    while (all.length < 6)
      all.push(weekOf(addDays(all.at(-1)![6]!, 1), weekStart));
    return all;
  }, [shown, weekStart]);
  const scale = Math.max(1, useWindowDimensions().fontScale);
  const marks = useMemo(() => new Set(marked), [marked]);
  return (
    <View className="gap-1">
      <View className="flex-row items-center pl-1">
        <Text className="flex-1 text-[15px] font-semibold tracking-tight">
          {monthName.format(toDate(`${shown}-01`))}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          onPress={() => show(addMonths(shown, -1))}
          hitSlop={6}
          className="size-8 items-center justify-center rounded-md active:bg-accent"
        >
          <ChevronLeftIcon
            style={mirror}
            color={ink}
            size={18}
            strokeWidth={1.75}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          onPress={() => show(addMonths(shown, 1))}
          hitSlop={6}
          className="size-8 items-center justify-center rounded-md active:bg-accent"
        >
          <ChevronRightIcon
            style={mirror}
            color={ink}
            size={18}
            strokeWidth={1.75}
          />
        </Pressable>
      </View>
      <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ flex: 1, minWidth: 7 * 32 * scale }} className="gap-1">
          <View className="flex-row">
            {weekdays(weekStart, narrowWeekday).map((name, at) => (
              <Text
                key={at}
                className="flex-1 text-center text-[11px] text-faint"
              >
                {name}
              </Text>
            ))}
          </View>
          {weeks.map((week) => (
            <View key={week[0]} className="flex-row">
              {week.map((day, at) => {
                const inMonth = monthOf(day) === shown;
                const picked = day === value;
                const inRange =
                  !!range && range.start <= day && day <= range.end;
                return (
                  <View
                    key={day}
                    className={cn(
                      "min-h-9 flex-1 items-center justify-center",
                      inRange && "bg-accent",
                      inRange &&
                        (day === range.start || at === 0) &&
                        "rounded-s-full",
                      inRange &&
                        (day === range.end || at === 6) &&
                        "rounded-e-full",
                    )}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={[
                        fullDay.format(toDate(day)),
                        marks.has(day) ? "Has events" : null,
                        inRange ? "In range" : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                      accessibilityState={{ selected: picked }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onChange(day);
                      }}
                      className={cn(
                        "min-h-8 min-w-8 items-center justify-center rounded-full pb-1",
                        picked ? "bg-primary" : "active:bg-accent",
                      )}
                    >
                      <Text
                        className={cn(
                          "text-[13px]",
                          inMonth ? "text-foreground" : "text-faint",
                          day === today && "font-semibold text-destructive",
                          picked && "font-semibold text-primary-foreground",
                        )}
                      >
                        {dayNumber(day)}
                      </Text>
                      {marks.has(day) ? (
                        <View
                          className={cn(
                            "absolute bottom-1 size-[3px] rounded-full",
                            picked ? "bg-primary-foreground" : "bg-faint",
                          )}
                        />
                      ) : null}
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
