import {
  MessageSquareIcon,
  PhoneIcon,
  SquareTerminalIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useState } from "react";
import type { ReactNode } from "react";
import { useCSSVariable } from "uniwind";
import { Pressable, View } from "react-native";
import { Switch } from "@/components/switch";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  activeActors,
  agentWork,
  agentSettingFields,
  canApplyAgentSettings,
  agentModelOption,
  agentModelValue,
  useAgentSettings,
  creationDateLabel,
  errorMessage,
  harnessLabels,
  listRows,
  useDayLines,
} from "@zerolux/chat";
import type { Actor, AgentSettings } from "@zerolux/chat";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { AgentVoice } from "@/components/agent-voice";
import { ActorMark, Fact } from "@/components/member";
import { Eyebrow } from "@/components/meter";
import { Screen } from "@/components/screen";
import { ConversationRow } from "@/components/list-row";
import { MemberRow, useDoing } from "@/components/member-row";
import { SettingSelect } from "@/components/setting-select";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { useAuthentication } from "@/src/auth";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";

const role = (actor: Actor) =>
  actor.kind === "human"
    ? "Person"
    : actor.harness
      ? harnessLabels[actor.harness]
      : "Agent";

/** A member's profile: a person and their agents, or an agent and what it does. */
export default function Member() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { workspace } = useSession();
  const { me, email } = useMe();
  const member = workspace?.actors.find((a) => a.id === id);
  if (!workspace || !member)
    return (
      <Screen back title="Member">
        {null}
      </Screen>
    );
  const actors = activeActors(workspace.actors);
  // The workspace's owner is the person nobody invited.
  const owner = actors.find((a) => a.kind === "human" && !a.invited_by);
  const head = (
    <Head
      member={member}
      about={member.id === owner?.id ? "Owner" : role(member)}
    />
  );
  return (
    <Screen back title="">
      {member.kind === "human" ? (
        <KeyboardAwareLegendList
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 56 }}
          data={actors.filter((a) => a.owner_id === member.id)}
          keyExtractor={(a) => a.id}
          estimatedItemSize={68}
          ListHeaderComponent={
            <View className="gap-8">
              {head}
              {member.id === me?.id ? <Account email={email} /> : null}
              <Part title="Agents" />
            </View>
          }
          ListEmptyComponent={
            <Text className="px-4 text-[15px] text-faint">None yet.</Text>
          }
          renderItem={({ item }) => <MemberRow actor={item} />}
          ListFooterComponent={
            <View className="px-4 pt-8">
              <Since member={member} />
            </View>
          }
        />
      ) : (
        <Agent
          key={member.id}
          head={head}
          agent={member}
          owner={actors.find((a) => a.id === member.owner_id)}
        />
      )}
    </Screen>
  );
}

const Part = ({ title }: { title: string }) => (
  <View>
    <Text
      accessibilityRole="header"
      className="px-4 pb-1.5 text-[13.5px] text-faint"
    >
      {title}
    </Text>
  </View>
);

/** The day a member was created. */
const Since = ({ member }: { member: Actor }) => (
  <Fact label="Since">
    <Text className="text-[15px]">
      {creationDateLabel(member).replace(/^Created /, "")}
    </Text>
  </Fact>
);

