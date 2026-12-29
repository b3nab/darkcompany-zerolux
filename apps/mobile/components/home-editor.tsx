import { LegendList } from "@legendapp/list/react-native";
import * as Haptics from "expo-haptics";
import { GripVerticalIcon, MinusIcon, PlusIcon } from "lucide-react-native";
import { useMemo, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { sessionName } from "@zerolux/chat";
import { Menu } from "@/components/action-menu";
import type { MenuEntry } from "@zerolux/ui";
import { PageSheet } from "@/components/page-sheet";
import { Segmented } from "@/components/segmented";
import { kindOf } from "@/components/widgets";
import type { HomeData, WidgetKind } from "@/components/widgets";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { homeSizes, myHome, sizeHere } from "@/src/home-items";
import type { ChatSession, Conversation, HomeItem } from "@zerolux/chat";

/** Tap alternatives to the grip, in the editor and on the widget itself. */
export function moveActions(item: HomeItem, at: number): MenuEntry[] {
  return [
    {
      title: "Move up",
      icon: "chevron-up",
      disabled: at === 0,
      onPress: () => myHome.move(item.id, at - 1),
    },
    {
      title: "Move down",
      icon: "chevron-down",
      disabled: at === myHome.current().length - 1,
      onPress: () => myHome.move(item.id, at + 1),
    },
  ];
}

type EditorRow =
  | { item: HomeItem; at: number; kind: WidgetKind }
  | { kind: WidgetKind; first: boolean };

/**
 * What stands on the home: held by its grip a widget goes where one wants, its size beside it;
 * below, everything that can be added, an extension's under its name.
 */
export function HomeEditor({
  open,
  close,
  home,
  items,
  kinds,
  on,
}: {
  open: boolean;
  close: () => void;
  home: HomeData;
  items: HomeItem[];
  /** The widgets there are. */
  kinds: WidgetKind[];
  /** The extensions that are on. */
  on: Set<string>;
}) {
  const { bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const large = fontScale > 1.3;
  const rowHeight = large ? Math.ceil(90 + fontScale * 50) : 62;
  const [choosing, setChoosing] = useState<WidgetKind>();
  const [carried, setCarried] = useState<string>();
  const [ink, muted] = useCSSVariable([
    "--color-foreground",
    "--color-muted-foreground",
  ]).map(String);
  const add = (kind: WidgetKind, of?: string) => {
    void Haptics.selectionAsync();
    myHome.put(kind.id, kind.sizes[0]!, of);
    setChoosing(undefined);
  };
  const finish = () => {
    setCarried(undefined);
    setChoosing(undefined);
    close();
  };
  const heading = (
    <Text
      accessibilityRole="header"
      className={cn(
        "text-center text-[17px] font-semibold",
        !large && "flex-1",
      )}
    >
      {choosing ? choosing.title : "Your home"}
    </Text>
  );
  const rows: EditorRow[] = [];
  if (open && !choosing) {
    const present = new Set(items.map((item) => item.kind));
    items.forEach((item, at) => {
      const kind = kindOf(kinds, item);
      if (kind) rows.push({ item, at, kind });
    });
    const kept = rows.length;
    for (const kind of kinds) {
      if (kind.from && !on.has(kind.from)) continue;
      if (!kind.of && kind.id !== "note" && present.has(kind.id)) continue;
      rows.push({ kind, first: rows.length === kept });
    }
  }
  return (
    <PageSheet
      open={open}
      onClose={finish}
      onBack={choosing ? () => setChoosing(undefined) : undefined}
    >
      <View className="min-h-14 flex-row items-center justify-between gap-2 px-4 py-2">
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          onPress={() =>
            choosing ? setChoosing(undefined) : myHome.startOver()
          }
          className={cn(large ? "shrink" : "w-24", "active:opacity-60")}
        >
          <Text className="text-[16px] text-muted-foreground">
            {choosing ? "Back" : "Start over"}
          </Text>
        </Pressable>
        {!large && heading}
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          onPress={finish}
          className={cn(
            large ? "shrink" : "w-24",
            "items-end active:opacity-60",
          )}
        >
          <Text className="text-[16px] font-semibold">Done</Text>
        </Pressable>
      </View>
      {choosing ? (
        <LegendList<ChatSession | Conversation>
          key="follow"
          style={{ flex: 1 }}
          ListHeaderComponent={large ? heading : null}
          contentContainerStyle={{ paddingBottom: bottom + 16 }}
          data={
            !open
              ? []
              : choosing.of === "session"
                ? home.chat.sessions
                    .filter((s) => !s.archived_at)
                    .sort((a, b) => (b.output_at ?? 0) - (a.output_at ?? 0))
                : home.chat.conversations.filter(
                    (c) => c.kind !== "thread" && c.kind !== "meeting",
                  )
          }
          estimatedItemSize={50}
          keyExtractor={(one) => one.id}
          renderItem={({ item: one }) => (
            <Pressable
              accessibilityRole="button"
              onPress={() => add(choosing, one.id)}
              className="min-h-12.5 justify-center px-5 active:bg-accent"
            >
              <Text className="text-[16px]">
                {one.title ||
                  ("harness" in one ? sessionName(one, home.actors) : one.id)}
              </Text>
            </Pressable>
          )}
        />
      ) : (
        <LegendList
          key="widgets"
          style={{ flex: 1 }}
          ListHeaderComponent={large ? heading : null}
          scrollEnabled={!carried}
          alwaysRender={carried ? { keys: [carried] } : undefined}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 4,
            paddingBottom: bottom + 24,
          }}
          data={rows}
          estimatedItemSize={rowHeight}
          keyExtractor={(row) =>
            "item" in row ? row.item.id : `add:${row.kind.id}`
          }
          renderItem={({ item: row }) => {
            const { kind } = row;
            if ("item" in row)
              return (
                <Kept
                  item={row.item}
                  rowHeight={rowHeight}
                  large={large}
                  at={row.at}
                  home={home}
                  kind={kind}
                  off={!!kind.from && !on.has(kind.from)}
                  hold={(held) => setCarried(held ? row.item.id : undefined)}
                />
              );
            return (
              <View className="pt-1">
                {row.first ? (
                  <Text className="px-1 pt-6 pb-2.5 text-[13.5px] text-faint">
                    Add
                  </Text>
                ) : null}
                <Pressable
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
              </View>
            );
          }}
        />
      )}
    </PageSheet>
  );
}

