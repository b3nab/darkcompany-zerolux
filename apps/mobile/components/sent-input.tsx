import { Pressable, View } from "react-native";
import type { SentInput } from "@zerolux/chat";
import { Text } from "@/components/ui/text";
import { useSession } from "../src/kernel";

/** An input of the owner's on its way: sending, sent, or failed with its error and Retry. */
export function SentInputView({ input }: { input: SentInput }) {
  const { chat } = useSession();
  const photos = input.images.length;
  return (
    <View className="max-w-[86%] gap-1 self-end rounded-[20px] bg-foreground/7 px-4 py-2.5">
      {input.text ? (
        <Text className="text-[15.5px] leading-[21px]">{input.text}</Text>
      ) : null}
      {photos ? (
        <Text className="text-[13.5px] text-muted-foreground">
          {photos === 1 ? "1 photo" : `${photos} photos`}
        </Text>
      ) : null}
      {input.status === "failed" ? (
        <View className="gap-1.5">
          <Text className="text-[13.5px] text-destructive">{input.error}</Text>
          <View className="flex-row gap-4 self-end">
            <Pressable
              accessibilityRole="button"
              onPress={() => chat.dropInput(input.id)}
              hitSlop={8}
            >
              <Text className="text-[14.5px] font-medium text-muted-foreground">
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
              <Text className="text-[14.5px] font-medium">Retry</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Text className="self-end text-faint text-[13px]">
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
