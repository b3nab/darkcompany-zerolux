import { useTypeInto } from "./type-into";
import { MenuEntries } from "./native-menus";
import {
  Fragment,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactNode } from "react";
import { Link, useMatch, useNavigate, useSearchParams } from "react-router";
import { cn } from "cn";
import {
  ChevronLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FileTextIcon,
  FolderIcon,
  MessageCircleQuestionMarkIcon,
  SquareSlashIcon,
  SquareTerminalIcon,
  ImagePlusIcon,
  ListChecksIcon,
  PanelRightIcon,
} from "lucide-react";
import {
  takeable,
  chapterLabel,
  commandsFor,
  consoleSessions,
  contextShare,
  contextPercent,
  delegatedBy,
  delegatedTo,
  draftOf,
  returnToDraft,
  errorMessage,
  folderName,
  forkAfter,
  goalWays,
  harnessLabels,
  inputImageTypes,
  isLooking,
  kernelUrl,
  mentionAt,
  pieceTab,
  placeApprovals,
  readThread,
  recall,
  saveDraft,
  sentWords,
  sessionAccess,
  sessionBlocks,
  typedText,
  sessionComputer,
  sessionName,
  sessionOutputAt,
  sessionMenu,
  sessionState,
  sessionStateLabels,
  sessionTabs,
  setAgentFolder,
  mainSession,
  setMainSession,
  tokenCount,
  typedSince,
  useBackgroundCommands,
  skillsRevision,
  useSessionCommands,
  useSessionCompacting,
  useHanding,
  useQueueError,
  useUnrecordedInputs,
  useSessionEvents,
  useSessionTurns,
  talkState,
  talkDoing,
  talkStops,
  unheardOf,
  useTalk,
  useSessionFiles,
  useQueue,
  useOwnRunning,
  useSessionQueue,
  useSessionSubagents,
  agentNames,
  subagentAt,
  subagentName,
  subagentStarted,
  useSessionUsage,
  usePieceCounts,
  useUiPieces,
  useFollowedDraft,
  useVoice,
  voiceSessionKey,
  whenLooking,
  withMention,
  type Approval,
  type SessionBlock,
  type Talk,
} from "@zerolux/chat";
import type {
  Caret,
  Chapter,
  CommandControl,
  DiscoveredSession,
  Chat,
  ChatSession,
  InputImage,
  InputMode,
  Perform,
  PlanStep,
  Recalling,
  RowState,
  UiPiece,
  Host,
  SentInput,
  SessionUsage,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { isWorking } from "./presence";
import { HarnessMark, SessionMark } from "@/components/profile";
import {
  InputBubble,
  Compacting,
  LiveTail,
  SessionBlocks,
} from "@/components/session-blocks";
import type { LiveOf } from "@/components/session-blocks";
import { Listen } from "@/components/listen";
import { useListen, useReadAloud } from "./voice-line";
import { PlanSteps, SessionAgents } from "@/components/tool-call";
import { Reveal } from "@/components/reveal";
import { setDensity, useDensity } from "@/components/density";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ApprovalCard, ApprovalReceipt } from "./ApprovalCard";
import { sendsOnEnter } from "./ChatView";
import { useMe } from "./AuthGate";
import { FilesPanel, Pane, TerminalPanel } from "./SessionCode";
import { useFolderChoice } from "./folder-input";
import { SubagentPanel } from "./SessionSubagents";

import { AskOnTheSide, ForkHere, InputActions } from "./SessionFork";
import { SessionQueue, sendModeOf } from "./SessionQueue";
import { SessionSchedules } from "./SessionSchedules";
import { useReadingPlace } from "./reading";
import { LoadingEarlier } from "@/components/loading-earlier";
import { ToLatest } from "@/components/to-latest";
import { ExtensionView, MessageActions } from "./extension-view";
import { PlaceTitle } from "./native-ui";
import { SessionTriggers } from "./SessionTriggers";
import { ContinueInTerminal } from "./ContinueInTerminal";
import { GoalCard } from "./SessionGoal";
import { useLatestSession, useSessionEnd } from "./session-output";
import type { Fork } from "./SessionFork";
import type { CodePane } from "./SessionCode";
import { Composer } from "@/components/composer";
import { useSessionImages } from "@/components/session-images";
import { draftFiles, heldRecordings } from "./draft-files";
import { HeadEnd, HeadStart } from "./panes";
import { Working } from "@/components/working";
import { SidePanel } from "@/components/side-panel";
import {
  SessionPanel,
  TabCount,
  keepTab,
  lastTab,
  panelBeside,
  panelWhole,
  signalRoom,
  useMeasured,
  useOfferControls,
} from "./session-panel";
import { appKeys, keyLabel } from "./app-menu";
import { lucideIcon } from "./lucide-icon";
import { BesidePanel, ViewHead, ViewRail } from "./view";
import type { Beside } from "./view";

import { SessionFilesProvider, imagesIn } from "@/components/local-files";
import type { SessionFiles } from "@/components/local-files";
import { desktopHere } from "./desktop";
import { SignedOut } from "./SignIn";
import { useToast } from "@zerolux/ui";
import { TurnLine } from "./TurnLine";
import { RunCommand } from "./app-menu";
import { SETTINGS } from "./routes";
import { Overview, ProducedFiles } from "./Overview";
import { useHarness } from "./harness";
import type { HarnessNow } from "./harness";
import { ModeChip, ModelChip, useControls } from "./HarnessControls";
import { BudgetField } from "./Team";
import { useInUse, useInTab } from "./strip";
import { MessageText } from "@/components/message-text";
import { TalkButton, TalkTurn, useTalkKeys } from "./talk";
import {
  PresenceDock,
  TalkActs,
  TalkBeside,
  TalkHelp,
  TalkStage,
} from "./talk-looks";
import type { Waits } from "./talk-looks";
import { setTalkLook, useTalkLook } from "./talk-look";
import type { TalkStop } from "./talk-figures";
import { useReadMark } from "./read-mark";

/** A picked image as the kernel takes it: its type and base64 bytes. */
export const imageOf = (file: File) =>
  new Promise<InputImage>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        media_type: file.type,
        data: String(reader.result).split(",", 2)[1] ?? "",
      });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const rowStateLabels: Record<Exclude<RowState, "idle">, string> = {
  running: "Running",
  asks: "Asks",
  failed: "Failed",
  unseen: "New",
};

/**
 * The state mark beside a Console row's title. With nothing to tell, a quiet dot that says
 * nothing: its session may be starting, or its harness may not say what it does.
 */
export function RowMark({ state }: { state: RowState }) {
  if (state === "running") return <Working label={rowStateLabels.running} />;
  if (state === "idle")
    return <span aria-hidden className="size-2 rounded-full bg-faint/50" />;
  return (
    <span
      role="img"
      aria-label={rowStateLabels[state]}
      className={cn(
        "size-2 rounded-full",
        state === "asks" && "bg-attention",
        state === "failed" && "bg-destructive",
        state === "unseen" && "bg-agent",
      )}
    />
  );
}

/**
 * A session of the project's own harness, read where the harness keeps it, as it goes on. The
 * first input makes it the workspace's, and its page then is the workspace's session's.
 */
