import type { ReactNode } from "react";
import { Modal, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * A sheet over the screen: iOS's page sheet; on Android the whole screen, its top kept clear
 * of the status bar it is drawn under.
 */
export function PageSheet({
  open,
  onClose,
  onBack,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Android sends Back to the modal before its screen, including searches inside. */
  onBack?: () => void;
  children: ReactNode;
}) {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      onRequestClose={Platform.OS === "android" && onBack ? onBack : onClose}
    >
      <View
        className="flex-1 bg-background"
        accessibilityViewIsModal
        onAccessibilityEscape={onBack ?? onClose}
        style={
          Platform.OS === "android"
            ? { paddingTop: top, paddingBottom: bottom }
            : undefined
        }
      >
        {children}
      </View>
    </Modal>
  );
}
