import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { ChevronDownIcon } from "lucide-react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import {
  ago,
  composerAction,
  dictated,
  draftOf,
  errorMessage,
  homeLabel,
  inputImagesError,
  saveDraft,
  sessionName,
  takesWordsOnly,
  useAgentThread,
  useMeetings,
  useVoice,
  useVoiceInput,
} from "@zerolux/chat";
import type { Actor, InputImage, Place } from "@zerolux/chat";
import { useActionSheet } from "@/components/action-menu";
import { AgentAsk, useDeciding } from "@/components/agent-ask";
import { Composer } from "@/components/composer";
import { ActorMark } from "@/components/member";
import { Eyebrow } from "@/components/meter";
import { Screen } from "@/components/screen";
import { WorkspaceButton } from "@/components/workspace-mark";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { heldRecordings } from "@/src/held";
import {
  chooseHomeAgent,
  homeAgent,
  homeSections,
  ownAgents,
  useHomeChoices,
  writeToAgent,
} from "@/src/home";
import { useSession } from "@/src/kernel";
import { useMe } from "@/src/me";
import { inputImage, useBoxPhotos } from "@/src/photos";
import { useRecorder } from "@/src/voice";

/** The chat address of an item, when it belongs to a chat. */
const href = (place: Place) =>
  "chat" in place
    ? (`/chat/${place.chat}` as const)
    : (`/session/${place.session}` as const);

/**
 * The home: only what is there now, the requests your agents wait on, the meetings live and the
 * agents at work, and below, the box that writes to one of your agents.
 */
