import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { errorMessage, lineComment } from "@zerolux/chat";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * Lines picked to comment on, by their place in a list: a tap picks one, a tap on another
 * the lines between, a tap on the one picked lets it go.
 */
export function useLinePick() {
  const [picked, setPicked] = useState<{ from: number; to: number }>();
  return {
    picked,
    pick(index: number) {
      void Haptics.selectionAsync();
      setPicked((was) =>
        !was || was.from !== was.to
          ? { from: index, to: index }
          : was.from === index
            ? undefined
            : {
                from: Math.min(was.from, index),
                to: Math.max(was.from, index),
              },
      );
    },
    has: (index: number) =>
      picked !== undefined && index >= picked.from && index <= picked.to,
    clear: () => setPicked(undefined),
  };
}

/**
 * The box for a note on lines of a file, above the keyboard: `send` takes it as the words for
 * the session, naming the file and the lines. It stays, with what was written, until sent.
 * `inline` puts it in the flow instead, under the lines, where the page around them scrolls.
 */
export function LineComment({
  path,
  from,
  to,
  send: sendWords,
  done,
  inline,
}: {
  path: string;
  from: number;
  to: number;
  send: (text: string) => Promise<unknown>;
  done: () => void;
  inline?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const faint = String(useCSSVariable("--color-faint"));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      await sendWords(lineComment(path, from, to, note));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setNote("");
      done();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const box = (
    <View
      className={cn(
        "gap-1.5 border-border bg-background px-3 pt-2",
        inline ? "border-y" : "border-t",
      )}
      style={{ paddingBottom: inline ? 8 : 8 + insets.bottom }}
    >
      <View className="flex-row flex-wrap items-center justify-between">
        <Text className="font-mono text-[12.5px] text-muted-foreground">
          {from === to ? `Line ${from}` : `Lines ${from}-${to}`}
        </Text>
        <Pressable accessibilityRole="button" onPress={done} hitSlop={8}>
          <Text className="text-[14.5px] text-muted-foreground">Cancel</Text>
        </Pressable>
      </View>
      {error ? (
        <Text className="text-[15px] text-destructive">{error}</Text>
      ) : null}
      <View className="flex-row items-end gap-2">
        <TextInput
          value={note}
          onChangeText={setNote}
          multiline
          autoFocus
          editable={!busy}
          accessibilityState={{ disabled: busy }}
          placeholder="Comment for the agent"
          placeholderTextColor={faint}
          accessibilityLabel="Comment on the lines"
          className="max-h-28 flex-1 rounded-xl border border-input bg-card px-3 py-2 font-sans text-[15.5px] text-foreground"
        />
        <Button disabled={busy || !note.trim()} onPress={() => void send()}>
          <Text>Send</Text>
        </Button>
      </View>
    </View>
  );
  return inline ? (
    box
  ) : (
    <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }}>
      {box}
    </KeyboardStickyView>
  );
}
