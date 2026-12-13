import { useRouter } from "expo-router";
import { SquarePenIcon } from "lucide-react-native";
import { useState } from "react";
import { Alert, FlatList, Pressable, View } from "react-native";
import {
  agentMembers,
  chatFilters,
  chatPreview,
  errorMessage,
  harnessLabels,
  listChats,
  listTime,
  liveMeeting,
  unreadIn,
  useMeetings,
  useModelLabels,
} from "@zerolux/chat";
import type { ChatFilter } from "@zerolux/chat";
import { useCSSVariable } from "uniwind";
import { MenuLink } from "@/components/action-menu";
import { ChatMark } from "@/components/chat-mark";
import { Screen } from "@/components/screen";
import { WorkspaceButton } from "@/components/workspace-mark";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../../src/kernel";
import { useMe } from "../../src/me";

/** Chats ordered by their latest activity. */
export default function Chats() {
  const { chat, actors, name, url } = useSession();
  const { me } = useMe();
  const modelLabel = useModelLabels(url);
  const router = useRouter();
  const [filter, setFilter] = useState<ChatFilter>("all");
  const ink = String(useCSSVariable("--color-foreground"));
  // A meeting's conversation is a chat: while the meeting is live, its row leads into the room.
  const live = useMeetings(
    chat.conversations.some((c) => c.kind === "meeting"),
    url,
  ).meetings;
  const chats = listChats(
    chat.conversations,
    filter,
    live.map((m) => m.chat_id),
  );
  return (
    <Screen
      leading={<WorkspaceButton />}
      title="Chats"
      action={
        <Pressable
          onPress={() => router.push("/chat/new")}
          accessibilityRole="button"
          accessibilityLabel="New chat"
          hitSlop={8}
          className="size-10 items-center justify-center rounded-sm active:bg-accent"
        >
          <SquarePenIcon color={ink} size={22} strokeWidth={1.5} />
        </Pressable>
      }
    >
      <View className="mx-5 mb-2 flex-row self-start rounded-sm border border-border bg-sidebar p-0.5">
        {(Object.keys(chatFilters) as ChatFilter[]).map((f) => (
          <Pressable
            key={f}
            onPress={() => setFilter(f)}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === f }}
            className={cn(
              "rounded-[3px] px-3 py-1.5",
              filter === f && "bg-secondary",
            )}
          >
            <Text
              className={cn(
                "text-[13px] font-medium",
                filter === f ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {chatFilters[f]}
            </Text>
          </Pressable>
        ))}
      </View>
      {chat.error ? (
        <Text className="px-5 pb-2 text-sm text-destructive">{chat.error}</Text>
      ) : null}
      <FlatList
        data={chats}
        keyExtractor={(c) => c.id}
        contentContainerClassName="pb-4"
        contentInsetAdjustmentBehavior="automatic"
        ListEmptyComponent={
          <Text className="p-5 text-base leading-6 text-faint">
            {filter === "groups" ? "No group chats yet." : "No chats yet."}
          </Text>
        }
        renderItem={({ item: c }) => {
          const agent =
            c.kind === "dm" ? agentMembers(c, actors)[0] : undefined;
          const unread = unreadIn(c);
          const last = c.last_message;
          const preview = chatPreview(
            c,
            chat.conversations,
            chat.sessions,
            name,
            me?.id,
          );
          const meeting = liveMeeting(live, c.id);
          return (
            <MenuLink
              href={meeting ? `/meetings?room=${meeting.id}` : `/chat/${c.id}`}
              menu={[
                {
                  title: "Open",
                  icon: "message-square",
                  onPress: () => router.push(`/chat/${c.id}`),
                },
                ...(meeting
                  ? [
                      {
                        title: "Join",
                        icon: "phone",
                        onPress: () =>
                          router.push({
                            pathname: "/meetings",
                            params: { room: meeting.id },
                          }),
                      },
                    ]
                  : c.kind === "meeting"
                    ? []
                    : [
                        {
                          title: "Meet",
                          icon: "phone",
                          onPress: () =>
                            router.push({
                              pathname: "/meetings",
                              params: { chat: c.id },
                            }),
                        },
                      ]),
                { divider: true },
                {
                  title: c.paused ? "Resume" : "Pause",
                  icon: c.paused ? "play" : "pause",
                  onPress: () =>
                    void chat
                      .pause(c, !c.paused)
                      .catch((e) =>
                        Alert.alert("Not changed", errorMessage(e)),
                      ),
                },
              ]}
              className="flex-row items-center gap-3 px-5 py-2.5 active:bg-accent"
            >
              <ChatMark conversation={c} agent={agent} live={!!meeting} />
              <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row items-baseline gap-2">
                  <Text
                    className="shrink text-base font-medium"
                    numberOfLines={1}
                  >
                    {c.title}
                  </Text>
                  {meeting ? (
                    <View className="ml-auto rounded-xs bg-destructive px-1.5 py-0.5">
                      <Text className="font-mono text-[10px] font-medium tracking-wider text-background uppercase">
                        Live
                      </Text>
                    </View>
                  ) : last ? (
                    <Text className="ml-auto font-mono text-[11px] text-faint">
                      {listTime(last.created_at)}
                    </Text>
                  ) : null}
                </View>
                {/* An agent's chat says what it runs on: its model, then the harness. */}
                {agent?.harness ? (
                  <Text numberOfLines={1} className="text-xs text-faint">
                    {[
                      agent.model && modelLabel(agent.harness, agent.model),
                      harnessLabels[agent.harness],
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                ) : null}
                <View className="flex-row items-center gap-2">
                  <Text
                    className={cn(
                      "flex-1 text-sm",
                      preview.working
                        ? "text-agent-foreground"
                        : "text-muted-foreground",
                    )}
                    numberOfLines={1}
                  >
                    {meeting
                      ? `${meeting.participants.length} in the room`
                      : preview.text}
                  </Text>
                  {unread > 0 ? (
                    <View
                      accessibilityLabel={`${unread} new messages`}
                      className="h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1.5"
                    >
                      <Text className="font-mono text-[11px] font-medium text-background">
                        {unread > 99 ? "99+" : unread}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </MenuLink>
          );
        }}
      />
    </Screen>
  );
}