export function NativeSessionView({
  native,
  chat,
  busy,
  perform,
}: {
  native: DiscoveredSession;
  chat: Chat;
  busy: boolean;
  perform: Perform;
}) {
  const inTab = useInTab();
  const { events, error, more, earlier } = useSessionEvents(
    native.id,
    undefined,
    undefined,
    true,
  );
  const blocks = sessionBlocks(events);
  const reading = useReadingPlace(true, { more, load: earlier });
  useLayoutEffect(reading.settle, [reading.settle, events]);
  const voice = useVoice();
  const listen = useListen(
    voiceSessionKey({ sessionId: native.id, native: true }),
  );
  const navigate = useNavigate();
  // Unsent words stay with it, also those the voice line kept back.
  const drafts = `native:${native.id}`;
  const [text, setText] = useState(() => draftOf(drafts));
  useEffect(() => saveDraft(drafts, text), [drafts, text]);
  useFollowedDraft(drafts, setText);
  // Images attached to the words are kept with them, as the words are.
  const [keptImages] = useState(() => draftFiles(drafts));
  const attachments = useSessionImages(!busy, keptImages);
  const title = native.title || "Untitled session";
  const continueWith = (said: string, picked = attachments.picked) =>
    perform(async () => {
      const session = await chat.continueNative(
        native.id,
        said,
        await Promise.all(picked.map(({ file }) => imageOf(file))),
        events.length ? events[events.length - 1]!.at + 1 : undefined,
      );
      setText("");
      saveDraft(drafts, "");
      // Gone with the words: what was attached meanwhile stays.
      await keptImages.save(
        attachments.picked
          .filter((one) => !picked.includes(one))
          .map(({ file }) => file),
      );
      navigate(`/console/${session.id}`);
    });
  return (
    <section
      aria-label={`${title}'s session`}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      {...attachments.drop}
    >
      {attachments.overlay}
      {inTab && (
        <ViewHead
          title={title}
          detail={
            <span title={native.workspace}>
              {folderName(native.workspace)}, open in your terminal
            </span>
          }
        />
      )}
      {!inTab && (
        <header className="flex h-12 shrink-0 items-center gap-2.5 px-3 md:px-4">
          <HeadStart />
          <Link
            to="/console"
            aria-label="All sessions"
            className={buttonVariants({
              variant: "ghost",
              size: "icon-sm",
              className: "md:hidden",
            })}
          >
            <ChevronLeftIcon />
          </Link>
          <HarnessMark harness={native.harness} className="size-5.5" />
          <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
            <h2 className="truncate text-[14px] font-semibold">{title}</h2>
            <p
              title={native.workspace}
              className="shrink-0 text-[12.5px] text-faint"
            >
              {folderName(native.workspace)}, open in your terminal
            </p>
          </div>
          <HeadEnd />
        </header>
      )}
      <div
        ref={reading.scroller}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-4 [overflow-anchor:none] md:px-6"
        onScroll={reading.onScroll}
      >
        <LoadingEarlier
          loading={reading.loadingEarlier}
          label="Loading earlier work"
        />
        <div ref={reading.top} />
        <div
          ref={reading.list}
          className="mx-auto flex max-w-3xl flex-col gap-3"
        >
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <SessionBlocks
            blocks={blocks}
            record={{ sessionId: native.id, native: true }}
            chatTitle={(id) =>
              chat.conversations.find((c) => c.id === id)?.title
            }
            textActions={
              listen &&
              ((block) => <Listen {...listen(block.key, block.text)} />)
            }
          />
          {/* Words written to it that did not go, as by the voice line: to send again or let go. */}
          {chat
            .sentInputs(native.id, blocks, [], events[0]?.at)
            .map((input) => (
              <SentInputBubble
                key={input.id}
                input={input}
                retry={() => void chat.retryInput(input.id).catch(() => {})}
                drop={() => chat.dropInput(input.id)}
              />
            ))}
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 md:px-6">
        <Composer
          label={`Continue ${title}`}
          placeholder={`Continue ${title}`}
          text={text}
          setText={setText}
          chips={attachments.chips}
          extra={!!attachments.picked.length}
          blocked={!!attachments.error}
          error={attachments.error}
          open
          busy={busy}
          send={() => {
            if (
              (text.trim() || attachments.picked.length) &&
              !attachments.error
            )
              void continueWith(text.trim());
          }}
          voice={{
            transcription: voice.available,
            hold: heldRecordings(drafts),
          }}
        />
      </div>
    </section>
  );
}

/** Where a session was that is no longer here, or not for one to read. */
export const NoSession = () => (
  <p className="text-[14px] text-muted-foreground">No such session.</p>
);

/** An agent's thread around the session shown: its chapters, and how another is shown. */
export interface ThreadShown {
  actor: Actor;
  /** Its sessions, the oldest first. */
  chapters: Chapter[];
  /** Where the words written to it go to work now; none when one is to be chosen. */
  folder: string | undefined;
  /**
   * The session shown was asked for, by its own page or as a chapter: the words go to it, not
   * wherever the thread goes on.
   */
  asked: boolean;
  /** Where the box keeps unsent words: with the session on its page, with the agent on its. */
  box: string;
  /**
   * Shows a chapter, on a file of its folder when one is named; with no chapter named, the
   * one its thread goes on in.
   */
  show: (sessionId?: string, file?: string) => void;
}

/** A chapter of an agent's thread, as a line between two rules: a click shows it. */
function ChapterLine({
  chapter,
  show,
}: {
  chapter: Chapter;
  /** None for the chapter shown. */
  show?: () => void;
}) {
  // The chapter shown says it in the page's head: only the others are named, to go to.
  if (!show) return null;
  return (
    <button
      type="button"
      onClick={show}
      className="flex h-8 w-fit max-w-full items-center gap-2 self-center rounded-full px-3 text-[12.5px] text-faint outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent"
    >
      <span className="truncate">{chapterLabel(chapter)}</span>
      <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
    </button>
  );
}

/**
 * One session: who and where, its work in the middle, and a box to steer it. As a chapter of
 * its agent's thread (`thread`), the other chapters stand around its work. The box writes to
 * this session when it was asked for, else to the agent, which takes the words on wherever its
 * thread goes on.
 */
