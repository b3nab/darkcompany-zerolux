import { dismissKeyboard } from "@/src/direction";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ComponentProps, ReactNode, RefObject } from "react";
import { Animated, Keyboard, View } from "react-native";
import type { HostInstance, LayoutChangeEvent } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";

/** Where a view scrolls: how far, and its content, to measure a part's place in it. */
interface Scrolled {
  y: Animated.Value;
  content: RefObject<HostInstance | null>;
  /** Changes each time the content's size does, so parts measure their place again. */
  laid: number;
  /** Holds the view still while a part takes the finger, as a drag on a calendar. */
  hold: (still: boolean) => void;
  /** Scrolls a part into sight, above the keyboard when it is up, as a field taking words. */
  reveal: (part: RefObject<HostInstance | null>) => void;
}

/** Room kept around a part scrolled into sight. */
const MARGIN = 24;

type Scrolling = NonNullable<
  ComponentProps<typeof KeyboardAwareScrollView>["ScrollViewComponent"]
>;

interface ScrollTo {
  scrollTo: (to: { y: number; animated?: boolean }) => void;
}

const ScrollPlace = createContext<Scrolled | undefined>(undefined);

/**
 * A view's scroll, which lets a part of it hold on to the top while the rest scrolls by, as a
 * list's group name. A field that takes the words scrolls into sight, above the keyboard.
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
  const scroller = useRef<HostInstance & ScrollTo>(null);
  const at = useRef(0);
  const reveal = useCallback((part: RefObject<HostInstance | null>) => {
    // Once the part has its place, as a reply's field that has just opened.
    requestAnimationFrame(() => {
      const view = scroller.current;
      if (!part.current || !content.current || !view) return;
      part.current.measureLayout(content.current, (_x, top, _width, height) =>
        view.measureInWindow((_left, start, _wide, tall) => {
          const keyboard = Keyboard.isVisible()
            ? Keyboard.metrics()?.screenY
            : undefined;
          const room = keyboard ? Math.min(tall, keyboard - start) : tall;
          const from = at.current;
          const end = top + height + MARGIN;
          if (top - MARGIN >= from && end <= from + room) return;
          // Its end in sight, or its start when it is taller than the room.
          const to = height + 2 * MARGIN > room ? top - MARGIN : end - room;
          view.scrollTo({ y: Math.max(0, to), animated: true });
        }),
      );
    });
  }, []);
  return (
    <KeyboardAwareScrollView
      ref={scroller as never}
      // React Native's own animated scroll, whose native scroll events the held headers follow;
      // the keyboard's room is a space under the content, which it takes as it is.
      ScrollViewComponent={Animated.ScrollView as unknown as Scrolling}
      mode="layout"
      bottomOffset={24}
      scrollEnabled={!still}
      onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], {
        useNativeDriver: true,
        listener: ({
          nativeEvent,
        }: {
          nativeEvent: { contentOffset: { y: number } };
        }) => {
          at.current = nativeEvent.contentOffset.y;
        },
      })}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={dismissKeyboard}
    >
      <View
        ref={content}
        collapsable={false}
        className={className}
        onLayout={() => setLaid((was) => was + 1)}
      >
        <ScrollPlace.Provider value={{ y, content, laid, hold, reveal }}>
          {children}
        </ScrollPlace.Provider>
      </View>
    </KeyboardAwareScrollView>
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

/**
 * What a field calls as it takes the words: the view's scroll brings it into sight, above the
 * keyboard. Outside a ViewScroll it does nothing.
 */
export function useReveal(part: RefObject<HostInstance | null>) {
  const reveal = useContext(ScrollPlace)?.reveal;
  return useCallback(() => reveal?.(part), [reveal, part]);
}
