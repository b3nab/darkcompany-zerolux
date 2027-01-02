import { useScreenReader } from "@/src/screen-reader";
import { MessageBody } from "@/components/message-body";
import { TalkButton, TalkTurn } from "@/components/talk";
import {
  PresenceDock,
  TalkActs,
  TalkBeside,
  TalkHelp,
  TalkStage,
} from "@/components/talk-looks";
import { setTalkLook, useReadMark, useTalkLook } from "@/src/talk-look";
import type { TalkStop } from "@/components/talk-figure";
import { dismissKeyboard, mirror } from "@/src/direction";
import { useBack } from "@/src/back";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type {
  NativeScrollEvent,
  NativeSyntheticEvent,
  TextInputInstance,
} from "react-native";
import {
  ChevronDownIcon,
  PanelRightIcon,
  PanelLeftIcon,
  FolderClosedIcon,
  ListChecksIcon,
} from "lucide-react-native";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  View,
} from "react-native";
import { Switch } from "@/components/switch";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import Animated, { FadeIn } from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useCSSVariable } from "uniwind";
import {
  draftOf,
  errorMessage,
  folderName,
  forkAfter,
  harnessLabels,
  inputImagesError,
  isLooking,
  saveDraft,
  chapterLabel,
  commandsFor,
  readThread,
  placeApprovals,
  sessionBlocks,
  typedText,
  sessionName,
  sessionRows,
  sessionOutputAt,
  useSignedOut,
  isWorking,
  sessionState,
  useArrivals,
  mentionAt,
  skillsRevision,
  useSessionCommands,
  useSessionEnd,
  useSessionEvents,
  useSessionTurns,
  talkDoing,
  talkStops,
  talkState,
  unheardOf,
  useTalk,
  useLatestSession,
  useSessionFiles,
  useProduced,
  useBackgroundCommands,
  useSessionSubagents,
  useSessionCompacting,
  useHanding,
  useUnrecordedInputs,
  useOwnRunning,
  useSessionQueue,
  useQueue,
  useSessionUsage,
  whenLooking,
  withMention,
  contextShare,
  contextPercent,
  useHarness,
  usdCost,
  useSessionLive,
  useSessionSettings,
  useUiPieces,
  usePieceCounts,
  sessionTabs,
  useVoice,
  useVoiceInput,
  composerAction,
  dictated,
  voiceSessionKey,
  useFollowedDraft,
  agentBox,
  mainSession,
} from "@zerolux/chat";
import type {
  Actor,
  Approval,
  ApprovalItem,
  Chapter,
  ChatSession,
  CommandControl,
  ComposerAction,
  HarnessNow,
  InputImage,
  InputMode,
  LiveItem,
  PlanStep,
  SentInput,
  SessionBlock,
  SessionRow,
  SessionTab,
  SessionUsage,
} from "@zerolux/chat";
import { useVoiceScreen } from "@/src/voice-line";
import { PageSheet } from "@/components/page-sheet";
import { ApprovalCard, ApprovalReceipt } from "@/components/approval-card";
import { Composer as ComposerBox } from "@/components/composer";
import { Face } from "@/components/list-row";
import { ModeChip, ModelChip } from "@/components/session-controls";
import { SessionOverview } from "@/components/session-overview";
import { readingAt, TurnLine } from "@/components/turn-line";
import { BarButton, Screen } from "@/components/screen";
import {
  TakeOver,
  Sharing,
  useInterrupt,
  useOrganize,
  useSessionActs,
  useSessionMenu,
} from "@/components/session";
import { CiTrigger } from "@/components/ci-trigger";
import { GoalSection } from "@/components/goal";
import { Schedules } from "@/components/schedules";
import { SubagentLinks, useSubagentLinks } from "@/components/subagents";
import { useInputActions, useSideChat } from "@/components/session-fork";
import { Menu } from "@/components/action-menu";
import { QueueCard, QueueStack } from "@/components/session-queue";
import { SessionFiles } from "@/components/local-files";
import type { InputBlock, TextBlock } from "@/components/session-fork";
import { ContinueInTerminal } from "@/components/continue-terminal";
import { DropHere } from "@/components/drop";
import { saveFile } from "@/components/save-file";
import { useToast } from "@zerolux/ui";
import { FolderSheet } from "@/components/folder-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LiveItemView, SessionRunView } from "@/components/session-blocks";
import { PlanSteps, ToolRecord } from "@/components/tool-call";
import { Coming } from "@/components/coming";
import { StateMark } from "@/components/state-mark";
import { ChatList } from "@/components/ui/native";
import { ToLatest, useAway } from "@/components/to-latest";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useSession } from "../../src/kernel";
import { useAccess, useMe } from "../../src/me";
import { tabPlace } from "../../src/session-tabs";
import { dismissNotice } from "../../src/notices";
import { inputImage, useBoxPhotos } from "../../src/photos";
import { useRecorder } from "../../src/voice";
import { heldRecordings } from "../../src/held";
import { Opened, useDensity } from "../../src/density";
import { withLive } from "../../src/live-rows";
import type { PrintingRun } from "../../src/live-rows";
import { SentInputView } from "@/components/sent-input";

/** What the stream lists: the session's own blocks and the requests it made. */
type Item = SessionBlock | ApprovalItem;
/** What it is producing now, after the record's work. */
type LiveRow = { kind: "live"; key: string; item: LiveItem };
type SentRow = { kind: "sent"; key: string; input: SentInput };
/** Another chapter of the agent's thread, before or after the session's work. */
type ChapterRow = { kind: "chapter"; key: string; chapter: Chapter };
type Row = SessionRow<Item> | LiveRow | SentRow | ChapterRow;
/** Where in the native record a row's work is, or ends: its blocks are keyed by it. */
const rowAt = (row: Row): number | undefined =>
  row.kind === "live" ||
  row.kind === "sent" ||
  row.kind === "approval" ||
  row.kind === "changes" ||
  row.kind === "chapter"
    ? undefined
    : row.kind === "work"
      ? rowAt(row.steps.at(-1)!)
      : Number(
          (row.kind === "tools" ? row.tools.at(-1)! : row).key.split(".")[0],
        );

/**
 * One agent session, as the meta-harness apps show it: the agent and its state on top, its
 * work turn by turn in the middle, and below the box to write to it, with Interrupt in place
 * of Send while it works. Details and Take over are in About.
 */
export default function SessionPage() {
  // `at`: a place in its history to open at, as a search found it.
  const { id, at, about } = useLocalSearchParams<{
    id: string;
    at?: string;
    /** Opened to be renamed from a list: its About, where the title is, comes up. */
    about?: string;
  }>();
  useVoiceScreen(`/session/${id}`, { sessionId: id });
  return <SessionView key={id} id={id} place={at} about={about === "1"} />;
}