export function SessionView({
  session,
  chat,
  actors,
  hosts,
  busy,
  perform,
  thread,
  opens,
}: {
  session: ChatSession;
  chat: Chat;
  actors: Actor[];
  /** The workspace's computers: a session on a joined one is reached through its link. */
  hosts?: Host[];
  busy: boolean;
  perform: Perform;
  thread?: ThreadShown;
  /** A file of its folder it opens on. */
  opens?: string;
}) {
  // The joined computer it runs on, if one: About says which and whether it is online.
  const computer = sessionComputer(session, hosts);
  // The kernel's own computer, where its person signs Claude Code in again.
  const kernelHost = hosts?.find((host) => host.here);
  const name = sessionName(session, actors);
  const agent = actors.find((a) => a.id === session.actor_id);
  // What it is for its person, by its light and in its header; how its process runs stays inside.
  const state = sessionState(session, chat.approvals);
  const working = isWorking(session);
  const { me } = useMe(actors);
  // Its person does everything; shared to write, one works in it too; to read, one follows it.
  const access = sessionAccess(session, me?.id);
  // What is attached to the words being written stays with them: with the session, or
  // with its agent, as the draft does.
  // Read once, where the words written are first read from: the view lasts as long as
  // its session is shown.
  const [keptImages] = useState(() => draftFiles(thread?.box ?? session.id));
  const attachments = useSessionImages(access.write, keptImages);
  const voice = useVoice();
  // The agent's words, heard in its voice or the standard one.
  const listen = useListen(voiceSessionKey({ sessionId: session.id }));
  const look = useTalkLook();
  const talking = useTalk();
  const staged = look === "stage" && talking?.session === session.id;
  const other = chat.sessions.find((one) => one.id === talking?.waits);
  const waits = other && {
    title: other.title || "Session",
    to: `/console/${other.id}`,
  };
  useReadMark(
    session.id,
    () => document.querySelector(`[data-session-pane="${session.id}"]`),
    look === "page" || look === "companion",
    look === "presence" || look === "stage",
  );
  // The new title while renaming.
  const [title, setTitle] = useState<string>();
  async function rename(event: React.FormEvent) {
    event.preventDefault();
    const next = title?.trim();
    if (
      next &&
      (await perform(() => chat.updateSession(session.id, { title: next })))
    )
      setTitle(undefined);
  }
  // Where its record ends now: its own words reach it, another session's do not.
  const end = useSessionEnd(session.id) ?? chat.outputs[session.id]?.end;
  const { events, error, more, earlier, backTo, anew, loading } =
    useSessionEvents(session.id, end);
  // Its record as it is drawn: made again only when the record changes, not at every word
  // the session streams.
  const blocks = useMemo(() => sessionBlocks(events), [events]);
  const talkName = agent?.name ?? harnessLabels[session.harness];
  const stops = useMemo(
    () =>
      talkStops(blocks).map((one) => ({
        ...one,
        // To where it is written: a scene steps aside for it.
        go: () => {
          setTalkLook("presence");
          setTimeout(
            () =>
              document
                .querySelector(`[data-at="${one.key.split(".")[0]}"]`)
                ?.scrollIntoView({ block: "center", behavior: "smooth" }),
            60,
          );
        },
      })),
    [blocks],
  );
  const doingNow = talkDoing(blocks);
  const { turns, plan } = useSessionTurns(
    session.id,
    { events, more, anew },
    blocks,
    working,
  );
  // The images its agent's words show, in their order, for the lightbox.
  const images = useMemo(
    () =>
      imagesIn(
        blocks.flatMap((block) => (block.kind === "text" ? [block.text] : [])),
      ),
    // The blocks are its events'.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events],
  );
  // What it produces before its record has it, after the recorded work: read by the parts
  // that show it, not here.
  const liveOf = useMemo<LiveOf>(
    () => ({ sessionId: session.id, read: chat.live, events }),
    [session.id, chat.live, events],
  );
  // Its context being summarized, asked for or the harness's own.
  const compacting = useSessionCompacting(session.id, chat.live);
  // The inputs ZeroLux keeps for the next turns, one a turn, in order.
  const waiting = useQueue(session.id);
  // Words given to the turn in progress that its harness has not taken yet.
  const queue = useSessionQueue(session.id, chat.live);
  // The owner's inputs on their way, until the record or the queue has them; one sent before
  // the work shown is in the record above it.
  // What left ZeroLux's queue and its harness is still being handed.
  const handing = useHanding(session.id, events.at(-1)?.at);
  // The inputs seen in a queue since this view opened: the view is its session's alone, and
  // the note lasts as long as it does.
  const [queuedHere] = useState(() => new Set<string>());
  const ownRunning = useOwnRunning(session.id, chat.live);
  const sent = chat.sentInputs(
    session.id,
    blocks,
    queue,
    events[0]?.at,
    waiting,
    handing,
    queuedHere,
    ownRunning,
  );
  // What was written to it, oldest first, for Up and Down in its box: its record's inputs
  // that are no chat's messages, then those on their way to it.
  const written = useMemo(
    () =>
      sentWords([
        ...blocks.flatMap((block) =>
          block.kind === "input" && !block.chat ? [block.text] : [],
        ),
        ...sent.map((input) => input.text),
      ]),
    [blocks, sent],
  );
  useUnrecordedInputs(
    sent,
    working || loading || compacting,
    chat.unrecordedInput,
    handing,
  );
  const refused = useQueueError(session.id);
  // How full its context is and what it has used, as its harness last said.
  const usage = useSessionUsage(session.id, chat.live);
  // The turn waits on something it runs.
  const waitsOnTool = blocks.some(
    (block) => block.kind === "tool" && !block.result && !block.stopped,
  );
  const turnFrom = Date.parse(
    blocks.findLast((block) => block.kind === "input")?.time ?? "",
  );
  const density = useDensity();
  const at = sessionOutputAt(chat, useLatestSession(session));
  // New words grow the record. Tools and turn boundaries can also change the
  // files, subagents and panels beside it.
  const change = useMemo(
    () =>
      events.findLast(
        (event) => event.type !== "text" && event.type !== "thinking",
      ),
    [events],
  );
  const revision = `${session.status}:${session.activity}:${change?.type}:${change?.at}`;
  const [pane, setPane] = useState<CodePane | undefined>(
    opens ? "files" : undefined,
  );
  // A file of its folder that its words name, opened in the file viewer, on the line they name.
  const [file, setFile] = useState<
    { path: string; line?: number; at: number } | undefined
  >(opens ? { path: opens, at: 0 } : undefined);
  // The files its words name, read from its computer; on this one, in the desktop app, the
  // Finder shows them too.
  const here = desktopHere() && !computer;
  const files = useMemo<SessionFiles>(
    () => ({
      id: session.id,
      folder: session.workspace,
      images,
      here,
      openFile: access.read
        ? (path, line) => {
            setFile({ path, line, at: Date.now() });
            setPane("files");
          }
        : undefined,
    }),
    [session.id, session.workspace, images, here, access.read],
  );
  // The subagents it started, each with work of its own to open beside its own.
  const { subagents = [] } = useSessionSubagents(session.id, revision);
  const [shownSubagent, setShownSubagent] = useState<string>();
  const subagent = subagents.find((s) => s.id === shownSubagent);
  const openSubagent = (id: string) => {
    setShownSubagent(id);
    setPane("subagent");
  };
  // Its agents as their calls and messages name them: Codex's root is the session's own.
  const agents = useMemo<SessionAgents>(() => {
    const names = agentNames(subagents);
    return {
      name: (target) => (target === "/root" ? name : names(target)),
      open: (target) => {
        const found = subagentAt(subagents, target);
        return found && (() => openSubagent(found.id));
      },
    };
    // Opening one sets only state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subagents, name]);
  // The session that started this one, and those this one started, to delegate work.
  const parent = delegatedBy(session, chat.sessions);
  const delegates = delegatedTo(session.id, chat.sessions);
  // A new session from this one, whole or before an input, with the owner's words, opened.
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  // Its own terminal: for its person, on a computer of theirs.
  const [continuing, setContinuing] = useState(false);
  const ownComputer =
    !session.host_id ||
    !hosts ||
    hosts.some((h) => h.id === session.host_id && h.person_id === me?.id);
  const fork: Fork = (at, text) =>
    perform(async () => {
      const { session: forked } = await chat.forkSession(
        session.id,
        at === undefined ? {} : { at },
      );
      if (text) await chat.input(forked.id, text);
      navigate(`/console/${forked.id}`);
    });
  const readAloud = useReadAloud({ sessionId: session.id, own: access.mine });
  // What its harness holds and how it works, as it says now.
  const harness = useHarness(
    session.id,
    revision,
    (error) => void perform(() => Promise.reject(error)),
  );
  const own = sessionMenu(session, access, {
    rename: () => setTitle(session.title),
    update: (changes) =>
      void perform(() => chat.updateSession(session.id, changes)),
    fork: () => void fork(undefined),
    ask: () => setAsking(true),
    continueThere: ownComputer ? () => setContinuing(true) : undefined,
    density,
    setDensity,
    readAloud,
  });
  const menu = harness.state?.exports
    ? [
        ...own,
        { divider: true } as const,
        {
          title: "Save as a page",
          icon: "file-down",
          onPress: () =>
            void perform(async () => savePage(session, await harness.page())),
        },
      ]
    : own;
  // The pane it is in decides where its panel goes, not the window: beside it in a wide one,
  // over its work in a narrow one, as when two sessions sit side by side.
  const inTab = useInTab();
  const [measurePane, paneWidth] = useMeasured<HTMLDivElement>();
  // With the bar at its edge the pane is narrower by as much.
  const beside = panelBeside(paneWidth) || (inTab && (paneWidth ?? 0) >= 880);
  // Notes on lines go to the session as input: for those who may write to it.
  const note = access.write
    ? async (text: string) => void (await chat.input(session.id, text))
    : undefined;
  const chatTitle = (id: string | null) =>
    chat.conversations.find((c) => c.id === id)?.title;
  const background = useBackgroundCommands(session.id);
  // The panels the workspace's extensions bring beside a session, and what each counts there.
  const panels = useUiPieces("session");
  // What extensions do with a message of its record, for whoever reads it.
  const messagePieces = useUiPieces("message");
  const messageActions = (at: number | undefined) =>
    at !== undefined &&
    messagePieces.length > 0 && (
      <MessageActions
        pieces={messagePieces}
        context={{ session_id: session.id, at }}
      />
    );
  const place = {
    session_id: session.id,
    actor_id: session.actor_id ?? undefined,
  };
  const counts = usePieceCounts(panels, place, revision);
  const panelKey = (piece: UiPiece) => pieceTab(piece);
  const panel = panels.find((piece) => panelKey(piece) === pane);
  const running =
    background.commands?.filter((command) => command.status === "running")
      .length ?? 0;
  // The panel's tabs, and the one it shows: opened again where it was left.
  const tabs = sessionTabs({ access, pieces: panels, counts, running, made: 0 })
    .filter((tab) => tab.key !== "background" && tab.key !== "produced")
    .map((tab) =>
      tab.key === "about"
        ? {
            ...tab,
            title: "Overview",
            icon: "layers",
            count: running + subagents.length,
            tone: "agent" as const,
          }
        : tab,
    )
    .sort((a, b) => Number(b.key === "about") - Number(a.key === "about"));
  const show = (next: CodePane) => {
    if (next !== "subagent") keepTab(session.id, next);
    setPane(next);
  };
  const toggle = (next: CodePane) =>
    pane === next ? setPane(undefined) : show(next);
  const runHere = useContext(RunCommand);
  const toast = useToast();
  /** What a command of its harness's own terminal opens here. */
  const control = (does: CommandControl, args: string) => {
    switch (does) {
      case "rename":
        return args
          ? void perform(() => chat.updateSession(session.id, { title: args }))
          : setTitle(session.title);
      case "archive":
        return void perform(() =>
          chat.updateSession(session.id, { archived: true }),
        );
      case "fork":
        return void fork(undefined);
      case "aside":
        return setAsking(true);
      case "new":
        return runHere("new-session");
      case "sessions":
        return runHere("command-menu");
      case "copy": {
        const last = blocks.findLast((block) => block.kind === "text");
        return void perform(async () => {
          if (!last) throw new Error("There is no answer to copy yet.");
          await navigator.clipboard.writeText(last.text);
          toast({ title: "Copied", tone: "success" });
        });
      }
      case "export":
        return void perform(async () =>
          savePage(session, await harness.page()),
        );
      case "accounts": {
        const own = session.host_id ?? kernelHost?.id;
        return navigate(own ? `${SETTINGS}/computers/${own}` : SETTINGS);
      }
      case "usage":
        return navigate("/usage");
      case "changes": {
        const git = panels.find((piece) => piece.extension === "zerolux.git");
        return show(git ? panelKey(git) : "files");
      }
      default:
        return show("about");
    }
  };
  // Open is what shows: a tab that is no longer there leaves nothing to close.
  const togglePanel = () =>
    code ? setPane(undefined) : show(lastTab(session.id, tabs).key);
  // The keys and ⌘K reach its panel and its menu while it is in front.
  useOfferControls(session.id, {
    tabs,
    menu,
    show: (key) => show(key as CodePane),
    togglePanel,
  });
  // What counts something, beside the name.
  const signals = tabs.filter((tab) => tab.count > 0);
  const [measureHeader, headerWidth] = useMeasured<HTMLElement>();
  const room = signalRoom(headerWidth);
  const code =
    access.read &&
    (pane === "files" ? (
      <FilesPanel
        key={file?.at}
        file={file?.path}
        line={file?.line}
        session={session}
        name={name}
        revision={revision}
        send={note}
      />
    ) : pane === "subagent" && subagent ? (
      <SubagentPanel
        session={session}
        subagent={subagent}
        grown={end}
        chatTitle={chatTitle}
      />
    ) : pane === "about" ? (
      <Overview
        session={session}
        actors={actors}
        usage={usage}
        plan={plan ?? []}
        background={background}
        subagents={subagents}
        openSubagent={openSubagent}
        delegates={delegates}
        delegatedBy={
          parent && (
            <Link
              to={`/console/${parent.id}`}
              className="underline-offset-4 hover:underline"
            >
              {sessionName(parent, actors)}
            </Link>
          )
        }
        computer={
          computer
            ? `${computer.name}, ${computer.online ? "online" : "offline"}`
            : hosts?.find((host) => host.here)?.name
        }
        produced={
          access.read && (
            <ProducedFiles
              session={session.id}
              agent={thread?.actor.id}
              revision={revision}
              open={files.openFile}
            />
          )
        }
        openFile={files.openFile}
        harness={harness}
        invoke={(command) => {
          const box = thread?.box ?? session.id;
          if (!draftOf(box).trim()) returnToDraft(box, command);
        }}
        compact={
          access.write
            ? () => void chat.compact(session.id, "").catch(() => {})
            : undefined
        }
        goal={
          goalWays(session.harness) && (
            <GoalCard
              session={session}
              read={chat.live}
              write={access.write}
              busy={busy}
              perform={perform}
            />
          )
        }
        automations={
          access.write && (
            <>
              <SessionSchedules
                session={session}
                busy={busy}
                perform={perform}
              />
              <SessionTriggers
                session={session}
                revision={revision}
                busy={busy}
                perform={perform}
              />
            </>
          )
        }
        budget={
          // Codex reports no cost: a budget there would never be reached.
          (session.harness !== "codex" || !!session.budget_usd) && (
            <BudgetField
              budget={session.budget_usd}
              cost={usage?.cost_usd ?? null}
              busy={busy}
              set={
                access.mine && session.harness !== "codex"
                  ? (usd) =>
                      perform(() =>
                        chat.updateSession(session.id, { budget_usd: usd }),
                      )
                  : undefined
              }
            />
          )
        }
        takeover={
          access.mine && takeable(session)
            ? () => void perform(() => chat.takeoverPi(session.id))
            : undefined
        }
        write={access.write}
        busy={busy}
        perform={perform}
      />
    ) : panel ? (
      <Pane>
        {/* A view drawn as a screen, as a Split, takes the whole panel under its tab. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 has-[[data-screen]]:overflow-hidden has-[[data-screen]]:p-0">
          <PlaceTitle.Provider value={panel.title}>
            <ExtensionView
              piece={panel}
              context={place}
              beside={{ write: note, revision }}
            />
          </PlaceTitle.Provider>
        </div>
      </Pane>
    ) : pane === "terminal" && access.write ? (
      <TerminalPanel session={session} perform={perform} />
    ) : undefined);
  const renaming = (
    <form
      className="flex min-w-0 flex-1 gap-2"
      onSubmit={(e) => void rename(e)}
    >
      <Input
        aria-label="Session title"
        value={title ?? ""}
        onChange={(e) => setTitle(e.target.value)}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          setTitle(undefined);
        }}
        className="h-8 min-w-0 flex-1 text-[15px]"
      />
      <Button
        type="submit"
        size="sm"
        className="h-8"
        disabled={busy || !title?.trim()}
      >
        Save
      </Button>
      <Button
        type="button"
        size="sm"
        className="h-8"
        variant="outline"
        onClick={() => setTitle(undefined)}
      >
        Cancel
      </Button>
    </form>
  );
  // What it opens beside its work: the panels, and a subagent one opened from a call.
  const besides: Beside[] = [
    ...tabs.map((tab, i) => ({
      key: tab.key,
      title: tab.title,
      icon: lucideIcon(tab.icon),
      count: tab.count,
      tone: tab.tone === "agent" ? ("agent" as const) : undefined,
      open: pane === tab.key && !!code,
      toggle: () => toggle(tab.key),
      keys: i < 9 ? `CmdOrCtrl+Alt+${i + 1}` : undefined,
    })),
    ...(pane === "subagent" && subagent
      ? [
          {
            key: "subagent",
            title: "Subagent",
            icon: lucideIcon("bot"),
            open: true,
            toggle: () => setPane(undefined),
          },
        ]
      : []),
  ];
  const shownPanel =
    code && inTab ? (
      <BesidePanel
        title={
          pane === "subagent" && subagent
            ? subagentName(subagent)
            : (tabs.find((tab) => tab.key === pane)?.title ?? "Panel")
        }
        close={() => setPane(undefined)}
        keys={appKeys("J")}
      >
        {code}
      </BesidePanel>
    ) : (
      code && (
        <SessionPanel
          tabs={tabs}
          shown={pane!}
          choose={(key) => show(key as CodePane)}
          close={() => setPane(undefined)}
          extra={
            pane === "subagent" && subagent
              ? { key: "subagent", title: subagentName(subagent) }
              : undefined
          }
        >
          {code}
        </SessionPanel>
      )
    );
  useEffect(() => {
    if (!at) return;
    // What it wrote while you look at it is seen, on all your clients; while you look away,
    // it waits.
    const look = () => {
      if (isLooking()) chat.markSeen(session.id, at);
    };
    look();
    return whenLooking(look);
    // The chat's own functions read only its state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, at]);
  // A link to a point of its work (`?at=`, from a search) opens there, not at the bottom.
  const [params, setParams] = useSearchParams();
  // Opened from the list to be renamed: its title is ready to change.
  useEffect(() => {
    if (!params.has("rename")) return;
    setTitle(session.title);
    setParams(
      (next) => {
        next.delete("rename");
        return next;
      },
      { replace: true },
    );
    // Only the address says to rename.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  // Opened from the tray to sign in again: this session's sign-in begins by itself, once. One
  // lost again later waits for its own Sign in.
  const [signIn, setSignIn] = useState<string>();
  useEffect(() => {
    if (session.last_error !== "signed_out") setSignIn(undefined);
  }, [session.last_error]);
  useEffect(() => {
    if (!params.has("sign-in")) return;
    setSignIn(session.id);
    setParams(
      (next) => {
        next.delete("sign-in");
        return next;
      },
      { replace: true },
    );
    // Only the address says to sign in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  const target = params.get("at");
  // The session's requests stand where it made them.
  const items = useMemo(
    () =>
      placeApprovals(
        blocks,
        chat.approvals.filter((a) => a.session_id === session.id),
        events,
      ),
    [blocks, chat.approvals, events, session.id],
  );
  // New work follows at the bottom, as in a chat, while you are there; reading further up,
  // earlier work coming in above or anything changing size keeps your place.
  const reading = useReadingPlace(target === null, { more, load: earlier });
  // What the box stands over at the end: open or closed the same, so nothing moves.
  const [foot, setFoot] = useState(112);
  useLayoutEffect(reading.settle, [reading.settle, events, foot]);
  // Earlier work is read until the point is in; then it is shown, marked for a moment.
  const reached = useRef<string>(undefined);
  useEffect(() => {
    if (target === null || reached.current === target || !events.length) return;
    const at = Number(target);
    if (events[0]!.at > at && more) return void backTo(at);
    const place = reading.view.current?.querySelector<HTMLElement>(
      `[data-at="${at}"]`,
    );
    if (!place) return;
    reached.current = target;
    reading.stay();
    place.scrollIntoView({ block: "center" });
    place.classList.add("rounded-md", "ring-2", "ring-primary/60");
    setTimeout(
      () => place.classList.remove("rounded-md", "ring-2", "ring-primary/60"),
      2500,
    );
  }, [target, events, more, backTo]);
  // A command of its person's own that runs with no turn at work: Stop ends it alone.
  const ownCommand = working
    ? undefined
    : harness.state?.beside?.find((one) => one.own);
  const interrupt = () =>
    void perform(
      async () =>
        void (await (ownCommand
          ? harness.change({ stop: ownCommand.id })
          : chat.interrupt(session.id))),
    );
  // On a phone, back to the list it was opened from.
  const back = useMatch("/agents/*") ? "/agents" : "/console";
  // The other chapters of its agent's thread: those before once its own beginning is in,
  // those after at its end.
  const chapters = thread?.chapters ?? [];
  const chapterAt = ((at) => (at < 0 ? chapters.length : at))(
    chapters.findIndex((chapter) => chapter.session_id === session.id),
  );
  const inUse = useRef(true);
  inUse.current = useInUse();
  useEffect(() => {
    if (!(working || ownCommand) || !access.write) return;
    // Esc stops the turn, as in the harness itself, unless a dialog or menu takes it.
    const stop = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const at = event.target as Element;
      if (at.closest?.("[role=dialog],[role=menu]")) return;
      // Pressed in another part of the window it is not for this session.
      const here =
        at
          .closest?.("[data-session-pane]")
          ?.getAttribute("data-session-pane") === session.id ||
        (inUse.current &&
          (at === document.body || !!at.closest?.("[role=tab]")));
      if (here) interrupt();
    };
    window.addEventListener("keydown", stop);
    return () => window.removeEventListener("keydown", stop);
    // The session and its working state decide; interrupt reads them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, working, ownCommand?.id, access.write]);
  return (
    <SessionFilesProvider files={files}>
      <SessionAgents.Provider value={agents}>
        <div className="@container/view flex min-h-0 min-w-0 flex-1">
          <div
            ref={measurePane}
            data-session-pane={session.id}
            className="relative flex min-h-0 min-w-0 flex-1"
          >
            <SidePanel
              id="session-code"
              wide={beside}
              panel={beside && shownPanel}
              size={520}
              min={340}
              max={1000}
              className="flex min-h-0 min-w-0 flex-1"
            >
              <section
                aria-label={`${name}'s session`}
                className="@container relative flex min-h-0 min-w-0 flex-1 flex-col"
                {...attachments.drop}
              >
                {attachments.overlay}
                {inTab ? (
                  <>
                    <ViewHead
                      title={
                        session.title || (agent ? name : "Untitled session")
                      }
                      label="session actions"
                      menu={menu}
                      editing={title !== undefined && renaming}
                      detail={
                        <span title={session.workspace}>
                          {agent && session.title ? `${name} in ` : ""}
                          {folderName(session.workspace)}
                        </span>
                      }
                    />
                  </>
                ) : (
                  <header
                    ref={measureHeader}
                    className="flex h-12 shrink-0 items-center gap-2.5 px-3 md:px-4"
                  >
                    <HeadStart />
                    <Link
                      to={back}
                      aria-label={
                        back === "/agents" ? "All agents" : "All sessions"
                      }
                      className={buttonVariants({
                        variant: "ghost",
                        size: "icon-sm",
                        className: "md:hidden",
                      })}
                    >
                      <ChevronLeftIcon />
                    </Link>
                    <SessionMark
                      session={session}
                      actors={actors}
                      state={state ?? "off"}
                      className="size-5.5 text-[11px]"
                    />
                    <div className="flex min-w-24 flex-1 items-baseline gap-2.5">
                      {title !== undefined ? (
                        <form
                          className="flex gap-2"
                          onSubmit={(e) => void rename(e)}
                        >
                          <Input
                            aria-label="Session title"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            autoFocus
                            className="h-7"
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={busy || !title.trim()}
                          >
                            Save
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setTitle(undefined)}
                          >
                            Cancel
                          </Button>
                        </form>
                      ) : (
                        <h2
                          title={`${session.title}\n${harnessLabels[session.harness] ?? session.harness}, ${session.workspace}`}
                          onDoubleClick={() =>
                            access.mine && setTitle(session.title)
                          }
                          className="min-w-0 truncate text-[14px] font-semibold"
                        >
                          {agent && (
                            <span className="mr-2 font-normal text-muted-foreground">
                              {name}
                            </span>
                          )}
                          {session.title ||
                            (agent ? "" : name) ||
                            "Untitled session"}
                        </h2>
                      )}
                      {title === undefined && (
                        <p className="min-w-0 truncate text-[12.5px] text-faint">
                          {state === "asks" || state === "failed" ? (
                            <span
                              data-state={state}
                              className={
                                state === "asks"
                                  ? "text-attention"
                                  : "text-destructive"
                              }
                            >
                              {state === "failed" && session.attention_reason
                                ? session.attention_reason
                                : sessionStateLabels[state]}
                            </span>
                          ) : (
                            <span title={session.workspace}>
                              {folderName(session.workspace)}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                    {/* Beside the name: what counts something, as many as the header has room
                for, each opening its tab; the panel; and everything else, in one menu. */}
                    <div className="flex shrink-0 items-center gap-1">
                      {signals.slice(0, room).map((tab) => {
                        const Icon = lucideIcon(tab.icon);
                        return (
                          <Button
                            key={tab.key}
                            variant="ghost"
                            size="sm"
                            data-signal={tab.key}
                            aria-label={`${tab.title}, ${tab.count}`}
                            title={tab.title}
                            aria-pressed={pane === tab.key}
                            onClick={() => toggle(tab.key)}
                            className="h-7 gap-1 px-1.5 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
                          >
                            <Icon />
                            <TabCount tab={tab} />
                          </Button>
                        );
                      })}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Panel"
                        title={`Panel ${keyLabel(appKeys("J"))}`}
                        aria-pressed={!!code}
                        onClick={togglePanel}
                        className="relative aria-pressed:bg-accent"
                      >
                        <PanelRightIcon />
                        {signals.length > room && (
                          <span
                            data-more-signals
                            aria-hidden
                            className="absolute top-1 right-1 size-1.5 rounded-full bg-attention"
                          />
                        )}
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label="Session actions"
                            />
                          }
                        >
                          <EllipsisIcon />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-52">
                          <MenuEntries entries={menu} />
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <HeadEnd />
                    </div>
                  </header>
                )}
                <TurnLine
                  turns={turns}
                  scroller={reading.view}
                  leave={reading.leave}
                  backTo={backTo}
                  working={working}
                  asks={state === "asks"}
                />
                <div
                  // Under a scene it is neither seen nor reached.
                  inert={staged}
                  ref={reading.scroller}
                  className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 [overflow-anchor:none] md:px-6"
                  style={{ "--room": `${foot}px` } as CSSProperties}
                  onScroll={reading.onScroll}
                >
                  <LoadingEarlier
                    loading={reading.loadingEarlier}
                    label="Loading earlier work"
                  />
                  <div ref={reading.top} />
                  <div
                    ref={reading.list}
                    className="mx-auto flex max-w-3xl flex-col gap-3"
                  >
                    {!more &&
                      chapters
                        .slice(0, chapterAt)
                        .map((chapter) => (
                          <ChapterLine
                            key={chapter.session_id}
                            chapter={chapter}
                            show={() => thread!.show(chapter.session_id)}
                          />
                        ))}
                    {chapters[chapterAt] && (
                      <ChapterLine chapter={chapters[chapterAt]} />
                    )}
                    <SessionBlocks
                      record={{ sessionId: session.id }}
                      commands={background.commands}
                      liveOf={liveOf}
                      blocks={items}
                      working={working}
                      place={target === null ? undefined : Number(target)}
                      chatTitle={chatTitle}
                      openChanges={() => {
                        const changes = tabs.find((tab) =>
                          tab.key.includes("git"),
                        );
                        if (changes) show(changes.key as CodePane);
                      }}
                      openSubagent={(tool) => {
                        const started = subagentStarted(subagents, tool);
                        return started && (() => openSubagent(started.id));
                      }}
                      textActions={(text) => (
                        <>
                          {/* A fork that keeps the work up to these words: its person's. */}
                          {access.mine && (
                            <ForkHere
                              busy={busy}
                              fork={() =>
                                void fork(forkAfter(blocks, text.key))
                              }
                            />
                          )}
                          {listen && (
                            <Listen
                              {...listen(text.key, text.text, session.actor_id)}
                            />
                          )}
                          {messageActions(text.at)}
                        </>
                      )}
                      inputActions={(input) => (
                        <>
                          {access.write && (
                            <Branches at={input.at} harness={harness} />
                          )}
                          {access.write && (
                            <InputActions
                              session={session.id}
                              input={input}
                              edit={
                                !input.chat
                                  ? (at, text) =>
                                      chat.editInput(session.id, at, text)
                                  : undefined
                              }
                              // Claude Code keeps checkpoints of the files; the others do not.
                              rewind={
                                session.harness === "claude-code"
                                  ? (at, dryRun) =>
                                      chat.rewindFiles(session.id, at, dryRun)
                                  : undefined
                              }
                              busy={busy}
                              perform={perform}
                            />
                          )}
                          {messageActions(input.at)}
                        </>
                      )}
                      renderApproval={(approval) =>
                        approval.status === "pending" ? (
                          <ApprovalCard
                            approval={approval}
                            chat={chat}
                            actors={actors}
                            busy={busy}
                            perform={perform}
                          />
                        ) : (
                          <ApprovalReceipt approval={approval} />
                        )
                      }
                    />
                    {sent.map((input) => (
                      <SentInputBubble
                        key={input.id}
                        input={input}
                        retry={() =>
                          void chat.retryInput(input.id).catch(() => {})
                        }
                        drop={() => chat.dropInput(input.id)}
                      />
                    ))}
                    <LiveTail
                      of={liveOf}
                      blocks={items}
                      working={working}
                      changed={reading.settle}
                      none={
                        !loading &&
                        !working &&
                        !blocks.length &&
                        !sent.length &&
                        !compacting &&
                        !error && (
                          <p className="text-sm text-faint">
                            Nothing recorded yet.
                          </p>
                        )
                      }
                    />
                    {compacting && <Compacting />}
                    {!compacting &&
                      (loading ||
                        (working && state !== "asks") ||
                        sent.some(
                          (i) => i.status === "sending" || i.status === "sent",
                        )) && (
                        <p
                          role="status"
                          className="flex items-center gap-2 text-xs text-muted-foreground"
                        >
                          {loading ? (
                            <>
                              <Working label="Loading" />
                              Loading session…
                            </>
                          ) : working ? (
                            <Going
                              since={turnFrom}
                              own={access.write}
                              aside={
                                harness.state?.aside && waitsOnTool
                                  ? () => void harness.change({ aside: true })
                                  : undefined
                              }
                            />
                          ) : (
                            <>
                              <Working label="Waiting" />
                              Waiting for the session…
                            </>
                          )}
                        </p>
                      )}
                    {error && chat.realtime === "live" && (
                      <p role="alert" className="text-sm text-destructive">
                        {error}
                      </p>
                    )}
                    {chapters.slice(chapterAt + 1).map((chapter) => (
                      <ChapterLine
                        key={chapter.session_id}
                        chapter={chapter}
                        show={() => thread!.show(chapter.session_id)}
                      />
                    ))}
                    {(look === "page" || look === "companion") && (
                      <TalkTurn session={session.id} />
                    )}
                  </div>
                  <ToLatest
                    shown={reading.away}
                    label="Back to the latest work"
                    onClick={reading.toLatest}
                  />
                  <div aria-hidden className="h-(--room)" />
                </div>
                {staged && talking && (
                  <TalkStage
                    working={working}
                    doing={doingNow}
                    stops={stops}
                    name={talkName}
                    waits={waits}
                    aside={unheard(
                      blocks,
                      talking,
                      chat.approvals.find(
                        (one) =>
                          one.session_id === session.id &&
                          one.status === "pending",
                      ),
                      (approval) => (
                        <ApprovalCard
                          approval={approval}
                          chat={chat}
                          actors={actors}
                          busy={busy}
                          perform={perform}
                        />
                      ),
                    )}
                    foot={foot}
                  />
                )}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10">
                  <SessionInput
                    key={session.id}
                    room={setFoot}
                    attachments={attachments}
                    written={written}
                    // The earliest one read is shown: what is before it in the record is read.
                    earlier={more ? earlier : undefined}
                    session={session}
                    waits={waits}
                    doing={doingNow}
                    stops={stops}
                    talkName={talkName}
                    name={name}
                    owner={access.write}
                    working={working}
                    own={!!ownCommand}
                    busy={busy}
                    perform={perform}
                    thread={thread}
                    main={
                      thread
                        ? mainSession(session, thread.actor, chat)
                        : undefined
                    }
                    send={(text, mode, images) => {
                      const after = events.length
                        ? events[events.length - 1]!.at + 1
                        : undefined;
                      // To its agent, the kernel says which session took the words: that one shows.
                      return thread && !thread.asked
                        ? chat
                            .inputAgent(thread.actor.id, text, {
                              mode,
                              images,
                              shown: session.id,
                              after,
                            })
                            .then((taken) => {
                              if (taken.session.id !== session.id)
                                thread.show(taken.session.id);
                            })
                        : chat.input(session.id, text, mode, images, after);
                    }}
                    control={control}
                    run={async (text) =>
                      void (await chat.runCommand(session.id, text))
                    }
                    interrupt={interrupt}
                    usage={usage}
                    harness={harness}
                    fills={() => show("about")}
                    ask={access.mine ? () => setAsking(true) : undefined}
                    transcription={voice.available}
                  >
                    {/* Said once: with the overview open, there. */}
                    {pane !== "about" &&
                      plan?.some((step) => step.status !== "done") && (
                        <PlanBar steps={plan} />
                      )}
                    {!computer && kernelHost && session.owner_id === me?.id && (
                      <SignedOut
                        session={session}
                        hostId={kernelHost.id}
                        busy={busy}
                        now={signIn === session.id}
                      />
                    )}
                    <SessionQueue
                      queue={waiting}
                      steering={queue}
                      busy={busy}
                      error={refused}
                      act={
                        access.write
                          ? {
                              edit: (item, text) =>
                                perform(() =>
                                  chat.editQueued(session.id, item.id, text),
                                ),
                              remove: (item) =>
                                perform(() =>
                                  chat.removeQueued(session.id, item.id),
                                ),
                              send: (item) =>
                                perform(() =>
                                  chat.sendQueued(session.id, item.id),
                                ),
                              order: (ids) =>
                                perform(() =>
                                  chat.reorderQueue(session.id, ids),
                                ),
                              clear: () =>
                                perform(() => chat.clearQueue(session.id)),
                            }
                          : undefined
                      }
                    />
                  </SessionInput>
                </div>
              </section>
            </SidePanel>
            {!beside && shownPanel && (
              <aside
                data-panel-over={panelWhole(paneWidth) ? "whole" : "end"}
                className={cn(
                  "absolute inset-y-0 right-0 z-20 flex flex-col bg-background",
                  panelWhole(paneWidth) ? "w-full" : "w-168 border-l shadow-xl",
                )}
              >
                {shownPanel}
              </aside>
            )}
          </div>
          {inTab && <ViewRail items={besides} />}
        </div>
        <AskOnTheSide
          session={session.id}
          open={asking}
          close={() => setAsking(false)}
          fork={fork}
          busy={busy}
        />
        <ContinueInTerminal
          session={session}
          hosts={hosts}
          open={continuing}
          close={() => setContinuing(false)}
          stop={() => chat.stop(session.id)}
          busy={busy}
          perform={perform}
        />
      </SessionAgents.Provider>
    </SessionFilesProvider>
  );
}

