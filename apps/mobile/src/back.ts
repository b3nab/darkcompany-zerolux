import { useCallback, useLayoutEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";
import { useFocusEffect } from "expo-router";

/** Only the visible route takes Back. Typing in a search behind a menu must not reorder them. */
export function useBack(active: boolean, close: () => void) {
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  }, [close]);
  useFocusEffect(
    useCallback(() => {
      if (!active || Platform.OS !== "android") return;
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        latest.current();
        return true;
      });
      return () => back.remove();
    }, [active]),
  );
}
