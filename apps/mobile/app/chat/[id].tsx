import { useScreenReader } from "@/src/screen-reader";
import { dismissKeyboard, mirror } from "@/src/direction";
import { useBack } from "@/src/back";
import * as DocumentPicker from "expo-document-picker";
import {
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  usePathname,
  useRouter,
} from "expo-router";
import {
  MessagesSquareIcon,
  PanelRightIcon,
  PhoneIcon,
  XIcon,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LegendListRef } from "@legendapp/list/react-native";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import {
  chatWith,
  clockTime,
  dayLabel,
  deliveryLabels,
  draftOf,
  errorMessage,
  liveMeeting,
  newId,
  parentsOf,
  presenceLine,
  receipt,
  returnToDraft,
  saveDraft,
  threadsOf,
  useChatWork,
  useSessionOutputs,
  useFollowedDraft,
  useMeetings,
  useSharedFiles,
  useStorage,
  useUiPieces,
  useVoiceInput,
  withFiles,
  linkedFiles,
  composerAction,
  dictated,
  useVoice,
  workingSessions,
  sessionAccess,
} from "@zerolux/chat";
import type {
  Approval,
  ChatSession,
  ChatTurn,
  Conversation,
  Message,
} from "@zerolux/chat";
import { PageSheet } from "@/components/page-sheet";
import { ApprovalCard } from "@/components/approval-card";
import { ChatAbout } from "@/components/chat-about";
import { ChatMark } from "@/components/chat-mark";
import { MessagePieces } from "@/components/extension-view";
import { Composer } from "@/components/composer";
import { LiveWork, WorkLine } from "@/components/chat-work";
import { ActorMark } from "@/components/member";
import { MessageContent } from "@/components/message-files";
import { Screen } from "@/components/screen";
import { Listen } from "@/components/listen";
import { ChatList, GestureArea } from "@/components/ui/native";
import { ToLatest, useAway } from "@/components/to-latest";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../../src/kernel";
import { useMe } from "../../src/me";
import { attachedTo, dropAttached, keepAttached } from "../../src/attached";
import type { Attached } from "../../src/attached";
import { DropHere } from "@/components/drop";
import { notRead, photoEnding, pickPhotos } from "../../src/photos";
import { asFile, useRecorder } from "../../src/voice";
import { heldRecordings } from "../../src/held";

type Row =
  | { key: string; kind: "day"; label: string }
  | {
      key: string;
      kind: "message";
      message: Message;
      continued: boolean;
      thread?: Conversation;
    }
  | { key: string; kind: "unsent"; text: string }
  | { key: string; kind: "approval"; approval: Approval }
  | { key: string; kind: "work"; actorId: string; turn: ChatTurn }
  | { key: string; kind: "activity"; session: ChatSession; first: boolean }
  | { key: string; kind: "note"; text: string };

const marks = { sent: "✓", delivered: "✓✓", read: "✓✓" };
/** The time as a file is named by it: "18.02". */
const clockName = () => new Date().toTimeString().slice(0, 5).replace(":", ".");
/** What is attached to the words, as the box shows it. */
const chip = (file: Attached) => ({
  ...file,
  key: file.uri,
  image: Boolean(file.type?.startsWith("image/")),
});
// Messages from one author a few minutes apart read as one turn.
const TURN = 5 * 60 * 1000;
const open = new Set<Approval["status"]>(["pending", "decided", "uncertain"]);

