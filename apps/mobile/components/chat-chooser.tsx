import { LegendList } from "@legendapp/list/react-native";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { chatWith, listChats } from "@zerolux/chat";
import { PageSheet } from "@/components/page-sheet";
import { ChatMark } from "@/components/chat-mark";
import { SearchField } from "@/components/search-field";
import { Text } from "@/components/ui/text";
import { useSession } from "../src/kernel";
import { useMe } from "../src/me";

/**
 * A chat to choose, asked by a view: a sheet of the person's chats with a search, the chat
 * chosen or none when it is closed. The sheet goes in the tree.
 */
export function useChatChooser() {
  const { chat, actors } = useSession();
  const { me } = useMe();
  const [asked, setAsked] = useState<{
    title: string;
    answer: (id: string | null) => void;
  }>();
  const [query, setQuery] = useState("");
  const choose = useCallback(
    (title: string) =>
      new Promise<string | null>((answer) => {
        setQuery("");
        setAsked({ title, answer });
      }),
    [],
  );
  const close = (id: string | null) => {
    asked?.answer(id);
    setAsked(undefined);
  };
  const words = query.trim().toLowerCase();
  const sheet = asked ? (
    <PageSheet
      open={true}
      onClose={() => close(null)}
      onBack={query ? () => setQuery("") : undefined}
    >
      <View className="flex-row items-center gap-3 border-b border-border px-5 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          onPress={() => close(null)}
          hitSlop={12}
        >
          <Text className="text-base font-medium">Cancel</Text>
        </Pressable>
        <Text
          numberOfLines={1}
          accessibilityRole="header"
          className="flex-1 text-center text-[17px] font-semibold"
        >
          {asked.title}
        </Text>
        <View className="w-14" />
      </View>
      <SearchField
        value={query}
        onChange={setQuery}
        label="Search chats"
        className="mx-4 mt-3 mb-1"
      />
      <LegendList
        style={{ flex: 1 }}
        estimatedItemSize={48}
        data={listChats(chat.conversations, "all").filter(
          (c) => !words || c.title.toLowerCase().includes(words),
        )}
        keyExtractor={(c) => c.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 8 }}
        ListEmptyComponent={
          <Text className="p-5 text-[15px] text-faint">No chats</Text>
        }
        renderItem={({ item: c }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={c.title}
            onPress={() => close(c.id)}
            className="flex-row items-center gap-3 px-5 py-2 active:bg-accent"
          >
            <ChatMark
              conversation={c}
              other={chatWith(c, actors, me?.id)}
              small
            />
            <Text numberOfLines={1} className="flex-1 text-base">
              {c.title}
            </Text>
          </Pressable>
        )}
      />
    </PageSheet>
  ) : null;
  return [choose, sheet] as const;
}
