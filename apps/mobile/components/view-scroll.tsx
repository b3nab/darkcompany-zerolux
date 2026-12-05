import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode, RefObject } from "react";
import { Animated, View } from "react-native";
import type { HostInstance, LayoutChangeEvent } from "react-native";

/** Where a view scrolls: how far, and its content, to measure a part's place in it. */
interface Scrolled {
  y: Animated.Value;
  content: RefObject<HostInstance | null>;
  /** Changes each time the content's size does, so parts measure their place again. */
  laid: number;
  /** Holds the view still while a part takes the finger, as a drag on a calendar. */
  hold: (still: boolean) => void;
}

const ScrollPlace = createContext<Scrolled | undefined>(undefined);

/**
 * A view's scroll, which lets a part of it hold on to the top while the rest scrolls by, as a
 * list's group name. Words typed near the bottom stay above the keyboard.
 */
export function ViewScroll({
  className,
  children,
}: {
  /** The content's padding and gap. */
  className?: string;
  children: ReactNode;
}) {
  const y = useRef(new Animated.Value(0)).current;
  const content = useRef<HostInstance>(null);
  const [laid, setLaid] = useState(0);
  const [still, hold] = useState(false);
  return (
    <Animated.ScrollView
      scrollEnabled={!still}
      onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], {
        useNativeDriver: true,
      })}
      scrollEventThrottle={16}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      automaticallyAdjustKeyboardInsets
    >
      <View
        ref={content}
        collapsable={false}
        className={className}
        onLayout={() => setLaid((was) => was + 1)}
      >
        <ScrollPlace.Provider value={{ y, content, laid, hold }}>
          {children}
        </ScrollPlace.Provider>
      </View>
    </Animated.ScrollView>
  );
}

/**
 * A header that holds on to the top of the view's scroll while the part it heads passes
 * under it, then goes with it: its offset, and what to measure. Outside a ViewScroll it stays.
 */
export function useStuck() {
  const place = useContext(ScrollPlace);
  const part = useRef<HostInstance>(null);
  const [at, setAt] = useState<{ top: number; room: number }>();
  const [header, setHeader] = useState(0);
  const measure = useCallback(() => {
    const content = place?.content.current;
    if (!content || !part.current) return;
    part.current.measureLayout(content, (_x, top, _width, height) =>
      setAt((was) =>
        was && was.top === top && was.room === height
          ? was
          : { top, room: height },
      ),
    );
  }, [place?.content]);
  // Measured again whenever the content moves the part.
  const laid = place?.laid;
  useEffect(() => {
    if (laid === undefined) return;
    const frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [laid, measure]);
  const travel = at ? Math.max(0, at.room - header) : 0;
  const offset =
    place && at && travel > 0
      ? place.y.interpolate({
          inputRange: [at.top, at.top + travel],
          outputRange: [0, travel],
          extrapolate: "clamp",
        })
      : 0;
  return {
    part,
    onLayout: measure,
    offset,
    onHeader: (event: LayoutChangeEvent) =>
      setHeader(event.nativeEvent.layout.height),
  };
}

/** Holds the view's scroll still, where there is one: while a part takes the finger. */
export function useHoldScroll() {
  return useContext(ScrollPlace)?.hold;
}