/**
 * The owner's own words, straight into the session: a new turn when idle, joining the running
 * one otherwise. While it works and nothing is written, the button interrupts instead.
 */
function SessionInput({
  attachments,
  written,
  earlier,
  session,
  waits,
  doing,
  stops,
  talkName,
  name,
  owner,
  working,
  own,
  busy,
  perform,
  send,
  thread,
  main,
  control,
  run,
  interrupt,
  usage,
  transcription,
  harness,
  ask,
  fills,
  room,
  children,
}: {
  /** Told how much of the end of the conversation it stands over. */
  room: (pixels: number) => void;
  /** Shows what fills its context. */
  fills?: () => void;
  harness: HarnessNow;
  /** A question besides its work, which it goes on with. */
  ask?: () => void;
  session: ChatSession;
  /** Another session that waits for its person, said where they talk. */
  waits?: Waits;
  /** What it does now, and what it did while one talked with it. */
  doing?: string;
  stops: TalkStop[];
  /** Whom one talks with, in a word or two. */
  talkName: string;
  name: string;
  owner: boolean;
  working: boolean;
  /** A command of its person's own runs with no turn at work: the box's button stops it. */
  own: boolean;
  busy: boolean;
  perform: Perform;
  send: (
    text: string,
    mode: InputMode,
    images: InputImage[],
  ) => Promise<unknown>;
  /** Its agent's thread: the session can be made its main one, and its folder chosen. */
  thread?: ThreadShown;
  /** What it is among its agent's sessions. */
  main?: ReturnType<typeof mainSession>;
  attachments: ReturnType<typeof useSessionImages>;
  /** What was written to the session, oldest first: Up and Down in the box go through it. */
  written: string[];
  /** Reads more of the record, when what was written before is not read yet. */
  earlier?: () => void;
  /** Opens what a command of its harness's own terminal opens there. */
  control: (does: CommandControl, args: string) => void;
  /** Runs a command that is no input of the session's. */
  run: (text: string) => Promise<void>;
  interrupt: () => void;
  usage: SessionUsage | null;
  /** The workspace turns speech into text. */
  transcription: boolean;
  /** What stays above the box while the session works, as its plan. */
  children?: ReactNode;
}) {
  const controls = useControls(session);
  // Unsent words stay with their session, or with its agent, as a chat keeps its draft.
  const drafts = thread?.box ?? session.id;
  const [text, setText] = useState(() => draftOf(drafts));
  // Words the voice line kept back show here at once.
  useFollowedDraft(drafts, setText);
  const write = (next: string) => {
    setText(next);
    setRefused("");
    saveDraft(drafts, next);
  };
  const go = (sent: string, mode: InputMode, images: InputImage[]) =>
    send(sent, mode, images);
  const box = useRef<HTMLTextAreaElement>(null);
  // What you type anywhere in the session lands in its box, as in a chat. A session that
  // stopped starts again by itself with what is written to it.
  const talk = useTalk();
  const inUse = useRef(true);
  inUse.current = useInUse();
  useTalkKeys(session.id, () => inUse.current);
  useTypeInto(box, session.id, owner, false);
  const { picked, add, remove, error: imagesError } = attachments;
  const picker = useRef<HTMLInputElement>(null);
  const empty = !text.trim() && !picked.length;
  // ZeroLux's commands and the harness's own while one is typed; files after "@".
  const offered = useSessionCommands(
    session.id,
    undefined,
    skillsRevision(harness.state?.skills),
  );
  // The chip a command opened, and why one that was sent stays in the box.
  const [chip, setChip] = useState<"model" | "mode">();
  const [refused, setRefused] = useState("");
  const [cursor, setCursor] = useState(text.length);
  const mention = owner ? mentionAt(text, cursor) : undefined;
  const files = useSessionFiles(session.id, mention?.query);
  const [chosen, setChosen] = useState(0);
  // Esc closes the list until the text changes, and only then interrupts.
  const [dismissed, setDismissed] = useState(false);
  const place = (next: string, at: number) => {
    write(next);
    setChosen(0);
    setDismissed(false);
    setCursor(at);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(at, at);
    });
  };
  const suggestions: {
    key: string;
    label: ReactNode;
    description?: string;
    /** Whose it is, said once above the first of them. */
    group?: string;
    /** Typed in full already: Enter runs it instead of completing it. */
    whole?: boolean;
    take: () => void;
  }[] = dismissed
    ? []
    : mention
      ? files.map((path) => ({
          key: path,
          label: path,
          take: () => {
            const next = withMention(text, mention, path);
            place(next.text, next.cursor);
          },
        }))
      : (owner ? commandsFor(text, offered.commands) : []).map((offer) => ({
          key: offer.invoke,
          label: (
            <>
              {offer.invoke}
              {offer.hint && <span className="text-faint"> {offer.hint}</span>}
            </>
          ),
          description: offer.description,
          group:
            offer.invoke.startsWith("$") ||
            harness.state?.skills.some((one) => one.name === offer.name)
              ? "Skills"
              : harnessLabels[session.harness],
          whole: offer.invoke.toLowerCase() === text.trim().toLowerCase(),
          take: () => place(`${offer.invoke} `, offer.invoke.length + 1),
        }));
  const highlighted = suggestions[Math.min(chosen, suggestions.length - 1)];
  // Up and Down go through what was written to the session, as in its harness's terminal:
  // from an empty box, and on while the words shown are the ones recalled. Shown, they are
  // the box's words as any others: kept as its draft, to send or to change.
  const going = useRef<Recalling>(undefined);
  const through = (key: "up" | "down", caret: Caret) => {
    const next = recall(written, caret, going.current, key);
    if (!next) return false;
    going.current = next.going;
    write(next.text);
    setChosen(0);
    // A command recalled is not being typed: its list stays closed until it is changed.
    setDismissed(true);
    setCursor(next.text.length);
    requestAnimationFrame(() =>
      box.current?.setSelectionRange(next.text.length, next.text.length),
    );
    if (next.oldest) earlier?.();
    return true;
  };
  // "!" runs what follows in its folder, and its harness reads what came out: where its
  // harness says it does.
  const runs = harness.state?.shell === true;
  const shell = runs && text.startsWith("!");
  // What its harness thinks comes next, in the empty box: ⇥ takes it.
  const next = !working && !text && !picked.length ? harness.state?.next : null;
  // Sent while it works, an input waits in ZeroLux's queue, all of which goes as the next turn;
  // at rest with nothing queued it starts one. ⌘/Ctrl Enter puts it into the turn in progress instead.
  async function submit(mode: InputMode = "queue") {
    if (!owner || empty || imagesError) return;
    const sent = text;
    const typed = typedText(sent, offered);
    const going = typed.kind === "words" ? picked : [];
    // The words leave the box once they are kept as an input, which shows below with a
    // failure, to send again; what is typed meanwhile stays, the next input.
    const gone = () => write(typedSince(draftOf(drafts), sent));
    if (typed.kind === "elsewhere")
      return setRefused(
        `/${typed.name} is only in ${harnessLabels[session.harness]}'s own terminal.`,
      );
    if (typed.kind === "open") {
      gone();
      if (typed.does === "model" || typed.does === "mode")
        return setChip(typed.does);
      if (typed.does === "file") return place("@", 1);
      return control(typed.does, typed.args);
    }
    // What a command did not do stays in the box, to write again.
    if (typed.kind === "run")
      return void run(typed.text).then(gone, (error: unknown) =>
        setRefused(errorMessage(error)),
      );
    if (!going.length) {
      gone();
      void go(typed.text, mode, []).catch(() => {});
      return;
    }
    const done = await perform(async () => {
      const images = await Promise.all(going.map(({ file }) => imageOf(file)));
      gone();
      void go(typed.text, mode, images).catch(() => {});
    });
    if (!done) return;
    going.forEach(({ url }) => remove(url));
  }
  const look = useTalkLook();
  // One talks, and writes, whichever one wants.
  const talks = talk?.session === session.id;
  return (
    <Composer
      label={`Write to ${name}`}
      placeholder={
        !owner
          ? "Read only"
          : talk && talks && look === "page" && talk.turn !== "speaking"
            ? talkState(talk)
            : working
              ? `Queue for ${name}`
              : (next ?? `Write to ${name}`)
      }
      hint={next ? "Tab" : undefined}
      takeHint={next ? () => place(next, next.length) : undefined}
      mono={shell}
      text={text}
      setText={(next) => {
        write(next);
        setChosen(0);
        setDismissed(false);
      }}
      extra={picked.length > 0}
      extraKept={attachments.kept}
      open={owner}
      busy={busy}
      working={owner && (working || own)}
      blocked={!!imagesError}
      box={box}
      textarea={{
        onSelect: (event) => setCursor(event.currentTarget.selectionStart),
        onPaste: (event) => {
          const pasted = [...event.clipboardData.files].filter((file) =>
            file.type.startsWith("image/"),
          );
          if (!pasted.length) return;
          event.preventDefault();
          add(pasted);
        },
        onKeyDown: (event) => {
          setCursor(event.currentTarget.selectionStart);
          if (next && event.key === "Tab" && !event.shiftKey) {
            event.preventDefault();
            place(next, next.length);
            return;
          }
          // While a list is shown: arrows move, Tab or Enter takes the one shown.
          if (highlighted) {
            if (event.key === "Escape") {
              event.preventDefault();
              setDismissed(true);
              return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setChosen(
                (suggestions.indexOf(highlighted) + step + suggestions.length) %
                  suggestions.length,
              );
              return;
            }
            // Enter on a command already typed in full runs it, as a terminal does.
            if (
              event.key === "Tab" ||
              (sendsOnEnter(event.nativeEvent) && !highlighted.whole)
            ) {
              event.preventDefault();
              highlighted.take();
              return;
            }
          }
          if (
            (event.key === "ArrowUp" || event.key === "ArrowDown") &&
            !event.shiftKey &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.nativeEvent.isComposing
          ) {
            const { value, selectionStart, selectionEnd } = event.currentTarget;
            if (
              through(event.key === "ArrowUp" ? "up" : "down", {
                text: value,
                start: selectionStart,
                end: selectionEnd,
              })
            )
              event.preventDefault();
            return;
          }
          if (!sendsOnEnter(event.nativeEvent)) return;
          event.preventDefault();
          void submit(sendModeOf(event, working));
        },
      }}
      above={
        <>
          {children}
          {talks && look === "presence" && (
            <PresenceDock
              working={working}
              waits={waits}
              doing={doing}
              stops={stops}
              name={talkName}
            />
          )}
          {talks && look === "page" && <TalkHelp waits={waits} />}
          {suggestions.length > 0 && (
            <div
              role="group"
              aria-label={mention ? "Files" : "Commands"}
              className="mx-auto max-h-80 w-full max-w-3xl overflow-y-auto rounded-xl bg-popover p-1.5 shadow-[0_12px_40px_-12px_rgb(0_0_0/.3)] ring-1 ring-border"
            >
              {suggestions.map((suggestion, i) => (
                <Fragment key={suggestion.key}>
                  {suggestion.group &&
                    suggestion.group !== suggestions[i - 1]?.group && (
                      <p
                        className={cn(
                          "px-2.5 pb-1 text-[12.5px] text-faint",
                          i ? "mt-1.5 border-t pt-2.5" : "pt-1.5",
                        )}
                      >
                        {suggestion.group}
                      </p>
                    )}
                  <button
                    type="button"
                    ref={
                      suggestion === highlighted
                        ? (el) => el?.scrollIntoView({ block: "nearest" })
                        : undefined
                    }
                    aria-current={suggestion === highlighted || undefined}
                    onClick={suggestion.take}
                    className="flex min-h-8 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13.5px] hover:bg-accent aria-[current]:bg-accent"
                  >
                    <span
                      className={cn(
                        suggestion.description
                          ? "w-52 shrink-0 truncate"
                          : "truncate",
                      )}
                    >
                      {suggestion.label}
                    </span>
                    {suggestion.description && (
                      <span className="min-w-0 truncate text-[13px] text-muted-foreground">
                        {suggestion.description}
                      </span>
                    )}
                  </button>
                </Fragment>
              ))}
            </div>
          )}
        </>
      }
      chips={attachments.chips}
      add={[
        {
          label: "Images",
          icon: <ImagePlusIcon />,
          take: () => picker.current?.click(),
        },
        {
          label: "A file from its folder",
          keys: "@",
          icon: <FileTextIcon />,
          take: () => place(`${text}@`, text.length + 1),
        },
        {
          label: "A command or skill",
          keys: "/",
          icon: <SquareSlashIcon />,
          take: () => place("/", 1),
        },
        ...(runs
          ? [
              {
                label: "Run in its folder",
                keys: "!",
                icon: <SquareTerminalIcon />,
                take: () => place("!", 1),
              },
            ]
          : []),
        ...(ask
          ? [
              {
                label: "Ask on the side",
                icon: <MessageCircleQuestionMarkIcon />,
                take: ask,
              },
            ]
          : []),
      ]}
      settings={
        <>
          <input
            ref={picker}
            type="file"
            accept={inputImageTypes.join(",")}
            multiple
            hidden
            onChange={(event) => {
              add(event.target.files ?? []);
              event.target.value = "";
            }}
          />
          {/* Where the agent takes the words to; one session's go to work in its own. */}
          {thread && owner && !thread.asked && <AgentFolder thread={thread} />}
          {/* Shown where the kernel reads them: not yet Codex's on a joined computer. */}
          {owner && (
            <ModelChip
              session={session}
              controls={controls}
              harness={harness}
              open={chip === "model"}
              onOpen={(open) => setChip(open ? "model" : undefined)}
            />
          )}
          {owner && (
            <ModeChip
              session={session}
              controls={controls}
              open={chip === "mode"}
              onOpen={(open) => setChip(open ? "mode" : undefined)}
            />
          )}
        </>
      }
      meter={
        <>
          {thread && owner && (
            <MainSession
              session={session}
              agent={thread.actor}
              place={main}
              busy={busy}
              perform={perform}
            />
          )}
          <ContextMeter usage={usage} compact={fills} />
        </>
      }
      error={imagesError || refused}
      compact
      room={room}
      talk={{
        busy: talks,
        beside: talks && look === "page" && <TalkBeside working={working} />,
        acts: talks && look === "page" && <TalkActs />,
        start: owner && <TalkButton session={session.id} />,
      }}
      send={() => void submit("queue")}
      // Into a turn or in place of it: there is none while only their command runs.
      later={
        own
          ? undefined
          : {
              steer: () => void submit("steer"),
              stop: () => void submit("interrupt"),
            }
      }
      interrupt={owner ? interrupt : undefined}
      voice={{
        transcription: owner && transcription,
        hold: heldRecordings(drafts),
      }}
    />
  );
}

