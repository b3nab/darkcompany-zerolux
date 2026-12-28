// The system's page sheet, over the screen it comes from.
import type { ReactNode } from "react";
import { Modal, Pressable, View } from "react-native";
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

export function PageSheet({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={open}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable
        accessibilityLabel="Close"
        onPress={onClose}
        style={
          { height: 55, boxShadow: "0 0 0 100vmax rgb(0 0 0 / .32)" } as object
        }
      />
      <View
        className="flex-1 overflow-hidden bg-background"
        style={{ borderTopLeftRadius: 34, borderTopRightRadius: 34 }}
      >
        <SafeAreaInsetsContext.Provider value={{ ...insets, top: 0 }}>
          {children}
        </SafeAreaInsetsContext.Provider>
      </View>
    </Modal>
  );
}
