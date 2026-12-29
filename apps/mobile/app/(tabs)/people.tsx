import { LegendList } from "@legendapp/list/react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { UserPlusIcon } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { activeActors } from "@zerolux/chat";
import { MemberRow } from "@/components/member-row";
import { NewAgent } from "@/components/new-agent";
import { BarButton, Screen } from "@/components/screen";
import { Segmented } from "@/components/segmented";
import { Timeline } from "@/components/timeline";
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
  const people = useMemo(() => {
    const active = activeActors(actors);
    return active
      .filter((one) => one.kind === "human")
      .flatMap((person) => [
        person,
        ...active.filter((one) => one.owner_id === person.id),
      ]);
  }, [actors]);
  return (
    <Screen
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
        <LegendList
          style={{ flex: 1 }}
          data={people}
          keyExtractor={(actor) => actor.id}
          estimatedItemSize={60}
          contentContainerStyle={{ paddingBottom: 32 }}
          contentInsetAdjustmentBehavior="automatic"
          renderItem={({ item, index }) => (
            <View
              className={
                people[index + 1]?.kind !== "agent" ? "pb-3" : undefined
              }
            >
              <MemberRow actor={item} under={item.kind === "agent"} />
            </View>
          )}
        />
      )}
    </Screen>
  );
}
