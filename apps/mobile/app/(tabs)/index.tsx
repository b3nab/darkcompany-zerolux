import { Link, useRouter } from "expo-router";
import { Coming } from "@/components/coming";
import {
  BotIcon,
  SlidersHorizontalIcon,
  UserPlusIcon,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { startsAnywhere, useExtensions } from "@zerolux/chat";
import type { MenuEntry } from "@zerolux/ui";
import { FieldScroll } from "@/components/field-scroll";
import { HomeEditor } from "@/components/home-editor";
import { RowMenu } from "@/components/action-menu";
import { BarButton, Screen } from "@/components/screen";
import { VoiceButton } from "@/components/voice-button";
import { WorkBox } from "@/components/work-box";
import { WorkspaceButton } from "@/components/workspace-mark";
import { kindOf } from "@/components/widgets";
import type { HomeData } from "@/components/widgets";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import {
  changeOnHome,
  homeItems,
  homeSizes,
  moveOnHome,
  takeFromHome,
} from "@/src/home-items";
import type { HomeItem } from "@/src/home-items";
import { ownAgents } from "@/src/home";
import { keptName, useKernel, useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

/** The items a line at a time: a small one beside the next small one, the others on their own. */
function lines(items: HomeItem[]) {
  const rows: HomeItem[][] = [];
  for (const item of items) {
    const last = rows.at(-1);
    if (item.size === "s" && last?.length === 1 && last[0]!.size === "s")
      last.push(item);
    else rows.push([item]);
  }
  return rows;
}

/**
 * The home: the widgets its person keeps on this phone, in their order, and below them the box
 * work begins from.
 */
export default function Home() {
  const { chat, actors, workspace, url, hosts } = useSession();
  const { current } = useKernel();
  const { me, owner } = useMe();
  const router = useRouter();
  const { extensions } = useExtensions(url);
  const items = homeItems.use();
  const [editing, setEditing] = useState(false);
  const [words, setWords] = useState<string>();
  const on = new Set(
    (extensions ?? []).filter((one) => one.enabled).map((one) => one.id),
  );
  // One whose extension is off waits where it is for it to come back.
  const shown = items.filter((item) => {
    const kind = kindOf(item);
    return kind && (!kind.from || on.has(kind.from));
  });
  const name = current ? keptName(current) : (workspace?.workspace.name ?? "");
  const bar = (
    <View className="flex-row">
      <VoiceButton />
      <BarButton
        icon={SlidersHorizontalIcon}
        label="Customize"
        onPress={() => setEditing(true)}
      />
    </View>
  );
  if (!workspace || !me)
    return (
      <Screen leading={<WorkspaceButton />} title={name}>
        {null}
      </Screen>
    );
  const home: HomeData = { chat, actors, me, say: setWords };
  const starts = startsAnywhere(hosts.hosts, me.id, owner);
  const blank =
    chat.known &&
    !chat.sessions.length &&
    !chat.conversations.length &&
    !chat.error;
  const box = starts || ownAgents(actors, me.id).length > 0;
  return (
    <Screen
      leading={<WorkspaceButton />}
      title={name}
      onTitle={() => router.push("/workspaces")}
      action={blank ? undefined : bar}
    >
      {blank ? (
        <Blank owner={owner} starts={starts} />
      ) : (
        <FieldScroll
          className="flex-1"
          contentContainerClassName="gap-3 px-3.5 pt-1.5 pb-6"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
        >
          {lines(shown).map((row) => (
            <View
              key={row.map((one) => one.id).join()}
              className="flex-row gap-3"
            >
              {row.map((item) => (
                <Widget
                  key={item.id}
                  item={item}
                  home={home}
                  edit={() => setEditing(true)}
                />
              ))}
              {row[0]!.size === "s" && row.length === 1 ? (
                <View className="flex-1" />
              ) : null}
            </View>
          ))}
          {shown.length ? null : (
            <Pressable
              accessibilityRole="button"
              onPress={() => setEditing(true)}
              className="items-center rounded-2xl border border-dashed border-input py-12 active:bg-accent"
            >
              <Text className="text-[15px] text-muted-foreground">
                Choose what to keep in sight
              </Text>
            </Pressable>
          )}
        </FieldScroll>
      )}
      {box ? (
        // Its own insets: on a tab the tab bar is below it, which the keyboard covers.
        <SafeAreaProvider style={{ flex: 0 }}>
          <WorkBox words={words} took={() => setWords(undefined)} />
        </SafeAreaProvider>
      ) : null}
      <HomeEditor
        open={editing}
        close={() => setEditing(false)}
        home={home}
        on={on}
      />
    </Screen>
  );
}

function Widget({
  item,
  home,
  edit,
}: {
  item: HomeItem;
  home: HomeData;
  edit: () => void;
}) {
  const kind = kindOf(item)!;
  const at = homeItems.current().findIndex((one) => one.id === item.id);
  const title = kind.name?.(item, home) ?? kind.title;
  const menu: MenuEntry[] = [
    ...(kind.sizes.length > 1
      ? kind.sizes.map((size) => ({
          title: homeSizes[size],
          checked: item.size === size,
          onPress: () => changeOnHome({ ...item, size }),
        }))
      : []),
    { divider: true },
    {
      title: "Move up",
      icon: "chevron-up",
      disabled: at === 0,
      onPress: () => moveOnHome(at, at - 1),
    },
    {
      title: "Move down",
      icon: "chevron-down",
      disabled: at === homeItems.current().length - 1,
      onPress: () => moveOnHome(at, at + 1),
    },
    { divider: true },
    { title: "Customize the home", icon: "layout-grid", onPress: edit },
    {
      title: "Take away",
      icon: "x",
      onPress: () => takeFromHome(item.id),
    },
  ];
  const head = (
    <Text
      accessibilityRole="header"
      numberOfLines={1}
      className="flex-1 text-[14px] text-muted-foreground"
    >
      {title}
    </Text>
  );
  return (
    <View
      testID={`widget-${item.id}`}
      className={cn(
        "min-w-0 flex-1 rounded-[22px] border border-border bg-card",
        item.size === "s" && "min-h-44",
      )}
    >
      {/* Its name holds its menu: what is in it keeps its own presses. */}
      <RowMenu items={menu}>
        <Pressable
          accessibilityRole={kind.to ? "link" : "button"}
          accessibilityLabel={title}
          accessibilityHint="Hold to change it"
          onPress={kind.to ? undefined : edit}
          className="h-11 flex-row items-center px-4 active:opacity-60"
        >
          {kind.to ? (
            <Link href={kind.to} asChild>
              <Pressable className="h-full flex-1 flex-row items-center">
                {head}
              </Pressable>
            </Link>
          ) : (
            head
          )}
        </Pressable>
      </RowMenu>
      {home.chat.known ? (
        kind.body(item, home)
      ) : (
        <Coming rows={item.size === "l" ? 5 : 2} />
      )}
    </View>
  );
}

/** A workspace with nothing in it yet: the box, and who else could be here. */
function Blank({ owner, starts }: { owner: boolean; starts: boolean }) {
  const router = useRouter();
  const ink = String(useCSSVariable("--color-foreground"));
  const way = (Icon: typeof BotIcon, label: string, go: () => void) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      onPress={go}
      className="h-11 flex-row items-center gap-2 rounded-full border border-input px-4 active:bg-accent"
    >
      <Icon color={ink} size={18} strokeWidth={1.7} />
      <Text className="text-[15px]">{label}</Text>
    </Pressable>
  );
  return (
    <View className="flex-1 items-center justify-center gap-6 px-8">
      <Text className="text-center text-[26px] font-semibold">
        Start with one thing
      </Text>
      <View className="flex-row flex-wrap justify-center gap-2.5">
        {starts
          ? way(BotIcon, "New agent", () =>
              router.push("/session/new?agent=new"),
            )
          : null}
        {owner
          ? way(UserPlusIcon, "Invite someone", () => router.push("/invites"))
          : null}
      </View>
    </View>
  );
}
