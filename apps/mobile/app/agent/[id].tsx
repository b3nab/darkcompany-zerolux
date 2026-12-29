import { LegendList } from "@legendapp/list/react-native";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  agentBox,
  agentFolder,
  agentPresence,
  draftOf,
  harnessLabels,
  openingChapter,
  saveDraft,
  useAgentThread,
  useFollowedDraft,
} from "@zerolux/chat";
import type { Actor } from "@zerolux/chat";
import { Composer } from "@/components/composer";
import { ActorMark } from "@/components/member";
import { Screen } from "@/components/screen";
import { SentInputView } from "@/components/sent-input";
import { Text } from "@/components/ui/text";
import { useSession } from "@/src/kernel";
import { useVoiceScreen } from "@/src/voice-line";
import { SessionView } from "../session/[id]";

/**
 * An agent's work as one thread: its sessions one after the other, as chapters. The one its
 * words would go on in is shown, or the one asked for; the others are lines around it. The box
 * writes to the agent, or to the chapter asked for.
 */
export default function AgentPage() {
  const { id, session: asked } = useLocalSearchParams<{
    id: string;
    /** The chapter to open at, as the row that led here was about. */
    session?: string;
  }>();
  const { workspace, chat, url } = useSession();
  const { thread, error } = useAgentThread(id, url);
  const [chosen, setChosen] = useState(asked);
  const actor = workspace?.actors.find((a) => a.id === id);
  const shown = chosen ?? openingChapter(thread);
  // A session just started is shown once it is listed.
  const chapter =
    actor && chat.sessions.some((s) => s.id === shown) ? shown : undefined;
  // The chapter shown is the session on the screen: the voice line takes words to it.
  useVoiceScreen(
    `/agent/${id}`,
    chapter ? { sessionId: chapter, box: agentBox(id) } : undefined,
  );
  if (!actor)
    return (
      <Screen back title="Agent">
        <Text className="px-5 py-6 text-[15px] text-muted-foreground">
          {workspace ? "This agent is no longer listed." : ""}
        </Text>
      </Screen>
    );
  if (chapter)
    return (
      <SessionView
        key={chapter}
        id={chapter}
        thread={{
          actor,
          chapters: thread?.chapters ?? [],
          folder: agentFolder(actor, thread),
          asked: !!chosen,
          show: setChosen,
        }}
      />
    );
  // Before its thread is read, or its new session listed, only its name.
  if (shown || (!thread && !error))
    return (
      <Screen back title={actor.name}>
        {null}
      </Screen>
    );
  return (
    <FirstWords
      actor={actor}
      note={error || "No sessions yet."}
      show={setChosen}
    />
  );
}

/** An agent before its first session: its name, and the box for the words that start one. */
function FirstWords({
  actor,
  note,
  show,
}: {
  actor: Actor;
  note: string;
  show: (sessionId?: string) => void;
}) {
  const { chat } = useSession();
  // Unsent words stay with the agent, as its page's box keeps them.
  const drafts = agentBox(actor.id);
  const [draft, setDraft] = useState(() => draftOf(drafts));
  useEffect(() => saveDraft(drafts, draft), [drafts, draft]);
  useFollowedDraft(drafts, setDraft);
  const [sending, setSending] = useState(false);
  // The box empties as they go: words that did not show here, to send again or let go.
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    setSending(true);
    chat
      .inputAgent(actor.id, text)
      .then(
        (taken) => show(taken.session.id),
        () => undefined,
      )
      .finally(() => setSending(false));
  };
  const waiting = chat
    .sentInputs("", [], [])
    .filter((input) => input.agent?.id === actor.id);
  return (
    <Screen
      back
      title={actor.name}
      subtitle={[
        agentPresence(actor.id, chat).label,
        actor.harness && harnessLabels[actor.harness],
      ]
        .filter(Boolean)
        .join(" · ")}
      leading={<ActorMark kind="agent" name={actor.name} size="sm" />}
    >
      <LegendList
        style={{ flex: 1 }}
        data={waiting}
        keyExtractor={(item) => item.id}
        estimatedItemSize={78}
        contentContainerStyle={{
          paddingLeft: 20,
          paddingRight: 20,
          paddingTop: 24,
          paddingBottom: 24,
        }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <Text className="text-[15px] text-faint">{note}</Text>
        }
        renderItem={({ item }) => (
          <View className="pt-3">
            <SentInputView input={item} />
          </View>
        )}
      />
      <Composer
        input={{
          value: draft,
          onChangeText: setDraft,
          placeholder: `Write to ${actor.name}`,
        }}
        voice={{
          dictating: false,
          transcribing: false,
          seconds: 0,
          dictation: false,
          level: () => 0,
          press: () => undefined,
          release: () => undefined,
          finish: () => undefined,
          discard: () => undefined,
        }}
        action="send"
        onAction={send}
        waiting={sending || !draft.trim()}
      />
    </Screen>
  );
}
