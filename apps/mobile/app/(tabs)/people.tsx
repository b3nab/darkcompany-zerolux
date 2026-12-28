import { useLocalSearchParams, useRouter } from "expo-router";
import { UserPlusIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { activeActors } from "@zerolux/chat";
import { MemberRow } from "@/components/member-row";
import { NewAgent } from "@/components/new-agent";
import { BarButton, Screen } from "@/components/screen";
import { Segmented } from "@/components/segmented";
import { Timeline } from "@/components/timeline";
import { WorkspaceButton } from "@/components/workspace-mark";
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
                <MemberRow actor={person} />
                {active
                  .filter((one) => one.owner_id === person.id)
                  .map((agent) => (
                    <MemberRow key={agent.id} actor={agent} under />
                  ))}
              </View>
            ))}
        </ScrollView>
      )}
    </Screen>
  );
}
