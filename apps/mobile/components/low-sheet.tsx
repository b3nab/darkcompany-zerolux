import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import Animated, { SlideInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/ui/text";

/** A few choices from the foot of the screen, as tall as they are; a press outside leaves them. */
export function LowSheet({
  open,
  close,
  title,
  children,
}: {
  open: boolean;
  close: () => void;
  title: string;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={close}
    >
      <Pressable
        className="flex-1 bg-black/35"
        onPress={close}
        accessibilityRole="button"
        accessibilityLabel="Close"
      />
      <Animated.View
        entering={SlideInDown.duration(260)}
        accessibilityViewIsModal
        style={{ maxHeight: "82%" }}
        className="rounded-t-[30px] bg-popover pt-2.5"
      >
        <View className="h-1.25 w-9 self-center rounded-full bg-foreground/18" />
        <Text
          accessibilityRole="header"
          className="px-5 pt-3 pb-2 text-[17px] font-semibold"
        >
          {title}
        </Text>
        <ScrollView
          contentContainerStyle={{ paddingBottom: insets.bottom + 14 }}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}
