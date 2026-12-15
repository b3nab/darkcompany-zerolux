import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import {
  ActionSheetIOS,
  Alert,
  Platform,
  Pressable,
  TextInput,
  View,
} from "react-native";
import {
  deliveredMessages,
  errorMessage,
  resultLine,
  runPieceAction,
  saveDraft,
  useKeptEdit,
  useKeptText,
  useListen,
  useUiPieces,
} from "@zerolux/chat";
import type {
  ChatSession,
  FilesRewind,
  SessionBlock,
  SessionFork,
  UiContext,
  UiPiece,
} from "@zerolux/chat";
import { useCSSVariable } from "uniwind";
import { ExtensionView } from "@/components/extension-view";
import { PageSheet } from "@/components/page-sheet";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useSession } from "../src/kernel";
import { useAccess } from "../src/me";
import { messageChoices } from "../src/message-menu";

export type InputBlock = Extract<SessionBlock, { kind: "input" }>;
export type TextBlock = Extract<SessionBlock, { kind: "text" }>;

/** What a rewind changes, as one line: how many files, lines added and removed. */
const changes = (rewind: FilesRewind) => {
  const files = rewind.filesChanged?.length ?? 0;
  return `${files} ${files === 1 ? "file" : "files"}, +${rewind.insertions ?? 0} -${rewind.deletions ?? 0}`;
};

/** The files themselves, the first few. */
const fileList = (rewind: FilesRewind) => {
  const files = rewind.filesChanged ?? [];
  const more = files.length - 8;
  return [...files.slice(0, 8), ...(more > 0 ? [`and ${more} more`] : [])].join(
    "\n",
  );
};

/**
 * What the owner does with a message of the session, on a long press. With one of their inputs:
 * edit it and continue from that point in the same session;
 * put the folder's files back as they were before it, where the harness keeps checkpoints. With
 * one of the agent's: a new session that goes on from after it (`keep`, from `forkAfter`), and
 * hearing it read aloud. Either is copied. Without a session in the workspace, as a native one,
 * only hearing and copying. `open` shows the choices; `sheet` is the editor, to render once; an
 * input being edited among `blocks` is found again open with its words.
 */
