import { View } from "react-native";
import { PhoneIcon } from "lucide-react-native";
import { useCSSVariable } from "uniwind";
import type { Actor, Conversation } from "@zerolux/chat";
import { ActorMark } from "@/components/member";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * A chat's mark: the agent of a direct chat, a meeting's phone, a group's initial on a wider
 * tile. A live meeting's is lit.
 */
export function ChatMark({
  conversation,
  agent,
  small,
  live,
}: {
  conversation: Conversation;
  agent?: Actor;
  small?: boolean;
  live?: boolean;
}) {
  const [human, faint] = useCSSVariable([
    "--color-human-foreground",
    "--color-faint",
  ]).map(String);
  if (agent)
    return (
      <ActorMark
        kind="agent"
        name={agent.name}
        id={agent.id}
        size={small ? "md" : "lg"}
      />
    );
  return (
    <View
      className={cn(
        "items-center justify-center border border-input bg-secondary",
        small ? "size-8 rounded-md" : "size-14 rounded-xl",
        live && "border-human/40 bg-human/15",
      )}
    >
      {conversation.kind === "meeting" ? (
        <PhoneIcon
          color={live ? human : faint}
          size={small ? 16 : 22}
          strokeWidth={1.5}
        />
      ) : (
        <Text className={cn("font-semibold", small ? "text-sm" : "text-lg")}>
          {conversation.title.slice(0, 1).toUpperCase()}
        </Text>
      )}
    </View>
  );
}
