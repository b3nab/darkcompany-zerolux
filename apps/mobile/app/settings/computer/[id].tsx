import { mirror } from "@/src/direction";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ChevronRightIcon, KeyRoundIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Alert, View } from "react-native";
import { Switch } from "@/components/switch";
import { useCSSVariable } from "uniwind";
import { errorMessage, hostState, useHostNetwork } from "@zerolux/chat";
import { Disclosure, Page, Rename, Row, Section } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useKernel, useSession } from "../../../src/kernel";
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
        <Text
          accessibilityRole="alert"
          className="text-[15px] text-destructive"
        >
          {error || hosts.error}
        </Text>
      ) : null}
      {host.here ? <Network hostId={host.id} mine={mine} act={act} /> : null}
      {host.here && (mine || host.open) ? (
        <Section>
          <Row
            icon={KeyRoundIcon}
            label={mine ? "Accounts" : "Your accounts"}
            onPress={() => router.push(`/accounts/${host.id}`)}
            trailing={
              <ChevronRightIcon
                style={mirror}
                color={faint}
                size={18}
                strokeWidth={1.5}
              />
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

/**
 * How the kernel's computer is reached from its networks: its person turns that on and off
 * here; what a restart of the kernel changes is shown, and changed where the kernel was started.
 */
function Network({
  hostId,
  mine,
  act,
}: {
  hostId: string;
  mine: boolean;
  act: (work: () => Promise<unknown>) => void;
}) {
  const { url } = useSession();
  const { here } = useKernel();
  const { network, change } = useHostNetwork(hostId, url);
  if (!network) return null;
  // Reached at its public address, this phone stays connected whatever the access.
  const stays =
    !!network.public_origin &&
    !!here &&
    new URL(network.public_origin).origin === new URL(here).origin;
  return (
    <Section title="Network">
      <View className="flex-row items-center gap-3 px-4 py-3">
        <Text className="flex-1 text-base">Network access</Text>
        <Switch
          accessibilityLabel="Network access"
          value={network.access}
          disabled={!mine || !network.changeable}
          onValueChange={(access) =>
            access || stays
              ? act(() => change({ access }))
              : Alert.alert(
                  "Turn off network access?",
                  "This phone disconnects.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Turn off",
                      style: "destructive",
                      onPress: () => act(() => change({ access: false })),
                    },
                  ],
                )
          }
        />
      </View>
      {network.interfaces.map((one) => (
        <Line
          key={one.name}
          label={one.name}
          values={one.addresses}
          served={network.access}
        />
      ))}
      {network.access && network.name ? (
        <Line label="Name" values={[network.name]} />
      ) : null}
      <Disclosure label="Advanced">
        <View className="pb-2">
          <Line label="Port" values={[String(network.port)]} />
          {network.public_origin ? (
            <Line label="Public web address" values={[network.public_origin]} />
          ) : null}
          {network.public_livekit_url ? (
            <Line
              label="Public call address"
              values={[network.public_livekit_url]}
            />
          ) : null}
        </View>
      </Disclosure>
    </Section>
  );
}

/**
 * A line of the network: what it names and its values, each whole, on the next line when the
 * name's has no room for it; an interface says whether it is served.
 */
function Line({
  label,
  values,
  served,
}: {
  label: string;
  values: string[];
  served?: boolean;
}) {
  return (
    <View
      className={cn(
        "flex-row flex-wrap items-center justify-end gap-x-3 px-4 py-1.5",
        served === false && "opacity-40",
      )}
    >
      <View className="mr-auto flex-row items-center gap-2">
        {served ? <View className="size-1.5 rounded-full bg-success" /> : null}
        <Text
          className={cn(
            "text-[14.5px] text-muted-foreground",
            served !== undefined && "font-mono text-foreground",
          )}
        >
          {label}
        </Text>
      </View>
      {values.map((value) => (
        <Text
          key={value}
          selectable
          className="max-w-full shrink text-right font-mono text-[13px] text-muted-foreground"
        >
          {value}
        </Text>
      ))}
    </View>
  );
}
