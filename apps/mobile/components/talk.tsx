import { usePathname, useRouter } from "expo-router";
import {
  AudioLinesIcon,
  MicIcon,
  MicOffIcon,
  SkipForwardIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  talkOpen,
  TalksContext,
  talkState,
  useTalk,
  useTalks,
} from "@zerolux/chat";
import type { Talk, Talks } from "@zerolux/chat";
import { HarnessMark } from "@/components/harness-mark";
import { ActorMark } from "@/components/member";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { createTalks } from "@/src/talk-engine";
import { useTalkLook } from "@/src/talk-look";
import { Presence } from "@/components/talk-orb";
import { useReducedMotion } from "react-native-reanimated";
import { useOpenSession } from "@/src/kernel";

/** The workspace's talks, for every screen of it. */
export function TalksProvider({ children }: { children: ReactNode }) {
  const [talks] = useState(createTalks);
  return <TalksContext value={talks}>{children}</TalksContext>;
}

const BARS = 30;

/** Levels as they come, the newest last. */
function useLevels(level: () => number, count: number, moves: boolean) {
  const still = useReducedMotion();
  const [levels, setLevels] = useState<number[]>(() => Array(count).fill(0));
  useEffect(() => {
    if (!moves) return setLevels(Array(count).fill(0));
    const timer = setInterval(
      () => setLevels((all) => [...all.slice(1), level()]),
      still ? 400 : 80,
    );
    return () => clearInterval(timer);
  }, [level, count, moves, still]);
  return levels;
}

/** The person's voice as it is heard. */
function Voice({ level }: { level: () => number }) {
  const levels = useLevels(level, BARS, true);
  return (
    <View
      aria-hidden
      className="h-6 flex-1 flex-row items-center justify-end gap-[3px] overflow-hidden"
    >
      {levels.map((at, i) => (
        <View
          key={i}
          className="w-[3px] rounded-full bg-human"
          style={{ height: Math.max(3, at * 24) }}
        />
      ))}
    </View>
  );
}

/** Who has the turn: the person's light, or the session's. */
function Sign({ talk, level }: { talk: Talk; level: () => number }) {
  const moves = talk.turn === "speaking" || talk.turn === "hearing";
  const levels = useLevels(level, 1, moves);
  const at = levels[0] ?? 0;
  return (
    <View
      aria-hidden
      className="h-5 w-6 flex-row items-center justify-center gap-[3px]"
    >
      {[0.6, 1, 0.8, 0.5].map((share, i) => (
        <View
          key={i}
          className={cn(
            "w-[3px] rounded-full",
            talk.turn === "speaking"
              ? "bg-agent"
              : talkOpen(talk)
                ? "bg-human"
                : "bg-faint",
          )}
          style={{ height: moves ? Math.max(5, at * share * 20) : 5 }}
        />
      ))}
    </View>
  );
}

function Act({
  icon: Icon,
  label,
  selected,
  tone = "--color-muted-foreground",
  className,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  selected?: boolean;
  tone?: string;
  className?: string;
  onPress: () => void;
}) {
  const color = String(useCSSVariable(tone));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
      className={cn(
        "size-10 items-center justify-center rounded-full active:bg-accent",
        className,
      )}
    >
      <Icon color={color} size={20} strokeWidth={1.6} />
    </Pressable>
  );
}

