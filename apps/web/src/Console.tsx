import { stored } from "./stored";
import { useTypeInto } from "./type-into";
import { MenuEntries, WithMenu } from "./native-menus";
import type { MenuEntry } from "@zerolux/ui";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  Link,
  NavLink,
  useMatch,
  useNavigate,
  useSearchParams,
} from "react-router";
import { cn } from "cn";
import {
  ActivityIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronLeftIcon,
  ChevronDownIcon,
  EllipsisIcon,
  FileSearchIcon,
  FolderIcon,
  GitCompareArrowsIcon,
  ImagePlusIcon,
  InfoIcon,
  ListChecksIcon,
  LoaderIcon,
  PackageCheckIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  SearchIcon,
  PlusIcon,
  SquareTerminalIcon,
} from "lucide-react";
import {
  accountReady,
  agentSettingFields,
  agentModelValue,
  resumable,
  takeable,
  ago,
  briefAgo,
  chapterLabel,
  commandsFor,
  consoleGroupLabels,
  consoleRows,
  consoleSessions,
  contextShare,
  contextPercent,
  delegatedBy,
  delegatedTo,
  densityLabels,
  draftOf,
  errorMessage,
  folderName,
  forkAfter,
  harnessLabels,
  nativeMatches,
  hitKindLabels,
  inputImageTypes,
  isLooking,
  kernelUrl,
  latestPlan,
  matchParts,
  mentionAt,
  ownComputers,
  placeApprovals,
  plainLine,
  readThread,
  planMode,
  recentFolders,
  rowTime,
  saveDraft,
  sessionAccess,
  sessionBlocks,
  sessionCommand,
  sessionComputer,
  sessionMatches,
  sessionName,
  sessionOutputAt,
  sessionState,
  setAgentFolder,
  shareChoice,
  sharedAs,
  shareLabels,
  tokenCount,
  useBackgroundCommands,
  useHistorySearch,
  useHostAccounts,
  useModelLabels,
  useSessionCommands,
  useSessionCompacting,
  useSessionEvents,
  useSessionFiles,
  useSessionGit,
  useSessionLive,
  useProduced,
  useQueue,
  useSessionQueue,
  useSessionSettings,
  useSessionSubagents,
  agentNames,
  subagentAt,
  subagentStarted,
  useSessionUsage,
  useUiPieces,
  useVoice,
  whenLooking,
  withMention,
} from "@zerolux/chat";
import type {
  Chapter,
  ConsoleRow,
  DiscoveredSession,
  AgentSettings,
  Chat,
  ChatSession,
  Density,
  Harness,
  InputImage,
  InputMode,
  Perform,
  PlanStep,
  RowState,
  UiPiece,
  Host,
  SentInput,
  SessionShare,
  SessionUsage,
  ShareChoice as ShareChoiceValue,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { sessionTone } from "./presence";
import { Eyebrow, Presence } from "@/components/presence";
import { HarnessMark, SessionMark } from "@/components/profile";
import {
  InputBubble,
  Compacting,
  LiveItems,
  SessionBlocks,
} from "@/components/session-blocks";
import { Listen } from "@/components/listen";
import { useReadAloud } from "./read-aloud";
import { PlanSteps, SessionAgents } from "@/components/tool-call";
import { Reveal } from "@/components/reveal";
import { setDensity, useDensity } from "@/components/density";
import { Button, buttonVariants } from "@/components/ui/button";
import { ModelSelect } from "@/components/model-select";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/toggle";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { SessionCard, StartSession } from "./Team";
import { ApprovalCard, ApprovalReceipt } from "./Approvals";
import { sendsOnEnter } from "./ChatView";
import { useMe } from "./AuthGate";
import { ChangesPanel, FilesPanel, Pane, TerminalPanel } from "./SessionCode";
import { ProducedPanel } from "./Produced";
import { useFolderChoice } from "./folder-input";
import { SubagentList, SubagentPanel } from "./SessionSubagents";

import { AskOnTheSide, ForkHere, InputActions } from "./SessionFork";
import { SessionQueue, sendModeOf } from "./SessionQueue";
import { SessionSchedules } from "./SessionSchedules";
import { BackgroundPanel } from "./SessionBackground";
import { useReadingPlace } from "./reading";
import { LoadingEarlier } from "@/components/loading-earlier";
import { ToLatest } from "@/components/to-latest";
import { ExtensionView, pieceIcon } from "./extension-view";
import { SessionTriggers } from "./SessionTriggers";
import { ContinueInTerminal } from "./ContinueInTerminal";
import { GoalCard } from "./SessionGoal";
import type { Fork } from "./SessionFork";
import type { CodePane } from "./SessionCode";
import { Composer } from "@/components/composer";
import { useSessionImages } from "@/components/session-images";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SidePanel } from "@/components/side-panel";
import { SessionFilesProvider, imagesIn } from "@/components/local-files";
import type { SessionFiles } from "@/components/local-files";
import { desktopHere } from "./desktop";
import { SignedOut } from "./SignIn";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { XL, useMedia } from "./media";

/** A picked image as the kernel takes it: its type and base64 bytes. */
const imageOf = (file: File) =>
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

const outputLine = (chat: Chat, session: ChatSession) => {
  const at = sessionOutputAt(chat, session);
  return at ? `Output ${ago(at)}` : undefined;
};

