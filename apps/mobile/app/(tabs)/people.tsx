import { useLocalSearchParams, useRouter } from "expo-router";
import { ChevronRightIcon, UserPlusIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  activeActors,
  harnessLabels,
  memberTone,
  requestLine,
  sessionName,
} from "@zerolux/chat";
import type { Actor } from "@zerolux/chat";
import { ActorMark } from "@/components/member";
import { NewAgent } from "@/components/new-agent";
import { BarButton, Screen } from "@/components/screen";
import { Segmented } from "@/components/segmented";
import { Timeline } from "@/components/timeline";
import { WorkspaceButton } from "@/components/workspace-mark";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

type View_ = "people" | "activity";

/** Who is here: people, each one's agents under them and what they do now; or what everyone did and when. */
export default function People() {
  const { workspace, actors } = useSession();
  const { owner } = useMe();
  const router = useRouter();
  const { view: asked } = useLocalSearchParams<{ view?: string }>();
  const [view, setView] = useState<View_>(
    asked === "activity" ? "activity" : "people",
  );
  useEffect(() => {
    if (asked === "activity") setView("activity");
  }, [asked]);
  const active = activeActors(actors);
  return (
    <Screen
      leading={<WorkspaceButton />}
      title="People"
      action={
        <View className="flex-row">
          {owner ? (
            <BarButton
              icon={UserPlusIcon}
              label="Invite someone"
              onPress={() => router.push("/invites")}
            />
          ) : null}
          <NewAgent />
        </View>
      }
    >
      <View className="px-4 pb-2">
        <Segmented
          options={[
            ["people", "People"],
            ["activity", "Activity"],
          ]}
          value={view}
          choose={setView}
        />
      </View>
      {!workspace ? null : view === "activity" ? (
        <Timeline />
      ) : (
        <ScrollView
          contentContainerClassName="pb-8"
          contentInsetAdjustmentBehavior="automatic"
        >
          {active
            .filter((one) => one.kind === "human")
            .map((person) => (
              <View key={person.id} className="pb-3">
                <Member actor={person} />
                {active
                  .filter((one) => one.owner_id === person.id)
                  .map((agent) => (
                    <Member key={agent.id} actor={agent} under />
                  ))}
              </View>
            ))}
        </ScrollView>
      )}
    </Screen>
  );
}

/** One of them, and what they do at this moment. */
function Member({ actor, under }: { actor: Actor; under?: boolean }) {
  const { chat, actors } = useSession();
  const { me } = useMe();
  const router = useRouter();
  const faint = String(useCSSVariable("--color-faint"));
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
      <ChevronRightIcon color={faint} size={17} strokeWidth={1.8} />
    </Pressable>
  );
}