export default function Home() {
  const { chat, workspace, capabilities } = useSession();
  const router = useRouter();
  const live = useMeetings(capabilities.includes("meetings-v1")).meetings;
  const { me } = useMe();
  const { busy, error, act } = useDeciding();
  if (!workspace)
    return (
      <Screen leading={<WorkspaceButton />} title={homeLabel()}>
        {null}
      </Screen>
    );
  const actor = (id: string | null) =>
    workspace.actors.find((a) => a.id === id);
  // Who a session works for, or the session itself by its title when it has no agent.
  const who = (actorId: string | null, sessionId: string) => {
    const session = chat.sessions.find((s) => s.id === sessionId);
    return (
      actor(actorId)?.name ??
      (session ? sessionName(session, workspace.actors) : "?")
    );
  };
  const agents = ownAgents(workspace.actors, me?.id);

  return (
    <Screen leading={<WorkspaceButton />} title={homeLabel()}>
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-7 px-5 pt-2 pb-6"
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
      >
        {error ? (
          <Text className="text-sm text-destructive">{error}</Text>
        ) : null}
        {homeSections(chat, live, me?.id).map((section) =>
          section.kind === "requests" ? (
            <View key="requests" className="gap-2.5">
              <Eyebrow>Requests · {section.requests.length}</Eyebrow>
              <View className="overflow-hidden rounded-md border border-border bg-card">
                {section.requests.map((ask, i) => (
                  <View
                    key={ask.id}
                    className={i > 0 ? "border-t border-border" : undefined}
                  >
                    <Pressable
                      onPress={() => router.push(`/session/${ask.session_id}`)}
                      accessibilityRole="button"
                      className="flex-row items-center gap-3 px-4 py-3 active:bg-accent"
                    >
                      <ActorMark
                        kind="agent"
                        name={who(ask.actor_id, ask.session_id)}
                        size="sm"
                      />
                      <Text
                        className="flex-1 font-mono text-sm text-agent-foreground"
                        numberOfLines={1}
                      >
                        {who(ask.actor_id, ask.session_id)}
                      </Text>
                    </Pressable>
                    <AgentAsk approval={ask} busy={busy} act={act} />
                  </View>
                ))}
              </View>
            </View>
          ) : section.kind === "meetings" ? (
            section.meetings.map((meeting) => (
              <View
                key={meeting.id}
                className="flex-row items-center gap-3 rounded-md border border-human/30 bg-human/10 p-3.5"
              >
                <View className="flex-1 gap-0.5">
                  <Text className="text-sm font-semibold" numberOfLines={1}>
                    {meeting.title} is live
                  </Text>
                  <Text
                    className="text-xs text-muted-foreground"
                    numberOfLines={1}
                  >
                    {meeting.participants
                      .map((id) => actor(id)?.name ?? "someone")
                      .join(", ")}{" "}
                    · started {ago(meeting.started_at)}
                  </Text>
                </View>
                <Button
                  size="sm"
                  onPress={() => router.push(`/meetings?room=${meeting.id}`)}
                >
                  <Text>Join</Text>
                </Button>
              </View>
            ))
          ) : (
            <View key="running" className="gap-2.5">
              <Eyebrow>Running now · {section.running.length}</Eyebrow>
              <View className="rounded-md border border-border bg-card">
                {section.running.map((run, i) => (
                  <Pressable
                    key={run.key}
                    onPress={() => router.push(href(run.place))}
                    accessibilityRole="button"
                    className={cn(
                      "flex-row items-center gap-3 px-4 py-2.5 active:bg-accent",
                      i > 0 && "border-t border-border",
                    )}
                  >
                    <ActorMark
                      kind="agent"
                      name={who(run.actorId, run.sessionId)}
                      tone="working"
                      size="sm"
                    />
                    <Text
                      className="max-w-[45%] font-mono text-sm text-agent-foreground"
                      numberOfLines={1}
                    >
                      {who(run.actorId, run.sessionId)}
                    </Text>
                    <Text
                      className="flex-1 text-sm text-muted-foreground"
                      numberOfLines={1}
                    >
                      {run.what}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ),
        )}
      </ScrollView>
      {agents.length ? (
        // Its own insets: on a tab the tab bar is below it, which the keyboard covers.
        <SafeAreaProvider style={{ flex: 0 }}>
          <AgentBox workspace={workspace.workspace.id} agents={agents} />
        </SafeAreaProvider>
      ) : null}
    </Screen>
  );
}

/**
 * The box that writes to one of your agents, chosen beside "+" and kept for the workspace. The
 * words go where the agent's page opens, and the page opens on them; what is written or
 * attached waits here until then, kept as every box's is.
 */
function AgentBox({
  workspace,
  agents,
}: {
  workspace: string;
  agents: Actor[];
}) {
  const { chat, url } = useSession();
  const router = useRouter();
  const agent = homeAgent(useHomeChoices(), workspace, agents)!;
  const { thread, error: unread } = useAgentThread(agent.id, url);
  const muted = String(useCSSVariable("--color-muted-foreground"));
  const drafts = `home:${workspace}`;
  const [draft, setDraft] = useState(() => draftOf(drafts));
  useEffect(() => saveDraft(drafts, draft), [drafts, draft]);
  const [error, setError] = useState("");
  const attached = useBoxPhotos(drafts, setError);
  const { available: transcription } = useVoice(url);
  const recorder = useRecorder();
  const choose = useActionSheet();
  // The agent's page shows the words as they go, and keeps them there if they fail.
  const write = (text: string, images: InputImage[] = []) => {
    const going = writeToAgent(chat, agent, thread, text, images);
    router.push({ pathname: "/agent/[id]", params: { id: agent.id } });
    return going.catch(() => undefined);
  };
  const voice = useVoiceInput(
    recorder,
    {
      write: (said) => setDraft((now) => dictated(now, said)),
      send: async (said) => void write(said),
      transcription,
      hold: heldRecordings(drafts),
    },
    url,
  );
  const send = () => {
    const text = draft.trim();
    const sent = attached.photos;
    if (!text && !sent.length) return;
    const refused = inputImagesError(
      sent.map((photo) => ({ type: photo.type ?? "" })),
    );
    if (refused) return setError(refused);
    let images: InputImage[];
    try {
      images = sent.map(inputImage);
    } catch (e) {
      return setError(errorMessage(e));
    }
    setError("");
    // What was typed or picked meanwhile stays.
    setDraft((now) => (now === draft ? "" : now));
    attached.drop(sent.map((photo) => photo.uri));
    void write(text, images);
  };
  // Where the words go: a Claude Code in a terminal takes words only.
  const taking = chat.sessions.find((s) => s.id === thread?.current);
  const filled = Boolean(draft.trim() || attached.photos.length);
  const action = composerAction({
    filled,
    interruptible: false,
    recordable: false,
    voice: voice.use,
    transcribing: voice.transcribing,
  });
  const many = agents.length > 1;
  return (
    <>
      <Composer
        error={error}
        chips={attached.chips}
        removeChip={(key) => attached.drop([key])}
        input={{
          value: draft,
          onChangeText: setDraft,
          placeholder: `Write to ${agent.name}`,
        }}
        add={
          taking && takesWordsOnly(taking)
            ? undefined
            : { onPress: attached.add, busy: attached.picking }
        }
        middle={
          <Pressable
            disabled={!many}
            onPress={() =>
              choose.show(
                agents.map((one) => ({
                  title: one.name,
                  checked: one.id === agent.id,
                  onPress: () => chooseHomeAgent(workspace, one.id),
                })),
              )
            }
            accessibilityRole="button"
            accessibilityLabel="Agent"
            accessibilityValue={{ text: agent.name }}
            className="ml-1 h-8 min-w-0 shrink flex-row items-center gap-1.5 rounded-md bg-muted px-2.5 active:opacity-70"
          >
            <Text numberOfLines={1} className="shrink text-[13px] font-medium">
              {agent.name}
            </Text>
            {many ? (
              <ChevronDownIcon color={muted} size={14} strokeWidth={2} />
            ) : null}
          </Pressable>
        }
        voice={{
          issue: voice.issue,
          use: voice.use,
          transcribing: voice.transcribing,
          seconds: recorder.seconds,
          level: recorder.level,
          dictation: transcription,
          press: voice.press,
          release: voice.release,
          discard: voice.discard,
        }}
        action={action}
        onAction={send}
        // Until its thread is read, where the words would show is not known.
        waiting={action === "send" && (!filled || (!thread && !unread))}
      />
      {choose.sheet}
    </>
  );
}
