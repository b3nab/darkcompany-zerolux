import { Redirect } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { homeLabel, requestsFor, unreadIn, waitingChats } from "@zerolux/chat";
import { badge, useTabBarLook } from "@/components/tab-bar";
import { useKernel, useSession } from "../../src/kernel";
import { useMe } from "../../src/me";
import { useProposalNotices, useSessionNotices } from "../../src/notices";

export default function TabsLayout() {
  const { url } = useKernel();
  if (url === undefined) return null;
  return url ? <Connected /> : <Redirect href="/connect" />;
}

/**
 * The system's own tab bar (Liquid Glass on iOS, Material on Android): the home, the agents'
 * console, the agents, the chats, and the rest. What waits for you is counted on them: the
 * requests on the agents, who ask them.
 */
function Connected() {
  const { chat } = useSession();
  const { me } = useMe();
  useSessionNotices();
  useProposalNotices();
  const look = useTabBarLook();
  // The requests waiting for you: those of your sessions.
  const pending = requestsFor(chat, me?.id).length;
  const unread = chat.conversations.filter(
    (c) => c.kind !== "thread" && unreadIn(c) > 0,
  ).length;
  const waiting = waitingChats(
    chat.conversations,
    chat.approvals,
    chat.sessions,
  ).size;
  const home = homeLabel();
  const night = home === "Tonight";
  return (
    <NativeTabs {...look}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>{home}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={night ? "moon.stars" : "sun.max"}
          md={night ? "dark_mode" : "light_mode"}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="console">
        <NativeTabs.Trigger.Label>Console</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "terminal", selected: "terminal.fill" }}
          md="terminal"
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="agents">
        <NativeTabs.Trigger.Label>Agents</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "cpu", selected: "cpu.fill" }}
          md="smart_toy"
        />
        {badge(pending)}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="chats">
        <NativeTabs.Trigger.Label>Chats</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{
            default: "bubble.left.and.bubble.right",
            selected: "bubble.left.and.bubble.right.fill",
          }}
          md="forum"
        />
        {badge(waiting || unread)}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="more">
        <NativeTabs.Trigger.Label>More</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="ellipsis" md="more_horiz" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
