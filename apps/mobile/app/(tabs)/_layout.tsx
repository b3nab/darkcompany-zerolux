import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { Redirect } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useMeetings, useExtensions, waitingRows } from "@zerolux/chat";
import { badge, useTabBarLook } from "@/components/tab-bar";
import { useKernel, useSession } from "../../src/kernel";
import { useMe } from "../../src/me";
import { useProposalNotices, useSessionNotices } from "../../src/notices";

export default function TabsLayout() {
  const { url } = useKernel();
  if (url === undefined) return null;
  return url ? <Connected /> : <Redirect href="/connect" />;
}

/** The places one goes to most, in the desktop's order; the others are under More. */
function Connected() {
  const { chat, actors, capabilities, url } = useSession();
  const { me } = useMe();
  useSessionNotices();
  useProposalNotices();
  const look = useTabBarLook();
  const { meetings } = useMeetings(capabilities.includes("meetings-v1"));
  const { extensions } = useExtensions(url);
  const waits = me ? waitingRows(chat, actors, me.id, meetings).length : 0;
  const proposed = extensions?.filter((one) => one.proposed_by).length ?? 0;
  const label = useFittedLabels();
  return (
    <NativeTabs {...look}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>{label("Home")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "house", selected: "house.fill" }}
          md="home"
        />
        {badge(waits)}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="conversations">
        <NativeTabs.Trigger.Label>
          {label("Conversations")}
        </NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{
            default: "bubble.left.and.bubble.right",
            selected: "bubble.left.and.bubble.right.fill",
          }}
          md="forum"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="people">
        <NativeTabs.Trigger.Label>{label("People")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "person.2", selected: "person.2.fill" }}
          md="group"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="more">
        <NativeTabs.Trigger.Label>{label("More")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "square.grid.2x2", selected: "square.grid.2x2.fill" }}
          md="apps"
        />
        {badge(proposed)}
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

/**
 * On iOS 26 the system's tab bar fits each tab's label once, as the bar is first laid out,
 * and the tabs not yet opened get theirs too late for it: they stay cut short and low until
 * each is opened (react-native-screens #4749, #5107). A label given once the bar is there is
 * fitted: so on iOS the labels come a moment after their icons.
 */
function useFittedLabels() {
  const [there, setThere] = useState(Platform.OS !== "ios");
  useEffect(() => {
    if (there) return;
    const laid = setTimeout(() => setThere(true), 250);
    return () => clearTimeout(laid);
  }, [there]);
  return (label: string) => (there ? label : "");
}
