import { View } from "react-native";
import { PhoneIcon, UsersIcon } from "lucide-react-native";
import { useCSSVariable } from "uniwind";
import type { Actor, Conversation } from "@zerolux/chat";
import { ActorMark } from "@/components/member";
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
  const [human, muted] = useCSSVariable([
    "--color-human-foreground",
    "--color-muted-foreground",
  ]).map(String);
  if (agent)
    return (
      <ActorMark kind="agent" name={agent.name} size={small ? "sm" : "lg"} />
    );
  const Icon = live || conversation.kind === "meeting" ? PhoneIcon : UsersIcon;
  return (
    <View
      className={cn(
        "items-center justify-center rounded-full",
        small ? "size-8" : "size-15",
        live ? "bg-human/18" : "bg-foreground/7",
      )}
    >
      <Icon
        color={live ? human : muted}
        size={small ? 16 : 25}
        strokeWidth={1.8}
      />
    </View>
  );
}
