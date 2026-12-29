import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { Text } from "@/components/ui/text";
import { IconButton } from "@/components/ui-icon";

/** Lower than any sheet is tall: where it comes from and goes to. */
const DOWN = 720;
const native = Platform.OS !== "web";

/**
 * A few choices from the foot of the screen, as tall as they are and above the keyboard. A
 * press outside leaves them, or its head drawn down.
 */
export function LowSheet({
  open,
  close,
  onBack,
  title,
  children,
  scroll = true,
}: {
  open: boolean;
  close: () => void;
  onBack?: () => void;
  title: string;
  children: ReactNode;
  /** A long list supplies its own scroll. */
  scroll?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const ground = String(useCSSVariable("--color-popover"));
  const [y] = useState(() => new Animated.Value(DOWN));
  useEffect(() => {
    if (!open) return;
    y.setValue(DOWN);
    Animated.spring(y, {
      toValue: 0,
      bounciness: 0,
      speed: 18,
      useNativeDriver: native,
    }).start();
  }, [open, y]);
  // The drag outlives a page drawn again under it.
  const leave = useRef(close);
  useEffect(() => {
    leave.current = close;
  }, [close]);
  const drag = useMemo(() => {
    const back = () =>
      Animated.spring(y, {
        toValue: 0,
        bounciness: 0,
        useNativeDriver: native,
      }).start();
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, { dy }) => y.setValue(Math.max(0, dy)),
      onPanResponderRelease: (_, { dy, vy }) => {
        if (dy < 90 && vy < 0.6) return back();
        Animated.timing(y, {
          toValue: DOWN,
          duration: 180,
          useNativeDriver: native,
        }).start(() => leave.current());
      },
      onPanResponderTerminate: back,
    });
  }, [y]);
  return (
    <Modal
      visible={open}
      transparent
      // On Android, over the system's bars too, as on iOS.
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onBack ?? close}
    >
      <KeyboardAvoidingView behavior="padding" className="flex-1 bg-black/35">
        <Pressable
          className="flex-1"
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <Animated.View
          accessibilityViewIsModal
          onAccessibilityEscape={onBack ?? close}
          style={{
            maxHeight: "82%",
            height: scroll ? undefined : "82%",
            overflow: "hidden",
            borderTopLeftRadius: 30,
            borderTopRightRadius: 30,
            borderCurve: "continuous",
            backgroundColor: ground,
            transform: [{ translateY: y }],
          }}
        >
          <View className="pt-2.5">
            <View {...drag.panHandlers} className="absolute inset-0 pt-2.5">
              <View className="h-1.25 w-9 self-center rounded-full bg-foreground/18" />
            </View>
            <View
              pointerEvents="box-none"
              className="flex-row items-center gap-2 pl-5 pr-2 pt-2"
            >
              <Text
                pointerEvents="none"
                accessibilityRole="header"
                className="flex-1 py-2 text-[17px] font-semibold"
              >
                {title}
              </Text>
              <IconButton icon="x" label="Close" onPress={close} />
            </View>
          </View>
          {scroll ? (
            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ paddingBottom: insets.bottom + 14 }}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
          ) : (
            <View style={{ flex: 1, paddingBottom: insets.bottom + 14 }}>
              {children}
            </View>
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