/** A widget one has: taken away, resized, and carried by its grip. */
function Kept({
  item,
  rowHeight,
  large,
  at,
  home,
  kind,
  off,
  hold,
}: {
  item: HomeItem;
  rowHeight: number;
  large: boolean;
  at: number;
  home: HomeData;
  kind: WidgetKind;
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
            Math.min(last, from.current + Math.round(dy / rowHeight)),
          );
          if (to !== place.current) {
            void Haptics.selectionAsync();
            myHome.move(item.id, to);
            place.current = to;
          }
          y.setValue(dy - (to - from.current) * rowHeight);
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
    [rowHeight],
  );
  const title = kind.name?.(item, home) || kind.title;
  return (
    <Animated.View
      style={{
        height: rowHeight,
        transform: [{ translateY: y }],
        zIndex: held ? 2 : 0,
      }}
      className={cn(
        "flex-row items-center gap-1",
        large && "flex-wrap content-center",
        held && "rounded-xl bg-accent",
      )}
    >
      <View
        className={cn(
          "flex-row items-center",
          large ? "w-full" : "min-w-0 flex-1",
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
          className="ms-1 me-2 size-6 items-center justify-center rounded-full bg-destructive active:opacity-60"
        >
          <MinusIcon color={bad} size={15} strokeWidth={2.6} />
        </Pressable>
        <Text
          numberOfLines={large ? 2 : 1}
          className={cn("min-w-0 flex-1 text-[16px]", off && "text-faint")}
        >
          {title}
        </Text>
      </View>
      {kind.sizes.length > 1 ? (
        <View style={large ? { flex: 1 } : { width: kind.sizes.length * 36 }}>
          <Segmented
            options={kind.sizes.map((size) => [size, homeSizes[size][0]!])}
            value={sizeHere(item.size, kind.sizes)}
            choose={(size) => myHome.change(item.id, { size })}
          />
        </View>
      ) : null}
      <Menu
        label={`Move ${title}`}
        icon="arrow-up-down"
        items={moveActions(item, at)}
      />
      <View
        {...carry.panHandlers}
        accessibilityValue={{
          min: 1,
          now: at + 1,
          max: myHome.current().length,
        }}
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
        className="h-12 w-8 items-center justify-center"
      >
        <GripVerticalIcon color={faint} size={20} strokeWidth={1.8} />
      </View>
    </Animated.View>
  );
}
