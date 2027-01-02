import { LegendList } from "@legendapp/list/react-native";
import * as Haptics from "expo-haptics";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronLeftIcon,
  FileTextIcon,
  MicIcon,
  SquareIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Image,
  Pressable,
  useWindowDimensions,
  TextInput,
  View,
} from "react-native";
import type { TextInputInstance, TextInputProps } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, {
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  ZoomIn,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { HOLD_MS } from "@zerolux/chat";
import type { ComposerAction, VoiceIssue } from "@zerolux/chat";
import type { MenuEntry } from "@zerolux/ui";
import { mirror } from "@/src/direction";
import { Menu } from "@/components/action-menu";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** Something in the box besides its words, until it is sent: a photo or a file. */
interface Chip {
  key: string;
  uri: string;
  name: string;
  image: boolean;
}

/** The microphone as the composer shows it. */
interface ComposerVoice {
  issue?: VoiceIssue;
  /** It records words for the box now. */
  dictating: boolean;
  transcribing: boolean;
  seconds: number;
  /** Dictate is offered: the workspace transcribes. */
  dictation: boolean;
  /** How loud the microphone hears now, from 0 to 1. */
  level(): number;
  /** Dictate pressed, and released: a tap records on, a hold until released. */
  press(): void;
  release(): void;
  /** Ends the recording, and its words come in the box. */
  finish(): void;
  discard(): void;
}

/** The box's height: one line at least, about six before its words scroll. */
const LOWEST = 48;
const HIGHEST = 144;
/** And while it is one line. */
const LINE = 52;

/** How far left a held recording slides before it is dropped. */
const CANCEL = 110;
const direction = mirror ? -1 : 1;

const filled: Record<Exclude<ComposerAction, "transcribing">, LucideIcon> = {
  send: ArrowUpIcon,
  interrupt: SquareIcon,
  write: CheckIcon,
};
const labels: Record<ComposerAction, string> = {
  send: "Send",
  interrupt: "Interrupt",
  write: "Write it",
  transcribing: "Transcribing",
};

/**
 * The one box to write to anyone, in a chat or to a session. What waits sits above it; in it
 * the photos and files, the words, and one row of controls that ends in the one filled
 * button. Below it, nothing.
 */
export function Composer({
  above,
  chips = [],
  removeChip,
  input,
  inputRef,
  add,
  middle,
  trailing,
  voice,
  talk,
  loud,
  compact = false,
  keep = false,
  action,
  onAction,
  onHold,
  waiting = false,
  error,
}: {
  above?: ReactNode;
  chips?: Chip[];
  removeChip?: (key: string) => void;
  input: Pick<
    TextInputProps,
    "value" | "onChangeText" | "placeholder" | "editable" | "onSelectionChange"
  >;
  inputRef?: Ref<TextInputInstance>;
  /** "+": what can be added to the box, or start in it. */
  add?: { items: MenuEntry[]; busy?: boolean; disabled?: boolean };
  /** Beside "+": the session's settings. */
  middle?: ReactNode;
  /** Before the microphone: how full the session's context is. */
  trailing?: ReactNode;
  voice: ComposerVoice;
  /** Talking with its session: how it starts, and, while it goes on, what of it is here. */
  talk?: {
    /** The microphone is the talk's, wherever it shows. */
    busy?: boolean;
    start: ReactNode;
    /** Beside the box: its light. */
    beside?: ReactNode;
    /** In the row: what one does with it. */
    acts?: ReactNode;
  };
  /** What of its settings is out of the ordinary, in sight also while it is a line. */
  loud?: ReactNode;
  /** One line until one writes in it. */
  compact?: boolean;
  /** Something opened from it is on the screen: it stays as it is, and then one writes again. */
  keep?: boolean;
  action: ComposerAction;
  onAction: (action: ComposerAction) => void;
  /** Holding the filled button, where it offers more. */
  onHold?: () => void;
  /** The filled button waits: nothing to send, or a send under way. */
  waiting?: boolean;
  error?: string;
}) {
  const insets = useSafeAreaInsets();
  const large = useWindowDimensions().fontScale > 1.3;
  const [faint, muted, onLamp, destructive] = useCSSVariable([
    "--color-faint",
    "--color-muted-foreground",
    "--color-primary-foreground",
    "--color-destructive",
  ]).map(String);
  const recording = voice.dictating;
  const busy = voice.transcribing;
  // A press on Dictate that starts recording may be held: then the finger slides left to
  // drop it.
  const slide = useSharedValue(0);
  const lifted = useSharedValue(0);
  const holding = useRef(false);
  const dropped = useRef(false);
  const [sliding, setSliding] = useState(false);
  // The box grows with its words however they arrive: typed, dictated, a mention or a draft.
  const [height, setHeight] = useState(LOWEST);
  const [binned, setBinned] = useState(false);
  const [within, setWithin] = useState(false);
  // What one touches of its own takes the focus before it acts: closed then, it would go from
  // under the finger.
  const touched = useRef(0);
  const focused = useRef(false);
  const kept = useRef(keep);
  if (keep) kept.current = true;
  const left = () =>
    setTimeout(
      () => {
        if (!focused.current && !kept.current) setWithin(false);
      },
      Date.now() - touched.current < 400 ? 500 : 0,
    );
  const was = useRef(keep);
  const back = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (was.current && !keep) {
      // Once the sheet is gone: as it goes it takes the focus with it.
      kept.current = true;
      back.current = setTimeout(() => {
        kept.current = false;
        if (typeof inputRef === "object") inputRef?.current?.focus();
      }, 420);
    }
    was.current = keep;
  }, [keep, inputRef]);
  useEffect(() => () => clearTimeout(back.current), []);
  const wide =
    !compact ||
    within ||
    keep ||
    !!input.value ||
    chips.length > 0 ||
    recording ||
    busy ||
    binned;
  useEffect(() => {
    if (!binned) return;
    const shown = setTimeout(() => setBinned(false), 900);
    return () => clearTimeout(shown);
  }, [binned]);
  const settle = () => {
    holding.current = false;
    setSliding(false);
    lifted.value = withSpring(0);
    slide.value = withSpring(0, { damping: 16, stiffness: 200 });
  };
  const bin = () => {
    voice.discard();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    setBinned(true);
  };
  const down = () => {
    dropped.current = false;
    if (!recording) {
      holding.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      // Held past a tap, it shows how to drop it.
      setTimeout(() => {
        if (!holding.current) return;
        setSliding(true);
        lifted.value = withSpring(1, { damping: 12, stiffness: 220 });
      }, HOLD_MS);
    }
    voice.press();
  };
  const move = (dx: number) => {
    if (!holding.current || dropped.current) return;
    const offset = dx * direction;
    slide.value = Math.min(0, Math.max(-CANCEL, offset));
    if (offset > -CANCEL) return;
    dropped.current = true;
    settle();
    bin();
  };
  const up = () => {
    settle();
    if (!dropped.current) voice.release();
  };
  const Icon = action === "transcribing" ? undefined : filled[action];
  const tool = (
    icon: LucideIcon,
    label: string,
    onPress: () => void,
    disabled = false,
  ) => {
    const ToolIcon = icon;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        hitSlop={4}
        className={cn(
          "size-10 items-center justify-center rounded-full active:bg-accent",
          disabled && "opacity-35",
        )}
      >
        <ToolIcon color={muted} size={21} strokeWidth={1.7} />
      </Pressable>
    );
  };
  return (
    <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }}>
      <View
        className="gap-2 px-2.5 pt-2"
        style={{ paddingBottom: 8 + insets.bottom }}
      >
        {above}
        {voice.issue && (
          <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1 px-1.5">
            <Text
              accessibilityRole="alert"
              className="grow text-sm text-destructive"
            >
              {voice.issue.message}
            </Text>
            {voice.issue.microphoneBlocked && (
              <Pressable
                accessibilityRole="button"
                className="p-2"
                onPress={() =>
                  void Linking.openSettings().catch(() =>
                    Alert.alert(
                      "Open Settings",
                      "Open your phone’s settings for ZeroLux.",
                    ),
                  )
                }
              >
                <Text className="text-sm font-medium">Open Settings</Text>
              </Pressable>
            )}
            {voice.issue.retry && input.editable !== false && (
              <Pressable
                accessibilityRole="button"
                className="p-2"
                onPress={voice.issue.retry}
              >
                <Text className="text-sm font-medium">Try again</Text>
              </Pressable>
            )}
            {tool(XIcon, "Dismiss voice error", voice.issue.dismiss)}
          </View>
        )}
        {error ? (
          <Text className="px-1.5 text-sm text-destructive">{error}</Text>
        ) : null}
        <View className="flex-row items-end gap-2">
          {talk?.beside}
          <View
            onTouchStart={() => {
              touched.current = Date.now();
            }}
            onPointerDown={() => {
              touched.current = Date.now();
            }}
            className="min-w-0 flex-1 rounded-[24px] border border-input bg-card"
            style={{
              shadowColor: "#000",
              shadowOpacity: 0.07,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 6 },
              elevation: 2,
            }}
          >
            <View>
              {chips.length && !recording && !busy ? (
                <LegendList
                  data={chips}
                  keyExtractor={(chip) => chip.key}
                  horizontal
                  estimatedItemSize={58}
                  showsHorizontalScrollIndicator={false}
                  style={{ height: 68, flexGrow: 0 }}
                  contentContainerStyle={{
                    gap: 8,
                    paddingLeft: 10,
                    paddingRight: 10,
                    paddingTop: 10,
                  }}
                  renderItem={({ item: chip, index: i }) => (
                    <View className="pt-1.5 pr-1.5">
                      {chip.image ? (
                        <Image
                          source={{ uri: chip.uri }}
                          accessibilityLabel={`Photo ${i + 1} of ${chips.length}`}
                          className="size-13 rounded-lg border border-border"
                        />
                      ) : (
                        <View className="h-13 max-w-44 flex-row items-center gap-2 rounded-lg border border-border bg-muted px-3">
                          <FileTextIcon
                            color={muted}
                            size={18}
                            strokeWidth={1.5}
                          />
                          <Text
                            numberOfLines={1}
                            className="shrink text-[13px]"
                          >
                            {chip.name}
                          </Text>
                        </View>
                      )}
                      {removeChip ? (
                        <Pressable
                          onPress={() => removeChip(chip.key)}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${chip.name}`}
                          hitSlop={8}
                          style={{ end: 0 }}
                          className="absolute top-0 size-5 items-center justify-center rounded-full border border-border bg-card"
                        >
                          <XIcon color={muted} size={11} strokeWidth={2.5} />
                        </Pressable>
                      ) : null}
                    </View>
                  )}
                />
              ) : null}
              {binned ? (
                <Binned />
              ) : recording ? (
                <Recording seconds={voice.seconds} level={voice.level} />
              ) : busy ? (
                <View className="min-h-12 flex-row items-center gap-2.5 px-3.5 pt-3 pb-1">
                  <ActivityIndicator size="small" color={muted} />
                  <Text className="text-base text-muted-foreground">
                    Transcribing…
                  </Text>
                </View>
              ) : (
                <View>
                  {/* The same words, unseen, measure how tall the box must be. */}
                  <Text
                    aria-hidden
                    pointerEvents="none"
                    onLayout={(event) =>
                      setHeight(event.nativeEvent.layout.height)
                    }
                    className="absolute inset-x-0 top-0 px-4.5 pt-3.5 pb-1 font-sans text-[16.5px] opacity-0"
                  >
                    {`${input.value ?? ""}${input.value?.endsWith("\n") ? " " : ""}` ||
                      " "}
                  </Text>
                  {!wide ? (
                    <Text
                      aria-hidden
                      pointerEvents="none"
                      numberOfLines={1}
                      className="absolute top-3.5 text-[16.5px] text-faint"
                      style={{
                        start: talk?.acts ? 18 : 52,
                        end: talk?.acts ? 170 : talk?.busy ? 56 : 138,
                      }}
                    >
                      {input.placeholder}
                    </Text>
                  ) : null}
                  <TextInput
                    ref={inputRef}
                    {...input}
                    placeholder={wide ? input.placeholder : undefined}
                    onFocus={() => {
                      focused.current = true;
                      setWithin(true);
                    }}
                    onBlur={() => {
                      focused.current = false;
                      left();
                    }}
                    accessibilityLabel={input.placeholder || "Message"}
                    accessibilityState={{ disabled: input.editable === false }}
                    multiline
                    scrollEnabled={height > HIGHEST}
                    placeholderTextColor={faint}
                    style={{
                      height: wide
                        ? Math.min(HIGHEST, Math.max(LOWEST, height))
                        : LINE,
                      ...(wide
                        ? {}
                        : {
                            paddingStart: talk?.acts ? 18 : 52,
                            paddingEnd: talk?.acts
                              ? 170
                              : talk?.busy
                                ? 56
                                : 138,
                          }),
                    }}
                    className={cn(
                      "font-sans text-[16.5px] text-foreground",
                      wide ? "px-4.5 pt-3.5 pb-1" : "pt-3.5 pb-0",
                      input.editable === false && "opacity-60",
                    )}
                  />
                </View>
              )}
              {/* With large words, or a talk's own controls in the row, they have one to themselves. */}
              {wide && (large || talk?.acts) && !recording && middle ? (
                <View className="flex-row flex-wrap items-center px-2">
                  {middle}
                </View>
              ) : null}
              <View
                pointerEvents="box-none"
                className={cn(
                  "flex-row items-center px-2",
                  wide
                    ? "min-h-12 pt-0.5 pb-2"
                    : "absolute inset-x-0 bottom-0 h-13",
                )}
              >
                {recording ? (
                  sliding ? (
                    <SlideHint slide={slide} />
                  ) : (
                    tool(XIcon, "Discard", bin)
                  )
                ) : (
                  <>
                    {/* One line with the talk's own controls: it is there once one writes. */}
                    {add && (wide || !talk?.acts) ? (
                      add.busy ? (
                        <View className="size-10 items-center justify-center">
                          <ActivityIndicator size="small" color={muted} />
                        </View>
                      ) : (
                        <View
                          aria-hidden={!!add.disabled || busy}
                          pointerEvents={add.disabled || busy ? "none" : "auto"}
                          className={cn((add.disabled || busy) && "opacity-35")}
                        >
                          <Menu label="Add" icon="plus" items={add.items} />
                        </View>
                      )
                    ) : null}
                    {large || talk?.acts || !wide ? null : middle}
                  </>
                )}
                <View pointerEvents="none" className="flex-1" />
                {wide ? null : loud}
                {recording || !wide ? null : trailing}
                {/* One microphone at a time: while one talks here, it is the talk's. */}
                {recording || busy ? null : talk?.start}
                {recording ? null : talk?.acts}
                {voice.dictation && !talk?.busy ? (
                  <HoldButton
                    label="Dictate"
                    disabled={busy}
                    selected={recording}
                    slide={slide}
                    lifted={lifted}
                    onDown={down}
                    onMove={move}
                    onUp={up}
                    className={cn(
                      "size-10 items-center justify-center rounded-full",
                      recording && "bg-destructive/10",
                      busy && "opacity-35",
                    )}
                  >
                    <MicIcon
                      color={recording ? destructive : muted}
                      size={20}
                      strokeWidth={1.5}
                    />
                  </HoldButton>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={labels[action]}
                  accessibilityState={{ disabled: waiting || busy, busy }}
                  disabled={waiting || busy}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    // Dictation ends here, its words for the box; the rest is the screen's.
                    if (action === "write") voice.finish();
                    else onAction(action);
                  }}
                  onLongPress={onHold}
                  delayLongPress={350}
                  className={cn(
                    "ml-1 size-9 items-center justify-center rounded-full bg-primary active:opacity-80",
                    (waiting || busy) && "opacity-40",
                  )}
                >
                  {Icon ? (
                    <Icon
                      color={onLamp}
                      fill={action === "interrupt" ? onLamp : "none"}
                      size={action === "interrupt" ? 14 : 19}
                      strokeWidth={2}
                    />
                  ) : (
                    <ActivityIndicator size="small" color={onLamp} />
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      </View>
    </KeyboardStickyView>
  );
}

/**
 * Dictate under the finger. It gives a little under a touch; held, it grows and follows the
 * finger sliding left. For VoiceOver, activating it is a tap.
 */
function HoldButton({
  label,
  disabled,
  selected,
  slide,
  lifted,
  onDown,
  onMove,
  onUp,
  className,
  children,
}: {
  label: string;
  disabled: boolean;
  selected?: boolean;
  slide: SharedValue<number>;
  lifted: SharedValue<number>;
  onDown: () => void;
  onMove: (dx: number) => void;
  onUp: () => void;
  className: string;
  children: ReactNode;
}) {
  const from = useRef(0);
  const touched = useSharedValue(0);
  const style = useAnimatedStyle(() => ({
    zIndex: 1,
    transform: [
      { translateX: direction * slide.value },
      {
        scale:
          1 + lifted.value * 0.18 - touched.value * (1 - lifted.value) * 0.08,
      },
    ],
  }));
  const release = () => {
    touched.value = withSpring(0);
    onUp();
  };
  return (
    <Animated.View
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={() => {
        if (disabled) return;
        onDown();
        onUp();
      }}
      onStartShouldSetResponder={() => !disabled}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => {
        from.current = event.nativeEvent.pageX;
        touched.value = withTiming(1, { duration: 90 });
        onDown();
      }}
      onResponderMove={(event) =>
        onMove(event.nativeEvent.pageX - from.current)
      }
      onResponderRelease={release}
      onResponderTerminate={release}
      hitSlop={4}
      style={style}
      className={className}
    >
      {children}
    </Animated.View>
  );
}

/** How many of the microphone's last levels the wave shows, newest on the right. */
const BARS = 34;

/**
 * In the words' place while the microphone records: for how long, and the wave of what it
 * hears, moving left as it records and flat in silence.
 */
function Recording({
  seconds,
  level,
}: {
  seconds: number;
  level: () => number;
}) {
  const lit = useSharedValue(1);
  useEffect(() => {
    lit.value = withRepeat(withTiming(0.3, { duration: 700 }), -1, true);
  }, [lit]);
  const dot = useAnimatedStyle(() => ({ opacity: lit.value }));
  // Read here, so only the wave is drawn again as it moves.
  const hear = useRef(level);
  hear.current = level;
  const [levels, setLevels] = useState(() => Array<number>(BARS).fill(0));
  useEffect(() => {
    const heard = setInterval(
      () => setLevels((now) => [...now.slice(1), hear.current()]),
      80,
    );
    return () => clearInterval(heard);
  }, []);
  return (
    <View className="min-h-12 flex-row items-center gap-2.5 px-3.5 pt-3 pb-1">
      <Animated.View
        style={dot}
        className="size-2.5 rounded-full bg-destructive"
      />
      <Text className="font-mono text-sm font-medium">
        Listening
        <Text className="font-mono text-sm text-faint">
          {" "}
          · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </Text>
      </Text>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="h-6 flex-1 flex-row items-center justify-end gap-0.5 overflow-hidden"
      >
        {levels.map((heard, i) => (
          <View
            key={i}
            className="w-[3px] rounded-full bg-foreground/70"
            style={{ height: 3 + heard * 21 }}
          />
        ))}
      </View>
    </View>
  );
}

/** Where Discard was, while a finger holds the recording: how to drop it, fading as it slides. */
function SlideHint({ slide }: { slide: SharedValue<number> }) {
  const [faint] = useCSSVariable(["--color-faint"]).map(String);
  const nudge = useSharedValue(0);
  useEffect(() => {
    nudge.value = withRepeat(
      withSequence(
        withTiming(-4, { duration: 450 }),
        withTiming(0, { duration: 450 }),
      ),
      -1,
    );
  }, [nudge]);
  const hint = useAnimatedStyle(() => ({
    opacity: interpolate(
      slide.value,
      [-CANCEL, -CANCEL * 0.35, 0],
      [0, 0.55, 1],
      Extrapolation.CLAMP,
    ),
    transform: [{ translateX: direction * slide.value * 0.5 }],
  }));
  const chevron = useAnimatedStyle(() => ({
    transform: [{ translateX: direction * nudge.value }],
  }));
  return (
    <Animated.View
      entering={FadeIn.duration(160)}
      style={hint}
      className="min-h-10 shrink flex-row items-center gap-1 pl-2"
    >
      <Animated.View style={chevron}>
        <ChevronLeftIcon
          style={mirror}
          color={faint}
          size={16}
          strokeWidth={2}
        />
      </Animated.View>
      <Text className="shrink text-sm text-muted-foreground">
        Slide to cancel
      </Text>
    </Animated.View>
  );
}

/** A dropped recording, gone into the bin. */
function Binned() {
  const [destructive] = useCSSVariable(["--color-destructive"]).map(String);
  const tilt = useSharedValue(0);
  useEffect(() => {
    tilt.value = withSequence(
      withTiming(-14, { duration: 90 }),
      withTiming(12, { duration: 110 }),
      withTiming(-6, { duration: 90 }),
      withTiming(0, { duration: 90 }),
    );
  }, [tilt]);
  const shake = useAnimatedStyle(() => ({
    transform: [{ rotate: `${tilt.value}deg` }],
  }));
  return (
    <Animated.View
      exiting={FadeOut.duration(200)}
      accessibilityLabel="Recording discarded"
      className="min-h-12 flex-row items-center px-3.5 pt-3 pb-1"
    >
      <Animated.View entering={ZoomIn.springify().damping(12)}>
        <Animated.View style={shake}>
          <Trash2Icon color={destructive} size={18} strokeWidth={1.75} />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}
