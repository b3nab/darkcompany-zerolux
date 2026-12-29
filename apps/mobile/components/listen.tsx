import { SquareIcon, Volume2Icon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  errorMessage,
  NoVoiceAvailable,
  prepared,
  useListen,
} from "@zerolux/chat";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * Reads a text aloud, in its agent's voice or the standard voice; tapped again
 * while it reads, it stops. How far the standard voice is prepared first, or
 * what went wrong, shows beside it. In sight with its message's details, and
 * while it reads or after it failed.
 */
export function Listen({
  place,
  id,
  text,
  actorId,
  shown = false,
  className,
}: {
  /** Whose texts: a session's voice key, or a chat's. */
  place: string;
  id: string;
  text: string;
  actorId?: string | null;
  /** Its message's details are open. */
  shown?: boolean;
  className?: string;
}) {
  const listen = useListen(place);
  const now = listen?.(id, text, actorId);
  const on = !!now?.reading;
  const color = String(
    useCSSVariable(on ? "--color-agent-foreground" : "--color-faint"),
  );
  if (!now || !(shown || on || now.error !== undefined)) return null;
  const Icon = on ? SquareIcon : Volume2Icon;
  return (
    <View className={cn("flex-row items-center gap-2", className)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={on ? "Stop reading aloud" : "Listen"}
        accessibilityState={{ selected: on }}
        onPress={now.toggle}
        hitSlop={10}
        className="active:opacity-60"
      >
        <Icon color={color} size={14} strokeWidth={1.75} />
      </Pressable>
      {now.preparing ? (
        <Text className="flex-1 text-[13.5px] text-muted-foreground tabular-nums">
          Preparing voice {prepared(now.preparing)}%
        </Text>
      ) : null}
      {!now.preparing && now.error !== undefined && (
        <Text
          accessibilityRole="alert"
          className="flex-1 text-[13.5px] text-destructive"
        >
          {now.error instanceof NoVoiceAvailable
            ? "No voice can read this."
            : errorMessage(now.error)}
        </Text>
      )}
    </View>
  );
}
