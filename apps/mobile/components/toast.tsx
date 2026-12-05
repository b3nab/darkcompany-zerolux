import * as Haptics from "expo-haptics";
import { CircleAlertIcon, CircleCheckIcon, XIcon } from "lucide-react-native";
import { useEffect, useId, useSyncExternalStore } from "react";
import { Platform, Pressable, View } from "react-native";
import Animated, {
  FadeInDown,
  FadeOutDown,
  LinearTransition,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { useCSSVariable } from "uniwind";
import type { Toast } from "@zerolux/ui";
import { listenToasts } from "@zerolux/ui/host";
import { Text } from "@/components/ui/text";

/** How long a toast stays: long enough to undo what it says, when it offers to. */
const toastTime = (toast: Toast) => (toast.action ? 8_000 : 4_000);

type Shown = Toast & { id: number };

let shown: Shown[] = [];
const watchers = new Set<() => void>();
const set = (next: Shown[]) => {
  shown = next;
  for (const watch of watchers) watch();
};
const close = (id: number) => set(shown.filter((one) => one.id !== id));

let next = 0;
// What views say just happened, kept until it goes by itself; the last three show.
listenToasts((toast) => {
  const id = ++next;
  set([...shown, { ...toast, id }].slice(-3));
  setTimeout(() => close(id), toastTime(toast));
  if (toast.tone === "danger")
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  else if (toast.tone === "success")
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
});

// Where toasts show on Android, the newest place on top: a sheet over the app has its own,
// as the app's root is under it. iOS draws them over everything from the root.
let places: string[] = [];
const placesWatched = new Set<() => void>();
const setPlaces = (next: string[]) => {
  places = next;
  for (const watch of placesWatched) watch();
};

/**
 * What views say just happened, at the bottom of the screen with its one action, until it
 * goes by itself. The app's root has one; a sheet over it has its own for Android.
 */
export function Toaster({ root = false }: { root?: boolean }) {
  const id = useId();
  const own = root || Platform.OS === "android";
  useEffect(() => {
    if (!own) return;
    setPlaces([...places, id]);
    return () => setPlaces(places.filter((one) => one !== id));
  }, [id, own]);
  const top = useSyncExternalStore(
    (watch) => {
      placesWatched.add(watch);
      return () => void placesWatched.delete(watch);
    },
    () => places.at(-1),
  );
  const toasts = useSyncExternalStore(
    (watch) => {
      watchers.add(watch);
      return () => void watchers.delete(watch);
    },
    () => shown,
  );
  if (!own || top !== id) return null;
  const list = <Toasts toasts={toasts} />;
  return Platform.OS === "ios" ? (
    <FullWindowOverlay>{list}</FullWindowOverlay>
  ) : (
    list
  );
}

function Toasts({ toasts }: { toasts: Shown[] }) {
  const { bottom } = useSafeAreaInsets();
  const [success, danger, faint] = useCSSVariable([
    "--color-success",
    "--color-destructive",
    "--color-faint",
  ]).map(String);
  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-x-0 bottom-0 items-center gap-2 px-3"
      style={{ paddingBottom: bottom + 64 }}
    >
      {toasts.map((toast) => (
        <Animated.View
          key={toast.id}
          entering={FadeInDown.duration(220)}
          exiting={FadeOutDown.duration(180)}
          layout={LinearTransition.duration(200)}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="w-full max-w-md flex-row items-center gap-3 rounded-xl border border-border bg-popover py-2 pr-1.5 pl-3.5 shadow-lg shadow-black/20"
        >
          {toast.tone === "success" ? (
            <CircleCheckIcon color={success} size={18} strokeWidth={1.75} />
          ) : toast.tone === "danger" ? (
            <CircleAlertIcon color={danger} size={18} strokeWidth={1.75} />
          ) : null}
          <View className="min-w-0 flex-1 py-1">
            <Text
              numberOfLines={2}
              className="text-[15px] font-medium text-popover-foreground"
            >
              {toast.title}
            </Text>
            {toast.description ? (
              <Text
                numberOfLines={2}
                className="text-[13px] text-muted-foreground"
              >
                {toast.description}
              </Text>
            ) : null}
          </View>
          {toast.action ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                close(toast.id);
                void Haptics.selectionAsync();
                toast.action?.onPress();
              }}
              hitSlop={6}
              className="rounded-lg px-3 py-2 active:bg-accent"
            >
              <Text className="text-[15px] font-semibold text-human-foreground">
                {toast.action.title}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={() => close(toast.id)}
            hitSlop={6}
            className="size-9 items-center justify-center rounded-lg active:bg-accent"
          >
            <XIcon color={faint} size={16} strokeWidth={1.75} />
          </Pressable>
        </Animated.View>
      ))}
    </View>
  );
}
