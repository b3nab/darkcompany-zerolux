import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { dismissKeyboard } from "@/src/direction";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { LegendListRef } from "@legendapp/list/react-native";
import {
  sessionRows,
  composerAction,
  errorMessage,
  folderName,
  harnessLabels,
  placeApprovals,
  sessionBlocks,
  useArrivals,
  useSessionEvents,
  voiceSessionKey,
  draftOf,
  saveDraft,
  useFollowedDraft,
} from "@zerolux/chat";
import type { SessionRow, Harness } from "@zerolux/chat";
import { Composer } from "@/components/composer";
import { Face } from "@/components/list-row";
import { Screen } from "@/components/screen";
import { Opened, useDensity } from "../../src/density";
import { SentInputView } from "@/components/sent-input";
import { SessionRunView } from "@/components/session-blocks";
import { useInputActions } from "@/components/session-fork";
import { ToolRecord } from "@/components/tool-call";
import { ToLatest, useAway } from "@/components/to-latest";
import { ChatList } from "@/components/ui/native";
import { Text } from "@/components/ui/text";
import { useSession } from "../../src/kernel";
import { useVoiceScreen } from "../../src/voice-line";

/** Nothing records here: words are written, not said. */
const silent = {
  dictating: false,
  transcribing: false,
  seconds: 0,
  dictation: false,
  level: () => 0,
  press: () => {},
  release: () => {},
  finish: () => {},
  discard: () => {},
};

/**
 * A native session of the project, not in the workspace yet: its record, read where its
 * harness keeps it without opening it, followed while it grows. The first words written bring
 * it into the workspace as your own and go on in it there.
 */
export default function NativeSession() {
  const { id, title, harness, folder } = useLocalSearchParams<{
    id: string;
    title?: string;
    harness?: Harness;
    folder?: string;
  }>();
  const { chat } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    events,
    error: readError,
    more,
    earlier,
  } = useSessionEvents(id, undefined, undefined, true);
  const blocks = useMemo(() => sessionBlocks(events), [events]);
  const items = useMemo(() => placeApprovals(blocks, []), [blocks]);
  // Words written to it that did not go, as by the voice line: to send again or let go.
  const sent = chat.sentInputs(id, blocks, [], events[0]?.at);
  const density = useDensity();
  const runs = useMemo(() => sessionRows(items, density), [items, density]);
  const [opened] = useState<Opened>(() => new Map());
  // A tool's output a page carried cut is read whole from where the harness keeps it.
  const record = useMemo(() => ({ sessionId: id, native: true }), [id]);
  // The session on the screen: the voice line takes words to it.
  useVoiceScreen(`/native/${id}`, record);
  // What its agent writes can be listened to, and copied, from a long press.
  const voice = useMemo(() => ({ place: voiceSessionKey(record) }), [record]);
  const inputs = useInputActions(undefined, blocks, voice);
  const fresh = useArrivals(items);
  const list = useRef<LegendListRef>(null);
  const { away, onScroll } = useAway();
  const name = title || "Untitled session";
  // Unsent words stay with it, also those the voice line kept back.
  const drafts = `native:${id}`;
  const [draft, setDraft] = useState(() => draftOf(drafts));
  useEffect(() => saveDraft(drafts, draft), [drafts, draft]);
  useFollowedDraft(drafts, setDraft);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError("");
    try {
      const session = await chat.continueNative(
        id,
        text,
        [],
        (events.at(-1)?.at ?? -1) + 1,
      );
      saveDraft(drafts, "");
      router.replace(`/session/${session.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setSending(false);
    }
  }

  return (
    <Screen
      back
      title={name}
      subtitle={[
        harness && (harnessLabels[harness] ?? harness),
        folder && folderName(folder),
      ]
        .filter(Boolean)
        .join(" · ")}
      leading={
        <Face
          size="sm"
          face={{
            kind: "harness",
            harness: harness ?? "claude-code",
            outside: true,
          }}
        />
      }
    >
      <ToolRecord value={record}>
        <Opened value={opened}>
          <View className="flex-1">
            <ChatList
              ref={list}
              data={runs}
              keyExtractor={(run) =>
                (run as SessionRow<(typeof items)[number]>).key
              }
              renderItem={({ item }) => (
                <SessionRunView
                  run={item as SessionRow<(typeof items)[number]>}
                  fresh={fresh}
                  inputMenu={inputs.open}
                  voice={voice}
                />
              )}
              contentContainerStyle={{
                gap: 14,
                paddingLeft: 16,
                paddingRight: 16,
                paddingTop: 12,
                paddingBottom: 12,
              }}
              alignItemsAtEnd
              initialScrollAtEnd
              maintainScrollAtEnd
              maintainVisibleContentPosition={{ data: true, size: true }}
              // The latest work comes first; earlier work is read two screens before the top, so
              // scrolling up rarely waits for it.
              onStartReached={more ? earlier : undefined}
              onStartReachedThreshold={2}
              keyboardDismissMode={dismissKeyboard}
              keyboardOffset={insets.bottom}
              onScroll={onScroll}
              ListFooterComponent={
                sent.length ? (
                  <View className="gap-3 pt-3">
                    {sent.map((input) => (
                      <SentInputView key={input.id} input={input} />
                    ))}
                  </View>
                ) : null
              }
              ListEmptyComponent={
                <Text
                  className={
                    readError
                      ? "text-[15px] text-destructive"
                      : "text-[15px] text-faint"
                  }
                >
                  {readError || "Nothing recorded yet."}
                </Text>
              }
            />
            <ToLatest
              list={list}
              shown={away}
              label="Back to the latest work"
            />
          </View>
        </Opened>
      </ToolRecord>
      <Composer
        error={error}
        input={{
          value: draft,
          onChangeText: setDraft,
          editable: !sending,
          placeholder: `Continue ${name}`,
        }}
        voice={silent}
        action={composerAction({
          filled: Boolean(draft.trim()),
          interruptible: false,
          transcribing: false,
        })}
        onAction={() => void send()}
        waiting={!draft.trim() || sending}
      />
    </Screen>
  );
}
