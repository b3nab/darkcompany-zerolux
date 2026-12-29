import { useEffect, useState } from "react";
import { AppState, Linking, View } from "react-native";
import { Switch } from "@/components/switch";
import * as Notifications from "expo-notifications";
import { Page, Section } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { noticeChoice } from "../../src/notices";

/** What this phone tells you, through its notifications. */
export default function DeviceNotices() {
  const choice = noticeChoice.use();
  const [permission, setPermission] =
    useState<Notifications.NotificationPermissionsStatus>();
  useEffect(() => {
    const read = () =>
      void Notifications.getPermissionsAsync().then(setPermission);
    read();
    // Back from the phone's Settings, the answer may have changed.
    const watch = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
    });
    return () => watch.remove();
  }, []);
  return (
    <Page title="Notifications">
      {permission ? (
        <Section>
          {permission.granted ? (
            (
              [
                ["asks", "When a session asks or fails"],
                ["finished", "When a session finishes"],
              ] as const
            ).map(([key, label]) => (
              <View key={key} className="flex-row items-center gap-3 px-4 py-3">
                <Text className="flex-1 text-base">{label}</Text>
                <Switch
                  accessibilityLabel={label}
                  value={choice[key]}
                  onValueChange={(on) =>
                    noticeChoice.set({ ...choice, [key]: on })
                  }
                />
              </View>
            ))
          ) : (
            <View className="items-start gap-3 px-4 py-3">
              {permission.canAskAgain ? null : (
                <Text className="text-[15px] text-muted-foreground">
                  Notifications for ZeroLux are off in the phone's Settings.
                </Text>
              )}
              <Button
                size="sm"
                onPress={() =>
                  void (permission.canAskAgain
                    ? Notifications.requestPermissionsAsync().then(
                        setPermission,
                      )
                    : Linking.openSettings())
                }
              >
                <Text>
                  {permission.canAskAgain
                    ? "Allow notifications"
                    : "Open Settings"}
                </Text>
              </Button>
            </View>
          )}
        </Section>
      ) : null}
    </Page>
  );
}
