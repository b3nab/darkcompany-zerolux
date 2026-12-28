import { useLocalSearchParams } from "expo-router";
import { RefreshCwIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import {
  errorMessage,
  headline,
  planTitle,
  providerNames,
  rereadSubscriptions,
  useSubscriptions,
} from "@zerolux/chat";
import { PlanWhole } from "@/components/plan";
import { BarButton, Screen } from "@/components/screen";
import { Segmented } from "@/components/segmented";
import { Text } from "@/components/ui/text";

/** The person's plans, one at a time, each told as its provider tells it. */
export default function Usage() {
  const { subscriptions: plans, error } = useSubscriptions();
  const { plan: asked } = useLocalSearchParams<{ plan?: string }>();
  const [chosen, choose] = useState(asked);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const read = () => {
    setReading(true);
    setFailed("");
    rereadSubscriptions()
      .catch((e: unknown) => setFailed(errorMessage(e)))
      .finally(() => {
        setNow(Date.now());
        setReading(false);
      });
  };
  const shown = plans?.find((one) => one.id === chosen) ?? plans?.[0];
  // Two of one provider go by their plan.
  const twice =
    new Set(plans?.map((p) => p.provider)).size < (plans?.length ?? 0);
  return (
    <Screen
      back
      title="Plans and usage"
      action={
        <BarButton icon={RefreshCwIcon} label="Read again" onPress={read} />
      }
    >
      <ScrollView
        contentContainerClassName="gap-6 pt-2 pb-14"
        refreshControl={
          <RefreshControl refreshing={reading} onRefresh={read} />
        }
      >
        {plans && plans.length > 1 && shown ? (
          <View className="px-4">
            <Segmented
              options={plans.map((one) => {
                const main = headline(one);
                return [
                  one.id,
                  twice ? planTitle(one) : providerNames[one.provider],
                  main && Math.round(main.percent),
                ];
              })}
              value={shown.id}
              choose={choose}
            />
          </View>
        ) : null}
        {failed || error ? (
          <Text className="px-5 text-[14px] text-destructive">
            {failed || error}
          </Text>
        ) : null}
        {shown ? <PlanWhole key={shown.id} plan={shown} now={now} /> : null}
        {plans?.length === 0 ? (
          <Text className="px-5 text-[15px] leading-[22px] text-muted-foreground">
            No subscription on this computer: sign in to Claude Code or Codex
            with yours, and it shows here.
          </Text>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
