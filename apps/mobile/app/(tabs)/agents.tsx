import { useRouter } from "expo-router";
import { Pressable, View } from "react-native";
import { agentRows } from "@zerolux/chat";
import type { AgentRow } from "@zerolux/chat";
import { FieldScroll } from "@/components/field-scroll";
import { ActorMark } from "@/components/member";
import { Eyebrow } from "@/components/meter";
import { AgentAsk, useDeciding } from "@/components/agent-ask";
import { NewAgent } from "@/components/new-agent";
import { Screen } from "@/components/screen";
import { WorkspaceButton } from "@/components/workspace-mark";
import { Text } from "@/components/ui/text";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

/** Each agent opens its thread at the session shown in its row. */
export default function Agents() {
  const { workspace, chat } = useSession();
  const { me } = useMe();
  const router = useRouter();
  const { busy, error, act } = useDeciding();
  if (!workspace)
    return (
      <Screen leading={<WorkspaceButton />} title="Agents">
        {null}
      </Screen>
    );
  const rows = agentRows(chat, workspace.actors, me?.id);
  // Its thread, at the chapter the row is about.
  const open = (row: AgentRow) =>
    router.push({
      pathname: "/agent/[id]",
      params: { id: row.actor.id, ...(row.opens && { session: row.opens }) },
    });
  const groups = [
    { title: "Working", rows: rows.working },
    { title: "Idle", rows: rows.idle },
  ];
  return (
    <Screen leading={<WorkspaceButton />} title="Agents" action={<NewAgent />}>
      <FieldScroll
        contentContainerClassName="gap-6 px-5 pb-10"
        contentInsetAdjustmentBehavior="automatic"
      >
        {error ? (
          <Text className="text-sm text-destructive">{error}</Text>
        ) : null}
        {!rows.working.length && !rows.idle.length ? (
          <Text className="text-sm text-muted-foreground">No agents yet.</Text>
        ) : null}
        {groups.map(({ title, rows: group }) =>
          group.length ? (
            <View key={title} className="gap-2.5">
              <Eyebrow>{title}</Eyebrow>
              <View className="rounded-md border border-border bg-card">
                {group.map((row, i) => (
                  <View
                    key={row.actor.id}
                    className={i > 0 ? "border-t border-border" : undefined}
                  >
                    <Pressable
                      onPress={() => open(row)}
                      accessibilityRole="button"
                      className="flex-row items-center gap-3 px-4 py-3 active:bg-accent"
                    >
                      <ActorMark
                        kind="agent"
                        name={row.actor.name}
                        id={row.actor.id}
                        tone={row.tone}
                        size="sm"
                      />
                      <View className="min-w-0 flex-1">
                        <Text
                          className="font-mono text-sm text-agent-foreground"
                          numberOfLines={1}
                        >
                          {row.actor.name}
                        </Text>
                        {!row.asks.length && row.line ? (
                          <Text
                            className="text-sm text-muted-foreground"
                            numberOfLines={1}
                          >
                            {row.line}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    {row.asks.map((ask) => (
                      <AgentAsk
                        key={ask.id}
                        approval={ask}
                        busy={busy}
                        act={act}
                      />
                    ))}
                  </View>
                ))}
              </View>
            </View>
          ) : null,
        )}
      </FieldScroll>
    </Screen>
  );
}
