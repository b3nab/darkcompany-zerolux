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

/**
 * A new chat, with people and agents alike: with one it is between the two, and the one there is
 * already opens; with more it is a group, called as one likes or by who is in it.
 */
export default function NewChat() {
  const { chat, actors, hosts } = useSession();
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useKeptText("new-chat:name", "");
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
  const people = useMemo(
    () =>
      actors.filter((a) => a.kind === "human" && !a.archived && a.id !== me),
    [actors, me],
  );
  const all = useMemo(() => [...people, ...agents], [people, agents]);
  // Those picked that can still come: one may have left while the others were chosen.
  const members = all.filter((one) => picked.includes(one.id));
  const group = members.length > 1;
  const names = members.map((one) => one.name).join(", ");
  const ready = !!me && members.length > 0;

  const pick = (id: string) =>
    setPicked(
      picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id],
    );

  async function start() {
    if (!ready || !me) return;
    const open = (c: Conversation) => router.replace(`/chat/${c.id}`);
    const existing =
      !group && directChat(chat.conversations, me, members[0]!.id);
    if (existing) return open(existing);
    setBusy(true);
    setError("");
    try {
      const created = await chat.create(
        group ? "group" : "dm",
        group ? title.trim() || names : members[0]!.name,
        members.map(({ id }) => ({ actor_id: id })),
      );
      setTitle("");
      open(created);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen back="close" title="New chat">
      {all.length === 0 ? (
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
          data={all}
          keyExtractor={(one) => one.id}
          estimatedItemSize={56}
          extraData={members}
          renderScrollComponent={(props) => <FieldScroll {...props} />}
          contentContainerStyle={{ padding: 20, gap: 8 }}
          renderItem={({ item: agent, index }) => {
            const on = picked.includes(agent.id);
            const title =
              index === 0 && people.length
                ? "People"
                : index === people.length
                  ? "Agents"
                  : undefined;
            const row = (
              <Pressable
                onPress={() => pick(agent.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                className={cn(
                  "min-h-14 flex-row items-center gap-3 rounded-2xl border px-3.5",
                  on ? "border-foreground bg-card" : "border-border",
                )}
              >
                <ActorMark kind={agent.kind} name={agent.name} size="sm" />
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
                    "size-5 items-center justify-center rounded-md border",
                    on ? "border-foreground bg-foreground" : "border-input",
                  )}
                >
                  {on ? (
                    <CheckIcon color={onLamp} size={14} strokeWidth={2.5} />
                  ) : null}
                </View>
              </Pressable>
            );
            return title ? (
              <View className={cn("gap-2", index > 0 && "pt-4")}>
                <Text className="px-1 text-[14px] text-muted-foreground">
                  {title}
                </Text>
                {row}
              </View>
            ) : (
              row
            );
          }}
          ListFooterComponent={
            <View className="gap-5 pt-4">
              {group ? (
                <View className="gap-2">
                  <Text className="px-1 text-[14px] text-muted-foreground">
                    Group name
                  </Text>
                  <Input
                    accessibilityLabel="Group name"
                    value={title}
                    onChangeText={setTitle}
                    placeholder={names}
                  />
                </View>
              ) : null}
              {error ? (
                <Text className="text-[15px] text-destructive">{error}</Text>
              ) : null}
              <Button size="lg" disabled={busy || !ready} onPress={start}>
                <Text>
                  {busy ? "Starting…" : group ? "Start a group" : "Start chat"}
                </Text>
              </Button>
            </View>
          }
        />
      )}
    </Screen>
  );
}
