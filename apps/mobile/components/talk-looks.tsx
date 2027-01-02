import {
  CornerDownLeftIcon,
  Maximize2Icon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  PhoneOffIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { usePathname, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Linking,
  PanResponder,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  FadeIn,
  FadeInDown,
  useReducedMotion,
} from "react-native-reanimated";
import { useCSSVariable } from "uniwind";
import { talkOpen, talkState, useTalk, useTalks } from "@zerolux/chat";
import type { Talk, Talks } from "@zerolux/chat";
import { Presence } from "@/components/talk-orb";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useOpenSession } from "@/src/kernel";
import { Figure } from "@/components/talk-figure";
import type { TalkStop } from "@/components/talk-figure";
import { setTalkLook, useTalkFigure, useTalkLook } from "@/src/talk-look";

/** One of a talk's controls: an icon, until one is on it. */
function Act({
  icon: Icon,
  label,
  selected,
  tone,
  size = 48,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  selected?: boolean;
  tone?: "end" | "off";
  size?: number;
  onPress: () => void;
}) {
  const color = String(
    useCSSVariable(
      tone
        ? "--color-destructive"
        : selected
          ? "--color-foreground"
          : "--color-muted-foreground",
    ),
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={size < 44 ? { top: 6, bottom: 6, left: 1, right: 1 } : undefined}
      style={{ width: size, height: size }}
      className={cn(
        "items-center justify-center rounded-full active:bg-foreground/10",
        tone === "off"
          ? "bg-destructive/12"
          : selected && tone !== "end" && "bg-foreground/10",
      )}
    >
      <Icon color={color} size={size < 44 ? 19 : 23} strokeWidth={1.5} />
    </Pressable>
  );
}
type Own = { talk: Talk; talks: Talks; size?: number };
const Mute = ({ talk, talks, size }: Own) => (
  <Act
    size={size}
    icon={talk.muted ? MicOffIcon : MicIcon}
    label={talk.muted ? "Unmute" : "Mute"}
    selected={talk.muted}
    tone={talk.muted ? "off" : undefined}
    onPress={() => talks.mute(!talk.muted)}
  />
);
const Silence = ({ talk, talks, size }: Own) => (
  <Act
    size={size}
    icon={talk.silent ? VolumeXIcon : Volume2Icon}
    label={talk.silent ? "Read answers aloud" : "Only write answers"}
    selected={talk.silent}
    onPress={() => talks.silence(!talk.silent)}
  />
);
const End = ({ talks, size }: Omit<Own, "talk">) => (
  <Act
    size={size}
    icon={PhoneOffIcon}
    label="End the talk"
    tone="end"
    onPress={talks.end}
  />
);

/** A sentence whose words take their ink as they are said. */
function Said({
  words,
  progress,
  className,
}: {
  words: string;
  progress: () => number;
  className?: string;
}) {
  const still = useReducedMotion();
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (still) return setAt(words.length);
    setAt(0);
    const timer = setInterval(() => setAt(progress() * words.length), 80);
    return () => clearInterval(timer);
  }, [words, progress, still]);
  let from = 0;
  return (
    <Text className={className}>
      {words.split(/(?<=\s)/).map((word, i) => {
        const said = from <= at;
        from += word.length;
        return (
          <Text
            key={i}
            className={cn(className, !said && "text-foreground/45")}
          >
            {word}
          </Text>
        );
      })}
    </Text>
  );
}

/** What is said now, large; while neither speaks, what the talk waits for, small. */
function Words({
  talk,
  talks,
  large,
  start,
}: Own & { large?: boolean; start?: boolean }) {
  const words =
    !talk.error && (talk.turn === "speaking" || talk.turn === "sending")
      ? talk.words
      : undefined;
  const long = (words?.length ?? 0) > (large ? 90 : 70);
  const step = start
    ? "text-[16px] leading-[23px]"
    : large
      ? long
        ? "text-[25px] leading-[33px]"
        : "text-[31px] leading-[39px]"
      : long
        ? "text-[19px] leading-[26px]"
        : "text-[23px] leading-[31px]";
  const place = start ? "" : "text-center";
  return (
    <Animated.View
      key={words ?? talk.turn}
      entering={FadeIn.duration(260)}
      accessibilityLiveRegion="polite"
    >
      {words && talk.turn === "speaking" ? (
        <Said
          words={words}
          progress={talks.progress}
          className={cn(step, place)}
        />
      ) : (
        <Text
          className={cn(
            place,
            words ? step : "text-[16px] leading-[23px]",
            talk.error
              ? "text-destructive"
              : talk.asks && talkOpen(talk)
                ? "text-attention"
                : words
                  ? "text-human-foreground"
                  : "text-muted-foreground",
          )}
        >
          {words ??
            (talk.turn === "hearing" && talkOpen(talk) ? " " : talkState(talk))}
        </Text>
      )}
    </Animated.View>
  );
}

