import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { errorMessage, joinCommand, useHostJoining } from "@zerolux/chat";
import type { HostLink } from "@zerolux/chat";
import { Page, Section } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { useKernel, useSession } from "../../src/kernel";

/**
 * Adds one of your computers: a code, valid once for ten minutes, that ZeroLux there joins
 * with at this kernel's address, or its command line; then the computer as it comes online.
 */
export default function AddComputer() {
  const { hosts } = useSession();
  // The address the other computer reaches this kernel at; the code says which workspace.
  const address = useKernel().here ?? "";
  const router = useRouter();
  const muted = String(useCSSVariable("--color-muted-foreground"));
  const [name, setName] = useState("");
  const [made, setMade] = useState<HostLink>();
  const [byCommand, setByCommand] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const joining = useHostJoining(made, hosts.hosts, hosts.reload);
  // Removed before it joined, its code is done with.
  const link = made && (joining || !hosts.hosts) ? made : undefined;
  const online = Boolean(joining?.online);
  useEffect(() => {
    if (online)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [online]);
  async function make() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setMade(await hosts.link(name.trim() || undefined));
      setName("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const copy = (text: string) => (
    <Button
      size="sm"
      variant="outline"
      onPress={() => {
        void Clipboard.setStringAsync(text);
        void Haptics.selectionAsync();
      }}
    >
      <Text>Copy</Text>
    </Button>
  );
  const Chevron = byCommand ? ChevronDownIcon : ChevronRightIcon;
  return (
    <Page title="Add a computer">
      {link ? (
        <>
          <Section>
            <View className="gap-3 px-4 py-4">
              <View className="flex-row items-center gap-3">
                <Text
                  selectable
                  className="min-w-0 flex-1 font-mono text-[28px] leading-9 font-semibold tracking-[0.18em]"
                >
                  {link.code}
                </Text>
                {copy(link.code)}
              </View>
              <Text className="text-sm text-muted-foreground">
                On the other computer: ZeroLux › Join a Workspace…
              </Text>
              <Text selectable className="font-mono text-xs text-faint">
                {address}
              </Text>
              <Text
                accessibilityLiveRegion="polite"
                className="font-mono text-[11px] text-faint"
              >
                {online
                  ? "Online"
                  : joining?.joined
                    ? "Joined, offline"
                    : "Waiting to join… · valid 10 minutes"}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: byCommand }}
              onPress={() => setByCommand(!byCommand)}
              className="flex-row items-center gap-1.5 border-t border-border px-4 py-3 active:bg-accent"
            >
              <Chevron color={muted} size={16} strokeWidth={1.5} />
              <Text className="text-sm text-muted-foreground">
                Command line
              </Text>
            </Pressable>
            {byCommand ? (
              <View className="gap-2.5 px-4 pb-4">
                <View className="flex-row items-center gap-3">
                  <Text
                    selectable
                    className="min-w-0 flex-1 font-mono text-[13px] leading-5"
                  >
                    {joinCommand(address, link.code)}
                  </Text>
                  {copy(joinCommand(address, link.code))}
                </View>
                <Text className="text-sm text-muted-foreground">
                  Then run{" "}
                  <Text className="font-mono text-[13px] text-muted-foreground">
                    zerolux host run
                  </Text>
                  .
                </Text>
              </View>
            ) : null}
          </Section>
          <Button variant="outline" onPress={() => router.back()}>
            <Text>{online ? "Done" : "Close"}</Text>
          </Button>
        </>
      ) : (
        <>
          <Input
            accessibilityLabel="Computer name"
            placeholder="Computer name"
            value={name}
            onChangeText={setName}
            maxLength={100}
            editable={!busy}
            returnKeyType="done"
            onSubmitEditing={() => void make()}
          />
          <Button disabled={busy} onPress={() => void make()}>
            <Text>Make a code</Text>
          </Button>
        </>
      )}
      {error || hosts.error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {error || hosts.error}
        </Text>
      ) : null}
    </Page>
  );
}
