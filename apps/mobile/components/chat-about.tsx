import { LegendList } from "@legendapp/list/react-native";
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import {
  useUiPieces,
  harnessLabels,
  sessionState,
  sessionStateLabels,
} from "@zerolux/chat";
import type { Actor, ChatSession, Conversation } from "@zerolux/chat";
import { FieldScroll } from "@/components/field-scroll";
import { ExtensionView } from "@/components/extension-view";
import { ActorMark } from "@/components/member";
import { Eyebrow } from "@/components/meter";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../src/kernel";

/** About a chat: who is in it, what each is doing, and what extensions show for it. */
export function ChatAbout({
  conversation,
  actors,
  sessions,
}: {
  conversation: Conversation;
  actors: Actor[];
  sessions: ChatSession[];
}) {
  const router = useRouter();
  const { url, chat } = useSession();
  const pieces = useUiPieces("chat", url);
  return (
    <LegendList
      style={{ flex: 1 }}
      data={conversation.members}
      extraData={{ actors, sessions, approvals: chat.approvals }}
      keyExtractor={(member) => member.actor_id}
      estimatedItemSize={60}
      renderScrollComponent={(props) => <FieldScroll {...props} />}
      contentContainerStyle={{ padding: 20 }}
      ListHeaderComponent={
        <Eyebrow className="mb-2">
          Members · {conversation.members.length}
        </Eyebrow>
      }
      renderItem={({ item: member }) => {
        const actor = actors.find((a) => a.id === member.actor_id);
        const session = sessions.find((s) => s.id === member.session_id);
        const state = session && sessionState(session, chat.approvals);
        const agent = actor?.kind !== "human";
        return (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(`/member/${member.actor_id}`)}
            className="-mx-2 mb-1 flex-row items-center gap-3 rounded-lg px-2 py-2 active:bg-accent"
          >
            <ActorMark
              kind={agent ? "agent" : "human"}
              name={actor?.name ?? "?"}
              tone={session ? (state ?? "off") : undefined}
            />
            <View className="flex-1">
              <Text
                numberOfLines={1}
                className={cn(
                  "text-[15.5px] font-semibold",
                  agent && "font-medium",
                )}
              >
                {actor?.name ?? "Unknown"}
              </Text>
              <Text className="text-faint text-[13px]">
                {!agent
                  ? "Person"
                  : actor?.harness
                    ? harnessLabels[actor.harness]
                    : "Agent"}
              </Text>
            </View>
            {state && (
              <Text
                className={cn(
                  "max-w-[40%] shrink text-[13.5px]",
                  state === "asks"
                    ? "text-attention"
                    : state === "failed"
                      ? "text-destructive"
                      : "text-faint",
                )}
              >
                {sessionStateLabels[state]}
              </Text>
            )}
          </Pressable>
        );
      }}
      ListFooterComponent={
        <>
          {pieces.map((piece) => (
            <View
              key={`${piece.extension}/${piece.name}`}
              className="gap-2 pt-7"
            >
              <Eyebrow className="mb-1">{piece.title}</Eyebrow>
              <ExtensionView
                piece={piece}
                context={{ conversation_id: conversation.id }}
              />
            </View>
          ))}
        </>
      }
    />
  );
}