function Acts({
  talk,
  talks,
  few,
}: {
  talk: Talk;
  talks: Talks;
  /** In little room: the microphone and the end. */
  few?: boolean;
}) {
  const closed = talk.muted;
  const ready = !talk.error && talk.turn !== "opening" && talk.turn !== "lost";
  return (
    <View className="flex-row items-center">
      {talk.error ? (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            talk.error?.blocked
              ? void Linking.openSettings().catch(() => {})
              : talks.start(talk.session)
          }
          className="h-10 justify-center rounded-full px-2.5 active:bg-accent"
        >
          <Text className="text-[14px] font-medium">
            {talk.error.blocked ? "Settings" : "Try again"}
          </Text>
        </Pressable>
      ) : null}
      {talk.turn === "speaking" && !few ? (
        <Act icon={SkipForwardIcon} label="Stop reading" onPress={talks.skip} />
      ) : null}
      {ready ? (
        <>
          <Act
            icon={closed ? MicOffIcon : MicIcon}
            label={closed ? "Unmute" : "Mute"}
            selected={closed}
            tone={talk.muted ? "--color-destructive" : undefined}
            className={talk.muted ? "bg-destructive/10" : undefined}
            onPress={() => talks.mute(!closed)}
          />
          {few ? null : (
            <Act
              icon={talk.silent ? VolumeXIcon : Volume2Icon}
              label={talk.silent ? "Read answers aloud" : "Only write answers"}
              selected={talk.silent}
              tone={talk.silent ? "--color-foreground" : undefined}
              className={talk.silent ? "bg-foreground/8" : undefined}
              onPress={() => talks.silence(!talk.silent)}
            />
          )}
        </>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="End the talk"
        accessibilityHint="Its work goes on"
        onPress={talks.end}
        className="h-10 justify-center rounded-full px-2.5 active:bg-destructive/10"
      >
        <Text className="text-[14.5px] font-medium text-destructive">End</Text>
      </Pressable>
    </View>
  );
}

/** What is heard or said now; while neither speaks, what the talk does. */
function Now({
  talk,
  level,
  calm,
}: {
  talk: Talk;
  level: () => number;
  /** What is said shows in the conversation, and not here. */
  calm?: boolean;
}) {
  if (talk.turn === "hearing" && talkOpen(talk) && !calm)
    return <Voice level={level} />;
  const words =
    !calm &&
    !talk.error &&
    (talk.turn === "speaking" || talk.turn === "sending")
      ? talk.words
      : undefined;
  const asks = talk.asks && talkOpen(talk);
  return (
    <Text
      accessibilityLiveRegion="polite"
      numberOfLines={2}
      className={cn(
        "flex-1 text-[14.5px] leading-[19px]",
        words
          ? talk.turn === "sending" && "text-muted-foreground"
          : talk.error
            ? "text-destructive"
            : asks
              ? "text-attention"
              : !talkOpen(talk) && "text-muted-foreground",
      )}
    >
      {words ?? talkState(talk)}
    </Text>
  );
}

/** A talk in the box of its session, over the words one writes. */
export function TalkRow({ calm }: { calm?: boolean }) {
  const talk = useTalk();
  const talks = useTalks();
  if (!talk || !talks) return null;
  return (
    <View
      nativeID="talk-row"
      accessibilityLabel="Talk"
      className="min-h-14 flex-row items-center gap-2.5 border-b border-border py-1.5 pr-2 pl-3.5"
    >
      <Sign talk={talk} level={talks.level} />
      <Now talk={talk} level={talks.level} calm={calm} />
      <Acts talk={talk} talks={talks} />
    </View>
  );
}

/** In the conversation's own end, one's words as they are said: where they will be written. */
export function TalkTurn({ session }: { session: string }) {
  const talk = useTalk();
  const talks = useTalks();
  const look = useTalkLook();
  if (!talks || talk?.session !== session || look !== "page") return null;
  if (talk.turn !== "hearing" && talk.turn !== "sending") return null;
  return (
    <View nativeID="talk-turn" className="mt-4 w-full items-end">
      <View className="min-h-12 w-3/4 flex-row items-center rounded-3xl border border-dashed border-human/50 px-4 py-3">
        {talk.turn === "hearing" ? (
          <Voice level={talks.level} />
        ) : (
          <Text className="text-[16px] text-muted-foreground">
            {talk.words}
          </Text>
        )}
      </View>
    </View>
  );
}

/** Under the bar of every other screen: the talk goes on, and a tap goes back to it. */
export function TalkAway() {
  const talk = useTalk();
  const talks = useTalks();
  const open = useOpenSession();
  const router = useRouter();
  const path = usePathname();
  const look = useTalkLook();
  const session = open?.chat.sessions.find((one) => one.id === talk?.session);
  if (
    !talk ||
    !talks ||
    !session ||
    // A card is there whatever is open.
    (path === `/session/${session.id}` && look !== "card")
  )
    return null;
  const agent = open?.actors.find((one) => one.id === session.actor_id);
  return (
    <View
      nativeID="talk-away"
      className="mx-3 mb-2 min-h-14 flex-row items-center gap-1 rounded-2xl border border-border bg-card py-1 pr-1.5 pl-3"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Back to ${session.title}`}
        onPress={() => router.push(`/session/${session.id}`)}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2.5"
      >
        {look === "card" || look === "presence" ? (
          <Presence talk={talk} talks={talks} size={40} />
        ) : (
          <Sign talk={talk} level={talks.level} />
        )}
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-1.5">
            {agent ? (
              <ActorMark kind="agent" name={agent.name} size="xs" />
            ) : (
              <HarnessMark harness={session.harness} size={14} />
            )}
            <Text numberOfLines={1} className="shrink text-[14px] font-medium">
              {session.title}
            </Text>
          </View>
          <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
            {(talk.turn === "speaking" && talk.words) || talkState(talk)}
          </Text>
        </View>
      </Pressable>
      <Acts talk={talk} talks={talks} few />
    </View>
  );
}

/** Starts talking, where one would write. */
export function TalkStart({
  start,
  label = "Talk",
}: {
  start: () => void;
  label?: string;
}) {
  const color = String(useCSSVariable("--color-muted-foreground"));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={start}
      hitSlop={4}
      className="size-10 items-center justify-center rounded-full active:bg-accent"
    >
      <AudioLinesIcon color={color} size={20} strokeWidth={1.5} />
    </Pressable>
  );
}

/** Starts talking with a session, or brings here the talk under way with another. */
export function TalkButton({ session }: { session: string }) {
  const talks = useTalks();
  const talk = useTalk();
  if (!talks || talk?.session === session) return null;
  return (
    <TalkStart
      label={talk ? "Talk here" : "Talk"}
      start={() => talks.start(session)}
    />
  );
}