export default function ChatScreen() {
  const reader = useScreenReader();
  // `room`: opened from a meeting's room, which stays connected under it.
  const { id, room } = useLocalSearchParams<{ id: string; room?: string }>();
  const { chat, actors, name, url } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // The unsent text waits in its chat while you are elsewhere in the app.
  const [draft, setDraft] = useState(() => draftOf(id));
  // Words put back from elsewhere, as a message refused on its way again, show here.
  useFollowedDraft(id, setDraft);
  // A long press shows who has a message and who read it, as Info does in chat apps.
  const [detail, setDetail] = useState<string>();
  useBack(detail !== undefined, () => setDetail(undefined));
  const { fontScale } = useWindowDimensions();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [about, setAbout] = useState(false);
  // Photos and files wait in the box until sent, kept as the words are.
  const [chips, setChips] = useState(() => attachedTo(id).map(chip));
  const [picking, setPicking] = useState(false);
  // More than a screen above the latest messages: a button brings the reader back down.
  const { away, onScroll } = useAway();
  const list = useRef<LegendListRef>(null);
  const recorder = useRecorder();
  const [muted] = useCSSVariable(["--color-muted-foreground"]).map(String);
  const conversation = chat.conversations.find((c) => c.id === id);
  // A meeting's conversation leads into its room while it is on.
  const meeting = liveMeeting(
    useMeetings(conversation?.kind === "meeting", url).meetings,
    id,
  );
  // Files go through Storage, shared in this chat; a message links to them.
  const storage = useStorage(url);
  const shared = useSharedFiles(conversation?.id, url);
  const me = useMe().me?.id;
  const actor = (actorId: string | null) =>
    actors.find((a) => a.id === actorId);
  const thread = conversation?.kind === "thread";
  // Agents coordinate in threads under a chat or a thread; the owner reads them, the answer
  // comes here. Where one is: from the chat down to the thread above.
  const parents = conversation
    ? parentsOf(conversation, chat.conversations)
    : [];
  const place = parents.map((c) => c.title).join(" › ");
  const threads = useMemo(
    () => (conversation ? threadsOf(conversation, chat.conversations) : []),
    [conversation, chat.conversations],
  );
  const openThreads = useMemo(
    () => threads.filter((t) => !t.closed_at),
    [threads],
  );
  // What each agent did for this chat, read back as far as the messages shown: only from
  // the sessions one may read, since another person's are private unless shared.
  const focused = useIsFocused();
  const sessionIds = useMemo(() => {
    if (!focused || !conversation) return [];
    const members = new Set(conversation.members.map((m) => m.session_id));
    return chat.sessions
      .filter((s) => members.has(s.id) && sessionAccess(s, me).read)
      .map((s) => s.id);
  }, [focused, conversation, chat.sessions, me]);
  const outputs = useSessionOutputs(sessionIds);
  const work = useChatWork(
    id,
    sessionIds,
    outputs,
    chat.messages[0]?.created_at,
  );
  const working = useMemo(
    () => (conversation ? workingSessions(conversation, chat.sessions) : []),
    [conversation, chat.sessions],
  );
  // A turn still running rides the working bubble; every other one sits under the message
  // that opened it.
  const { live, finished } = useMemo(() => {
    const live = new Map<string, ChatTurn>();
    const finished = new Map<string, { actorId: string; turn: ChatTurn }[]>();
    for (const { sessionId, turns } of work) {
      const actorId = chat.sessions.find((s) => s.id === sessionId)?.actor_id;
      const last = turns.at(-1);
      if (last && !last.ended && working.some((s) => s.id === sessionId))
        live.set(sessionId, last);
      for (const turn of turns)
        if (actorId && turn !== live.get(sessionId))
          finished.set(turn.delivery, [
            ...(finished.get(turn.delivery) ?? []),
            { actorId, turn },
          ]);
    }
    return { live, finished };
  }, [work, chat.sessions, working]);
  const workError = work.find((w) => w.error)?.error;
  // Opened work stays open as a running turn ends and moves under its message.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpened((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const { available: transcription } = useVoice(url);
  // What extensions do with a message, under it once its details are open.
  const messagePieces = useUiPieces("message", url);
  const voice = useVoiceInput(
    recorder,
    {
      write: (said) => setDraft((now) => dictated(now, said)),
      transcription,
      hold: conversation ? heldRecordings(id) : undefined,
    },
    url,
  );
  // A row is drawn again only when its item or this changes: what else the rows read.
  const drawn = useMemo(
    () => ({ detail, opened, busy, messagePieces, shared }),
    [detail, opened, busy, messagePieces, shared],
  );

  // The chat on screen is the open one: a thread pushed over its chat takes over, and the
  // chat takes back when it shows again. A chat out of sight reads nothing.
  useFocusEffect(
    useCallback(() => {
      if (!conversation) return;
      chat.select(conversation);
      return () => chat.select(undefined);
      // Opening depends on the conversation appearing, not on every chat update.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [conversation?.id]),
  );
  useEffect(() => saveDraft(id, draft), [id, draft]);
  // Opening a member from the panel leaves the chat: the sheet goes with it.
  const pathname = usePathname();
  useEffect(() => setAbout(false), [pathname]);

  // Oldest first, as the conversation happened: the list anchors itself at the end and keeps
  // what the owner is reading in place when history loads above or rows change height.
  const rows = useMemo(() => {
    const result: Row[] = [];
    let day = "";
    let previous: Message | undefined;
    for (const message of chat.messages) {
      const label = dayLabel(message.created_at);
      if (label !== day)
        result.push({ key: `day-${message.seq}`, kind: "day", label });
      result.push({
        key: message.id,
        kind: "message",
        message,
        continued:
          label === day &&
          previous?.author_id === message.author_id &&
          message.created_at - previous.created_at < TURN,
        thread: threads.find((t) => t.root_message_id === message.id),
      });
      for (const delivery of message.deliveries)
        for (const { actorId, turn } of finished.get(delivery.id) ?? [])
          result.push({
            key: `work-${actorId}:${turn.delivery}`,
            kind: "work",
            actorId,
            turn,
          });
      day = label;
      previous = message;
    }
    for (const waiting of chat.unsent)
      if (waiting.conversation_id === id)
        result.push({ key: waiting.id, kind: "unsent", text: waiting.text });
    for (const approval of chat.approvals)
      if (approval.conversation_id === id && open.has(approval.status))
        result.push({ key: approval.id, kind: "approval", approval });
    working.forEach((session, index) =>
      result.push({
        key: `activity-${session.id}`,
        kind: "activity",
        session,
        first: index === 0,
      }),
    );
    if (workError)
      result.push({
        key: "work-error",
        kind: "note",
        text: `Agents' work: ${workError}`,
      });
    return result;
  }, [
    chat.messages,
    chat.unsent,
    chat.approvals,
    working,
    finished,
    workError,
    threads,
    id,
  ]);

  const action = composerAction({
    filled: Boolean(draft.trim() || chips.length),
    interruptible: false,
    dictating: voice.dictating,
    transcribing: voice.transcribing,
  });

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // The words in the box and where they are kept: by the time files are in Storage this
  // screen may be closed, and what is kept is what the chat shows when it opens again.
  function write(next: (typed: string) => string) {
    saveDraft(id, next(draftOf(id)));
    setDraft(next);
  }

  async function send() {
    const files = chips;
    if (!conversation || busy || !(draft.trim() || files.length)) return;
    setError("");
    let said = "";
    try {
      // The files go first, so the message links them. Each leaves the box as soon as
      // Storage has it, its link kept with the words: a later one that fails, or the app
      // closed meanwhile, loses nothing and sends none of them twice.
      if (files.length) {
        setBusy(true);
        await storage.upload(
          await Promise.all(files.map((f) => asFile(f.uri, f.name, f.type))),
          { conversation_id: conversation.id },
          (stored, index) => {
            const sent = files[index]!;
            write((typed) => withFiles(typed, [stored]));
            dropAttached(id, [sent.uri]);
            setChips((now) => now.filter((one) => one !== sent));
          },
        );
      }
      // Kept as a message from here on, until its kernel has it: the box lets its words go,
      // and what the owner types while it travels belongs to the next.
      said = draftOf(id).trim();
      const going = chat.send(conversation, { id: newId(), text: said });
      write((typed) => (typed.trim() === said ? "" : typed));
      await going;
    } catch (e) {
      setError(errorMessage(e));
      // A message its kernel refused comes back to the box, before what was typed since.
      returnToDraft(id, said);
    } finally {
      if (files.length) setBusy(false);
    }
  }

  async function addPhotos(from: "library" | "camera") {
    setPicking(true);
    setError("");
    try {
      const picked = await pickPhotos(from);
      const kept = keepAttached(
        id,
        picked.map((photo, i) => ({
          ...photo,
          name: `Photo ${clockName()}${picked.length > 1 ? `-${i + 1}` : ""}.${photoEnding(photo.type)}`,
        })),
      );
      setChips((now) => [...now, ...kept.map(chip)]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPicking(false);
    }
  }

  async function addFiles() {
    const picked = await DocumentPicker.getDocumentAsync({ multiple: true });
    if (picked.canceled) return;
    const kept = keepAttached(
      id,
      picked.assets.map((a) => ({
        uri: a.uri,
        name: a.name,
        type: a.mimeType,
      })),
    );
    setChips((now) => [...now, ...kept.map(chip)]);
  }

  const sources = [
    {
      title: "Photo library",
      icon: "image",
      onPress: () => void addPhotos("library"),
    },
    {
      title: "Take photo",
      icon: "camera",
      onPress: () => void addPhotos("camera"),
    },
    { title: "Files", icon: "folder", onPress: () => void addFiles() },
  ];

  function message(m: Message, continued: boolean, below?: Conversation) {
    const mine = m.author_id === me;
    const author = actor(m.author_id);
    const agent = author?.kind !== "human";
    const state = receipt(m.deliveries);
    const shown = detail === m.id;
    // A long press opens its details, and only then can its words be selected, so one press
    // never does both; a tap closes them. The long press stays the same while it is held, so
    // the press that opens them does not close them as it ends. The row is no element of its
    // own: what is in it can be reached, and its words open its details where they are read
    // aloud.
    const press = {
      accessible: false,
      onLongPress: () => setDetail(m.id),
      onPress: shown ? () => setDetail(undefined) : undefined,
    };
    const details = reader
      ? () => setDetail(shown ? undefined : m.id)
      : undefined;
    const stamp = (
      <Text className={cn("text-faint text-[13px]", mine && "self-end")}>
        {clockTime(m.created_at)}
        {state ? "  " : ""}
        <Text
          className={cn(
            "text-[13px]",
            state === "read" ? "text-agent-foreground" : "text-faint",
          )}
        >
          {state ? marks[state] : ""}
        </Text>
      </Text>
    );
    const deliveries = shown
      ? m.deliveries.map((delivery) => (
          <Text
            key={delivery.id}
            className="text-[13.5px] leading-[17px] text-muted-foreground"
          >
            {name(delivery.actor_id)} · {deliveryLabels[delivery.status]}
            {delivery.last_error ? `\n${delivery.last_error}` : ""}
          </Text>
        ))
      : null;
    if (mine)
      return (
        <Pressable
          className={cn(
            "max-w-[86%] gap-0.5 self-end rounded-[20px] bg-foreground/7 px-4 py-2.5",
            continued ? "mt-1" : "mt-3",
          )}
          {...press}
        >
          <MessageContent
            details={details}
            text={m.text}
            shared={shared}
            by="human"
            selectable={shown}
          />
          {shown ? stamp : null}
          {deliveries}
          {shown && conversation ? (
            <MessagePieces
              pieces={messagePieces}
              context={{ conversation_id: conversation.id, message_id: m.id }}
            />
          ) : null}
          {below ? (
            <ThreadChip thread={below} name={name} className="mt-1.5" />
          ) : null}
        </Pressable>
      );
    return (
      <Pressable
        className={cn("flex-row gap-2.5", continued ? "mt-1" : "mt-3")}
        {...press}
      >
        <View className="w-8">
          {continued ? null : (
            <ActorMark
              kind={agent ? "agent" : "human"}
              name={author?.name ?? "?"}
            />
          )}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          {continued ? null : (
            <View className="flex-row flex-wrap items-baseline gap-2">
              <Text
                className={cn(
                  "text-[14.5px]",
                  agent ? "font-medium" : "font-semibold",
                )}
              >
                {name(m.author_id)}
              </Text>
              <Text className="text-[12.5px] text-faint">
                {clockTime(m.created_at)}
              </Text>
            </View>
          )}
          <MessageContent
            details={details}
            text={m.text}
            shared={shared}
            by={agent ? "agent" : "human"}
            selectable={shown}
          />
          {author?.kind === "agent" ? (
            <View className="flex-row flex-wrap items-center gap-3">
              {shown ? stamp : null}
              <Listen
                place={`chat:${id}`}
                id={m.id}
                actorId={author.id}
                text={linkedFiles(m.text).text}
                shown={shown}
              />
            </View>
          ) : shown ? (
            stamp
          ) : null}
          {deliveries}
          {shown && conversation ? (
            <MessagePieces
              pieces={messagePieces}
              context={{ conversation_id: conversation.id, message_id: m.id }}
            />
          ) : null}
          {below ? (
            <ThreadChip thread={below} name={name} className="mt-1.5" />
          ) : null}
        </View>
      </Pressable>
    );
  }

  function row(item: Row) {
    switch (item.kind) {
      case "day":
        return (
          <View className="my-3 flex-row items-center gap-3">
            <View className="h-px flex-1 bg-border" />
            <Text className="text-faint text-[13.5px]">{item.label}</Text>
            <View className="h-px flex-1 bg-border" />
          </View>
        );
      case "unsent":
        return (
          <View className="mt-1 max-w-[86%] gap-0.5 self-end rounded-xl border border-dashed border-input px-3 py-2">
            <Text className="text-base leading-[22px]">{item.text}</Text>
            <Text className="self-end text-faint text-[13px]">
              Not sent yet
            </Text>
          </View>
        );
      case "approval":
        return (
          <View className="mt-3">
            <ApprovalCard
              approval={item.approval}
              agent={actor(item.approval.actor_id)?.name ?? "An agent"}
              busy={busy}
              decide={(decision, options) =>
                void act(() => chat.decide(item.approval.id, decision, options))
              }
              answer={(answer) =>
                void act(() => chat.answer(item.approval.id, answer))
              }
            />
          </View>
        );
      case "work": {
        const key = `${item.actorId}:${item.turn.delivery}`;
        return (
          <WorkLine
            name={name(item.actorId)}
            turn={item.turn}
            open={opened.has(key)}
            toggle={() => toggle(key)}
          />
        );
      }
      case "activity": {
        // One bubble per working agent: its step now, its turn so far, its Interrupt.
        const { session } = item;
        const turn = live.get(session.id);
        const key = `${session.actor_id}:${turn?.delivery}`;
        return (
          <View className={item.first ? "mt-3" : "mt-1.5"}>
            <LiveWork
              session={session}
              name={name(session.actor_id)}
              turn={turn}
              open={opened.has(key)}
              toggle={() => toggle(key)}
            />
          </View>
        );
      }
      case "note":
        return <Text className="mt-2 text-faint text-[13px]">{item.text}</Text>;
      default:
        return message(item.message, item.continued, item.thread);
    }
  }

  const other = conversation && chatWith(conversation, actors, me);
  const tool = (
    Icon: LucideIcon,
    label: string,
    onPress: () => void,
    disabled: boolean,
    selected?: boolean,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, selected }}
      disabled={disabled || busy}
      onPress={onPress}
      hitSlop={6}
      className={cn(
        "size-10 items-center justify-center rounded-full active:bg-accent",
        selected && "bg-accent",
        disabled && "opacity-40",
      )}
    >
      <Icon
        style={Icon === PanelRightIcon ? mirror : undefined}
        color={muted}
        size={20}
        strokeWidth={1.5}
      />
    </Pressable>
  );

  return (
    <Screen
      back
      title={conversation?.title ?? "Chat"}
      subtitle={
        conversation
          ? `${thread ? `Thread in «${place || "a chat"}»${conversation.closed_at ? " · closed" : ""} · ` : ""}${presenceLine(conversation, chat.sessions, name)}${chat.realtime === "live" ? "" : ` · ${chat.realtime}`}`
          : undefined
      }
      leading={
        conversation ? (
          // A DM shows whom it is with, as the chat's row does; a group, its own mark.
          <ChatMark conversation={conversation} other={other} small />
        ) : null
      }
      action={
        conversation ? (
          <View className="flex-row items-center">
            {thread && !conversation.closed_at ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                accessibilityState={{ disabled: busy }}
                onPress={() => void act(() => chat.close(conversation))}
                accessibilityLabel="Close thread"
                className="mr-1 min-h-8 justify-center rounded-lg border border-input bg-secondary px-3 active:bg-accent"
              >
                {fontScale > 1.3 ? (
                  <XIcon color={muted} size={20} />
                ) : (
                  <Text className="text-[14.5px] font-medium">
                    Close thread
                  </Text>
                )}
              </Pressable>
            ) : null}
            {room && meeting
              ? // The room's own Chat button, pressed: back into the room.
                tool(
                  MessagesSquareIcon,
                  "Chat",
                  () => router.back(),
                  false,
                  true,
                )
              : meeting
                ? tool(
                    PhoneIcon,
                    "Join",
                    () =>
                      router.push({
                        pathname: "/meetings",
                        params: { room: meeting.id },
                      }),
                    false,
                  )
                : thread
                  ? null
                  : tool(
                      PhoneIcon,
                      conversation.kind === "meeting" ? "Call again" : "Call",
                      () =>
                        router.push({
                          pathname: "/meetings",
                          params: { chat: conversation.id },
                        }),
                      false,
                    )}
            {tool(
              PanelRightIcon,
              "About this chat",
              () => setAbout(true),
              false,
            )}
          </View>
        ) : null
      }
    >
      {openThreads.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          className="border-b border-border"
          contentContainerClassName="items-center gap-2 px-3 py-2"
        >
          {openThreads.map((t) => (
            <ThreadChip key={t.id} thread={t} name={name} />
          ))}
        </ScrollView>
      ) : null}
      {conversation?.paused ? (
        <Text className="border-b border-border bg-attention/10 px-4 py-2 text-[15px] text-attention">
          {thread
            ? `Paused with «${parents[0]?.title ?? "its chat"}»`
            : "Paused"}
        </Text>
      ) : null}
      {/* No textInputNativeID: on iOS it only serves an `offset`, and its invisible accessory
          view delays the input's resign, so after leaving the chat with the keyboard open the
          input could no longer bring it back (react-native-keyboard-controller#1615). */}
      <GestureArea className="flex-1" interpolator="ios">
        <ChatList
          ref={list}
          data={rows}
          extraData={drawn}
          keyExtractor={(item) => (item as Row).key}
          renderItem={({ item }) => row(item as Row)}
          contentContainerStyle={{
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 4,
            paddingBottom: 16,
          }}
          alignItemsAtEnd
          initialScrollAtEnd
          maintainScrollAtEnd
          maintainVisibleContentPosition={{ data: true, size: true }}
          onStartReached={() => void chat.loadEarlier()}
          onStartReachedThreshold={0.4}
          keyboardDismissMode={dismissKeyboard}
          keyboardOffset={insets.bottom}
          onScroll={onScroll}
        />
        <ToLatest
          list={list}
          shown={away}
          label="Back to the latest messages"
        />
      </GestureArea>
      {thread ? (
        <Text
          className="border-t border-border bg-card px-4 pt-3 text-[13.5px] text-muted-foreground"
          style={{ paddingBottom: 12 + insets.bottom }}
        >
          {conversation?.closed_at
            ? "This thread is closed."
            : `Agents' thread in «${place || "the chat"}»`}
        </Text>
      ) : (
        <>
          {/* Files go in a message through Storage: without it there is nowhere for them. */}
          {storage.available ? (
            <DropHere
              accepts="files"
              taking={() => {
                setPicking(true);
                setError("");
              }}
              take={(files, lost) => {
                const kept = keepAttached(id, files);
                setChips((now) => [...now, ...kept.map(chip)]);
                setPicking(false);
                if (lost) setError(notRead(lost));
              }}
            />
          ) : null}
          <Composer
            error={error || chat.error || storage.error}
            chips={chips}
            removeChip={(key) => {
              dropAttached(id, [key]);
              setChips((now) => now.filter((one) => one.key !== key));
            }}
            input={{
              value: draft,
              onChangeText: setDraft,
              placeholder: `Write to ${other?.name ?? conversation?.title ?? "this chat"}`,
            }}
            add={
              storage.available ? { items: sources, busy: picking } : undefined
            }
            voice={{
              issue: voice.issue,
              dictating: voice.dictating,
              transcribing: voice.transcribing,
              seconds: recorder.seconds,
              level: recorder.level,
              dictation: transcription,
              press: voice.press,
              release: voice.release,
              finish: () => void voice.finish(),
              discard: voice.discard,
            }}
            action={action}
            onAction={() => void send()}
            waiting={
              busy || (action === "send" && !(draft.trim() || chips.length))
            }
          />
        </>
      )}
      <PageSheet open={about} onClose={() => setAbout(false)}>
        <View className="flex-row flex-wrap items-center justify-between border-b border-border px-5 py-3">
          <Text className="text-[17px] font-semibold">About this chat</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setAbout(false)}
            hitSlop={12}
          >
            <Text className="text-base font-medium">Done</Text>
          </Pressable>
        </View>
        {conversation ? (
          <ChatAbout
            conversation={conversation}
            actors={actors}
            sessions={chat.sessions}
          />
        ) : null}
      </PageSheet>
    </Screen>
  );
}

/** A thread under a chat: its subject, who coordinates in it, and whether it is closed. */
function ThreadChip({
  thread,
  name,
  className,
}: {
  thread: Conversation;
  name: (actorId: string | null) => string;
  className?: string;
}) {
  const router = useRouter();
  const ion = String(useCSSVariable("--color-agent-foreground"));
  const members = `· ${thread.members.map((m) => name(m.actor_id)).join(", ")}${thread.closed_at ? " · closed" : ""}`;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${thread.title} ${members}`}
      onPress={() => router.push(`/chat/${thread.id}`)}
      className={cn(
        "max-w-[300px] flex-row items-center gap-1.5 self-start rounded-full border border-border bg-background px-3 py-1.5 active:bg-accent",
        thread.closed_at && "opacity-70",
        className,
      )}
    >
      <MessagesSquareIcon color={ion} size={14} strokeWidth={1.75} />
      <Text
        className="shrink text-[13.5px] leading-4 font-medium"
        numberOfLines={1}
      >
        {thread.title}
      </Text>
      <Text
        className="shrink text-[13.5px] leading-4 text-muted-foreground"
        numberOfLines={1}
      >
        {members}
      </Text>
    </Pressable>
  );
}
