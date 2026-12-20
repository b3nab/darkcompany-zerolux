import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { Redirect } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { homeLabel, unreadIn } from "@zerolux/chat";
import { badge, useTabBarLook } from "@/components/tab-bar";
import { useKernel, useSession } from "../../src/kernel";
import { useProposalNotices, useSessionNotices } from "../../src/notices";

export default function TabsLayout() {
  const { url } = useKernel();
  if (url === undefined) return null;
  return url ? <Connected /> : <Redirect href="/connect" />;
}

/** The system tab bar shows a badge for unread chats. */
function Connected() {
  const { chat } = useSession();
  useSessionNotices();
  useProposalNotices();
  const look = useTabBarLook();
  const unread = chat.conversations.filter(
    (c) => c.kind !== "thread" && unreadIn(c) > 0,
  ).length;
  const home = homeLabel();
  const night = home === "Tonight";
  const label = useFittedLabels();
  return (
    <NativeTabs {...look}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>{label(home)}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={night ? "moon.stars" : "sun.max"}
          md={night ? "dark_mode" : "light_mode"}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="console">
        <NativeTabs.Trigger.Label>{label("Console")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "terminal", selected: "terminal.fill" }}
          md="terminal"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="agents">
        <NativeTabs.Trigger.Label>{label("Agents")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "cpu", selected: "cpu.fill" }}
          md="smart_toy"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="chats">
        <NativeTabs.Trigger.Label>{label("Chats")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{
            default: "bubble.left.and.bubble.right",
            selected: "bubble.left.and.bubble.right.fill",
          }}
          md="forum"
        />
        {badge(unread)}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="more">
        <NativeTabs.Trigger.Label>{label("More")}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="ellipsis" md="more_horiz" />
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
