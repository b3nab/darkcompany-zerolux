import { Pressable, View } from "react-native";
import type { SentInput } from "@zerolux/chat";
import { Text } from "@/components/ui/text";
import { useSession } from "../src/kernel";

/** An input of the owner's on its way: sending, sent, or failed with its error and Retry. */
export function SentInputView({ input }: { input: SentInput }) {
  const { chat } = useSession();
  const photos = input.images.length;
  return (
    <View className="max-w-[86%] gap-1 self-end rounded-md rounded-br-xs border border-human/25 bg-human/10 px-3 py-2">
      {input.text ? (
        <Text className="text-[15px] leading-[21px]">{input.text}</Text>
      ) : null}
      {photos ? (
        <Text className="text-xs text-muted-foreground">
          {photos === 1 ? "1 photo" : `${photos} photos`}
        </Text>
      ) : null}
      {input.status === "failed" ? (
        <View className="gap-1.5">
          <Text className="text-xs text-destructive">{input.error}</Text>
          <View className="flex-row gap-4 self-end">
            <Pressable
              accessibilityRole="button"
              onPress={() => chat.dropInput(input.id)}
              hitSlop={8}
            >
              <Text className="text-[13px] font-medium text-muted-foreground">
                Discard
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                void chat.retryInput(input.id).catch(() => undefined)
              }
              hitSlop={8}
            >
              <Text className="text-[13px] font-medium text-human-foreground">
                Retry
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Text className="self-end font-mono text-[11px] text-faint">
          {input.status === "sending"
            ? "Sending…"
            : input.status === "queued"
              ? "Queued"
              : "Sent"}
        </Text>
      )}
    </View>
  );
}
