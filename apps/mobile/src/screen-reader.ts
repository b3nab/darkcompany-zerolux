import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Whether VoiceOver or TalkBack reads the screen: what a hold, a swipe or a drag does is then
 * also a button in sight, where those gestures are the reader's own.
 */
let reads = false;
let heard: { remove: () => void } | undefined;
const followers = new Set<() => void>();
const set = (now: boolean) => {
  if (now === reads) return;
  reads = now;
  followers.forEach((follow) => follow());
};
const follow = (follower: () => void) => {
  followers.add(follower);
  if (!heard) {
    heard = AccessibilityInfo.addEventListener("screenReaderChanged", set);
    void AccessibilityInfo.isScreenReaderEnabled().then(set, () => {});
  }
  return () => {
    followers.delete(follower);
    if (followers.size) return;
    heard?.remove();
    heard = undefined;
  };
};
export const useScreenReader = () =>
  useSyncExternalStore(
    follow,
    () => reads,
    () => false,
  );
