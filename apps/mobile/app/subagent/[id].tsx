import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  blockRuns,
  sessionBlocks,
  subagentName,
  useArrivals,
  useSessionEnd,
  useSessionEvents,
  useSessionSubagents,
} from "@zerolux/chat";
import type { BlockRun, SessionBlock } from "@zerolux/chat";
import { Screen } from "@/components/screen";
import { SessionRunView } from "@/components/session-blocks";
import { SessionFiles } from "@/components/local-files";
import { SubagentLinks, useSubagentLinks } from "@/components/subagents";
import { ChatList } from "@/components/ui/native";
import { Text } from "@/components/ui/text";
import { useSession } from "../../src/kernel";

/**
 * A subagent's work, as a session's reads: what it was asked, its reasoning, its tools and its
 * answer, turn by turn, followed while the session's record grows. One it started opens too.
 */
export default function SubagentPage() {
  const { id, agent } = useLocalSearchParams<{ id: string; agent: string }>();
  const { chat, url } = useSession();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const grown = useSessionEnd(focused ? id : "");
  const { events, error, more, earlier } = useSessionEvents(id, grown, agent);
  const blocks = useMemo(() => sessionBlocks(events), [events]);
  // A new tool can start another subagent. Words alone don't change the list.
  const { subagents } = useSessionSubagents(
    id,
    blocks.filter((block) => block.kind === "tool").length,
    url,
  );
  const subagent = subagents?.find((s) => s.id === agent);
  const runs = useMemo(() => blockRuns(blocks), [blocks]);
  const fresh = useArrivals(blocks);
  const links = useSubagentLinks(id, subagents);
  const folder = chat.sessions.find((s) => s.id === id)?.workspace;
  return (
    <Screen
      back
      title={subagent ? subagentName(subagent) : "Subagent"}
      subtitle={subagent?.description ?? subagent?.kind ?? undefined}
    >
      <SubagentLinks value={links}>
        <SessionFiles
          value={folder ? { sessionId: id, folder, kernel: url } : undefined}
        >
          <ChatList
            data={runs}
            keyExtractor={(run) => (run as BlockRun<SessionBlock>).key}
            renderItem={({ item }) => (
              <SessionRunView
                run={item as BlockRun<SessionBlock>}
                fresh={fresh}
              />
            )}
            contentContainerStyle={{
              gap: 14,
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 12,
              paddingBottom: 16 + insets.bottom,
            }}
            alignItemsAtEnd
            initialScrollAtEnd
            maintainScrollAtEnd
            onStartReached={more ? earlier : undefined}
            onStartReachedThreshold={0.4}
            ListEmptyComponent={
              <Text
                className={
                  error
                    ? "text-[15px] text-destructive"
                    : "text-[15px] text-faint"
                }
              >
                {error || "Nothing recorded yet."}
              </Text>
            }
          />
        </SessionFiles>
      </SubagentLinks>
    </Screen>
  );
}