/** A choice among a few, side by side; the chosen one pressed. */
function Segmented<T extends string | boolean>({
  label,
  value,
  options,
  choose,
  className,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, ReactNode])[];
  choose: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex w-fit gap-0.5 rounded-sm border bg-background p-0.5",
        className,
      )}
    >
      {options.map(([option, text]) => (
        <button
          key={String(option)}
          type="button"
          aria-pressed={value === option}
          onClick={() => choose(option)}
          className="h-6 rounded-[3px] px-2.5 text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-secondary aria-pressed:text-foreground aria-pressed:shadow-[0_0_0_1px_var(--color-input)]"
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** How the Console lists its sessions: by their last work, or under the folders they work in. */
type ListBy = "recent" | "folders";
const listBy = stored<ListBy>(
  "zerolux-console-by",
  "recent",
  (value): value is ListBy => value === "recent" || value === "folders",
);

/**
 * Rows under the folders their sessions work in, a folder's place being its latest row's; a
 * delegated session stays under the one that started it.
 */
function byFolder(rows: ConsoleRow[]) {
  const folders: { folder: string; rows: ConsoleRow[] }[] = [];
  let last: (typeof folders)[number] | undefined;
  for (const row of rows) {
    const folder =
      row.kind === "session" ? row.session.workspace : row.native.workspace;
    const group =
      row.depth > 0 && last
        ? last
        : (folders.find((each) => each.folder === folder) ??
          folders[folders.push({ folder, rows: [] }) - 1]!);
    group.rows.push(row);
    last = group;
  }
  return folders;
}

/**
 * The Agent Console's column, as an inbox: pinned sessions first, then each live session in
 * one state, what needs you first, the latest within each; stopped and archived on request.
 */
/**
 * What can be done with one's own session: from its "…", or a right click on it in the list,
 * where it opens first. Renaming where it is not open opens it with its title to change.
 */
function sessionMenu(
  session: ChatSession,
  {
    chat,
    perform,
    navigate,
    open,
    rename,
    ask,
    continueThere,
  }: {
    chat: Chat;
    perform: Perform;
    navigate: (to: string) => void;
    open?: boolean;
    rename?: () => void;
    ask?: () => void;
    continueThere?: () => void;
  },
): MenuEntry[] {
  const change = (changes: { pinned?: boolean; archived?: boolean }) => () =>
    void perform(() => chat.updateSession(session.id, changes));
  return [
    ...(open
      ? ([
          {
            title: "Open",
            icon: "panel-right-open",
            onPress: () => navigate(`/console/${session.id}`),
          },
          { divider: true },
        ] as const)
      : []),
    {
      title: "Rename",
      icon: "pencil",
      onPress: rename ?? (() => navigate(`/console/${session.id}?rename`)),
    },
    {
      title: session.pinned_at ? "Unpin" : "Pin",
      icon: session.pinned_at ? "pin-off" : "pin",
      onPress: change({ pinned: !session.pinned_at }),
    },
    {
      title: session.archived_at ? "Unarchive" : "Archive",
      icon: session.archived_at ? "archive-restore" : "archive",
      onPress: change({ archived: !session.archived_at }),
    },
    {
      title: "Share",
      icon: "users",
      items: (Object.entries(shareLabels) as [ShareChoiceValue, string][]).map(
        ([choice, label]) => ({
          title: label,
          checked: shareChoice(session.shared) === choice,
          onPress: () =>
            void perform(() =>
              chat.updateSession(session.id, { shared: sharedAs(choice) }),
            ),
        }),
      ),
    },
    { divider: true },
    {
      title: "Fork",
      icon: "git-fork",
      onPress: () =>
        void perform(async () => {
          const { session: forked } = await chat.forkSession(session.id, {});
          navigate(`/console/${forked.id}`);
        }),
    },
    ...(ask
      ? [
          {
            title: "Ask on the side…",
            icon: "message-circle-question",
            onPress: ask,
          },
        ]
      : []),
    ...(continueThere
      ? [
          {
            title: "Continue in terminal…",
            icon: "square-terminal",
            onPress: continueThere,
          },
        ]
      : []),
    ...(resumable(session) || session.status !== "stopped"
      ? ([{ divider: true }] as const)
      : []),
    ...(resumable(session)
      ? [
          {
            title: "Resume",
            icon: "play",
            onPress: () => void perform(() => chat.resume(session.id)),
          },
        ]
      : []),
    ...(session.status !== "stopped"
      ? ([
          {
            title: "Stop",
            icon: "square",
            tone: "danger",
            onPress: () => void perform(() => chat.stop(session.id)),
          },
        ] as const)
      : []),
  ];
}

const rowStateLabels: Record<RowState, string> = {
  running: "Running",
  needs: "Needs you",
  failed: "Failed",
  unseen: "New",
  idle: "Idle",
};

/** A row's state at a glance: it works, it needs you, it failed, it has news, it rests. */
export function RowMark({ state }: { state: RowState }) {
  if (state === "running")
    return (
      <LoaderIcon
        role="img"
        aria-label={rowStateLabels.running}
        className="size-3 animate-spin text-agent motion-reduce:animate-none"
      />
    );
  return (
    <span
      role="img"
      aria-label={rowStateLabels[state]}
      className={cn(
        "size-2 rounded-full",
        state === "needs" && "bg-attention",
        state === "failed" && "bg-destructive",
        state === "unseen" && "bg-agent",
        state === "idle" && "bg-faint/50",
      )}
    />
  );
}

/**
 * A Console row, as a piece of work: its state and harness, its title and when it was last
 * active, then what it needs of you, else where it stands. Who runs it, where and for whom is
 * on hover. One's own has Pin, Archive and its menu on hover or focus, and on a right click.
 */
function ConsoleRowItem({
  row,
  chat,
  actors,
  hosts,
  me,
  modelLabel,
  perform,
  navigate,
}: {
  row: ConsoleRow;
  chat: Chat;
  actors: Actor[];
  hosts?: Host[];
  me?: string;
  modelLabel: (harness: Harness, model: string) => string;
  perform: Perform;
  navigate: (to: string) => void;
}) {
  const { session } = row;
  const native = row.kind === "native" ? row.native : undefined;
  const harness = session?.harness ?? native!.harness;
  const agent = session && actors.find((a) => a.id === session.actor_id);
  const title = session
    ? session.title || sessionName(session, actors)
    : native!.title || "Untitled session";
  // What it needs of you takes the place of where it stands.
  const asks =
    session &&
    chat.approvals.find(
      (a) => a.session_id === session.id && a.status === "pending",
    );
  const line = native
    ? (native.reason ?? folderName(native.workspace))
    : asks
      ? asks.summary
      : row.state === "failed" && session!.attention_reason
        ? session!.attention_reason
        : session!.summary
          ? plainLine(session!.summary)
          : row.state === "running"
            ? sessionState(session!)
            : folderName(session!.workspace);
  const about = session
    ? [
        agent?.name,
        agent?.model && modelLabel(harness, agent.model),
        harnessLabels[harness] ?? harness,
        sessionComputer(session, hosts) &&
          `on ${sessionComputer(session, hosts)!.name}`,
        session.owner_id !== me &&
          `by ${actors.find((a) => a.id === session.owner_id)?.name ?? "someone"}`,
        session.shared && `Shared to ${session.shared}`,
        delegatedBy(session, chat.sessions) &&
          `Started by ${sessionName(delegatedBy(session, chat.sessions)!, actors)}`,
        folderName(session.workspace),
      ]
    : [harnessLabels[harness] ?? harness, native!.workspace];
  const mine = !!session && session.owner_id === me;
  return (
    <div
      // Under the session that started it, one step in for each.
      style={{ marginLeft: `${row.depth}rem` }}
      className={cn("group/row relative", row.depth && "border-l pl-1")}
    >
      <WithMenu
        entries={
          mine
            ? sessionMenu(session, { chat, perform, navigate, open: true })
            : undefined
        }
        render={
          <NavLink
            to={
              session
                ? `/console/${session.id}`
                : `/console/native/${encodeURIComponent(native!.id)}`
            }
            title={about.filter(Boolean).join("\n")}
            className="flex items-start gap-2.5 rounded-md px-2 py-2 transition-colors hover:bg-accent aria-[current=page]:bg-accent"
          />
        }
      >
        <span className="flex h-5 shrink-0 items-center gap-1.5">
          <span className="flex size-3 items-center justify-center">
            <RowMark state={row.state} />
          </span>
          <HarnessMark
            harness={harness}
            // Not in the workspace yet: its mark only outlined.
            className={cn(
              "size-4 rounded-[4px] text-[7px]",
              native && "border-dashed bg-transparent",
            )}
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className={cn(
              "flex items-baseline gap-2",
              // Room for its actions while they show.
              mine && "group-focus-within/row:pr-19 group-hover/row:pr-19",
            )}
          >
            <span
              className={cn(
                "truncate text-[13.5px]",
                row.state === "unseen" && "font-semibold",
              )}
            >
              {title}
            </span>
            {row.at !== undefined && (
              <time
                dateTime={new Date(row.at).toISOString()}
                title={new Date(row.at).toLocaleString()}
                className={cn(
                  "ml-auto shrink-0 font-mono text-[11px] text-faint",
                  mine &&
                    "group-focus-within/row:invisible group-hover/row:invisible",
                )}
              >
                {rowTime(row.at)}
              </time>
            )}
          </span>
          {line && (
            <span
              className={cn(
                "truncate text-[12.5px] text-muted-foreground",
                row.state === "needs" && "text-attention",
                row.state === "failed" && "text-destructive",
              )}
            >
              {line}
            </span>
          )}
        </span>
      </WithMenu>
      {mine && (
        <span className="absolute top-1.5 right-1.5 flex gap-0.5 opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={session.pinned_at ? "Unpin" : "Pin"}
            title={session.pinned_at ? "Unpin" : "Pin"}
            onClick={() =>
              void perform(() =>
                chat.updateSession(session.id, { pinned: !session.pinned_at }),
              )
            }
          >
            {session.pinned_at ? <PinOffIcon /> : <PinIcon />}
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={session.archived_at ? "Unarchive" : "Archive"}
            title={session.archived_at ? "Unarchive" : "Archive"}
            onClick={() =>
              void perform(() =>
                chat.updateSession(session.id, {
                  archived: !session.archived_at,
                }),
              )
            }
          >
            {session.archived_at ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Session actions"
                />
              }
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <MenuEntries
                entries={sessionMenu(session, { chat, perform, navigate })}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      )}
    </div>
  );
}

export function ConsoleList({
  chat,
  actors,
  starts = true,
  guestOn,
  hosts,
  busy,
  perform,
  natives: native = [],
}: {
  chat: Chat;
  actors: Actor[];
  /** The harnesses' own sessions in the project's folders, not yet in the workspace. */
  natives?: DiscoveredSession[];
  /** The workspace's computers: one's own joined ones run sessions too. */
  hosts?: Host[];
  /** Sessions start on this computer for its person, or for anyone it is open to. */
  starts?: boolean;
  /** The computer one is a guest on: one's sessions there need one's own accounts. */
  guestOn?: string;
  busy: boolean;
  perform: Perform;
}) {
  const { me } = useMe(actors);
  const by = listBy.use();
  // The sessions put away, in place of the others.
  const [archived, setArchived] = useState(false);
  // The new session's dialog, on a folder when one asked for it.
  const [starting, setStarting] = useState<{ folder?: string }>();
  // One's own joined computers online: sessions start there too.
  const computers = ownComputers(hosts, me?.id);
  const canStart = starts || computers.length > 0;
  // `?start`, as the menu's New Session asks: the new session's dialog, once.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (!params.has("start")) return;
    setStarting(canStart ? {} : undefined);
    setParams(
      (all) => {
        all.delete("start");
        return all;
      },
      { replace: true },
    );
  }, [params, setParams, canStart]);
  // A guest's sessions here run with their own accounts: one per harness, connected first.
  const { accounts: guestAccounts } = useHostAccounts(guestOn);
  // Every word typed is in the session's title, agent, folder, harness or latest line.
  const [query, setQuery] = useState("");
  const modelLabel = useModelLabels();
  const navigate = useNavigate();
  const typed = query.trim();
  const sessions = consoleSessions(
    typed
      ? chat.sessions.filter((session) =>
          sessionMatches(session, actors, typed),
        )
      : chat.sessions,
  );
  // The harnesses' own sessions in the project's folders, not yet in the workspace: read at
  // once, continued with a first input.
  const natives = archived
    ? []
    : typed
      ? native.filter((one) => nativeMatches(one, typed))
      : native;
  // A list of work, whether its harness runs now or not: by its last work, with what is
  // pinned, needs you or runs first and then by day; or under its folders. Each delegated
  // session under the one that started it.
  const rows = consoleRows({
    sessions: archived
      ? sessions.archived
      : [...sessions.live, ...sessions.stopped],
    approvals: chat.approvals,
    chat,
    natives,
    live: !archived && by === "recent",
  });
  const row = (one: ConsoleRow) => (
    <ConsoleRowItem
      key={one.key}
      row={one}
      chat={chat}
      actors={actors}
      hosts={hosts}
      me={me?.id}
      modelLabel={modelLabel}
      perform={perform}
      navigate={navigate}
    />
  );
  return (
    <section aria-label="Console" className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
        <h2 className="text-lg font-semibold tracking-tight">Console</h2>
        {canStart && (
          <Button size="sm" variant="outline" onClick={() => setStarting({})}>
            <PlusIcon data-icon="inline-start" />
            New session
          </Button>
        )}
      </header>
      <Dialog
        open={!!starting}
        onOpenChange={(open) => !open && setStarting(undefined)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New session</DialogTitle>
          </DialogHeader>
          <StartSession
            key={starting?.folder}
            chat={chat}
            actors={actors}
            folders={recentFolders(chat.sessions)}
            folder={starting?.folder}
            busy={busy}
            perform={perform}
            agent="none"
            here={starts}
            computers={computers}
            ready={
              guestOn
                ? (harness) => accountReady(guestAccounts, harness)
                : undefined
            }
            heading="New session"
            className="border-0 bg-transparent p-0 [&>div:first-child]:hidden"
            created={(session) => {
              setStarting(undefined);
              navigate(`/console/${session.id}`);
            }}
          />
        </DialogContent>
      </Dialog>
      <div className="mx-3 mb-2 flex items-center gap-1.5">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-background px-2.5 focus-within:border-ring">
          <SearchIcon aria-hidden className="size-3.5 shrink-0 text-faint" />
          <input
            type="search"
            aria-label="Find a session"
            placeholder="Find a session"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          />
        </label>
        <Button
          variant="outline"
          size="icon"
          aria-label="Archived"
          title="Archived"
          aria-pressed={archived}
          onClick={() => setArchived(!archived)}
          className="size-8 shrink-0 aria-pressed:bg-accent aria-pressed:text-foreground"
        >
          <ArchiveIcon />
        </Button>
      </div>
      <Segmented<ListBy>
        label="List by"
        className="mx-3 mb-2"
        value={by}
        choose={listBy.set}
        options={[
          ["recent", "Recent"],
          ["folders", "Folders"],
        ]}
      />
      <nav
        aria-label="Agent sessions"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3"
      >
        {by === "folders"
          ? byFolder(rows).map(({ folder, rows: inside }) => (
              <section
                key={folder}
                aria-label={folder}
                className="flex flex-col gap-0.5"
              >
                <h3
                  title={folder}
                  className="flex items-center gap-2 px-2 pt-3 pb-1 text-[13px] font-medium text-muted-foreground"
                >
                  <FolderIcon aria-hidden className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">
                    {folderName(folder)}
                  </span>
                  {canStart && !archived && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`New session in ${folderName(folder)}`}
                      title="New session here"
                      onClick={() => setStarting({ folder })}
                    >
                      <PlusIcon />
                    </Button>
                  )}
                </h3>
                {inside.map(row)}
              </section>
            ))
          : rows.map((one, i) => (
              <Fragment key={one.key}>
                {one.group && rows[i - 1]?.group !== one.group && (
                  <h3 className="flex items-center justify-between px-2 pt-3 pb-1 font-mono text-[11px] tracking-wide text-faint uppercase">
                    {consoleGroupLabels[one.group]}
                    <span>
                      {rows.filter((other) => other.group === one.group).length}
                    </span>
                  </h3>
                )}
                {row(one)}
              </Fragment>
            ))}
        {rows.length === 0 && (
          <p className="px-2 py-6 text-sm text-faint">
            {query.trim()
              ? "No session matches."
              : archived
                ? "Nothing archived."
                : "No sessions yet."}
          </p>
        )}
        <HistoryHits query={query} chat={chat} actors={actors} />
      </nav>
    </section>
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
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const attachments = useSessionImages(!busy);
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
      navigate(`/console/${session.id}`);
    });
  return (
    <section
      aria-label={`${title}'s session`}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      {...attachments.drop}
    >
      {attachments.overlay}
      <header className="flex min-h-14 shrink-0 items-center gap-3 border-b px-3 py-2 md:px-5">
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
        <HarnessMark harness={native.harness} className="size-8" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-medium">{title}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {harnessLabels[native.harness] ?? native.harness} ·{" "}
            <span title={native.workspace} className="font-mono">
              {folderName(native.workspace)}
            </span>
          </p>
        </div>
      </header>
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
          />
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
            send: async (said) => {
              await continueWith(said, []);
            },
          }}
        />
      </div>
    </section>
  );
}

