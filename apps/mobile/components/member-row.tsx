import { useRouter } from "expo-router";
import { ChevronRightIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  harnessLabels,
  memberTone,
  requestLine,
  sessionName,
} from "@zerolux/chat";
import type { Actor } from "@zerolux/chat";
import { ActorMark } from "@/components/member";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { mirror } from "@/src/direction";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

/** What a member does at this moment, in a line, and whether they wait for an answer. */
export function useDoing(actor: Actor) {
  const { chat, actors } = useSession();
  const { me } = useMe();
  const tone = memberTone(actor, me?.id, chat);
  const own = chat.sessions.filter((s) =>
    actor.kind === "agent"
      ? s.actor_id === actor.id
      : s.owner_id === actor.id && !s.actor_id,
  );
  const asks = chat.approvals.find(
    (a) =>
      a.status === "pending" &&
      own.some((session) => session.id === a.session_id),
  );
  const working = own.filter((s) => s.activity === "working");
  const line = asks
    ? requestLine(asks)
    : working.length > 1
      ? `Working on ${working.length} things`
      : working[0]
        ? working[0].title || sessionName(working[0], actors)
        : actor.kind === "human"
          ? tone === "on"
            ? "Here"
            : "Away"
          : actor.harness
            ? harnessLabels[actor.harness]
            : "Agent";
  return {
    tone,
    line,
    asks: !!asks,
    session: asks?.session_id ?? working[0]?.id,
  };
}

/** One of them, and what they do at this moment. */
export function MemberRow({ actor, under }: { actor: Actor; under?: boolean }) {
  const { me } = useMe();
  const router = useRouter();
  const faint = String(useCSSVariable("--color-faint"));
  const { tone, line, asks } = useDoing(actor);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/member/${actor.id}`)}
      className={cn(
        "min-h-15 flex-row items-center gap-3 pr-4 active:bg-accent",
        under ? "pl-9" : "pl-4",
      )}
    >
      <ActorMark kind={actor.kind} name={actor.name} tone={tone} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          numberOfLines={1}
          className={cn("text-[16px]", under ? "font-medium" : "font-semibold")}
        >
          {actor.name}
          {actor.id === me?.id ? (
            <Text className="text-[14px] text-faint">{"  you"}</Text>
          ) : null}
        </Text>
        <Text
          numberOfLines={1}
          className={cn(
            "text-[14px] text-muted-foreground",
            asks && "text-attention",
          )}
        >
          {line}
        </Text>
      </View>
      <ChevronRightIcon
        style={mirror}
        color={faint}
        size={17}
        strokeWidth={1.8}
      />
    </Pressable>
  );
}
