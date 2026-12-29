import { LegendList } from "@legendapp/list/react-native";
import { useRouter } from "expo-router";
import { CheckIcon } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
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
import { FieldScroll } from "@/components/field-scroll";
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
  const onLamp = String(useCSSVariable("--color-background"));
  const { me: self, owner } = useMe();
  const starts = startsAnywhere(hosts.hosts, self?.id, owner);
  const me = self?.id;
  const agents = useMemo(
    () => agentsForChat(actors, chat.sessions),
    [actors, chat.sessions],
  );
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
        <LegendList
          data={agents}
          keyExtractor={(agent) => agent.id}
          estimatedItemSize={56}
          extraData={{ kind, members }}
          renderScrollComponent={(props) => <FieldScroll {...props} />}
          contentContainerStyle={{ padding: 20, gap: 8 }}
          ListHeaderComponent={
            <View className="gap-5 pb-2">
              <View className="flex-row flex-wrap self-start rounded-lg border border-border bg-sidebar p-0.5">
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
                        "text-[14.5px] font-medium",
                        kind === k
                          ? "text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {kinds[k]}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {kind === "group" ? (
                <View className="gap-2">
                  <Text className="text-[15px] font-medium">Group name</Text>
                  <Input
                    accessibilityLabel="Group name"
                    value={title}
                    onChangeText={setTitle}
                    placeholder="Team"
                  />
                </View>
              ) : null}
              <Text className="text-[15px] font-medium">
                {kind === "dm" ? "Agent" : "Agents"}
              </Text>
            </View>
          }
          renderItem={({ item: agent }) => {
            const on = members.includes(agent.id);
            return (
              <Pressable
                onPress={() => pick(agent.id)}
                accessibilityRole={kind === "dm" ? "radio" : "checkbox"}
                accessibilityState={{ checked: on }}
                className={cn(
                  "min-h-14 flex-row items-center gap-3 rounded-2xl border px-3.5",
                  on ? "border-foreground bg-card" : "border-border",
                )}
              >
                <ActorMark kind="agent" name={agent.name} size="sm" />
                <Text className="flex-1 text-[16px] font-medium">
                  {agent.name}
                </Text>
                {agent.harness ? (
                  <Text className="max-w-[35%] shrink text-faint text-[13px]">
                    {harnessLabels[agent.harness]}
                  </Text>
                ) : null}
                <View
                  className={cn(
                    "size-5 items-center justify-center border",
                    kind === "dm" ? "rounded-full" : "rounded-md",
                    on ? "border-foreground bg-foreground" : "border-input",
                  )}
                >
                  {on ? (
                    <CheckIcon color={onLamp} size={14} strokeWidth={2.5} />
                  ) : null}
                </View>
              </Pressable>
            );
          }}
          ListFooterComponent={
            <View className="gap-5 pt-3">
              {error ? (
                <Text className="text-[15px] text-destructive">{error}</Text>
              ) : null}
              <Button size="lg" disabled={busy || !ready} onPress={start}>
                <Text>{busy ? "Starting…" : "Start chat"}</Text>
              </Button>
            </View>
          }
        />
      )}
    </Screen>
  );
}