/** An agent's thread around the session shown: its chapters, and how another is shown. */
interface ThreadShown {
  actor: Actor;
  chapters: Chapter[];
  /** Where words written to the agent go to work now, when known. */
  folder?: string;
  /** The chapter shown was asked for: the words go to it, not wherever the thread goes on. */
  asked: boolean;
  /** Shows a chapter; with none named, the one the words would go on in. */
  show: (sessionId?: string) => void;
}

// Only the visible session follows its output time, and only while someone is looking.
function Seen({ session }: { session: ChatSession }) {
  const { chat } = useSession();
  const { id } = session;
  const at = sessionOutputAt(chat, useLatestSession(session));
  useEffect(() => {
    if (!at) return;
    const look = () => {
      if (!isLooking()) return;
      chat.markSeen(id, at);
      dismissNotice(id);
    };
    look();
    return whenLooking(look);
  }, [id, at]);
  return null;
}

/**
 * A session's screen. As a chapter of its agent's thread (`thread`), the other chapters stand
 * before and after its work, each a line that shows it. The box writes to this session when it
 * was asked for, else to the agent: the words go on in its last session, started again by itself
 * when it stopped.
 */
export function SessionView({
  id,
  place,
  about: opened = false,
  thread,
}: {
  id: string;
  place?: string;
  about?: boolean;
  thread?: ThreadShown;
}) {
  const { workspace, chat, url } = useSession();
  const [about, setAbout] = useState(opened);
  // A command chosen in the Overview, on its way to the box.
  const [put, setPut] = useState<string>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const session = chat.sessions.find((s) => s.id === id);
  const focused = useIsFocused();
  const end = useSessionEnd(focused ? id : "");
  const usage = useSessionUsage(id, chat.live);
  const harness = useHarness(
    id,
    `${session?.status}:${session?.activity}:${session?.harness}`,
    (error) => Alert.alert(errorMessage(error)),
  );
  // Its person does everything; others follow it, or work in it, as it is shared.
  const access = useAccess(session);
  const person = workspace?.actors.find(
    (a) => a.id === session?.owner_id,
  )?.name;
  const actorId = session?.actor_id;
  // Every text its agent writes can be listened to, in its voice or another.
  const voice = useMemo(
    () => ({ place: voiceSessionKey({ sessionId: id }), actorId }),
    [actorId, id],
  );

  const {
    events,
    error: readError,
    loading: readingHistory,
    more,
    earlier,
    backTo,
    anew,
  } = useSessionEvents(id, end);
  // Words grow the record. Only tools and other changes can affect files and panels.
  const change = useMemo(
    () =>
      events.findLast(
        (event) => event.type !== "text" && event.type !== "thinking",
      ),
    [events],
  );
  const revision = `${session?.status}:${session?.activity}:${change?.type}:${change?.at}`;
  // How many files it produced, on the Produced button: for whoever may follow it.
  const made =
    useProduced(access.read ? { session: id } : undefined, revision, url)
      .produced?.files ?? [];
  // How many of its background commands run now, on the Background button.
  const running =
    useBackgroundCommands(access.read ? id : undefined, url).commands?.filter(
      (command) => command.status === "running",
    ).length ?? 0;
  // Its panels, each its own screen, with what each counts: the first of its one menu.
  const pieces = useUiPieces("session", url, access.read);
  const counts = usePieceCounts(
    pieces,
    { session_id: id, actor_id: session?.actor_id ?? undefined },
    revision,
    url,
  );
  const tabs = sessionTabs({
    access,
    pieces,
    counts,
    running,
    made: made.length,
  });
  const side = useSideChat(session);
  const [continuing, setContinuing] = useState(false);
  const { me } = useMe();
  const { hosts } = useSession();
  const ownComputer =
    !session?.host_id ||
    hosts.hosts?.find((h) => h.id === session.host_id)?.person_id === me?.id;
  const blocks = useMemo(() => sessionBlocks(events), [events]);
  // What it is for its person, by its light; how its process runs stays inside.
  const state = session && sessionState(session, chat.approvals);
  const { turns, plan } = useSessionTurns(
    id,
    { events, more, anew },
    blocks,
    state === "working" || state === "asks",
  );
  const inputs = useInputActions(session, blocks, voice);
  // A tool's output a page carried cut is read whole from this session's record.
  const record = useMemo(() => ({ sessionId: id }), [id]);
  // A long press forks from the record as it is then, not as it was when the row was drawn.
  const shown = useRef(blocks);
  shown.current = blocks;
  const messageMenu = (block: InputBlock | TextBlock) =>
    inputs.open(block, forkAfter(shown.current, block.key));
  // Its subagents' work, from the tool calls that started them and in About: read again when
  // a tool call comes, which is when one starts.
  const { subagents } = useSessionSubagents(
    id,
    blocks.filter((block) => block.kind === "tool").length,
    url,
  );
  const subagentLinks = useSubagentLinks(id, subagents);
  // The session's requests stand where it made them: open while pending, a receipt after.
  const items = useMemo(
    () =>
      placeApprovals(
        blocks,
        chat.approvals.filter((a) => a.session_id === id),
        events,
      ),
    [blocks, chat.approvals, events, id],
  );
  // The same rows as on the web, each a list item; what arrives live slides in.
  const density = useDensity();
  const working = !!session && isWorking(session);
  const runs = useMemo(
    () => sessionRows(items, density, working),
    [items, density, working],
  );
  const [folds] = useState<Opened>(() => new Map());
  // What it is producing right now follows its record, until the record has it.
  const live = useSessionLive(id, chat.live, events);
  // What the owner sent shows at once, until the record or the queue has it; one sent before
  // the work shown is in the record above it.
  const queue = useSessionQueue(id, chat.live);
  const pendingQueue = useQueue(id, url);
  // What left ZeroLux's queue and its harness is still being handed.
  const handing = useHanding(id, events.at(-1)?.at, url);
  // The inputs seen in a queue since this view opened: the view is its session's alone, and
  // the note lasts as long as it does.
  const [queuedHere] = useState(() => new Set<string>());
  const ownRunning = useOwnRunning(id, chat.live);
  const sent = chat.sentInputs(
    id,
    blocks,
    queue,
    events[0]?.at,
    pendingQueue,
    handing,
    queuedHere,
    ownRunning,
  );
  useUnrecordedInputs(
    sent,
    readingHistory || !session || isWorking(session),
    chat.unrecordedInput,
    handing,
  );
  // As a chapter of its agent's thread, the other chapters stand around its work: those
  // before once its own beginning is in, those after at its end.
  const chapters = thread?.chapters ?? [];
  const chapterAt = ((at) => (at < 0 ? chapters.length : at))(
    chapters.findIndex((c) => c.session_id === id),
  );
  const chapter = (c: Chapter): ChapterRow => ({
    kind: "chapter",
    key: `chapter:${c.session_id}`,
    chapter: c,
  });
  // A tool's output shows in the run of the tool it is within; the rest after the work.
  const printing = withLive(runs, live);
  const rows: Row[] = [
    ...(more ? [] : chapters.slice(0, chapterAt).map(chapter)),
    ...printing.runs,
    ...sent.map((input) => ({
      kind: "sent" as const,
      key: `sent:${input.id}`,
      input,
    })),
    ...printing.left.map((item) => ({
      kind: "live" as const,
      key: `live:${item.id}`,
      item,
    })),
    ...chapters.slice(chapterAt + 1).map(chapter),
  ];
  const fresh = useArrivals(items);
  // Opened at a place in its history, or gone to one: earlier work is read back to it, then it
  // is shown once.
  const list = useRef<LegendListRef>(null);
  const { away, onScroll } = useAway();
  const target = place === undefined ? undefined : Number(place);
  const [sought, setSought] = useState<{ at: number; found: boolean }>();
  useEffect(() => {
    if (target !== undefined) setSought({ at: target, found: true });
  }, [target]);
  const [reading] = useState(readingAt);
  // The turn read is the one of what stands near the top, as one that just went off it is over.
  const follow = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onScroll(event);
    const seen = list.current?.getState();
    if (!seen) return;
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const left =
      contentSize.height - layoutMeasurement.height - contentOffset.y;
    if (left < 24) return reading.set(undefined);
    let at: number | undefined;
    for (let i = Math.max(0, seen.start); i < rows.length; i++) {
      if (at !== undefined && seen.positionAtIndex(i) > seen.scroll + 96) break;
      at = rowAt(rows[i]!) ?? at;
    }
    reading.set(at);
  };
  // The row it opened at, marked for a moment.
  const [marked, setMarked] = useState<string>();
  useEffect(() => {
    if (!marked) return;
    const timer = setTimeout(() => setMarked(undefined), 2500);
    return () => clearTimeout(timer);
  }, [marked]);
  useEffect(() => {
    if (!sought || !events.length) return;
    if (events[0]!.at > sought.at && more) return void backTo(sought.at);
    const index = rows.findIndex((row) => {
      const offset = rowAt(row);
      return offset !== undefined && offset >= sought.at;
    });
    // One that is no longer in the record is not waited for.
    setSought(undefined);
    if (index < 0) return;
    if (sought.found) setMarked(rows[index]!.key);
    requestAnimationFrame(() =>
      list.current?.scrollToIndex({
        index,
        animated: false,
        viewPosition: sought.found ? 0.5 : 0,
      }),
    );
    // `backTo` reads the work before; the rows say when the place is in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sought, events, rows, more]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A row is drawn again only when its item or this changes: what else the rows read.
  const drawn = useMemo(
    () => ({ marked, busy, read: access.read, mine: access.mine, voice }),
    [marked, busy, access.read, access.mine, voice],
  );
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const talk = useTalk();
  const look = useTalkLook();
  const staged = look === "stage" && talk?.session === id;
  if (!session)
    return (
      <Screen back title="Session">
        {chat.known ? (
          <Text className="px-5 py-6 text-[15px] text-muted-foreground">
            This session is no longer listed.
          </Text>
        ) : (
          <Coming rows={4} />
        )}
      </Screen>
    );
  const agent = workspace?.actors.find((a) => a.id === session.actor_id);
  // Without an agent, the session goes by its own title.
  const name = agent?.name ?? sessionName(session, []);
  const asked = chat.approvals.find(
    (one) => one.session_id === id && one.status === "pending",
  );
  const last = blocks.findLast(
    (one) => one.kind === "text" || one.kind === "input",
  );
  const told = last?.kind === "text" ? unheardOf(last.text) : undefined;
  const stops = talkStops(blocks).map((one) => ({
    ...one,
    // To where it is written: a scene steps aside for it.
    go: () => {
      setTalkLook("presence");
      const index = rows.findIndex(
        (row) => String(rowAt(row)) === one.key.split(".")[0],
      );
      if (index >= 0)
        void list.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0.3,
        });
    },
  }));
  const decide = (approval: Approval) => (
    <ApprovalCard
      approval={approval}
      agent={agent ? name : harnessLabels[session.harness]}
      face={
        agent
          ? { kind: "actor", actor: agent }
          : {
              kind: "harness",
              harness: session.harness,
            }
      }
      busy={busy}
      decide={(decision, options) =>
        void act(() => chat.decide(approval.id, decision, options))
      }
      answer={(answer) => void act(() => chat.answer(approval.id, answer))}
    />
  );
  const chatTitle = (chatId: string) =>
    chat.conversations.find((c) => c.id === chatId)?.title;
  return (
    <Screen
      back
      title={thread ? name : session.title || name}
      // Its state only while it works: to its person a session is never "stopped".
      subtitle={[
        agent && !thread && agent.name,
        harnessLabels[session.harness] ?? session.harness,
        folderName(session.workspace),
      ]
        .filter(Boolean)
        .join(", ")}
      leading={
        <Face
          size="sm"
          face={
            agent
              ? { kind: "actor", actor: agent }
              : { kind: "harness", harness: session.harness }
          }
        />
      }
      action={
        <View className="flex-row">
          <BarButton
            icon={mirror ? PanelLeftIcon : PanelRightIcon}
            label="Overview"
            badge={running}
            onPress={() => setAbout(true)}
          />
          <SessionActions
            session={session}
            ask={side.ask}
            continueThere={ownComputer ? () => setContinuing(true) : undefined}
          />
        </View>
      }
    >
      {focused ? <Seen session={session} /> : null}
      <TurnLine
        turns={turns}
        working={state === "working" || state === "asks"}
        asks={state === "asks"}
        reading={reading}
        going={sought?.at}
        go={(at) => {
          if (more && at < (events[0]?.at ?? Infinity))
            return setSought({ at, found: false });
          const index = rows.findIndex((row) => {
            const offset = rowAt(row);
            return offset !== undefined && offset >= at;
          });
          if (index >= 0)
            void list.current?.scrollToIndex({
              index,
              animated: true,
              viewPosition: 0,
            });
        }}
      />
      <SubagentLinks value={subagentLinks}>
        <SessionFiles
          value={{ sessionId: id, folder: session.workspace, kernel: url }}
        >
          <ToolRecord value={record}>
            <Opened value={folds}>
              <View className="flex-1">
                {/* Under a scene it is neither seen nor reached. */}
                <View
                  className="flex-1"
                  aria-hidden={staged}
                  pointerEvents={staged ? "none" : "auto"}
                >
                  <ChatList
                    ref={list}
                    data={rows}
                    extraData={drawn}
                    keyExtractor={(row) => (row as Row).key}
                    renderItem={({ item }) =>
                      (item as Row).kind === "chapter" ? (
                        <ChapterLine
                          chapter={(item as ChapterRow).chapter}
                          show={thread!.show}
                        />
                      ) : (item as Row).kind === "live" ? (
                        <LiveItemView item={(item as LiveRow).item} />
                      ) : (item as Row).kind === "sent" ? (
                        <SentInputView input={(item as SentRow).input} />
                      ) : (
                        <View
                          className={cn(
                            "rounded-xl",
                            marked === (item as Row).key && "bg-primary/10",
                          )}
                        >
                          <SessionRunView
                            run={item as SessionRow<Item>}
                            place={target}
                            live={(item as Partial<PrintingRun>).live}
                            fresh={fresh}
                            chatTitle={chatTitle}
                            inputMenu={access.read ? messageMenu : undefined}
                            harness={access.write ? harness : undefined}
                            voice={voice}
                            renderApproval={(approval: Approval) =>
                              // Its requests are its person's to decide; others see them wait.
                              approval.status === "pending" && access.mine ? (
                                decide(approval)
                              ) : (
                                <ApprovalReceipt
                                  approval={approval}
                                  waitingFor={access.mine ? undefined : person}
                                />
                              )
                            }
                          />
                        </View>
                      )
                    }
                    contentContainerStyle={{
                      gap: 14,
                      paddingLeft: 16,
                      paddingRight: 16,
                      paddingTop: 12,
                      paddingBottom: 16,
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
                    onScroll={follow}
                    ListFooterComponent={
                      <>
                        <TalkTurn session={id} />
                        {readingHistory ||
                        (isWorking(session) && state !== "asks") ||
                        sent.some(
                          (i) => i.status === "sending" || i.status === "sent",
                        ) ? (
                          <View className="self-start">
                            <StateMark state="running" size={16} />
                          </View>
                        ) : null}
                      </>
                    }
                    ListEmptyComponent={
                      readingHistory ? null : (
                        <Text
                          className={
                            readError
                              ? "text-[15px] text-destructive"
                              : "text-[15px] text-faint"
                          }
                        >
                          {readError || "Nothing recorded yet."}
                        </Text>
                      )
                    }
                  />
                  <ToLatest
                    list={list}
                    shown={away}
                    label="Back to the latest work"
                  />
                </View>
                {staged && talk ? (
                  <TalkStage
                    working={state === "working" || state === "asks"}
                    doing={talkDoing(blocks)}
                    stops={stops}
                    name={agent?.name ?? harnessLabels[session.harness]}
                    aside={
                      asked && access.mine ? (
                        decide(asked)
                      ) : talk.turn !== "hearing" &&
                        talk.turn !== "sending" &&
                        told ? (
                        <MessageBody text={told} />
                      ) : undefined
                    }
                  />
                ) : null}
              </View>
            </Opened>
          </ToolRecord>
        </SessionFiles>
      </SubagentLinks>
      <Composer
        session={session}
        name={name}
        notice={error}
        recordEnd={(events.at(-1)?.at ?? -1) + 1}
        thread={thread}
        harness={harness}
        ask={side.ask}
        overview={() => setAbout(true)}
        tabs={tabs}
        answer={() => blocks.findLast((block) => block.kind === "text")?.text}
        doing={talkDoing(blocks)}
        stops={stops}
        talkName={agent?.name ?? harnessLabels[session.harness]}
        put={put}
      >
        {plan?.some((step) => step.status !== "done") ? (
          <PlanBar steps={plan} />
        ) : null}
      </Composer>
      {inputs.sheet}
      {side.sheet}
      <PageSheet open={continuing} onClose={() => setContinuing(false)}>
        <SheetHead
          title="Continue in terminal"
          close={() => setContinuing(false)}
        />
        <View className="px-5 py-6">
          <ContinueInTerminal session={session} />
        </View>
      </PageSheet>
      <PageSheet open={about} onClose={() => setAbout(false)}>
        <SheetHead title="Overview" close={() => setAbout(false)} />
        <SessionOverview
          session={session}
          made={made}
          plan={plan}
          usage={usage}
          harness={harness}
          subagents={subagents}
          tabs={tabs.filter((tab) => tab.key !== "about")}
          openTab={(tab) => {
            const place = tabPlace(tab, id, !!thread);
            setAbout(false);
            if (place !== "about") router.push(place);
          }}
          invoke={(command) => {
            setAbout(false);
            setPut(command);
          }}
          compact={
            access.write
              ? () => {
                  setAbout(false);
                  void act(() => chat.compact(session.id));
                }
              : undefined
          }
          go={(href) => {
            setAbout(false);
            router.push(href);
          }}
          automations={
            <View className="gap-5 border-b border-border px-5 py-4">
              <GoalSection session={session} />
              <Schedules session={session} />
              <CiTrigger session={session} />
            </View>
          }
          own={
            <View className="gap-5 pt-4">
              {access.mine ? <Organize session={session} /> : null}
              {access.mine ? <Budget session={session} /> : null}
              {access.mine ? null : <Sharing session={session} />}
              <TakeOver session={session} />
            </View>
          }
        />
      </PageSheet>
    </Screen>
  );
}

/**
 * The box to write to the session as its owner: the words go into the native session, a new
 * turn when it is idle, or joining the turn it is working on; held, Send waits for the turn
 * or stops it first. `/compact` runs the harness's own compaction, "/" offers the commands
 * and "@" the files. What stays above it while the session works, as its plan, comes as
 * children.
 */
function Composer({
  session,
  name,
  notice,
  recordEnd,
  thread,
  harness,
  ask,
  overview,
  tabs,
  answer,
  doing,
  stops,
  talkName,
  put,
  children,
}: {
  session: ChatSession;
  name: string;
  notice: string;
  harness: HarnessNow;
  /** Asks something on the side. */
  ask: () => void;
  overview: () => void;
  /** Its panels, each its own screen. */
  tabs: SessionTab[];
  /** The last thing its agent said. */
  answer: () => string | undefined;
  /** For a talk: what it does now, what it did, and whom one talks with. */
  doing?: string;
  stops: TalkStop[];
  talkName: string;
  /** A command put in the box from elsewhere. */
  put?: string;
  /** Where the record shown ends: what is sent now comes after. */
  recordEnd: number;
  /** Its agent's thread, on the agent's page: its folder is chosen there. */
  thread?: ThreadShown;
  children?: ReactNode;
}) {
  const reader = useScreenReader();
  const insets = useSafeAreaInsets();
  const { chat, url, actors, hosts } = useSession();
  const toast = useToast();
  const access = useAccess(session);
  // One's own agent, whose session this is.
  const { me } = useMe();
  const mine = access.write
    ? actors.find(
        (a) =>
          a.id === session.actor_id &&
          a.kind === "agent" &&
          a.owner_id === me?.id,
      )
    : undefined;
  const stop = useInterrupt(session);
  // A command of its person's own that runs with no turn at work: Stop ends it alone.
  const own =
    stop.allowed || !access.write
      ? undefined
      : harness.state?.beside?.find((one) => one.own);
  // The chip a command opened.
  const [chip, setChip] = useState<"model" | "mode">();
  const offered = useSessionCommands(
    session.id,
    url,
    skillsRevision(harness.state?.skills),
  );
  // Steers its harness has yet to take, then what ZeroLux holds for the turns after.
  const queue = useSessionQueue(session.id, chat.live);
  const waiting = useQueue(session.id, url);
  const usage = useSessionUsage(session.id, chat.live);
  // Shown for every compaction, whoever started it, until its summary or failure.
  const compacting = useSessionCompacting(session.id, chat.live);
  const settings = useSessionSettings(
    session.id,
    `${session.status}:${session.activity}`,
    url,
  );
  const { available: transcription } = useVoice(url);
  // The unsent text waits in its session while you are elsewhere in the app, or with its agent
  // on the agent's page.
  const drafts = thread ? agentBox(thread.actor.id) : session.id;
  const [draft, setDraft] = useState(() => draftOf(drafts));
  // To a session, or to its agent: then the kernel says which session took the words.
  const write = (text: string, mode?: InputMode, images: InputImage[] = []) =>
    thread && !thread.asked
      ? chat
          .inputAgent(thread.actor.id, text, {
            mode,
            images,
            shown: session.id,
            after: recordEnd,
          })
          .then((taken) => {
            if (taken.session.id !== session.id) thread.show(taken.session.id);
          })
      : chat.input(session.id, text, mode, images, recordEnd);
  const box = useRef<TextInputInstance>(null);
  const [cursor, setCursor] = useState(draft.length);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  // Photos go with the words, or alone; they wait in the box until sent, kept as the words are.
  const attached = useBoxPhotos(drafts, setError);
  const photos = attached.photos;
  useEffect(() => {
    if (put) setDraft((now) => (now.trim() ? `${put}${now}` : put));
  }, [put]);
  const agent = String(useCSSVariable("--color-agent"));
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [draft, cursor]);
  const commands = dismissed ? [] : commandsFor(draft, offered.commands);
  // "@" offers the session's files; a command's menu comes first.
  const mention =
    dismissed || commands.length ? undefined : mentionAt(draft, cursor);
  const files = useSessionFiles(session.id, mention?.query, url);
  useBack(!!commands.length || !!(mention && files.length), () =>
    setDismissed(true),
  );
  const mentionFile = (path: string) => {
    if (!mention) return;
    void Haptics.selectionAsync();
    const next = withMention(draft, mention, path);
    setDraft(next.text);
    setCursor(next.cursor);
    requestAnimationFrame(() =>
      box.current?.setSelection(next.cursor, next.cursor),
    );
  };
  useEffect(() => saveDraft(drafts, draft), [drafts, draft]);
  // Words the voice line kept back show here at once.
  useFollowedDraft(drafts, setDraft);
  // Words written to a session that stopped start it again by themselves.
  const open = access.write;
  const recorder = useRecorder();
  const voice = useVoiceInput(
    recorder,
    {
      write: (said) => setDraft((now) => dictated(now, said)),
      transcription,
      hold: heldRecordings(drafts),
    },
    url,
  );
  /** Runs a command that is no input of the session's; what it did not do stays in the box. */
  const run = async (text: string) => {
    setSending(true);
    setError("");
    try {
      await chat.runCommand(session.id, text);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setSending(false);
    }
  };
  const acts = useSessionActs(session);
  const router = useRouter();
  /** What a command of its harness's own terminal opens here. */
  const control = (does: CommandControl, args: string) => {
    const open = (tab?: SessionTab) => {
      const place = tab ? tabPlace(tab, session.id, !!thread) : "about";
      if (place === "about") overview();
      else router.push(place);
    };
    switch (does) {
      case "rename":
        return void acts.rename(args);
      case "archive":
        return acts.update({ archived: true });
      case "fork":
        return acts.fork();
      case "aside":
        return ask();
      case "new":
        return router.push("/");
      case "sessions":
        return router.push("/conversations");
      case "usage":
        return router.push("/usage");
      case "accounts":
        return router.push(
          `/accounts/${session.host_id ?? hosts.hosts?.find((h) => h.here)?.id}`,
        );
      case "copy": {
        const last = answer();
        if (!last) return setError("There is no answer to copy yet");
        void Clipboard.setStringAsync(last);
        return toast({ title: "Copied", tone: "success" });
      }
      case "export":
        return void harness
          .page()
          .then((page) =>
            saveFile(
              new Blob([page], { type: "text/html" }),
              `${session.title || "session"}.html`,
            ),
          )
          .catch((e: unknown) => setError(errorMessage(e)));
      case "background":
        return open(tabs.find((tab) => tab.key === "background"));
      case "changes":
        return open(
          tabs.find((tab) => tab.piece?.extension === "zerolux.git") ??
            tabs.find((tab) => tab.key === "produced"),
        );
      default:
        return overview();
    }
  };
  // While it works, words join the turn; held, Send waits for the turn or stops it first.
  const send = async (mode?: InputMode) => {
    const text = draft;
    const sent = photos;
    if (!open || (!text.trim() && !sent.length)) return;
    const typed = typedText(text, offered);
    const refused =
      typed.kind === "elsewhere"
        ? `/${typed.name} is only in ${harnessLabels[session.harness]}'s own terminal.`
        : typed.kind !== "words"
          ? sent.length
            ? "Send the photos without a command"
            : undefined
          : inputImagesError(sent.map((photo) => ({ type: photo.type ?? "" })));
    if (refused) return setError(refused);
    setError("");
    // What was typed or picked meanwhile stays.
    const clear = () => {
      setDraft((now) => (now === text ? "" : now));
      attached.drop(sent.map((photo) => photo.uri));
    };
    if (typed.kind === "open") {
      clear();
      if (typed.does === "model" || typed.does === "mode")
        return setChip(typed.does);
      if (typed.does === "file") return begin("@");
      return control(typed.does, typed.args);
    }
    if (typed.kind !== "run") {
      let images: InputImage[];
      try {
        images = sent.map(inputImage);
      } catch (e) {
        return setError(errorMessage(e));
      }
      // It shows at once at the session's end; a failure stays there, to send again.
      clear();
      return void write(
        typed.kind === "words" ? typed.text : text.trim(),
        mode,
        images,
      ).catch(() => undefined);
    }
    if (await run(typed.text)) clear();
  };
  /** Starts the box with a sign its harness reads: a file, a command, the shell. */
  const begin = (sign: string) => {
    const next =
      sign === "@" && draft && !/\s$/.test(draft)
        ? `${draft} @`
        : sign === "@"
          ? `${draft}@`
          : `${sign}${draft}`;
    setDraft(next);
    setCursor(next.length);
    requestAnimationFrame(() => box.current?.focus());
  };
  const filled = Boolean(draft.trim() || photos.length);
  // Send queues while it works; held, it goes into the turn now, or in place of it.
  const modes: [string, InputMode][] = [
    ["Into this turn", "steer"],
    ["Stop and send", "interrupt"],
  ];
  const chooseMode = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (Platform.OS === "ios")
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...modes.map(([label]) => label), "Cancel"],
          cancelButtonIndex: modes.length,
          destructiveButtonIndex: 1,
        },
        (index) => {
          if (index < modes.length) void send(modes[index]![1]);
        },
      );
    else
      Alert.alert(
        `Send to ${name}`,
        undefined,
        [
          ...modes.map(([text, mode]) => ({
            text,
            onPress: () => void send(mode),
          })),
          { text: "Cancel", style: "cancel" as const },
        ],
        { cancelable: true },
      );
  };
  const action = composerAction({
    filled,
    interruptible: stop.allowed || !!own,
    dictating: voice.dictating,
    transcribing: voice.transcribing,
  });
  // Ending a dictation is the composer's own: here Send and Interrupt.
  const act = (now: ComposerAction) =>
    void (now !== "interrupt"
      ? send()
      : own
        ? harness.change({ stop: own.id })
        : stop.interrupt());
  const above = (
    <>
      {children}
      {mine ? (
        <AgentBar session={session} agent={mine} thread={thread} />
      ) : null}
      {session.last_error === "signed_out" ? (
        <SignedOutBar session={session} />
      ) : null}
      {compacting ? (
        <View className="flex-row items-center gap-2 px-1.5">
          <ActivityIndicator
            size="small"
            color={agent}
            style={{ transform: [{ scale: 0.7 }] }}
          />
          <Text className="flex-1 text-[13.5px] text-muted-foreground">
            Compacting…
          </Text>
        </View>
      ) : null}
      {waiting.length ? (
        <QueueStack session={session} items={waiting} write={access.write} />
      ) : null}
      {queue.length ? (
        <LegendList
          data={queue}
          keyExtractor={(item) => item.id}
          style={{ flexGrow: 0, maxHeight: 110 }}
          estimatedItemSize={48}
          contentContainerStyle={{ gap: 6 }}
          nestedScrollEnabled
          renderItem={({ item }) => (
            <QueueCard session={session} item={item} changeable={false} />
          )}
        />
      ) : null}
      {mention && files.length ? (
        <View className="max-h-56 overflow-hidden rounded-[18px] border border-border bg-popover">
          <LegendList
            data={files}
            keyExtractor={(path) => path}
            estimatedItemSize={38}
            style={{ flexGrow: 0, maxHeight: 224 }}
            keyboardShouldPersistTaps="always"
            renderItem={({ item: path }) => {
              const cut = path.lastIndexOf("/") + 1;
              return (
                <Pressable
                  onPress={() => mentionFile(path)}
                  accessibilityRole="button"
                  accessibilityLabel={`Mention ${path}`}
                  className="flex-row items-baseline gap-2 px-3 py-2.5 active:bg-accent"
                >
                  <Text className="font-mono text-[13.5px]">
                    {path.slice(cut)}
                  </Text>
                  <Text
                    numberOfLines={1}
                    className="flex-1 font-mono text-[12.5px] text-faint"
                  >
                    {path.slice(0, cut)}
                  </Text>
                </Pressable>
              );
            }}
          />
        </View>
      ) : null}
      {commands.length ? (
        <View className="overflow-hidden rounded-[18px] border border-border bg-popover">
          <LegendList
            data={commands}
            keyExtractor={(command) => command.invoke}
            estimatedItemSize={38}
            style={{ flexGrow: 0, maxHeight: 224 }}
            keyboardShouldPersistTaps="always"
            renderItem={({ item: command }) => (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setDraft(`${command.invoke} `);
                }}
                accessibilityRole="button"
                className="flex-row items-baseline gap-2 px-3 py-2.5 active:bg-accent"
              >
                <Text className="font-mono text-[13.5px]">
                  {command.invoke}
                  {command.hint ? (
                    <Text className="font-mono text-[12.5px] text-faint">
                      {" "}
                      {command.hint}
                    </Text>
                  ) : null}
                </Text>
                <Text
                  numberOfLines={1}
                  className="flex-1 text-[13.5px] text-muted-foreground"
                >
                  {command.description}
                </Text>
              </Pressable>
            )}
          />
        </View>
      ) : null}
    </>
  );
  const talk = useTalk();
  const look = useTalkLook();
  const talks = talk?.session === session.id;
  useReadMark(session.id);
  // Its light is beside the box, and the words in the page.
  const beside = talks && (look === "page" || look === "companion");
  if (!access.write)
    return (
      <View
        className="gap-2 px-2.5 pt-2"
        style={{ paddingBottom: 8 + insets.bottom }}
      >
        {above}
        <Text className="px-1.5 pb-1 text-[13.5px] text-muted-foreground">
          Shared with you to read
        </Text>
      </View>
    );
  return (
    <>
      <DropHere accepts="images" {...attached.dropped} />
      <ComposerBox
        compact
        keep={!!chip}
        loud={
          <ModeChip
            loud
            session={session}
            settings={settings}
            open={false}
            setOpen={(open) => setChip(open ? "mode" : undefined)}
          />
        }
        above={
          <>
            {above}
            {talks && look === "presence" ? (
              <PresenceDock
                working={stop.allowed}
                doing={doing}
                stops={stops}
                name={talkName}
              />
            ) : null}
            {beside ? <TalkHelp /> : null}
          </>
        }
        error={notice || error || stop.error}
        chips={attached.chips}
        removeChip={(key) => attached.drop([key])}
        inputRef={box}
        input={{
          value: draft,
          onChangeText: setDraft,
          editable: open,
          onSelectionChange: (event) =>
            setCursor(event.nativeEvent.selection.start),
          placeholder: open
            ? beside && talk.turn !== "speaking"
              ? talkState(talk)
              : stop.allowed
                ? `Queue for ${name}`
                : // A long name takes the line: what else one can write would be cut.
                  name.length > 16
                  ? `Write to ${name}`
                  : `Write to ${name}, or / for commands`
            : undefined,
        }}
        add={{
          busy: attached.picking,
          disabled: !open,
          // Photos, then what else can start here, as its harness's own terminal takes it.
          items: [
            ...attached.sources,
            ...(reader &&
            action === "send" &&
            stop.allowed &&
            open &&
            filled &&
            !sending
              ? [{ title: "Send options", icon: "send", onPress: chooseMode }]
              : []),
            { divider: true },
            {
              title: "Mention a file",
              icon: "file-text",
              onPress: () => begin("@"),
            },
            {
              title: "A command",
              icon: "square-terminal",
              onPress: () => begin("/"),
            },
            // Where its harness says it runs a command of its person's own.
            ...(harness.state?.shell
              ? [
                  {
                    title: "Run in the shell",
                    icon: "chevron-right",
                    onPress: () => begin("!"),
                  },
                ]
              : []),
            { divider: true },
            {
              title: "Ask on the side",
              icon: "message-circle-question",
              onPress: ask,
            },
          ],
        }}
        middle={
          <>
            <ModelChip
              session={session}
              settings={settings}
              harness={harness}
              open={chip === "model"}
              setOpen={(open) => setChip(open ? "model" : undefined)}
            />
            <ModeChip
              session={session}
              settings={settings}
              open={chip === "mode"}
              setOpen={(open) => setChip(open ? "mode" : undefined)}
            />
          </>
        }
        trailing={<ContextRing usage={usage} onPress={overview} />}
        voice={{
          issue: voice.issue,
          dictating: voice.dictating,
          transcribing: voice.transcribing,
          seconds: recorder.seconds,
          level: recorder.level,
          dictation: transcription && open,
          press: voice.press,
          release: voice.release,
          finish: () => void voice.finish(),
          discard: voice.discard,
        }}
        talk={{
          busy: talks,
          start: open ? <TalkButton session={session.id} /> : null,
          beside: beside ? <TalkBeside working={stop.allowed} /> : null,
          acts: beside ? <TalkActs /> : null,
        }}
        action={action}
        onAction={act}
        onHold={
          action === "send" && stop.allowed && open ? chooseMode : undefined
        }
        waiting={
          action === "interrupt"
            ? stop.busy
            : action === "send" && (!open || !filled || sending)
        }
      />
    </>
  );
}

