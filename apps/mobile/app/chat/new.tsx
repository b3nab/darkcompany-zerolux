import { useRouter } from "expo-router";
import { CheckIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  agentsForChat,
  directChat,
  errorMessage,
  harnessLabels,
  startsAnywhere,
  useKeptText,
} from "@zerolux/chat";
import type { Conversation } from "@zerolux/chat";
import { ActorMark } from "@/components/member";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../../src/kernel";
import { useMe } from "../../src/me";

const kinds = { dm: "One agent", group: "Group" } as const;
type Kind = keyof typeof kinds;

/**
 * A new chat, with one agent or a group: each agent comes with the session it works in, or
 * its last.
 */
export default function NewChat() {
  const { chat, actors, hosts } = useSession();
  const router = useRouter();
  const [kind, setKind] = useState<Kind>("dm");
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useKeptText("new-chat:title", "Team");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const onLamp = String(useCSSVariable("--color-primary-foreground"));
  const { me: self, owner } = useMe();
  const starts = startsAnywhere(hosts.hosts, self?.id, owner);
  const me = self?.id;
  const agents = agentsForChat(actors, chat.sessions);
  // Those picked that can still come: one may have left while the others were chosen.
  const members = (kind === "dm" ? picked.slice(0, 1) : picked).filter((id) =>
    agents.some((agent) => agent.id === id),
  );
  const ready =
    !!me && members.length > 0 && (kind === "dm" || title.trim().length > 0);

  const pick = (id: string) =>
    setPicked(
      kind === "dm"
        ? [id]
        : picked.includes(id)
          ? picked.filter((p) => p !== id)
          : [...picked, id],
    );

  async function start() {
    if (!ready || !me) return;
    const open = (c: Conversation) => router.replace(`/chat/${c.id}`);
    const existing =
      kind === "dm" && directChat(chat.conversations, me, members[0]!);
    if (existing) return open(existing);
    setBusy(true);
    setError("");
    try {
      const created = await chat.create(
        kind,
        kind === "dm"
          ? (actors.find((a) => a.id === members[0])?.name ?? "Chat")
          : title.trim(),
        members.map((actor_id) => ({ actor_id })),
      );
      setTitle("Team");
      open(created);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen back="close" title="New chat">
      {agents.length === 0 ? (
        <View className="gap-2 p-5">
          <Text className="text-lg font-semibold">No agents yet.</Text>
          {/* Agents start on the kernel's computer, if yours or open to you, or on one of your own. */}
          {starts ? (
            <Button
              className="self-start"
              onPress={() => router.replace("/session/new?agent=new")}
            >
              <Text>New agent</Text>
            </Button>
          ) : null}
        </View>
      ) : (
        <ScrollView
          contentContainerClassName="gap-5 p-5"
          keyboardShouldPersistTaps="handled"
        >
          <View className="flex-row self-start rounded-sm border border-border bg-sidebar p-0.5">
            {(Object.keys(kinds) as Kind[]).map((k) => (
              <Pressable
                key={k}
                onPress={() => {
                  setKind(k);
                  if (k === "dm") setPicked(picked.slice(0, 1));
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: kind === k }}
                className={cn(
                  "rounded-[3px] px-3 py-1.5",
                  kind === k && "bg-secondary",
                )}
              >
                <Text
                  className={cn(
                    "text-[13px] font-medium",
                    kind === k ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {kinds[k]}
                </Text>
              </Pressable>
            ))}
          </View>
          {kind === "group" ? (
            <View className="gap-2">
              <Text className="text-sm font-medium">Group name</Text>
              <Input value={title} onChangeText={setTitle} placeholder="Team" />
            </View>
          ) : null}
          <View className="gap-2">
            <Text className="text-sm font-medium">
              {kind === "dm" ? "Agent" : "Agents"}
            </Text>
            {agents.map((agent) => {
              const on = members.includes(agent.id);
              return (
                <Pressable
                  key={agent.id}
                  onPress={() => pick(agent.id)}
                  accessibilityRole={kind === "dm" ? "radio" : "checkbox"}
                  accessibilityState={{ checked: on }}
                  className={cn(
                    "flex-row items-center gap-3 rounded-sm border p-3",
                    on ? "border-human/50 bg-human/5" : "border-border",
                  )}
                >
                  <ActorMark
                    kind="agent"
                    name={agent.name}
                    id={agent.id}
                    size="sm"
                  />
                  <Text className="flex-1 font-mono text-[15px]">
                    {agent.name}
                  </Text>
                  {agent.harness ? (
                    <Text className="font-mono text-[11px] text-faint">
                      {harnessLabels[agent.harness]}
                    </Text>
                  ) : null}
                  <View
                    className={cn(
                      "size-5 items-center justify-center border",
                      kind === "dm" ? "rounded-full" : "rounded-xs",
                      on ? "border-human bg-human" : "border-input",
                    )}
                  >
                    {on ? (
                      <CheckIcon color={onLamp} size={14} strokeWidth={2.5} />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
          {error ? (
            <Text className="text-sm text-destructive">{error}</Text>
          ) : null}
          <Button size="lg" disabled={busy || !ready} onPress={start}>
            <Text>{busy ? "Starting…" : "Start chat"}</Text>
          </Button>
        </ScrollView>
      )}
    </Screen>
  );
}
