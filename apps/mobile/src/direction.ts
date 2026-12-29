import { I18nManager, Platform } from "react-native";
import type { ViewStyle } from "react-native";

/** Directional icons need the same reflection as the row they sit in. */
export const mirror: ViewStyle | undefined = I18nManager.isRTL
  ? { transform: [{ scaleX: -1 }] }
  : undefined;
export const dismissKeyboard =
  Platform.OS === "ios" ? "interactive" : "on-drag";