export function useInputActions(
  session: ChatSession | undefined,
  blocks: SessionBlock[],
  /** Where its agent's texts are read aloud from, and in whose voice. */
  voice: { place: string; actorId?: string | null },
) {
  const { chat, url } = useSession();
  // A fork is its person's; putting files back is working in it; copying is reading.
  const { mine, write } = useAccess(session);
  // What extensions do with a message of a session in the workspace: an action runs on it,
  // a view opens about it, anew each time it is chosen.
  const pieces = useUiPieces("message", url);
  const [opened, setOpened] = useState<{
    piece: UiPiece;
    context: UiContext;
    round: number;
  }>();
  const extensions = (at: number | undefined) =>
    session && at !== undefined
      ? pieces.map((piece) => ({
          label: piece.title,
          run: () => {
            const context = { session_id: session.id, at };
            if (piece.view.kind === "native")
              return setOpened((was) => ({
                piece,
                context,
                round: (was?.round ?? 0) + 1,
              }));
            void runPieceAction(piece, context, url).then(
              (result) => Alert.alert(piece.title, resultLine(result)),
              failed(piece.title),
            );
          },
        }))
      : [];
  const router = useRouter();
  // Read as it is at the long press, not as it was when the row was drawn.
  const heard = useListen(voice.place);
  const listen = useRef(heard);
  listen.current = heard;
  const [editing, setEditing] = useKeptEdit(
    `input:${session?.id}`,
    blocks.flatMap((block) =>
      session && block.kind === "input" && !block.chat
        ? [{ id: String(block.at), text: block.text }]
        : [],
    ),
  );
  const failed = (title: string) => (e: unknown) =>
    Alert.alert(title, errorMessage(e));
  const rewind = async (session: ChatSession, block: InputBlock) => {
    const plan = await chat.rewindFiles(session.id, block.at, true);
    if (!plan.canRewind)
      return Alert.alert(
        "The files can't be put back",
        plan.error ?? "Claude Code has no checkpoint before this message.",
      );
    if (!plan.filesChanged?.length)
      return Alert.alert(
        "Nothing to put back",
        "The files are as they were before this message.",
      );
    Alert.alert(
      "Put the files back?",
      `As they were before this message: ${changes(plan)}.\n\n${fileList(plan)}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Put back",
          style: "destructive",
          onPress: () =>
            void chat
              .rewindFiles(session.id, block.at)
              .then((done) =>
                done.canRewind
                  ? void Haptics.notificationAsync(
                      Haptics.NotificationFeedbackType.Success,
                    )
                  : Alert.alert("The files can't be put back", done.error),
              )
              .catch(failed("The files can't be put back")),
        },
      ],
    );
  };
  const open = (block: InputBlock | TextBlock, keep?: number) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const input = block.kind === "input" ? block : undefined;
    // What it shows is what is copied: a chat's messages, without their envelope.
    const shown =
      (input?.chat ? deliveredMessages(input.text) : undefined)
        ?.map((message) => message.text)
        .join("\n\n") ?? block.text;
    const actions = messageChoices({
      fork:
        !input && session && mine
          ? () =>
              void chat
                .forkSession(session.id, keep === undefined ? {} : { at: keep })
                .then(
                  ({ session: forked }) => router.push(`/session/${forked.id}`),
                  failed("Not forked"),
                )
          : undefined,
      listen: input
        ? undefined
        : listen.current?.(block.key, block.text, voice.actorId),
      edit:
        input && write && !input.chat
          ? () => setEditing({ id: String(input.at), text: input.text })
          : undefined,
      // Only Claude Code keeps checkpoints; the others' files come back through their changes.
      rewind:
        input && session && write && session.harness === "claude-code"
          ? () =>
              void rewind(session, input).catch(
                failed("The files can't be put back"),
              )
          : undefined,
      extensions: extensions(block.at),
      copy: () => void Clipboard.setStringAsync(shown),
    });
    if (Platform.OS === "ios")
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...actions.map((a) => a.label), "Cancel"],
          cancelButtonIndex: actions.length,
        },
        (index) => actions[index]?.run(),
      );
    // Android's alert has three buttons at most: outside it is Cancel.
    else
      Alert.alert(
        block.kind === "input" ? "Your message" : "Message",
        undefined,
        actions.map((a) => ({ text: a.label, onPress: a.run })),
        { cancelable: true },
      );
  };
  const sheet = (
    <>
      <ForkEditor
        title="Edit and resend"
        sendOnEnter
        text={editing?.text}
        setText={(text) => {
          if (editing) setEditing({ id: editing.id, text });
        }}
        send={async (text) => {
          await chat.editInput(session!.id, Number(editing!.id), text);
          setEditing(undefined);
        }}
        close={() => setEditing(undefined)}
      />
      {opened ? (
        <ExtensionView
          key={opened.round}
          piece={opened.piece}
          context={opened.context}
        />
      ) : null}
    </>
  );
  return { open, sheet };
}

/**
 * A fork that starts with the owner's words: it is opened once they are in, and words it did
 * not take wait in its box. Its ID.
 */
function useForkWith() {
  const { chat } = useSession();
  return async (session: ChatSession, fork: SessionFork, text: string) => {
    const { session: forked } = await chat.forkSession(session.id, fork);
    await chat.input(forked.id, text).catch(() => saveDraft(forked.id, text));
    return forked.id;
  };
}

/** The words a fork starts with, in a sheet: shown while there is `text`. */
function ForkEditor({
  title,
  placeholder,
  text,
  setText,
  send,
  close,
  sendOnEnter = false,
}: {
  title: string;
  placeholder?: string;
  sendOnEnter?: boolean;
  text: string | undefined;
  setText: (text: string) => void;
  send: (text: string) => Promise<void>;
  close: () => void;
}) {
  const faint = String(useCSSVariable("--color-faint"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const submit = async () => {
    if (sending.current || !text?.trim()) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      await send(text);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const cancel = () => {
    setError("");
    close();
  };
  return (
    <PageSheet open={text !== undefined} onClose={cancel}>
      <View className="flex-row items-center justify-between border-b border-border px-5 py-3">
        <Pressable accessibilityRole="button" onPress={cancel} hitSlop={12}>
          <Text className="text-base text-muted-foreground">Cancel</Text>
        </Pressable>
        <Text className="text-[17px] font-semibold">{title}</Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy || !text?.trim()}
          onPress={() => void submit()}
          hitSlop={12}
          className="disabled:opacity-40"
        >
          <Text className="text-base font-medium text-human-foreground">
            Send
          </Text>
        </Pressable>
      </View>
      <View className="gap-3 px-5 py-4">
        <TextInput
          value={text ?? ""}
          onChangeText={setText}
          multiline
          submitBehavior={sendOnEnter ? "submit" : "newline"}
          returnKeyType={sendOnEnter ? "send" : undefined}
          onSubmitEditing={sendOnEnter ? () => void submit() : undefined}
          autoFocus
          editable={!busy}
          placeholder={placeholder}
          placeholderTextColor={faint}
          className="min-h-32 rounded-md border border-input bg-card px-3 py-2.5 text-[15px] leading-[21px] text-foreground"
          textAlignVertical="top"
        />
        {error ? (
          <Text className="text-sm text-destructive">{error}</Text>
        ) : null}
      </View>
    </PageSheet>
  );
}

/**
 * A side chat: a fork asked a question there, so the session itself is not touched. `ask`
 * opens the words it starts with; `sheet` goes in the tree.
 */
export function useSideChat(session: ChatSession | undefined) {
  const [asking, setAsking] = useState(false);
  return {
    ask: () => setAsking(true),
    sheet: session ? (
      <SideChat
        session={session}
        open={asking}
        close={() => setAsking(false)}
      />
    ) : null,
  };
}

/** The side chat's words, waiting in their session until asked or cancelled, as on the web. */
function SideChat({
  session,
  open,
  close,
}: {
  session: ChatSession;
  open: boolean;
  close: () => void;
}) {
  const router = useRouter();
  const forkWith = useForkWith();
  const [question, setQuestion] = useKeptText(`aside:${session.id}`);
  const done = () => {
    setQuestion("");
    close();
  };
  return (
    <ForkEditor
      title="Side chat"
      placeholder="Ask about this session"
      text={open ? question : undefined}
      setText={setQuestion}
      send={async (text) => {
        const id = await forkWith(session, {}, text);
        done();
        router.push(`/session/${id}`);
      }}
      close={done}
    />
  );
}
