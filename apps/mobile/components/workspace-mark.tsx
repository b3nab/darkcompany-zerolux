import { useRouter } from "expo-router";
import { Pressable, View } from "react-native";
import { authorColor } from "@zerolux/chat";
import { authorGround } from "@/components/author";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { keptKey, keptName, useKernel } from "../src/kernel";
import type { ElsewhereState as State } from "../src/kernel";

const sizes = {
  sm: "size-7 rounded-[7px]",
  md: "size-9 rounded-[9px]",
  lg: "size-16 rounded-2xl",
};
const letters = { sm: "text-[13px]", md: "text-base", lg: "text-[28px]" };

/** A workspace's mark: its initial, in a color of its own. The name is said beside it. */
export function WorkspaceMark({
  id,
  name,
  size = "md",
}: {
  id: string;
  name: string;
  size?: keyof typeof sizes;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={cn("items-center justify-center overflow-hidden", sizes[size])}
    >
      <View className={cn("absolute inset-0 opacity-16", authorGround(name))} />
      <Text className={cn("font-semibold", authorColor(name), letters[size])}>
        {(name.trim()[0] ?? "·").toUpperCase()}
      </Text>
    </View>
  );
}

/** The chats with unread messages in the workspaces that are not open. */
export function useUnreadElsewhere() {
  const { elsewhere, workspaces, current } = useKernel();
  const open = current && keptKey(current);
  return workspaces.reduce((sum, w) => {
    const state = keptKey(w) === open ? undefined : elsewhere[keptKey(w)];
    return sum + (state?.state === "ready" ? state.unread : 0);
  }, 0);
}

/** The open workspace's mark in a tab's header: it opens the workspaces, and counts the unread chats in the others. */
export function WorkspaceButton() {
  const { current } = useKernel();
  const router = useRouter();
  const unread = useUnreadElsewhere();
  if (!current) return null;
  return (
    <Pressable
      onPress={() => router.push("/workspaces")}
      accessibilityRole="button"
      accessibilityLabel={`Workspaces: ${keptName(current)}`}
      accessibilityHint={unread ? `${unread} unread elsewhere` : undefined}
      hitSlop={8}
      className="size-10 items-center justify-center rounded-full active:bg-accent"
    >
      <WorkspaceMark id={current.id} name={keptName(current)} size="sm" />
      {unread ? (
        <View className="absolute -top-0.5 -right-1 h-[18px] min-w-[18px] items-center justify-center rounded-full bg-attention px-1">
          <Text className="text-[11px] font-bold text-background">
            {unread > 99 ? "99+" : unread}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** What a workspace that is not open says under its name: its unread chats, or why it cannot be read. */
export function elsewhereLine(state?: State) {
  if (!state) return "";
  if (state.state === "signed-out") return "Signed out";
  if (state.state === "offline") return "Offline";
  return state.unread
    ? `${state.unread} unread ${state.unread === 1 ? "chat" : "chats"}`
    : "";
}

/** A count of unread chats, in the app's attention color. */
export function Unread({ count }: { count: number }) {
  return (
    <View className="h-[22px] min-w-[22px] items-center justify-center rounded-full bg-attention px-1.5">
      <Text className="text-[12px] font-bold text-background">
        {count > 99 ? "99+" : count}
      </Text>
    </View>
  );
}