/** What one can do about what the words say. */
export function TalkHelp({ start }: { start?: boolean } = {}) {
  const talk = useTalk();
  const talks = useTalks();
  const open = useOpenSession();
  const router = useRouter();
  const waits = open?.chat.sessions.find((one) => one.id === talk?.waits);
  if (!talk || !talks || !(talk.error || waits)) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        talk.error?.blocked
          ? void Linking.openSettings().catch(() => {})
          : talk.error
            ? talks.start(talk.session)
            : router.push(`/session/${waits!.id}`)
      }
      className={cn(
        "h-11 justify-center rounded-full px-4 active:bg-accent",
        start ? "-ml-1 self-start" : "self-center",
      )}
    >
      <Text
        numberOfLines={1}
        className={cn(
          "text-[15px]",
          talk.error ? "font-medium" : "text-attention",
        )}
      >
        {talk.error?.blocked
          ? "Open settings"
          : talk.error
            ? "Try again"
            : `${waits!.title} waits for you`}
      </Text>
    </Pressable>
  );
}

/** What a talk drawn as something tells of its session. */
interface Told {
  doing?: string;
  stops?: TalkStop[];
  /** Whom one talks with. */
  name: string;
}
/** Those whose words begin at the left. */
const STARTS = new Set(["words", "track", "signal"]);
function FigureActs({
  figure,
  talk,
  talks,
  grow,
}: Own & { figure: string; grow?: boolean }) {
  return (
    <View
      className={cn(
        "flex-row items-center gap-2",
        STARTS.has(figure) ? "-ml-3 self-start" : "self-center",
      )}
    >
      <Silence talk={talk} talks={talks} />
      <Mute talk={talk} talks={talks} />
      <Act
        icon={grow ? Maximize2Icon : Minimize2Icon}
        label={grow ? "Make it larger" : "Back to the conversation"}
        onPress={() => setTalkLook(grow ? "stage" : "presence")}
      />
      <End talks={talks} />
    </View>
  );
}

/** As a presence: over the box, with the words large under the conversation. */
export function PresenceDock({
  working,
  ...told
}: { working: boolean } & Told) {
  const talk = useTalk();
  const talks = useTalks();
  const figure = useTalkFigure();
  if (!talk || !talks) return null;
  if (figure !== "orb")
    return (
      <View
        nativeID="talk-dock"
        accessibilityLabel="Talk"
        className="gap-1 px-2.5 pt-4 pb-1"
      >
        <Figure
          {...told}
          kind={figure}
          place="dock"
          narrow
          talk={talk}
          talks={talks}
          working={working}
          help={<TalkHelp start={STARTS.has(figure)} />}
        />
        <FigureActs figure={figure} talk={talk} talks={talks} grow />
      </View>
    );
  return (
    <View
      nativeID="talk-dock"
      accessibilityLabel="Talk"
      className="items-center px-3 pt-4 pb-3"
    >
      <View className="min-h-16 items-center justify-end px-3 pb-4">
        <Words talk={talk} talks={talks} />
        <TalkHelp />
      </View>
      <View className="flex-row items-center">
        <Silence talk={talk} talks={talks} />
        <Mute talk={talk} talks={talks} />
        <View className="mx-4">
          <Presence
            talk={talk}
            talks={talks}
            size={116}
            working={working}
            onPress={talk.turn === "speaking" ? talks.skip : undefined}
          />
        </View>
        <Act
          icon={Maximize2Icon}
          label="Make it larger"
          onPress={() => setTalkLook("stage")}
        />
        <End talks={talks} />
      </View>
    </View>
  );
}

/** As a scene: the conversation steps aside for whoever speaks. */
export function TalkStage({
  working,
  doing,
  aside,
  stops,
  name,
}: {
  working: boolean;
  aside?: ReactNode;
} & Told) {
  const talk = useTalk();
  const talks = useTalks();
  const [tall, setTall] = useState(600);
  const figure = useTalkFigure();
  if (!talk || !talks) return null;
  if (figure !== "orb")
    return (
      <Animated.View
        entering={FadeIn.duration(280)}
        nativeID="talk-stage"
        accessibilityLabel="Talk"
        onLayout={(event) => setTall(event.nativeEvent.layout.height)}
        className="absolute inset-0 z-10 bg-background px-5"
      >
        <View className="min-h-0 flex-1 justify-center pt-4">
          <Figure
            kind={figure}
            place="stage"
            narrow
            tall={tall - 76}
            talk={talk}
            talks={talks}
            working={working}
            doing={doing}
            stops={stops}
            name={name}
            aside={aside}
            help={
              <TalkHelp start={STARTS.has(figure) && figure !== "signal"} />
            }
          />
        </View>
        <View className="pt-3 pb-2">
          <FigureActs figure={figure} talk={talk} talks={talks} />
        </View>
      </Animated.View>
    );
  const quiet = talk.turn === "listening" || talk.turn === "hearing";
  const size = Math.round(
    aside
      ? Math.min(132, Math.max(84, tall * 0.2))
      : Math.min(248, Math.max(88, tall - 236)),
  );
  return (
    <Animated.View
      entering={FadeIn.duration(280)}
      nativeID="talk-stage"
      accessibilityLabel="Talk"
      onLayout={(event) => setTall(event.nativeEvent.layout.height)}
      className="absolute inset-0 z-10 items-center bg-background px-5"
    >
      <View
        className={cn(
          "w-full min-h-0 flex-1 items-center justify-center pt-4",
          aside ? "gap-5" : "gap-9",
        )}
      >
        <Presence
          talk={talk}
          talks={talks}
          size={size}
          working={working}
          onPress={talk.turn === "speaking" ? talks.skip : undefined}
        />
        <View className={cn("w-full items-center gap-2", !aside && "min-h-30")}>
          <Words talk={talk} talks={talks} large />
          {quiet && working && doing && !talk.asks ? (
            <Text numberOfLines={1} className="text-[15px] text-faint">
              {doing}
            </Text>
          ) : null}
          <TalkHelp />
        </View>
        {aside ? (
          <Animated.View
            entering={FadeInDown.duration(320)}
            className="min-h-0 w-full shrink"
          >
            <ScrollView>{aside}</ScrollView>
          </Animated.View>
        ) : null}
      </View>
      <View className="flex-row items-center gap-3 pt-3 pb-2">
        <Silence talk={talk} talks={talks} />
        <Mute talk={talk} talks={talks} />
        <Act
          icon={Minimize2Icon}
          label="Back to the conversation"
          onPress={() => setTalkLook("presence")}
        />
        <End talks={talks} />
      </View>
    </Animated.View>
  );
}