/** Who it is, what they do now, and the ways to talk with them. */
function Head({ member, about }: { member: Actor; about: string }) {
  const { chat } = useSession();
  const { me } = useMe();
  const router = useRouter();
  const { tone, line, asks, session } = useDoing(member);
  const ink = String(useCSSVariable("--color-foreground"));
  const { dm } = agentWork(member, chat);
  const direct =
    dm ??
    chat.conversations.find(
      (c) =>
        c.kind === "dm" && c.members.some((one) => one.actor_id === member.id),
    );
  const way = (Icon: LucideIcon, label: string, go: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${member.name}`}
      onPress={go}
      className="min-h-16 flex-1 py-2 items-center justify-center gap-1 rounded-[18px] bg-foreground/6 active:bg-foreground/12"
    >
      <Icon color={ink} size={21} strokeWidth={1.7} />
      <Text className="text-[13.5px]">{label}</Text>
    </Pressable>
  );
  const mine = member.kind === "agent" && member.owner_id === me?.id;
  return (
    <View className="items-center gap-1 px-4">
      <ActorMark kind={member.kind} name={member.name} tone={tone} size="lg" />
      <Text className="pt-2 text-[24px] font-semibold">{member.name}</Text>
      <Text className="text-[14.5px] text-faint">{about}</Text>
      {session ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(`/session/${session}`)}
          className="active:opacity-60"
        >
          <Text
            numberOfLines={2}
            className={cn(
              "pt-1 text-center text-[15px] text-agent-foreground",
              asks && "text-attention",
            )}
          >
            {line}
          </Text>
        </Pressable>
      ) : null}
      {member.id === me?.id ? null : (
        <View className="flex-row gap-2.5 self-stretch pt-4">
          {mine
            ? way(SquareTerminalIcon, "Write", () =>
                router.push({
                  pathname: "/agent/[id]",
                  params: { id: member.id },
                }),
              )
            : null}
          {direct
            ? way(MessageSquareIcon, "Message", () =>
                router.push(`/chat/${direct.id}`),
              )
            : null}
          {direct
            ? way(PhoneIcon, "Call", () =>
                router.push({
                  pathname: "/meetings",
                  params: { chat: direct.id },
                }),
              )
            : null}
        </View>
      )}
    </View>
  );
}

/** Your own account on your profile: the email you sign in with, and your password. */
function Account({ email }: { email?: string }) {
  const auth = useAuthentication();
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [others, setOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  async function save() {
    if (!auth) return;
    if (next !== again) {
      setError("The new passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await auth.changePassword(current, next, others);
      setChanging(false);
      setCurrent("");
      setNext("");
      setAgain("");
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (!auth?.identity) return null;
  return (
    <View className="gap-3 px-4">
      <Text className="text-[13.5px] text-faint">Account</Text>
      <View className="rounded-2xl border border-border bg-card px-4 py-1.5">
        <Fact label="Email">
          <Text numberOfLines={1} className="text-[15px]">
            {email}
          </Text>
        </Fact>
      </View>
      {changing ? (
        <View className="gap-2">
          <Input
            value={current}
            onChangeText={setCurrent}
            accessibilityLabel="Current password"
            placeholder="Current password"
            secureTextEntry
            autoCapitalize="none"
            autoComplete="current-password"
          />
          <Input
            value={next}
            onChangeText={setNext}
            accessibilityLabel="New password"
            placeholder="New password"
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
          />
          <Input
            value={again}
            onChangeText={setAgain}
            accessibilityLabel="New password again"
            placeholder="New password again"
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
          />
          <View className="flex-row items-center gap-3 py-1">
            <Text className="flex-1 text-[15px]">
              Sign out my other devices
            </Text>
            <Switch
              accessibilityLabel="Sign out my other devices"
              value={others}
              onValueChange={setOthers}
            />
          </View>
          <View className="flex-row flex-wrap gap-2">
            <Button
              disabled={busy || !current || !next || !again}
              onPress={() => void save()}
            >
              <Text>{busy ? "Saving…" : "Change password"}</Text>
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onPress={() => {
                setChanging(false);
                setError("");
              }}
            >
              <Text>Cancel</Text>
            </Button>
          </View>
        </View>
      ) : (
        <Button
          variant="outline"
          onPress={() => {
            setChanging(true);
            setDone(false);
          }}
        >
          <Text>Change password</Text>
        </Button>
      )}
      {done ? (
        <Text className="text-[15px] text-muted-foreground">
          Your password is changed.
        </Text>
      ) : null}
      {error ? (
        <Text className="text-[15px] text-destructive">{error}</Text>
      ) : null}
      {/* TODO: kernel: change your own name, photo and email; the kernel renames only agents today. */}
    </View>
  );
}

function Agent({
  agent,
  owner,
  head,
}: {
  agent: Actor;
  owner?: Actor;
  head: ReactNode;
}) {
  const { chat, actors } = useSession();
  const { me } = useMe();
  const router = useRouter();
  const [all, setAll] = useState(false);
  const { chats, waiting } = agentWork(agent, chat);
  const { lines, now } = useDayLines(chat);
  const sessions = listRows({
    chat,
    actors,
    me: me?.id,
    natives: [],
    meetings: [],
    kind: "sessions",
    opened: chat.sessions.map((s) => s.id),
  })
    .filter((row) => row.session?.actor_id === agent.id)
    .map((row) => ({ ...row, depth: 0, started: undefined }))
    .sort((a, b) => b.at - a.at);
  const shown = all ? sessions : sessions.slice(0, 4);
  const rows = [...shown, ...chats];
  return (
    <KeyboardAwareLegendList
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingBottom: 56 }}
      data={rows}
      extraData={now}
      estimatedItemSize={64}
      keyExtractor={(row) => ("key" in row ? row.key : "chat:" + row.id)}
      ListHeaderComponent={<View className="pb-8">{head}</View>}
      renderItem={({ item, index }) => {
        if ("key" in item)
          return (
            <>
              {!index ? <Part title="Sessions" /> : null}
              <ConversationRow row={item} lines={lines} now={now} />
              {index === 3 && sessions.length > 4 && !all ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setAll(true)}
                  className="min-h-11 justify-center px-4 active:opacity-60"
                >
                  <Text className="text-[15px] text-muted-foreground">
                    {sessions.length - 4} more
                  </Text>
                </Pressable>
              ) : null}
            </>
          );
        const c = item;
        return (
          <>
            {index === shown.length ? (
              <View className={index ? "pt-8" : undefined}>
                <Part title="Chats" />
              </View>
            ) : null}
            <Pressable
              key={c.id}
              accessibilityRole="button"
              onPress={() => router.push(`/chat/${c.id}`)}
              className="min-h-12 flex-row items-center gap-3 px-4 active:bg-accent"
            >
              <Text numberOfLines={1} className="flex-1 text-[16px]">
                {c.kind === "dm" ? "With you" : c.title}
              </Text>
              <Text className="text-[14px] text-faint">
                {c.members.length} in it
              </Text>
            </Pressable>
          </>
        );
      }}
      ListFooterComponent={
        <View className="gap-6 px-4 pt-8">
          <AgentSettingsForm key={agent.id} agent={agent} />
          <AgentVoice
            key={`voice:${agent.id}`}
            agent={agent}
            editable={me?.id === agent.owner_id}
          />
          <View>
            {owner ? (
              <Fact label="Owned by">
                <Pressable
                  accessibilityRole="link"
                  hitSlop={8}
                  onPress={() => router.push(`/member/${owner.id}`)}
                  className="self-start active:opacity-60"
                >
                  <Text className="text-[15px]">{owner.name}</Text>
                </Pressable>
              </Fact>
            ) : null}
            {waiting ? (
              <Fact label="Waiting">
                <Text className="text-[15px]">
                  {waiting} message{waiting === 1 ? "" : "s"}
                </Text>
              </Fact>
            ) : null}
            <Since member={agent} />
          </View>
        </View>
      }
    />
  );
}

/** The agent's defaults for its new sessions, among its harness's native choices. */
function AgentSettingsForm({ agent }: { agent: Actor }) {
  const { setAgentSettings, url } = useSession();
  const native = useAgentSettings(agent, "", url);
  const current = native.data?.actor ?? agent;
  const models = native.data?.models ?? [];
  const [changes, setChanges] = useState<AgentSettings>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fields = agentSettingFields(
    agent.harness,
    models,
    changes.model ?? current.model,
  );
  const applicable = canApplyAgentSettings(
    changes,
    fields,
    native.data?.editable ?? [],
  );
  async function save() {
    if (busy || (native.loading && !native.data) || native.error || !applicable)
      return;
    setBusy(true);
    setError("");
    try {
      const actor = await setAgentSettings(agent.id, changes);
      native.accept(actor);
      setChanges({});
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      native.refresh();
      setBusy(false);
    }
  }
  return (
    <View className="gap-3 border-b border-border pb-4">
      <Eyebrow>New sessions start with</Eyebrow>
      {native.loading && (
        <Text className="text-[13.5px] text-muted-foreground">
          Reading native settings…
        </Text>
      )}
      {fields.map(({ key, label, options, custom }) => {
        let value = changes[key] ?? current[key] ?? "";
        if (key === "model") value = agentModelValue(models, value);
        if (
          key === "effort" &&
          changes.model !== undefined &&
          !Object.hasOwn(options, value)
        )
          value = "";
        return (
          <SettingSelect
            key={key}
            label={label}
            value={value}
            options={options}
            custom={custom}
            onOpen={native.refresh}
            disabled={
              busy ||
              (native.loading && !native.data) ||
              Boolean(native.error) ||
              !native.data?.editable.includes(key) ||
              (!custom && Object.keys(options).length === 0)
            }
            placeholder={
              changes.model && key === "effort" ? "Native choice" : undefined
            }
            onChange={(value) =>
              setChanges((previous) => {
                const next = { ...previous, [key]: value };
                if (
                  key === "model" &&
                  next.effort &&
                  !agentModelOption(models, value)?.efforts.includes(
                    next.effort,
                  )
                )
                  delete next.effort;
                return next;
              })
            }
          />
        );
      })}
      {native.error && (
        <>
          <Text
            accessibilityRole="alert"
            className="text-[15px] text-destructive"
          >
            {native.error}
          </Text>
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={busy || native.loading}
            onPress={native.refresh}
          >
            <Text>Read again</Text>
          </Button>
        </>
      )}
      {error ? (
        <Text
          accessibilityRole="alert"
          className="text-[15px] text-destructive"
        >
          {error}
        </Text>
      ) : null}
      {Object.keys(changes).length ? (
        <View className="flex-row gap-2">
          <Button
            disabled={
              busy || native.loading || Boolean(native.error) || !applicable
            }
            onPress={() => void save()}
          >
            <Text>{busy ? "Applying…" : "Apply"}</Text>
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onPress={() => {
              setChanges({});
              setError("");
            }}
          >
            <Text>Cancel</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );
}
