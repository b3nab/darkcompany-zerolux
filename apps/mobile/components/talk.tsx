import { usePathname, useRouter } from "expo-router";
import { AudioLinesIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  TalksContext,
  talkState,
  trackOf,
  useTalk,
  useTalks,
} from "@zerolux/chat";
import type { Talk } from "@zerolux/chat";
import { HarnessMark } from "@/components/harness-mark";
import { ActorMark } from "@/components/member";
import { Text } from "@/components/ui/text";
import { createTalks } from "@/src/talk-engine";
import { useTalkLook } from "@/src/talk-look";
import { TalkActs, TalkCompanion } from "@/components/talk-looks";
import { Presence } from "@/components/talk-orb";
import { useReducedMotion } from "react-native-reanimated";
import { useOpenSession } from "@/src/kernel";

/** The workspace's talks, for every screen of it. */
export function TalksProvider({ children }: { children: ReactNode }) {
  const [talks] = useState(createTalks);
  // Kept from its start, whatever it is drawn as.
  if (talks) trackOf(talks);
  return (
    <TalksContext value={talks}>
      {children}
      <TalkCompanion />
    </TalksContext>
  );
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
          style={{ height: Math.max(3, at * 24), opacity: at ? 1 : 0.28 }}
        />
      ))}
    </View>
  );
}

/** In the conversation's own end, one's words as they are said: where they will be written. */
export function TalkTurn({ session }: { session: string }) {
  const talk = useTalk();
  const talks = useTalks();
  const look = useTalkLook();
  if (
    !talks ||
    talk?.session !== session ||
    (look !== "page" && look !== "companion")
  )
    return null;
  if (talk.turn !== "hearing" && talk.turn !== "sending") return null;
  return (
    <View nativeID="talk-turn" className="mt-4 w-full items-end">
      <View className="min-h-12 max-w-[85%] flex-row items-center rounded-3xl bg-foreground/6 px-4 py-3">
        {talk.turn === "hearing" ? (
          <View className="w-36 flex-row">
            <Voice level={talks.level} />
          </View>
        ) : (
          <Text className="text-[16px]">{talk.words}</Text>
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
    // A companion is there whatever is open.
    look === "companion" ||
    path === `/session/${session.id}`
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
        <Presence talk={talk} talks={talks} size={40} />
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
      <TalkActs few />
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