/** Beside the box: the light where the microphone was. */
export function TalkBeside({ working }: { working: boolean }) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  return (
    <View nativeID="talk-row" accessibilityLabel="Talk">
      <Presence
        talk={talk}
        talks={talks}
        size={54}
        working={working}
        onPress={talk.turn === "speaking" ? talks.skip : undefined}
      />
    </View>
  );
}
/** What one does with it, in the box's own row. */
export function TalkActs({ few }: { few?: boolean }) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  return (
    <View className="flex-row items-center">
      {few ? null : <Silence talk={talk} talks={talks} size={38} />}
      <Mute talk={talk} talks={talks} size={38} />
      <End talks={talks} size={38} />
    </View>
  );
}

/** Where the companion was left, for every screen. */
let place = { right: 14, bottom: 252 };
/** The light alone, where its person puts it: with them on every screen, its words beside it. */
export function TalkCompanion() {
  const talk = useTalk();
  const talks = useTalks();
  const look = useTalkLook();
  const open = useOpenSession();
  const router = useRouter();
  const path = usePathname();
  const window = useWindowDimensions();
  const [at, setAt] = useState(place);
  const now = useRef(at);
  now.current = at;
  const room = useRef(window);
  room.current = window;
  const act = useRef<() => void>(undefined);
  const [drag] = useState(() => {
    let from = place;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        from = now.current;
      },
      onPanResponderMove: (_, { dx, dy }) =>
        setAt({
          right: Math.min(
            room.current.width - 104,
            Math.max(6, from.right - dx),
          ),
          bottom: Math.min(
            room.current.height - 220,
            Math.max(96, from.bottom - dy),
          ),
        }),
      onPanResponderRelease: (_, { dx, dy }) => {
        place = now.current;
        if (Math.hypot(dx, dy) < 6) act.current?.();
      },
    });
  });
  const session = open?.chat.sessions.find((one) => one.id === talk?.session);
  // In its own session it sits beside the box: on a phone it would cover what one reads.
  if (
    !talk ||
    !talks ||
    !session ||
    look !== "companion" ||
    path === `/session/${session.id}`
  )
    return null;
  act.current = () => {
    if (talk.turn === "speaking") talks.skip();
  };
  const left = at.right < window.width / 2;
  const tells = talk.turn !== "hearing";
  return (
    <View
      nativeID="talk-companion"
      accessibilityLabel={`Talk with ${session.title}`}
      pointerEvents="box-none"
      style={{ position: "absolute", right: at.right, bottom: at.bottom }}
      className="z-40 items-center gap-1.5"
    >
      <View {...drag.panHandlers}>
        <Presence
          talk={talk}
          talks={talks}
          size={92}
          working={session.activity === "working"}
        />
      </View>
      <View className="flex-row items-center rounded-full border border-border bg-popover p-0.5 shadow-sm">
        <Mute talk={talk} talks={talks} size={38} />
        <Act
          size={38}
          icon={CornerDownLeftIcon}
          label={`Go to ${session.title}`}
          onPress={() => router.push(`/session/${session.id}`)}
        />
        <End talks={talks} size={38} />
      </View>
      {tells || talk.waits || talk.error ? (
        <Animated.View
          entering={FadeIn.duration(200)}
          style={{
            // Over it, towards the middle: wherever it is put, the words stay on the screen.
            position: "absolute",
            bottom: 146,
            width: 236,
            ...(left ? { right: 0 } : { left: 0 }),
          }}
          className={cn(
            "gap-1 rounded-2xl border border-border bg-popover px-4 py-3 shadow-sm",
            left ? "rounded-br-md" : "rounded-bl-md",
          )}
        >
          <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
            {session.title}
          </Text>
          {tells ? <Words talk={talk} talks={talks} start /> : null}
          <TalkHelp />
        </Animated.View>
      ) : null}
    </View>
  );
}
