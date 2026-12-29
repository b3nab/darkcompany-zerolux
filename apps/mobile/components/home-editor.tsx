import * as Haptics from "expo-haptics";
import { GripVerticalIcon, MinusIcon, PlusIcon } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { sessionName } from "@zerolux/chat";
import { PageSheet } from "@/components/page-sheet";
import { Segmented } from "@/components/segmented";
import { kindOf } from "@/components/widgets";
import type { HomeData, WidgetKind } from "@/components/widgets";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { homeSizes, myHome, sizeHere } from "@/src/home-items";
import type { HomeItem } from "@zerolux/chat";

const ROW = 62;

/**
 * What stands on the home: held by its grip a widget goes where one wants, its size beside it;
 * below, everything that can be added, an extension's under its name.
 */
export function HomeEditor({
  open,
  close,
  home,
  kinds,
  on,
}: {
  open: boolean;
  close: () => void;
  home: HomeData;
  /** The widgets there are. */
  kinds: WidgetKind[];
  /** The extensions that are on. */
  on: Set<string>;
}) {
  const items = myHome.use();

  const { bottom } = useSafeAreaInsets();
  const [choosing, setChoosing] = useState<WidgetKind>();
  const [still, setStill] = useState(true);
  const [ink, muted] = useCSSVariable([
    "--color-foreground",
    "--color-muted-foreground",
  ]).map(String);
  const offered = kinds.filter(
    (kind) =>
      (!kind.from || on.has(kind.from)) &&
      (kind.of || kind.id === "note" || !items.some((i) => i.kind === kind.id)),
  );
  const add = (kind: WidgetKind, of?: string) => {
    void Haptics.selectionAsync();
    myHome.put(kind.id, kind.sizes[0]!, of);
    setChoosing(undefined);
  };
  const followed =
    choosing?.of === "session"
      ? home.chat.sessions
          .filter((s) => !s.archived_at)
          .sort((a, b) => (b.output_at ?? 0) - (a.output_at ?? 0))
          .map((s) => ({
            id: s.id,
            title: s.title || sessionName(s, home.actors),
          }))
      : home.chat.conversations
          .filter((c) => c.kind !== "thread" && c.kind !== "meeting")
          .map((c) => ({ id: c.id, title: c.title }));
  return (
    <PageSheet
      open={open}
      onClose={() => (choosing ? setChoosing(undefined) : close())}
    >
      <View className="h-14 flex-row items-center px-4">
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          onPress={() =>
            choosing ? setChoosing(undefined) : myHome.startOver()
          }
          className="w-24 active:opacity-60"
        >
          <Text className="text-[16px] text-muted-foreground">
            {choosing ? "Back" : "Start over"}
          </Text>
        </Pressable>
        <Text className="flex-1 text-center text-[17px] font-semibold">
          {choosing ? choosing.title : "Your home"}
        </Text>
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          onPress={close}
          className="w-24 items-end active:opacity-60"
        >
          <Text className="text-[16px] font-semibold">Done</Text>
        </Pressable>
      </View>
      {choosing ? (
        <ScrollView contentContainerStyle={{ paddingBottom: bottom + 16 }}>
          {followed.map((one) => (
            <Pressable
              key={one.id}
              accessibilityRole="button"
              onPress={() => add(choosing, one.id)}
              className="min-h-12.5 justify-center px-5 active:bg-accent"
            >
              <Text numberOfLines={1} className="text-[16px]">
                {one.title}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : (
        <ScrollView
          scrollEnabled={still}
          contentContainerClassName="gap-7 px-4 pt-1"
          contentContainerStyle={{ paddingBottom: bottom + 24 }}
        >
          <View>
            {items.map((item, i) => (
              <Kept
                key={item.id}
                item={item}
                at={i}
                home={home}
                kind={kindOf(kinds, item)}
                off={
                  !!kindOf(kinds, item)?.from &&
                  !on.has(kindOf(kinds, item)!.from!)
                }
                hold={(held) => setStill(!held)}
              />
            ))}
          </View>
          <View className="gap-1">
            <Text className="px-1 pb-1.5 text-[13.5px] text-faint">Add</Text>
            {offered.map((kind) => (
              <Pressable
                key={kind.id}
                accessibilityRole="button"
                accessibilityLabel={`Add ${kind.title}`}
                onPress={() => (kind.of ? setChoosing(kind) : add(kind))}
                className="flex-row items-center gap-3.5 rounded-xl px-1 py-2 active:bg-accent"
              >
                <View className="size-10 items-center justify-center rounded-xl bg-foreground/6">
                  <kind.icon color={ink} size={19} strokeWidth={1.7} />
                </View>
                <View className="min-w-0 flex-1 gap-px">
                  <Text className="text-[16px]">{kind.title}</Text>
                  <Text
                    numberOfLines={2}
                    className="text-[13.5px] leading-[18px] text-faint"
                  >
                    {kind.about}
                  </Text>
                </View>
                <PlusIcon color={muted} size={20} strokeWidth={1.8} />
              </Pressable>
            ))}
          </View>
        </ScrollView>
      )}
    </PageSheet>
  );
}

/** A widget one has: taken away, resized, and carried by its grip. */
function Kept({
  item,
  at,
  home,
  kind,
  off,
  hold,
}: {
  item: HomeItem;
  at: number;
  home: HomeData;
  kind?: WidgetKind;
  /** Its extension is off: it waits for it. */
  off: boolean;
  hold: (held: boolean) => void;
}) {
  const [bad, faint] = useCSSVariable([
    "--color-destructive-foreground",
    "--color-faint",
  ]).map(String);
  const y = useRef(new Animated.Value(0)).current;
  const [held, setHeld] = useState(false);
  const place = useRef(at);
  const from = useRef(at);
  place.current = at;
  const carry = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          from.current = place.current;
          setHeld(true);
          hold(true);
          void Haptics.selectionAsync();
        },
        onPanResponderMove: (_, { dy }) => {
          const last = myHome.current().length - 1;
          const to = Math.max(
            0,
            Math.min(last, from.current + Math.round(dy / ROW)),
          );
          if (to !== place.current) {
            void Haptics.selectionAsync();
            myHome.move(item.id, to);
            place.current = to;
          }
          y.setValue(dy - (to - from.current) * ROW);
        },
        onPanResponderRelease: () => {
          Animated.spring(y, { toValue: 0, useNativeDriver: true }).start();
          setHeld(false);
          hold(false);
        },
        onPanResponderTerminate: () => {
          y.setValue(0);
          setHeld(false);
          hold(false);
        },
      }),
    // The gesture reads where it is as it goes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  if (!kind) return null;
  const title = kind.name?.(item, home) ?? kind.title;
  return (
    <Animated.View
      style={{
        height: ROW,
        transform: [{ translateY: y }],
        zIndex: held ? 2 : 0,
      }}
      className={cn(
        "flex-row items-center gap-3",
        held && "rounded-xl bg-accent",
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Take ${title} away`}
        hitSlop={10}
        onPress={() => {
          void Haptics.selectionAsync();
          myHome.take(item.id);
        }}
        className="ml-1 size-6 items-center justify-center rounded-full bg-destructive active:opacity-60"
      >
        <MinusIcon color={bad} size={15} strokeWidth={2.6} />
      </Pressable>
      <Text
        numberOfLines={1}
        className={cn("min-w-0 flex-1 text-[16px]", off && "text-faint")}
      >
        {title}
      </Text>
      {kind.sizes.length > 1 ? (
        <View style={{ width: kind.sizes.length * 40 }}>
          <Segmented
            options={kind.sizes.map((size) => [size, homeSizes[size][0]!])}
            value={sizeHere(item.size, kind.sizes)}
            choose={(size) => myHome.change(item.id, { size })}
          />
        </View>
      ) : null}
      <View
        {...carry.panHandlers}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`Move ${title}`}
        accessibilityActions={[
          { name: "increment", label: "Move up" },
          { name: "decrement", label: "Move down" },
        ]}
        onAccessibilityAction={(event) =>
          myHome.move(
            item.id,
            place.current +
              (event.nativeEvent.actionName === "increment" ? -1 : 1),
          )
        }
        className="h-full w-10 items-center justify-center"
      >
        <GripVerticalIcon color={faint} size={20} strokeWidth={1.8} />
      </View>
    </Animated.View>
  );
}
