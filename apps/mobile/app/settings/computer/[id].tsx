import { useLocalSearchParams, useRouter } from "expo-router";
import { ChevronRightIcon, KeyRoundIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Alert, Switch, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { errorMessage, hostState } from "@zerolux/chat";
import { Page, Rename, Row, Section } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useSession } from "../../../src/kernel";
import { useMe } from "../../../src/me";

/**
 * One of the computers that run the workspace's sessions, each a person's: on yours only you
 * start and see sessions, unless you open it to the others, who then run their own there with
 * their own harness accounts.
 */
export default function Computer() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { workspace, hosts } = useSession();
  const { me } = useMe();
  const router = useRouter();
  const faint = String(useCSSVariable("--color-faint"));
  const [error, setError] = useState("");
  const host = hosts.hosts?.find((h) => h.id === id);
  // Removed, from here or elsewhere: its page closes.
  const gone = Boolean(hosts.hosts && !host);
  useEffect(() => {
    if (gone) router.back();
  }, [gone, router]);
  if (!host) return <Page title="Computer">{null}</Page>;
  const mine = host.person_id === me?.id;
  const person = workspace?.actors.find((a) => a.id === host.person_id)?.name;
  const act = (work: () => Promise<unknown>) => {
    setError("");
    work().catch((e: unknown) => setError(errorMessage(e)));
  };
  return (
    <Page
      title={host.name}
      subtitle={[
        mine ? "Yours" : (person ?? "Someone's"),
        hostState(host),
        mine ? null : host.open ? "open" : "closed",
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      {error || hosts.error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error || hosts.error}
        </Text>
      ) : null}
      {host.here && (mine || host.open) ? (
        <Section>
          <Row
            icon={KeyRoundIcon}
            label={mine ? "Accounts" : "Your accounts"}
            onPress={() => router.push(`/accounts/${host.id}`)}
            trailing={
              <ChevronRightIcon color={faint} size={18} strokeWidth={1.5} />
            }
          />
        </Section>
      ) : null}
      {mine ? (
        <>
          <Section>
            <View className="flex-row items-center gap-3 px-4 py-3">
              <Text className="flex-1 text-base">Open to people</Text>
              <Switch
                accessibilityLabel="Open to people"
                value={host.open}
                onValueChange={(open) =>
                  act(() => hosts.change(host.id, { open }))
                }
              />
            </View>
          </Section>
          <Rename
            name={host.name}
            label="Computer name"
            maxLength={100}
            save={(name) => hosts.change(host.id, { name })}
          />
        </>
      ) : null}
      {mine && !host.here ? (
        <Button
          variant="ghost"
          onPress={() =>
            Alert.alert(`Remove ${host.name}?`, undefined, [
              { text: "Cancel", style: "cancel" },
              {
                text: "Remove",
                style: "destructive",
                onPress: () => act(() => hosts.remove(host.id)),
              },
            ])
          }
        >
          <Text className="text-destructive">Remove</Text>
        </Button>
      ) : null}
    </Page>
  );
}
