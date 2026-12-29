import { useRouter } from "expo-router";
import { AudioLinesIcon } from "lucide-react-native";
import { Pressable } from "react-native";
import { useCSSVariable } from "uniwind";
import { useVoiceLine, useVoiceLineState } from "@zerolux/chat";

/** Voice: the sheet of the voice line, lit while the line is on. */
export function VoiceButton() {
  const router = useRouter();
  const line = useVoiceLine();
  const on = !!useVoiceLineState((state) => state.on);
  const color = String(
    useCSSVariable(
      on ? "--color-human-foreground" : "--color-muted-foreground",
    ),
  );
  if (!line) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Voice"
      accessibilityState={{ selected: on }}
      onPress={() => router.push("/voice")}
      hitSlop={6}
      className="size-10 items-center justify-center rounded-full active:bg-accent"
    >
      <AudioLinesIcon color={color} size={20} strokeWidth={1.5} />
    </Pressable>
  );
}
