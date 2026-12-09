import { SquareIcon, Volume2Icon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { errorMessage, NoVoiceAvailable, useListen } from "@zerolux/chat";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * Reads a text aloud, in its agent's voice, the standard voice or the phone's; tapped again
 * while it reads, it stops. What went wrong shows beside it.
 */
export function Listen({
  place,
  id,
  text,
  actorId,
  className,
}: {
  /** Whose texts: a session's voice key, or a chat's. */
  place: string;
  id: string;
  text: string;
  actorId?: string | null;
  className?: string;
}) {
  const listen = useListen(place);
  const shown = listen?.(id, text, actorId);
  const on = !!shown?.reading;
  const color = String(
    useCSSVariable(on ? "--color-agent-foreground" : "--color-faint"),
  );
  if (!shown) return null;
  const Icon = on ? SquareIcon : Volume2Icon;
  return (
    <View className={cn("flex-row items-center gap-2", className)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={on ? "Stop reading aloud" : "Listen"}
        accessibilityState={{ selected: on }}
        onPress={shown.toggle}
        hitSlop={10}
        className="active:opacity-60"
      >
        <Icon color={color} size={14} strokeWidth={1.75} />
      </Pressable>
      {shown.error !== undefined && (
        <Text
          accessibilityRole="alert"
          className="flex-1 text-xs text-destructive"
        >
          {shown.error instanceof NoVoiceAvailable
            ? "No voice can read this."
            : errorMessage(shown.error)}
        </Text>
      )}
    </View>
  );
}