/**
 * Beside the box of an agent's session, whether the agent's chats go to it, or what makes them:
 * all of them go on there from then on, and so do the words written to the agent. Nothing for
 * an agent's only session.
 */
function MainSession({
  session,
  agent,
  place,
  busy,
  perform,
}: {
  session: ChatSession;
  agent: Actor;
  place: ReturnType<typeof mainSession>;
  busy: boolean;
  perform: Perform;
}) {
  if (place === "main")
    return (
      <span className="shrink-0 text-xs text-muted-foreground">
        Main session
      </span>
    );
  if (!place) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      disabled={busy}
      title={`${agent.name}'s chats go on in this session`}
      onClick={() =>
        void perform(async () => {
          await setMainSession(agent.id, session.id);
          await readThread(kernelUrl(), agent.id);
        })
      }
      className="rounded-full"
    >
      Make main session
    </Button>
  );
}

/**
 * The agent's folder in its box: where the words written next go to work. A click changes it,
 * and its thread goes on wherever it last worked there.
 */
export function AgentFolder({ thread }: { thread: ThreadShown }) {
  const { actor, folder } = thread;
  const [failed, setFailed] = useState("");
  const { choose, sheet, error } = useFolderChoice(folder, (path) => {
    setFailed("");
    setAgentFolder(actor.id, path)
      .then(() => readThread(kernelUrl(), actor.id))
      .then(
        () => thread.show(),
        (problem: unknown) => setFailed(errorMessage(problem)),
      );
  });
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label="Folder"
        title={folder}
        onClick={choose}
        className={cn(
          "max-w-44 min-w-20 shrink font-normal",
          !folder && "text-attention",
        )}
      >
        <FolderIcon data-icon="inline-start" />
        <span className="truncate">
          {folder ? folderName(folder) : "Choose a folder"}
        </span>
        <ChevronDownIcon data-icon="inline-end" />
      </Button>
      {(failed || error) && (
        <span role="alert" className="truncate text-xs text-destructive">
          {failed || error}
        </span>
      )}
      {sheet}
    </>
  );
}