/** The console with no session chosen yet. */
export function ConsoleHome({ chat }: { chat: Chat }) {
  const { live, stopped } = consoleSessions(chat.sessions);
  const working = live.filter((s) => sessionTone(s) === "working").length;
  const count = live.length + stopped.length;
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold tracking-tight">Agent console.</h1>
      <p className="text-sm text-muted-foreground">
        {count
          ? `${count} session${count === 1 ? "" : "s"}${working ? ` · ${working} working` : ""}`
          : "No sessions yet."}
      </p>
    </div>
  );
}

/** An agent's thread around the session shown: its chapters, and how another is shown. */
export interface ThreadShown {
  actor: Actor;
  /** Its sessions, the oldest first. */
  chapters: Chapter[];
  /** Where the words written to it go to work now; none when one is to be chosen. */
  folder: string | undefined;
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
  const label = chapterLabel(chapter);
  return (
    <div className="flex items-center gap-3 font-mono text-[11.5px] text-faint">
      <span aria-hidden className="h-px flex-1 bg-border" />
      {show ? (
        <button
          type="button"
          onClick={show}
          className="min-w-0 truncate outline-none hover:text-foreground focus-visible:underline"
        >
          {label}
        </button>
      ) : (
        <span aria-current="true" className="min-w-0 truncate text-foreground">
          {label}
        </span>
      )}
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * One session: who and where, its work in the middle, and a box to steer it. As a chapter of
 * its agent's thread (`thread`), the other chapters stand around its work, and the box writes
 * to the agent, which takes the words on wherever its thread goes on.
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
  const tone = sessionTone(session);
  const working = tone === "working";
  const { me } = useMe(actors);
  // Its person does everything; shared to write, one works in it too; to read, one follows it.
  const access = sessionAccess(session, me?.id);
  const modes = session.harness !== "claude-code" || session.origin === "owned";
  const attachments = useSessionImages(
    access.write && session.status === "connected" && modes,
  );
  // The agent's words, heard in its own voice where it has one.
  const voice = useVoice();
  const aloud = useReadAloud();
  const speaker = voice.voices?.some((v) => v.actor_id === session.actor_id)
    ? session.actor_id
    : undefined;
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
  const { events, error, more, earlier, loading } = useSessionEvents(
    session.id,
    chat.outputs[session.id]?.end,
  );
  const blocks = sessionBlocks(events);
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
  // What it produces before its record has it, after the recorded work.
  const live = useSessionLive(session.id, chat.live, events);
  // Its context being summarized, asked for or the harness's own.
  const compacting = useSessionCompacting(session.id, chat.live);
  // The inputs ZeroLux keeps for the next turns, one a turn, in order.
  const waiting = useQueue(session.id);
  // Words given to the turn in progress that its harness has not taken yet.
  const queue = useSessionQueue(session.id, chat.live);
  // The owner's inputs on their way, until the record or the queue has them; one sent before
  // the work shown is in the record above it.
  const sent = chat.sentInputs(
    session.id,
    blocks,
    queue,
    events[0]?.at,
    waiting,
  );
  // How full its context is and what it has used, as its harness last said.
  const usage = useSessionUsage(session.id, chat.live);
  const plan = latestPlan(blocks);
  const density = useDensity();
  const at = sessionOutputAt(chat, session);
  // Its code, for its owner: what git sees, read again as the session writes; the panel open.
  const git = useSessionGit(access.read ? session.id : undefined, at);
  const changed = git.status?.changes.length ?? 0;
  const [pane, setPane] = useState<CodePane | undefined>(
    opens ? "files" : undefined,
  );
  // A file of its folder that its words name, opened in the file viewer.
  const [file, setFile] = useState<{ path: string; at: number } | undefined>(
    opens ? { path: opens, at: 0 } : undefined,
  );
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
        ? (path) => {
            setFile({ path, at: Date.now() });
            setPane("files");
          }
        : undefined,
    }),
    [session.id, session.workspace, images, here, access.read],
  );
  // The subagents it started, each with work of its own to open beside its own.
  const { subagents = [] } = useSessionSubagents(session.id, at);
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
  const wide = useMedia(XL);
  const toggle = (next: CodePane) => setPane(pane === next ? undefined : next);
  // Notes on lines go to the session as input: for those who may write to it.
  const note = access.write
    ? (text: string) => chat.input(session.id, text)
    : undefined;
  const chatTitle = (id: string | null) =>
    chat.conversations.find((c) => c.id === id)?.title;
  const background = useBackgroundCommands(session.id);
  // How many files its agent's own tools wrote or changed, on the Produced button.
  const made =
    useProduced(access.read ? { session: session.id } : undefined, at).produced
      ?.files.length ?? 0;
  // The panels the workspace's extensions bring beside a session.
  const panels = useUiPieces("session");
  const panelKey = (piece: UiPiece) =>
    `ext:${piece.extension}/${piece.name}` as const;
  const panel = panels.find((piece) => panelKey(piece) === pane);
  const running =
    background.commands?.filter((command) => command.status === "running")
      .length ?? 0;
  const code =
    access.read &&
    (pane === "changes" ? (
      <ChangesPanel
        session={session}
        name={name}
        git={git}
        revision={at}
        busy={busy}
        perform={perform}
        send={note}
        act={access.write}
        close={() => setPane(undefined)}
      />
    ) : pane === "files" ? (
      <FilesPanel
        key={file?.at}
        file={file?.path}
        session={session}
        name={name}
        revision={at}
        busy={busy}
        perform={perform}
        send={note}
        close={() => setPane(undefined)}
      />
    ) : pane === "subagent" && subagent ? (
      <SubagentPanel
        session={session}
        subagent={subagent}
        grown={chat.outputs[session.id]?.end}
        chatTitle={chatTitle}
        close={() => setPane(undefined)}
      />
    ) : pane === "about" ? (
      <Pane title="About" close={() => setPane(undefined)}>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-3">
          <section aria-label="Session" className="flex flex-col gap-3">
            <Eyebrow>Session</Eyebrow>
            <SessionCard
              session={session}
              name={name}
              facts
              usage={usage}
              computer={
                computer &&
                `${computer.name} · ${computer.online ? "online" : "offline"}`
              }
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
              // Codex reports no cost: a budget there would never be reached.
              budget={
                access.mine && session.harness !== "codex"
                  ? (usd) =>
                      perform(() =>
                        chat.updateSession(session.id, { budget_usd: usd }),
                      )
                  : undefined
              }
              busy={busy}
              stop={
                access.write
                  ? () => perform(() => chat.stop(session.id))
                  : undefined
              }
              resume={
                access.write && resumable(session)
                  ? () => perform(() => chat.resume(session.id))
                  : undefined
              }
              takeover={
                access.mine && takeable(session)
                  ? () => perform(() => chat.takeoverPi(session.id))
                  : undefined
              }
            />
            {subagents.length > 0 && (
              <SubagentList subagents={subagents} open={openSubagent} />
            )}
            {delegates.length > 0 && (
              <DelegatedSessions sessions={delegates} actors={actors} />
            )}
          </section>
          {access.mine && (
            <section aria-label="Sharing" className="flex flex-col gap-3">
              <Eyebrow>Sharing</Eyebrow>
              <ShareChoice
                session={session}
                busy={busy}
                share={(shared) =>
                  perform(() => chat.updateSession(session.id, { shared }))
                }
              />
            </section>
          )}
          {(access.write || session.harness === "codex") && (
            <section aria-label="Automations" className="flex flex-col gap-3">
              <Eyebrow>Automations</Eyebrow>
              {session.harness === "codex" && (
                <GoalCard
                  session={session}
                  read={chat.live}
                  write={access.write}
                  busy={busy}
                  perform={perform}
                />
              )}
              {access.write && (
                <SessionSchedules
                  session={session}
                  busy={busy}
                  perform={perform}
                />
              )}
              {access.write && (
                <SessionTriggers
                  session={session}
                  revision={at}
                  busy={busy}
                  perform={perform}
                />
              )}
            </section>
          )}
        </div>
      </Pane>
    ) : pane === "background" ? (
      <BackgroundPanel
        background={background}
        write={access.write}
        busy={busy}
        perform={perform}
        close={() => setPane(undefined)}
      />
    ) : pane === "produced" ? (
      <ProducedPanel
        session={session.id}
        agent={thread?.actor.id}
        revision={at}
        // A file of another chapter opens there.
        open={(made, path) =>
          made.session_id === session.id
            ? files.openFile?.(path)
            : thread?.show(made.session_id, path)
        }
        close={() => setPane(undefined)}
      />
    ) : panel ? (
      <Pane title={panel.title} close={() => setPane(undefined)}>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
          <ExtensionView
            piece={panel}
            context={{
              session_id: session.id,
              actor_id: session.actor_id ?? undefined,
            }}
          />
        </div>
      </Pane>
    ) : pane === "terminal" && access.write ? (
      <TerminalPanel
        session={session}
        perform={perform}
        close={() => setPane(undefined)}
      />
    ) : undefined);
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
  // New work follows at the bottom, as in a chat, while you are there; reading further up,
  // earlier work coming in above or anything changing size keeps your place.
  const reading = useReadingPlace(target === null, { more, load: earlier });
  useLayoutEffect(reading.settle, [reading.settle, events, live]);
  // Earlier work is read until the point is in; then it is shown, marked for a moment.
  const reached = useRef<string>(undefined);
  useEffect(() => {
    if (target === null || reached.current === target || !events.length) return;
    const at = Number(target);
    if (events[0]!.at > at && more) return void earlier();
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
  }, [target, events, more, earlier]);
  const interrupt = () =>
    void perform(async () => void (await chat.interrupt(session.id)));
  // On a phone, back to the list it was opened from.
  const back = useMatch("/agents/*") ? "/agents" : "/console";
  // The other chapters of its agent's thread: those before once its own beginning is in,
  // those after at its end.
  const chapters = thread?.chapters ?? [];
  const chapterAt = ((at) => (at < 0 ? chapters.length : at))(
    chapters.findIndex((chapter) => chapter.session_id === session.id),
  );
  useEffect(() => {
    if (!working || !access.write) return;
    // Esc stops the turn, as in the harness itself, unless a dialog or menu takes it.
    const stop = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if ((event.target as Element).closest?.("[role=dialog],[role=menu]"))
        return;
      interrupt();
    };
    window.addEventListener("keydown", stop);
    return () => window.removeEventListener("keydown", stop);
    // The session and its working state decide; interrupt reads them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, working, access.write]);
  return (
    <SessionFilesProvider files={files}>
      <SessionAgents.Provider value={agents}>
        <SidePanel
          id="session-code"
          wide={wide}
          panel={wide && code}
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
            <header className="flex min-h-14 shrink-0 items-center gap-3 border-b px-3 py-2 md:px-5">
              <Link
                to={back}
                aria-label={back === "/agents" ? "All agents" : "All sessions"}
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
                state={tone}
                className="size-8"
              />
              <div className="min-w-24 flex-1">
                {title !== undefined ? (
                  <form className="flex gap-2" onSubmit={(e) => void rename(e)}>
                    <Input
                      aria-label="Session title"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      maxLength={200}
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
                ) : agent ? (
                  <h2 className="truncate font-mono text-[15px] font-medium text-agent-foreground">
                    {name}
                    {/* As a chapter, its line in the thread names it. */}
                    {!thread && (
                      <span className="font-sans text-faint">
                        {" "}
                        · {session.title || "Untitled session"}
                      </span>
                    )}
                  </h2>
                ) : (
                  <h2 className="truncate text-[15px] font-medium">{name}</h2>
                )}
                <p className="truncate text-xs text-muted-foreground">
                  {sessionState(session)} ·{" "}
                  {harnessLabels[session.harness] ?? session.harness} ·{" "}
                  <span title={session.workspace} className="font-mono">
                    {folderName(session.workspace)}
                  </span>
                </p>
              </div>
              {/* The pane's own width decides what the header has room for: the agent and the
                session's title always stay. */}
              <Presence tone={tone} className="@max-6xl:hidden">
                {outputLine(chat, session) ?? sessionState(session)}
              </Presence>
              <Segmented<Density>
                label="Density"
                className="@max-3xl:hidden"
                value={density}
                choose={setDensity}
                options={Object.entries(densityLabels) as [Density, string][]}
              />
              {/* Positioned: the labels hidden in a narrow pane are clipped with their buttons. */}
              <div className="relative flex min-w-0 shrink items-center gap-3 overflow-x-auto [scrollbar-width:none]">
                {access.read && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-pressed={pane === "changes"}
                      title="Changes"
                      onClick={() => toggle("changes")}
                      className="aria-pressed:bg-accent"
                    >
                      <GitCompareArrowsIcon data-icon="inline-start" />
                      <span className="@max-5xl:sr-only">Changes</span>
                      {changed > 0 && (
                        <span className="font-mono text-[11px] text-attention">
                          {changed}
                        </span>
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-pressed={pane === "files"}
                      title="Files"
                      onClick={() => toggle("files")}
                      className="aria-pressed:bg-accent"
                    >
                      <FileSearchIcon data-icon="inline-start" />
                      <span className="@max-5xl:sr-only">Files</span>
                    </Button>
                    {access.write && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-pressed={pane === "terminal"}
                        title="Terminal"
                        onClick={() => toggle("terminal")}
                        className="aria-pressed:bg-accent"
                      >
                        <SquareTerminalIcon data-icon="inline-start" />
                        <span className="@max-5xl:sr-only">Terminal</span>
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      aria-pressed={pane === "background"}
                      title="Background"
                      onClick={() => toggle("background")}
                      className="aria-pressed:bg-accent"
                    >
                      <ActivityIcon data-icon="inline-start" />
                      <span className="@max-5xl:sr-only">Background</span>
                      {running > 0 && (
                        <span className="font-mono text-[11px] text-agent-foreground">
                          {running}
                        </span>
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-pressed={pane === "produced"}
                      title="Produced"
                      onClick={() => toggle("produced")}
                      className="aria-pressed:bg-accent"
                    >
                      <PackageCheckIcon data-icon="inline-start" />
                      <span className="@max-5xl:sr-only">Produced</span>
                      {made > 0 && (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {made}
                        </span>
                      )}
                    </Button>
                    {panels.map((piece) => {
                      const Icon = pieceIcon(piece);
                      return (
                        <Button
                          key={panelKey(piece)}
                          variant="outline"
                          size="sm"
                          aria-pressed={pane === panelKey(piece)}
                          title={piece.title}
                          onClick={() => toggle(panelKey(piece))}
                          className="aria-pressed:bg-accent"
                        >
                          <Icon data-icon="inline-start" />
                          <span className="@max-5xl:sr-only">
                            {piece.title}
                          </span>
                        </Button>
                      );
                    })}
                  </>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  aria-pressed={pane === "about"}
                  title="About"
                  onClick={() => toggle("about")}
                  className="aria-pressed:bg-accent"
                >
                  <InfoIcon data-icon="inline-start" />
                  <span className="@max-5xl:sr-only">About</span>
                </Button>
              </div>
              {access.mine && (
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
                    <MenuEntries
                      entries={sessionMenu(session, {
                        chat,
                        perform,
                        navigate,
                        rename: () => setTitle(session.title),
                        ask: () => setAsking(true),
                        continueThere: ownComputer
                          ? () => setContinuing(true)
                          : undefined,
                      })}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </header>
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
                  blocks={placeApprovals(
                    blocks,
                    chat.approvals.filter((a) => a.session_id === session.id),
                  )}
                  chatTitle={chatTitle}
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
                          fork={() => void fork(forkAfter(blocks, text.key))}
                        />
                      )}
                      {speaker && (
                        <Listen
                          reading={aloud.reading === text.key}
                          error={
                            aloud.failed?.id === text.key
                              ? aloud.failed.error
                              : undefined
                          }
                          toggle={() =>
                            aloud.reading === text.key
                              ? aloud.stop()
                              : void aloud.read(text.key, speaker, text.text)
                          }
                        />
                      )}
                    </>
                  )}
                  inputActions={
                    access.write
                      ? (input) => (
                          <InputActions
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
                        )
                      : undefined
                  }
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
                    retry={() => void chat.retryInput(input.id).catch(() => {})}
                    drop={() => chat.dropInput(input.id)}
                  />
                ))}
                <LiveItems items={live} />
                {compacting && <Compacting />}
                {!compacting &&
                  (loading ||
                    working ||
                    sent.some(
                      (i) => i.status === "sending" || i.status === "sent",
                    )) && (
                    <p
                      role="status"
                      className="flex items-center gap-2 text-xs text-muted-foreground"
                    >
                      <LoaderIcon
                        aria-hidden
                        className="size-3.5 animate-spin motion-reduce:animate-none"
                      />
                      {loading
                        ? "Loading session…"
                        : working
                          ? "Working…"
                          : "Waiting for the session…"}
                    </p>
                  )}
                {!loading &&
                  !working &&
                  !blocks.length &&
                  !live.length &&
                  !sent.length &&
                  !compacting &&
                  !error && (
                    <p className="text-sm text-faint">Nothing recorded yet.</p>
                  )}
                {error && (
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
              </div>
              <ToLatest
                shown={reading.away}
                label="Back to the latest work"
                onClick={reading.toLatest}
              />
            </div>
            <SessionInput
              key={session.id}
              attachments={attachments}
              modes={modes}
              session={session}
              name={name}
              owner={access.write}
              working={working}
              busy={busy}
              perform={perform}
              thread={thread}
              send={(text, mode, images, fresh) => {
                const after = events.length
                  ? events[events.length - 1]!.at + 1
                  : undefined;
                // To its agent, the kernel says which session took the words: that one shows.
                return thread
                  ? chat
                      .inputAgent(thread.actor.id, text, {
                        mode,
                        images,
                        fresh,
                        shown: session.id,
                        after,
                      })
                      .then((taken) => thread.show(taken.session.id))
                  : chat.input(session.id, text, mode, images, after);
              }}
              compact={(instructions) => chat.compact(session.id, instructions)}
              interrupt={interrupt}
              usage={usage}
              transcription={voice.available}
            >
              {plan?.some((step) => step.status !== "done") && (
                <PlanBar steps={plan} />
              )}
              {/* Stopped, or its link lost: its box opens again once resumed. Written to its
                agent, it starts again by itself. */}
              {access.write && !thread && resumable(session) && (
                <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 rounded-md border bg-card py-1.5 pr-1.5 pl-3 text-sm">
                  <span className="text-muted-foreground">
                    {sessionState(session)}
                  </span>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void perform(() => chat.resume(session.id))}
                  >
                    <PlayIcon />
                    Resume
                  </Button>
                </div>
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
                act={
                  access.write
                    ? {
                        edit: (item, text) =>
                          perform(() =>
                            chat.editQueued(session.id, item.id, text),
                          ),
                        remove: (item) =>
                          perform(() => chat.removeQueued(session.id, item.id)),
                        send: (item) =>
                          perform(() => chat.sendQueued(session.id, item.id)),
                        order: (ids) =>
                          perform(() => chat.reorderQueue(session.id, ids)),
                        clear: () => perform(() => chat.clearQueue(session.id)),
                      }
                    : undefined
                }
              />
            </SessionInput>
          </section>
        </SidePanel>
        <AskOnTheSide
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
        {!wide && (
          <Sheet
            open={!!code}
            onOpenChange={(open) => !open && setPane(undefined)}
          >
            <SheetContent
              side="right"
              showCloseButton={false}
              className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
            >
              <SheetTitle className="sr-only">
                {panel
                  ? panel.title
                  : pane === "about"
                    ? "About"
                    : pane === "background"
                      ? "Background"
                      : pane === "produced"
                        ? "Produced"
                        : pane === "terminal"
                          ? "Terminal"
                          : pane === "files"
                            ? "Files"
                            : "Changes"}
              </SheetTitle>
              {code}
            </SheetContent>
          </Sheet>
        )}
      </SessionAgents.Provider>
    </SessionFilesProvider>
  );
}

/** The words searched, as they stand out in a match's text. */
export function Marked({ text, query }: { text: string; query: string }) {
  return matchParts(text, query).map((part, i) =>
    part.match ? (
      <mark key={i} className="rounded-xs bg-primary/25 text-foreground">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

/**
 * What the sessions said and did that matches what is typed, the latest first: each opens its
 * session at that point.
 */
function HistoryHits({
  query,
  chat,
  actors,
}: {
  query: string;
  chat: Chat;
  actors: Actor[];
}) {
  const { results, truncated, error, searching } = useHistorySearch(query);
  if (query.trim().length < 2) return null;
  return (
    <section aria-label="In their history" className="flex flex-col gap-0.5">
      <h3 className="flex items-center justify-between px-2 pt-3 pb-1 font-mono text-[11px] tracking-wide text-faint uppercase">
        In their history
        <span>{searching ? "…" : (results?.length ?? 0)}</span>
      </h3>
      {error && <p className="px-2 text-xs text-attention">{error}</p>}
      {results?.length === 0 && (
        <p className="px-2 py-2 text-sm text-faint">No matches.</p>
      )}
      {results?.map((hit) => {
        const session = chat.sessions.find((s) => s.id === hit.session_id);
        return (
          <Link
            key={`${hit.session_id}:${hit.at}:${hit.kind}`}
            to={`/console/${hit.session_id}?at=${hit.at}`}
            className="flex flex-col gap-0.5 rounded-md px-2 py-2 transition-colors hover:bg-accent"
          >
            <span className="flex items-baseline gap-2">
              <span className="truncate text-sm font-medium">
                {session ? sessionName(session, actors) : hit.title}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-faint">
                {hitKindLabels[hit.kind]}
              </span>
              {hit.time && (
                <span className="ml-auto shrink-0 font-mono text-[11px] text-faint">
                  {ago(Date.parse(hit.time))}
                </span>
              )}
            </span>
            <span className="line-clamp-2 text-[13px] text-muted-foreground">
              <Marked text={hit.snippet} query={query} />
            </span>
          </Link>
        );
      })}
      {truncated && (
        <p className="px-2 text-xs text-faint">Not all history was searched.</p>
      )}
    </section>
  );
}

/**
 * Who else in the workspace sees the session: nobody, everyone to follow it, or everyone to
 * work in it too, with native input as its person's.
 */
function ShareChoice({
  session,
  busy,
  share,
}: {
  session: ChatSession;
  busy: boolean;
  share: (shared: SessionShare) => Promise<boolean>;
}) {
  const choice = shareChoice(session.shared);
  return (
    <Segmented<ShareChoiceValue>
      label="Shared with the workspace"
      value={choice}
      choose={(next) => {
        if (!busy && next !== choice) void share(sharedAs(next));
      }}
      options={Object.entries(shareLabels) as [ShareChoiceValue, string][]}
    />
  );
}

/** The sessions this one started to delegate work to, each with its state, to open. */
function DelegatedSessions({
  sessions,
  actors,
}: {
  sessions: ChatSession[];
  actors: Actor[];
}) {
  return (
    <section
      aria-label="Delegated"
      className="flex flex-col gap-2 rounded-lg border p-3"
    >
      <h3 className="text-sm font-medium">
        Delegated
        <span className="ml-1.5 font-mono text-[11px] text-faint">
          {sessions.length}
        </span>
      </h3>
      <ul className="flex flex-col">
        {sessions.map((delegate) => (
          <li key={delegate.id}>
            <Link
              to={`/console/${delegate.id}`}
              className="flex items-center gap-3 rounded-md px-1.5 py-1.5 transition-colors hover:bg-accent"
            >
              <SessionMark
                session={delegate}
                actors={actors}
                state={sessionTone(delegate)}
                className="size-6 text-[10px]"
              />
              <span className="min-w-0 flex-1 truncate text-sm">
                {sessionName(delegate, actors)}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-faint">
                {sessionState(delegate)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The owner's own words, straight into the session: a new turn when idle, joining the running
 * one otherwise. While it works and nothing is written, the button interrupts instead.
 */
function SessionInput({
  attachments,
  modes,
  session,
  name,
  owner,
  working,
  busy,
  perform,
  send,
  thread,
  compact,
  interrupt,
  usage,
  transcription,
  children,
}: {
  session: ChatSession;
  name: string;
  owner: boolean;
  working: boolean;
  busy: boolean;
  perform: Perform;
  /** `fresh`: asked to start a new session of its agent with these words. */
  send: (
    text: string,
    mode: InputMode,
    images: InputImage[],
    fresh: boolean,
  ) => Promise<unknown>;
  /** The words go to the session's agent, which takes them on wherever its thread goes on. */
  thread?: ThreadShown;
  attachments: ReturnType<typeof useSessionImages>;
  modes: boolean;
  /** `/compact [instructions]`: the harness's own compaction, as in its terminal. */
  compact: (instructions: string) => Promise<void>;
  interrupt: () => void;
  usage: SessionUsage | null;
  /** The workspace turns speech into text. */
  transcription: boolean;
  /** What stays above the box while the session works, as its plan. */
  children?: ReactNode;
}) {
  // Unsent words stay with their session, or with its agent, as a chat keeps its draft.
  const drafts = thread ? `agent:${thread.actor.id}` : session.id;
  const [text, setText] = useState(() => draftOf(drafts));
  const write = (next: string) => {
    setText(next);
    saveDraft(drafts, next);
  };
  // Asked for a new session: the next words start one.
  const [fresh, setFresh] = useState(false);
  const go = (sent: string, mode: InputMode, images: InputImage[]) =>
    send(sent, mode, images, fresh).then(() => setFresh(false));
  const box = useRef<HTMLTextAreaElement>(null);
  // Written to its agent, a session that stopped starts again by itself.
  const open = owner && (session.status === "connected" || !!thread);
  // What you type anywhere in the session lands in its box, as in a chat.
  useTypeInto(box, session.id, open);
  const { picked, add, remove, error: imagesError } = attachments;
  const picker = useRef<HTMLInputElement>(null);
  const empty = !text.trim() && !picked.length;
  const stops = owner && working && empty;
  // ZeroLux's commands and the harness's own while one is typed; files after "@".
  const command = sessionCommand(text);
  const harness = useSessionCommands(session.id);
  const [cursor, setCursor] = useState(text.length);
  const mention = open ? mentionAt(text, cursor) : undefined;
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
      : (open ? commandsFor(text, harness) : []).map((offer) => ({
          key: offer.invoke,
          label: (
            <>
              {offer.invoke}
              {offer.hint && <span className="text-faint"> {offer.hint}</span>}
            </>
          ),
          description: offer.description,
          whole: offer.invoke.toLowerCase() === text.trim().toLowerCase(),
          take: () => place(`${offer.invoke} `, offer.invoke.length + 1),
        }));
  const highlighted = suggestions[Math.min(chosen, suggestions.length - 1)];
  // Sent while it works, an input waits in ZeroLux's queue, all of which goes as the next turn;
  // at rest with nothing queued it starts one. ⌘/Ctrl Enter puts it into the turn in progress instead.
  async function submit(mode: InputMode = "queue") {
    if (!open || empty || imagesError) return;
    const sent = text;
    const run = sessionCommand(sent);
    const going = run ? [] : picked;
    // The box empties at once: what is typed next is the next input.
    write("");
    if (!run && !going.length) {
      void go(sent.trim(), mode, []).catch(() => {});
      return;
    }
    const done = await perform(async () => {
      if (run?.name === "compact") return compact(run.args);
      const images = await Promise.all(going.map(({ file }) => imageOf(file)));
      // It shows below at once, and a failure there, to send again.
      void go(sent.trim(), mode, images).catch(() => {});
    });
    if (done) going.forEach(({ url }) => remove(url));
    // What could not go comes back, unless something new was typed meanwhile.
    else if (!draftOf(drafts)) write(sent);
  }
  return (
    <Composer
      label={`Write to ${name}`}
      placeholder={
        !owner
          ? "Read only"
          : open
            ? fresh
              ? `New session with ${name}`
              : working
                ? `Queue for ${name}`
                : `Write to ${name}, or / for commands`
            : sessionState(session)
      }
      text={text}
      setText={(next) => {
        write(next);
        setChosen(0);
        setDismissed(false);
      }}
      extra={picked.length > 0}
      open={open}
      busy={busy}
      working={owner && working}
      blocked={!!imagesError}
      box={box}
      textarea={{
        onSelect: (event) => setCursor(event.currentTarget.selectionStart),
        onPaste: (event) => {
          const pasted = [...event.clipboardData.files].filter((file) =>
            file.type.startsWith("image/"),
          );
          if (!modes || !pasted.length) return;
          event.preventDefault();
          add(pasted);
        },
        onKeyDown: (event) => {
          setCursor(event.currentTarget.selectionStart);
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
          if (!sendsOnEnter(event.nativeEvent)) return;
          event.preventDefault();
          void submit(sendModeOf(event, working));
        },
      }}
      above={
        <>
          {children}
          {suggestions.length > 0 && (
            <div
              role="group"
              aria-label={mention ? "Files" : "Commands"}
              className="max-h-64 overflow-y-auto rounded-md border bg-popover text-sm shadow-sm"
            >
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion.key}
                  type="button"
                  aria-current={suggestion === highlighted || undefined}
                  onClick={suggestion.take}
                  className="flex w-full items-baseline gap-3 px-3 py-2 text-left transition-colors outline-none hover:bg-accent focus-visible:bg-accent aria-[current]:bg-accent"
                >
                  <span
                    className={cn(
                      "font-mono text-[13px]",
                      suggestion.description ? "shrink-0" : "truncate",
                    )}
                  >
                    {suggestion.label}
                  </span>
                  {suggestion.description && (
                    <span className="truncate text-muted-foreground">
                      {suggestion.description}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </>
      }
      chips={attachments.chips}
      add={
        modes
          ? [
              {
                label: "Images",
                icon: <ImagePlusIcon />,
                take: () => picker.current?.click(),
              },
            ]
          : undefined
      }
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
          {thread && owner && <AgentFolder thread={thread} />}
          {/* Shown where the kernel reads them: not yet Codex's on a joined computer. */}
          {owner && <SessionSettings session={session} />}
        </>
      }
      meter={
        <>
          {thread && owner && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              aria-pressed={fresh}
              onClick={() => setFresh(!fresh)}
              className="rounded-full aria-pressed:border-human aria-pressed:bg-human/10"
            >
              New session
            </Button>
          )}
          <ContextMeter
            usage={usage}
            compact={
              open && !text.trim()
                ? () => place("/compact ", "/compact ".length)
                : undefined
            }
          />
        </>
      }
      error={imagesError}
      send={() => void submit("queue")}
      later={
        modes
          ? {
              steer: () => void submit("steer"),
              stop: () => void submit("interrupt"),
            }
          : undefined
      }
      interrupt={owner ? interrupt : undefined}
      voice={{
        transcription: owner && transcription,
        // What was said goes into the session as it is, without its recording.
        send: async (said) => void (await go(said, "queue", [])),
      }}
    />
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
      {contextPercent(share)}%
    </span>
  );
  return compact ? (
    <button
      type="button"
      onClick={compact}
      className="rounded-sm transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {meter}
    </button>
  ) : (
    meter
  );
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
        <span className="shrink-0 font-mono text-[11px] text-faint">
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

/**
 * The session's own model, effort and permissions, under its box: read from its harness,
 * changed through it at once. Only what the harness lets change now is offered.
 */
export function SessionSettings({ session }: { session: ChatSession }) {
  const settings = useSessionSettings(
    session.id,
    `${session.status}:${session.activity}`,
  );
  const values = settings.data?.values ?? {};
  const models = settings.data?.models ?? [];
  const editable = settings.data?.editable ?? [];
  const fields = agentSettingFields(session.harness, models, values.model);
  // Plan first, in each harness's own setting: Codex's mode, Claude Code's permissions.
  const plan = planMode(session.harness, values, editable);
  const disabled = settings.pending || session.status !== "connected";
  // One field at a time; the harness confirms it, or says why not.
  const change = (key: keyof AgentSettings, value: string) =>
    void settings.apply({ [key]: value }).catch(() => {});
  // The pill names the model and the effort, and Plan while it plans.
  const shown = fields
    .filter(({ key }) => key === "model" || key === "effort")
    .flatMap(({ key, options }) => {
      const value =
        key === "model" ? agentModelValue(models, values.model) : values[key];
      return value ? [options[value] ?? value] : [];
    });
  return (
    <Popover
      onOpenChange={(open) => {
        if (open) settings.refresh();
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 min-w-0 shrink gap-1 px-2 font-normal text-muted-foreground"
          />
        }
      >
        <span className="truncate">
          {[...shown, ...(plan?.on ? ["Plan"] : [])].join(" · ") || "Settings"}
        </span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <div
          role="group"
          aria-label="Session settings"
          aria-busy={settings.pending}
          className="flex flex-col gap-2"
        >
          {fields.map(({ key, label, options, custom }) => {
            const value = values[key] ?? "";
            if (key === "model")
              return (
                <ModelSelect
                  key={key}
                  value={value}
                  models={models}
                  custom={custom}
                  disabled={disabled || !editable.includes(key)}
                  onOpen={settings.refresh}
                  onChange={(value) => change(key, value)}
                />
              );
            return (
              <NativeSelect
                key={key}
                size="sm"
                className="w-full"
                aria-label={label}
                title={label}
                value={value}
                disabled={
                  disabled ||
                  !editable.includes(key) ||
                  Object.keys(options).length === 0
                }
                onChange={(event) => change(key, event.target.value)}
              >
                {!value && (
                  <NativeSelectOption value="" disabled>
                    {label}
                  </NativeSelectOption>
                )}
                {value && !Object.hasOwn(options, value) && (
                  <NativeSelectOption value={value} disabled>
                    {value}
                  </NativeSelectOption>
                )}
                {Object.entries(options).map(([option, text]) => (
                  <NativeSelectOption key={option} value={option}>
                    {key === "effort" ? text : `${label}: ${text}`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            );
          })}
          {plan && (
            <Toggle
              size="sm"
              variant="outline"
              pressed={plan.on}
              disabled={disabled}
              title="Plan mode"
              onPressedChange={(on) =>
                void settings.apply(plan.change(on)).catch(() => {})
              }
            >
              <ListChecksIcon />
              Plan
            </Toggle>
          )}
          {settings.pending && (
            <span className="text-xs text-muted-foreground">
              Applying settings…
            </span>
          )}
          {settings.error && (
            <span role="alert" className="text-xs text-attention">
              {settings.error}
            </span>
          )}
          {settings.error && (
            <Button
              size="sm"
              variant="outline"
              disabled={settings.pending || settings.loading}
              onClick={settings.recheck}
            >
              Refresh
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** An input on its way to the session: sending, sent, or failed with its error. */
function SentInputBubble({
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
        <span className="font-mono text-[11px] text-faint">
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
