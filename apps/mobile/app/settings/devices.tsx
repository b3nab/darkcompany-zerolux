import { useEffect, useState } from "react";
import { View } from "react-native";
import { ago, deviceName, errorMessage } from "@zerolux/chat";
import type { AuthDevice } from "@zerolux/chat";
import { Page, Section } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useAuthentication } from "../../src/auth";

/**
 * Where you are signed in: this phone, which signs out here, and your other devices, which
 * can be signed out from here.
 */
export default function Devices() {
  const auth = useAuthentication();
  const [list, setList] = useState<{
    devices: AuthDevice[];
    current: string | null;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    if (!auth) return;
    try {
      setList(await auth.devices());
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    try {
      await work();
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
    // Read once on opening; signing a device out reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!auth?.identity) return null;
  // This phone first, then the others by their last use.
  const devices = [...(list?.devices ?? [])].sort(
    (a, b) =>
      Number(b.id === list?.current) - Number(a.id === list?.current) ||
      Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );
  return (
    <Page title="Devices">
      <Section>
        {devices.map((device, i) => {
          const here = device.id === list?.current;
          return (
            <View
              key={device.id}
              className={cn(
                "flex-row items-center gap-3 px-4 py-3",
                i > 0 && "border-t border-border",
              )}
            >
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-base">
                  {deviceName(device.userAgent)}
                </Text>
                <Text className="text-[15px] text-muted-foreground">
                  {here
                    ? "This device"
                    : `Last used ${ago(Date.parse(device.updatedAt))}`}
                </Text>
              </View>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || auth.busy}
                onPress={() =>
                  here
                    ? void auth.signOut()
                    : void act(() => auth.signOutDevice(device.token))
                }
              >
                <Text>Sign out</Text>
              </Button>
            </View>
          );
        })}
        {!list && !error ? (
          <Text className="px-4 py-3 text-[15px] text-muted-foreground">
            Loading…
          </Text>
        ) : null}
        {error || auth.error ? (
          <Text className="px-4 py-3 text-[15px] text-destructive">
            {error || auth.error}
          </Text>
        ) : null}
      </Section>
    </Page>
  );
}