/**
 * How full the session's context is, beside its box; nearly full, it says how to make room.
 * With `compact`, choosing it puts /compact in the box.
 */
export function ContextMeter({
  usage,
  compact,
}: {
  usage: SessionUsage | null;
  compact?: () => void;
}) {
  const share = contextShare(usage);
  if (share === undefined || !usage) return null;
  const full = share >= 0.8;
  const meter = (
    <span
      role="meter"
      aria-label="Context"
      aria-valuenow={Math.min(100, contextPercent(share))}
      aria-valuemin={0}
      aria-valuemax={100}
      title={`${tokenCount(usage.context_tokens ?? 0)} of ${tokenCount(usage.context_window ?? 0)} tokens`}
      className={cn(
        "flex shrink-0 items-center gap-1.5",
        full && "text-attention",
        share >= 0.95 && "text-destructive",
      )}
    >
      <svg viewBox="0 0 16 16" aria-hidden className="size-3.5 -rotate-90">
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          strokeWidth="2"
          className="stroke-border"
        />
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          strokeWidth="2"
          stroke="currentColor"
          pathLength={100}
          strokeDasharray={`${Math.min(1, share) * 100} 100`}
        />
      </svg>
      <span className="max-sm:hidden @max-[27rem]/box:hidden">
        {contextPercent(share)}%
      </span>
    </span>
  );
  return compact ? (
    <button
      type="button"
      data-loud={full || undefined}
      onClick={compact}
      className="rounded-sm transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {meter}
    </button>
  ) : (
    meter
  );
}