/** Another chapter of an agent's thread, as a line between two rules: a tap shows it. */
function ChapterLine({
  chapter,
  show,
}: {
  chapter: Chapter;
  show: (sessionId: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        void Haptics.selectionAsync();
        show(chapter.session_id);
      }}
      className="flex-row items-center gap-3 py-1.5 active:opacity-60"
    >
      <View className="h-px flex-1 bg-border" />
      <Text numberOfLines={1} className="max-w-[80%] text-[14.5px] text-faint">
        {chapterLabel(chapter)}
      </Text>
      <View className="h-px flex-1 bg-border" />
    </Pressable>
  );
}

/**
 * Above the box of one's own agent's session: whether the agent's chats go to it, or what makes
 * them, and the words written to the agent with them. On the agent's page, where those words go
 * to work too, its folder, changed here for what is written next; words to a chapter asked for
 * go to work in its own.
 */
function AgentBar({
  session,
  agent,
  thread,
}: {
  session: ChatSession;
  agent: Actor;
  thread?: ThreadShown;
}) {
  const { chat, setAgentFolder, setMainSession, url } = useSession();
  const [muted, attention] = useCSSVariable([
    "--color-muted-foreground",
    "--color-attention",
  ]).map(String);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const folder = thread?.folder;
  const place = mainSession(session, agent, chat);
  const [making, setMaking] = useState(false);
  const makeMain = () => {
    void Haptics.selectionAsync();
    setError("");
    setMaking(true);
    setMainSession(agent.id, session.id)
      .then(() => readThread(url, agent.id))
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setMaking(false));
  };
  if (!place && (!thread || thread.asked)) return null;
  return (
    <View className="gap-1 px-1.5">
      <View className="flex-row items-center gap-3">
        {thread && !thread.asked ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Folder"
            accessibilityValue={{ text: folder ?? "None" }}
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              setChoosing(true);
            }}
            className="min-w-0 flex-1 flex-row items-center gap-1.5 active:opacity-60"
          >
            <FolderClosedIcon
              color={folder ? muted : attention}
              size={14}
              strokeWidth={1.5}
            />
            <Text
              numberOfLines={1}
              className={cn(
                "shrink text-[13.5px]",
                folder ? "text-muted-foreground" : "text-attention",
              )}
            >
              {folder ? folderName(folder) : "Choose a folder"}
            </Text>
            <ChevronDownIcon
              color={folder ? muted : attention}
              size={12}
              strokeWidth={1.5}
            />
          </Pressable>
        ) : (
          <View className="flex-1" />
        )}
        {place === "main" ? (
          <Text className="max-w-[50%] text-[13.5px] text-muted-foreground">
            Main session
          </Text>
        ) : place ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: making }}
            disabled={making}
            hitSlop={8}
            onPress={makeMain}
            className="max-w-[55%] rounded-full border border-border px-2.5 py-1 active:opacity-60"
          >
            <Text className="text-[13.5px]">Make main session</Text>
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text className="text-[13.5px] text-destructive">{error}</Text>
      ) : null}
      {choosing ? (
        <FolderSheet
          from={folder ?? null}
          onClose={() => setChoosing(false)}
          onChoose={(path) => {
            setChoosing(false);
            setError("");
            // Its thread goes on where its folder is: read again, and shown from there.
            setAgentFolder(agent.id, path)
              .then(() => readThread(url, agent.id))
              .then(
                () => thread?.show(),
                (e: unknown) => setError(errorMessage(e)),
              );
          }}
        />
      ) : null}
    </View>
  );
}

