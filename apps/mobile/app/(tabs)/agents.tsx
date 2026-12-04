import { useRouter } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";
import { ago, agentRows, sessionName } from "@zerolux/chat";
import type { AgentRow, MemberTone, Need } from "@zerolux/chat";
import { ActorMark } from "@/components/member";
import { Eyebrow } from "@/components/meter";
import { NeedActions, useDeciding } from "@/components/need-actions";
import { NewAgent } from "@/components/new-agent";
import { Screen } from "@/components/screen";
import { WorkspaceButton } from "@/components/workspace-mark";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

/**
 * The workspace's agents. Those with something waiting for you come first, each request
 * settled here; then those at work, and the rest. A row opens the agent's thread at the
 * session it is about: the one that asks, one at work, or the agent's last.
 */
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
  // What waits from a session of your own, by the session: it works for no agent.
  const own = rows.others.map((need) => {
    const session = chat.sessions.find((s) => s.id === need.sessionId);
    return {
      need,
      name: session ? sessionName(session, workspace.actors) : need.kind,
    };
  });
  const waiting =
    rows.needs.reduce((sum, row) => sum + row.needs.length, 0) + own.length;
  const none = !waiting && !rows.working.length && !rows.idle.length;
  return (
    <Screen leading={<WorkspaceButton />} title="Agents" action={<NewAgent />}>
      <ScrollView
        contentContainerClassName="gap-6 px-5 pb-10"
        contentInsetAdjustmentBehavior="automatic"
      >
        {error ? (
          <Text className="text-sm text-destructive">{error}</Text>
        ) : null}
        {none ? (
          <Text className="text-sm text-muted-foreground">No agents yet.</Text>
        ) : null}
        {waiting ? (
          <View className="gap-2.5">
            <Eyebrow>Needs you · {waiting}</Eyebrow>
            {rows.needs.map((row) => (
              <Asking
                key={row.actor.id}
                name={row.actor.name}
                tone={row.tone}
                needs={row.needs}
                open={() => open(row)}
                busy={busy}
                act={act}
              />
            ))}
            {own.map(({ need, name }) => (
              <Asking
                key={need.key}
                name={name}
                needs={[need]}
                open={() => router.push(`/session/${need.sessionId}`)}
                busy={busy}
                act={act}
              />
            ))}
          </View>
        ) : null}
        <Group title="Working" rows={rows.working} open={open} />
        <Group title="Idle" rows={rows.idle} open={open} />
      </ScrollView>
    </Screen>
  );
}

/** Who asks, and under the name each thing asked, settled in place. */
function Asking({
  name,
  tone,
  needs,
  open,
  busy,
  act,
}: {
  name: string;
  tone?: MemberTone;
  needs: Need[];
  open: () => void;
  busy: boolean;
  act: (operation: () => Promise<void>) => Promise<void>;
}) {
  return (
    <View className="rounded-md border border-attention/40 bg-card">
      <Pressable
        onPress={open}
        accessibilityRole="button"
        className="flex-row items-center gap-3 px-4 py-3 active:bg-accent"
      >
        <ActorMark kind="agent" name={name} tone={tone} size="sm" />
        <Text
          className="flex-1 font-mono text-sm text-agent-foreground"
          numberOfLines={1}
        >
          {name}
        </Text>
      </Pressable>
      {needs.map((need) => (
        <View key={need.key} className="gap-3 border-t border-border p-4">
          <View className="gap-1">
            <Text className="text-xs text-faint" numberOfLines={1}>
              {[need.kind, need.since && ago(need.since), need.where]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            <Text className="text-[15px] font-medium leading-5">
              {need.title}
            </Text>
          </View>
          <NeedActions need={need} busy={busy} act={act} />
        </View>
      ))}
    </View>
  );
}

/** The agents in one state, one under the other; nothing when none is in it. */
function Group({
  title,
  rows,
  open,
}: {
  title: string;
  rows: AgentRow[];
  open: (row: AgentRow) => void;
}) {
  if (!rows.length) return null;
  return (
    <View className="gap-2.5">
      <Eyebrow>{title}</Eyebrow>
      <View className="rounded-md border border-border bg-card">
        {rows.map((row, i) => (
          <Pressable
            key={row.actor.id}
            onPress={() => open(row)}
            accessibilityRole="button"
            className={cn(
              "flex-row items-center gap-3 px-4 py-3 active:bg-accent",
              i > 0 && "border-t border-border",
            )}
          >
            <ActorMark
              kind="agent"
              name={row.actor.name}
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
              {row.line ? (
                <Text
                  className="text-sm text-muted-foreground"
                  numberOfLines={1}
                >
                  {row.line}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