/** The ways taken from an input, where one went back and wrote another: which is shown. */
function Branches({ at, harness }: { at?: number; harness: HarnessNow }) {
  const one = harness.state?.branches?.find((branch) => branch.at === at);
  if (!one) return null;
  const go = (to: number) =>
    void harness.change({ branch: { at: one.at, to } });
  return (
    <span className="flex items-center text-[12px] text-muted-foreground tabular-nums">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="The way before"
        disabled={one.now === 1}
        onClick={() => go(one.now - 1)}
      >
        <ChevronLeftIcon />
      </Button>
      {one.now} / {one.of}
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="The way after"
        disabled={one.now === one.of}
        onClick={() => go(one.now + 1)}
      >
        <ChevronRightIcon />
      </Button>
    </span>
  );
}

/** The session as the page its harness made of it, saved where the browser saves. */
function savePage(session: ChatSession, page: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([page], { type: "text/html" }));
  link.download = `${session.title || "session"}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** How long the turn has been going, and how to stop it. */
function Going({
  since,
  own,
  aside,
}: {
  since?: number;
  own: boolean;
  /** Lets what runs go on beside it. */
  aside?: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = since ? Math.max(0, Math.round((now - since) / 1000)) : 0;
  return (
    <>
      <Working />
      <span className="text-[13px] tabular-nums">
        {seconds < 60
          ? `${seconds}s`
          : seconds < 3600
            ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
            : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`}
      </span>
      {own && <span className="text-[12.5px] text-faint">Esc stops it</span>}
      {own && aside && (
        <button
          type="button"
          onClick={aside}
          className="text-[12.5px] text-faint underline-offset-4 hover:text-foreground hover:underline"
        >
          Let it run aside
        </button>
      )}
    </>
  );
}