/** What can be done with the session, behind its "…"; what it holds is in its Overview. */
function SessionActions({
  session,
  ask,
  continueThere,
}: {
  session: ChatSession;
  ask: () => void;
  continueThere?: () => void;
}) {
  const menu = useSessionMenu(session, { ask, continueThere });
  return <Menu label="Session actions" items={menu} />;
}

/** A sheet's title and its Done. */
function SheetHead({ title, close }: { title: string; close: () => void }) {
  return (
    <View className="min-h-14 flex-row flex-wrap content-center items-center justify-between px-5">
      <Text className="text-[18px] font-semibold">{title}</Text>
      <Pressable accessibilityRole="button" onPress={close} hitSlop={12}>
        <Text className="text-[16px] font-medium">Done</Text>
      </Pressable>
    </View>
  );
}

/**
 * The session's plan, pinned above the box: how far it is and the step in hand; opened,
 * every step.
 */
function PlanBar({ steps }: { steps: PlanStep[] }) {
  const [open, setOpen] = useState(false);
  const [agent, faint] = useCSSVariable(["--color-agent", "--color-faint"]).map(
    String,
  );
  const done = steps.filter((step) => step.status === "done").length;
  const current =
    steps.find((step) => step.status === "active") ??
    steps.find((step) => step.status !== "done");
  return (
    <View className="overflow-hidden rounded-[18px] border border-border bg-card">
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Plan: ${done} of ${steps.length} done`}
        accessibilityState={{ expanded: open }}
        className="min-h-11 flex-row items-center gap-2.5 px-4 py-1.5 active:bg-accent"
      >
        <ListChecksIcon color={agent} size={17} strokeWidth={1.75} />
        <Text className="text-[13.5px] text-faint">
          {done} of {steps.length}
        </Text>
        <Text
          numberOfLines={1}
          className={cn("flex-1 text-[15.5px]", open && "opacity-0")}
        >
          {current?.text}
        </Text>
        <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <ChevronDownIcon color={faint} size={14} strokeWidth={1.5} />
        </View>
      </Pressable>
      {open ? (
        <Animated.View
          entering={FadeIn.duration(160)}
          className="border-t border-border"
        >
          <LegendList
            data={steps}
            style={{ flexGrow: 0, maxHeight: 240 }}
            contentContainerStyle={{
              paddingLeft: 12,
              paddingRight: 12,
              paddingTop: 8,
              paddingBottom: 8,
              gap: 4,
            }}
            estimatedItemSize={24}
            renderItem={({ item }) => <PlanSteps steps={[item]} />}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

/**
 * A session whose last turn failed because its harness's sign-in is gone, on the kernel's
 * computer and its person's: until it is made again, Sign in opens its sheet.
 */
function SignedOutBar({ session }: { session: ChatSession }) {
  const { hosts, url } = useSession();
  const { me } = useMe();
  const router = useRouter();
  const host = hosts.hosts?.find((h) => h.here);
  const mine = session.owner_id === me?.id;
  const onKernel = !session.host_id || session.host_id === host?.id;
  const gone = useSignedOut(
    session,
    host && mine && onKernel ? host.id : undefined,
    url,
  );
  if (!host || !gone) return null;
  return (
    <View className="flex-row items-center justify-between gap-3 rounded-xl border border-attention/40 bg-card py-1.5 pr-1.5 pl-3">
      <Text className="flex-1 text-[14.5px] text-attention">{gone.label}</Text>
      <Button
        size="sm"
        onPress={() =>
          router.push({
            pathname: "/sign-in",
            params: { host: host.id, ...gone.target, name: gone.name },
          })
        }
      >
        <Text>Sign in</Text>
      </Button>
    </View>
  );
}

/** How full the session's context is, as its harness last said: a ring that warms as it fills. */
function ContextRing({
  usage,
  onPress,
}: {
  usage: SessionUsage | null;
  onPress: () => void;
}) {
  const [track, agent, attention, destructive] = useCSSVariable([
    "--color-input",
    "--color-agent",
    "--color-attention",
    "--color-destructive",
  ]).map(String);
  const share = contextShare(usage);
  if (share === undefined) return null;
  const tone = share >= 0.95 ? destructive : share >= 0.8 ? attention : agent;
  const round = 2 * Math.PI * 7.5;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Context ${contextPercent(share)}% full`}
      hitSlop={4}
      className="size-9 items-center justify-center active:opacity-70"
    >
      <Svg
        width={20}
        height={20}
        viewBox="0 0 20 20"
        style={{ transform: [{ rotate: "-90deg" }] }}
      >
        <Circle
          cx={10}
          cy={10}
          r={7.5}
          stroke={track}
          strokeWidth={3}
          fill="none"
        />
        <Circle
          cx={10}
          cy={10}
          r={7.5}
          stroke={tone}
          strokeWidth={3}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${round * Math.min(1, share)} ${round}`}
        />
      </Svg>
    </Pressable>
  );
}

/**
 * Its own title, pinned at the top of the Console, or archived out of it, and the budget
 * that stops its turns once its harness reports that much spent.
 */
function Organize({ session }: { session: ChatSession }) {
  const organize = useOrganize(session);
  const [title, setTitle] = useState(session.title);
  const save = () => {
    if (title.trim() && title.trim() !== session.title) organize.rename(title);
  };
  return (
    <View className="gap-3">
      <View className="gap-2">
        <Text className="text-[15px] text-faint">Title</Text>
        <Input
          accessibilityLabel="Session title"
          value={title}
          onChangeText={setTitle}
          onSubmitEditing={save}
          onBlur={save}
          placeholder="Untitled session"
          returnKeyType="done"
        />
      </View>
      <View className="flex-row items-center gap-3">
        <Text className="flex-1 text-[15px]">Pinned</Text>
        <Switch
          accessibilityLabel="Pinned"
          value={organize.pinned}
          onValueChange={organize.pin}
        />
      </View>
      <View className="flex-row items-center gap-3">
        <Text className="flex-1 text-[15px]">Archived</Text>
        <Switch
          accessibilityLabel="Archived"
          value={organize.archived}
          onValueChange={organize.archive}
        />
      </View>
    </View>
  );
}

/** What the session may spend, and what it has spent, as its harness reports it. */
function Budget({ session }: { session: ChatSession }) {
  const { chat } = useSession();
  const organize = useOrganize(session);
  const usage = useSessionUsage(session.id, chat.live);
  const [budget, setBudget] = useState(
    session.budget_usd ? String(session.budget_usd) : "",
  );
  // A phone in Italian writes 1,50: the comma is the decimal point.
  const saveBudget = () => {
    const usd = budget.trim() ? Number(budget.replace(",", ".")) : 0;
    if (!Number.isFinite(usd) || usd < 0) {
      setBudget(session.budget_usd ? String(session.budget_usd) : "");
      return;
    }
    if (usd !== (session.budget_usd ?? 0)) organize.budget(usd);
  };
  const cost = usage?.cost_usd ?? null;
  const spent =
    session.harness === "codex"
      ? "Codex reports no cost"
      : cost === null
        ? session.budget_usd
          ? "No cost reported yet"
          : "No limit"
        : session.budget_usd
          ? `${usdCost(cost)} of ${usdCost(session.budget_usd)}`
          : `${usdCost(cost)} so far, no limit`;
  return (
    <View className="gap-2">
      <Text className="text-[15px] text-faint">Budget</Text>
      {session.harness === "codex" ? null : (
        <View className="flex-row items-center gap-2">
          <Text className="font-mono text-base text-muted-foreground">$</Text>
          <Input
            value={budget}
            onChangeText={setBudget}
            onSubmitEditing={saveBudget}
            onBlur={saveBudget}
            placeholder="No limit"
            keyboardType="decimal-pad"
            returnKeyType="done"
            accessibilityLabel="Budget in dollars"
            className="flex-1 font-mono"
          />
        </View>
      )}
      <Text className="text-[13.5px] text-faint">{spent}</Text>
    </View>
  );
}
