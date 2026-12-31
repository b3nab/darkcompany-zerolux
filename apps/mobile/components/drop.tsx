import { ImagePlusIcon, PaperclipIcon } from "lucide-react-native";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useCSSVariable } from "uniwind";
import { Text } from "@/components/ui/text";
import { DropView } from "../modules/zerolux-drop";
import type { Dropped } from "../modules/zerolux-drop";

/** A box that attaches what is dropped anywhere on its screen. */
interface Taker {
  accepts: "images" | "files";
  /** It was dropped: it is being read. */
  taking: () => void;
  /** What was dropped, and how many of it could not be read. */
  take: (files: Dropped[], failed: number) => void;
}

const Takers = createContext<(taker: Taker | undefined) => void>(() => {});

/**
 * A screen that takes what is dragged onto it from anywhere on the phone, over its whole
 * height, while a box on it can attach: it goes in the box, nothing is sent. What is over it
 * is told before it is let go, at the top: under a finger it would not be seen.
 */
export function DropArea({ children }: { children: ReactNode }) {
  const [taker, setTaker] = useState<Taker>();
  const [over, setOver] = useState(false);
  const accepts = taker?.accepts;
  useEffect(() => {
    if (!accepts) setOver(false);
  }, [accepts]);
  return (
    <DropView
      style={{ flex: 1 }}
      accepts={accepts}
      onOver={({ nativeEvent }) => setOver(nativeEvent.over)}
      onTaking={() => taker?.taking()}
      onFiles={({ nativeEvent }) =>
        taker?.take(nativeEvent.files, nativeEvent.failed)
      }
    >
      <Takers value={setTaker}>{children}</Takers>
      {over && accepts ? <Over accepts={accepts} /> : null}
    </DropView>
  );
}

function Over({ accepts }: { accepts: Taker["accepts"] }) {
  const ink = String(useCSSVariable("--color-foreground"));
  const Icon = accepts === "images" ? ImagePlusIcon : PaperclipIcon;
  return (
    <Animated.View
      entering={FadeIn.duration(120)}
      exiting={FadeOut.duration(120)}
      pointerEvents="none"
      style={{ position: "absolute", inset: 6, zIndex: 40 }}
    >
      <View
        accessibilityLiveRegion="polite"
        className="flex-1 items-center rounded-3xl pt-20 border-2 border-dashed border-primary bg-background/80"
      >
        <View className="flex-row items-center gap-2 rounded-full border border-border bg-card px-4 py-2.5">
          <Icon color={ink} size={18} strokeWidth={1.8} />
          <Text className="text-[15px] font-medium">
            {accepts === "images" ? "Drop images to attach" : "Drop to attach"}
          </Text>
        </View>
      </View>
    </Animated.View>
  );
}

/** What is dropped on the screen this is in goes to its box, while this is there. */
export function DropHere({ accepts, taking, take }: Taker) {
  const set = useContext(Takers);
  const latest = useRef({ taking, take });
  latest.current = { taking, take };
  useEffect(() => {
    set({
      accepts,
      taking: () => latest.current.taking(),
      take: (files, failed) => latest.current.take(files, failed),
    });
    return () => set(undefined);
  }, [set, accepts]);
  return null;
}