/** Under the words of a talk: a request, or what of the answer cannot be read aloud. */
function unheard(
  blocks: SessionBlock[],
  talk: Talk,
  ask: Approval | undefined,
  card: (approval: Approval) => ReactNode,
): ReactNode {
  if (ask) return card(ask);
  if (talk.turn === "hearing" || talk.turn === "sending") return undefined;
  const last = blocks.findLast(
    (one) => one.kind === "text" || one.kind === "input",
  );
  const found = last?.kind === "text" && unheardOf(last.text);
  return found ? <MessageText text={found} /> : undefined;
}

/**
 * The session's plan, pinned above the box: how far it is and the step in hand; opened,
 * every step.
 */
function PlanBar({ steps }: { steps: PlanStep[] }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const done = steps.filter((step) => step.status === "done").length;
  const current =
    steps.find((step) => step.status === "active") ??
    steps.find((step) => step.status !== "done");
  return (
    <div className="mx-auto w-full max-w-3xl overflow-hidden rounded-md border bg-card text-sm">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="group/plan flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <ListChecksIcon aria-hidden className="size-3.5 shrink-0 text-agent" />
        <span className="shrink-0 text-[12px] text-faint">
          {done} of {steps.length}
        </span>
        <span className="min-w-0 truncate text-[13px] group-aria-expanded/plan:invisible">
          {current?.text}
        </span>
        <ChevronDownIcon
          aria-hidden
          className="ml-auto size-3.5 shrink-0 text-faint transition-transform group-aria-expanded/plan:rotate-180 motion-reduce:transition-none"
        />
      </button>
      <Reveal open={open} id={panel}>
        <div className="max-h-60 overflow-y-auto border-t px-3 py-2">
          <PlanSteps steps={steps} />
        </div>
      </Reveal>
    </div>
  );
}

/** An input on its way to the session: sending, sent, or failed with its error. */
export function SentInputBubble({
  input,
  retry,
  drop,
}: {
  input: SentInput;
  retry: () => void;
  drop: () => void;
}) {
  return (
    <InputBubble
      text={input.text}
      pictures={
        input.images.length ? (
          <div className="flex flex-wrap gap-1">
            {input.images.map((pic, i) => (
              <img
                key={i}
                alt={`Image ${i + 1}`}
                src={`data:${pic.media_type};base64,${pic.data}`}
                className="max-h-36 max-w-full rounded-md object-contain"
              />
            ))}
          </div>
        ) : undefined
      }
    >
      {input.status === "failed" ? (
        <div className="flex items-center gap-2">
          <p role="alert" className="text-xs text-destructive">
            {input.error}
          </p>
          <Button size="xs" variant="outline" onClick={retry}>
            Retry
          </Button>
          <Button size="xs" variant="ghost" onClick={drop}>
            Discard
          </Button>
        </div>
      ) : (
        <span className="text-[12px] text-faint">
          {input.status === "sending"
            ? "Sending…"
            : input.status === "queued"
              ? "Queued"
              : "Sent"}
        </span>
      )}
    </InputBubble>
  );
}
