import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { FailedLine } from "@/components/failed-line";
import { Coming } from "@/components/coming";
import type { CSSProperties, ReactNode } from "react";
import {
  Navigate,
  Route,
  Routes,
  matchPath,
  useHref,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import {
  BotIcon,
  MessageSquarePlusIcon,
  PanelLeftIcon,
  PhoneIcon,
  SquarePenIcon,
  UsersIcon,
} from "lucide-react";
import {
  useTalk,
  authorColor,
  agentBox,
  folderName,
  saveDraft,
  kernelUrl,
  startsAnywhere,
  startsHere,
  useAgentThread,
  useChat,
  useHostNetwork,
  useExtensions,
  useHosts,
  useMeetings,
  useNativeSessions,
  useStorage,
  useUiPieces,
  unreadIn,
} from "@zerolux/chat";
import type { Chat, Conversation } from "@zerolux/chat";
import { activeActors, api, errorMessage } from "./api";
import {
  desktopConnection,
  useDesktopEvent,
  useTrafficLightsInset,
  windowDragProps,
  workspaceNavigationGuard,
} from "./desktop";
import { WindowControls } from "@/components/window-controls";
import { cn } from "cn";
import type { Actor, Workspace } from "./api";
import {
  appKeys,
  KeyboardShortcuts,
  keyLabel,
  MenuButton,
  reportSections,
  RunCommand,
  useAppMenu,
} from "./app-menu";
import { pageOf, useHere, WORKSPACES_PAGE } from "./instance";
import { ExtensionsPage } from "./Extensions";
import { AgentThread, chapterShown } from "./AgentThread";
import { useAuthentication, useMe } from "./AuthGate";
import { ChatHome, ChatView, NewConversation } from "./ChatView";
import {
  togglePanelOf,
  useSessionControls,
  useSessionKeys,
} from "./session-panel";
import { Toaster } from "./native-toast";
import { NativeSessionView, NoSession, SessionView } from "./Console";
import { MD, useMedia } from "./media";
import {
  connectionStatus,
  reachabilityAfter,
  type Kernel,
  type Reachability,
} from "./connection-status";
import { Meetings } from "./Meetings";
import { VoiceLineProvider } from "./voice-line";
import { TalkAway, TalkOver, TalksProvider } from "./talk";
import { VoiceControls } from "./voice-pill";
import { navigationBlock, useNavigationGuard } from "./navigation-guard";
import { useProposalNotices, useSessionNotices } from "./notices";
import { keepUnsent } from "./unsent-store";
import { OwnerOnboarding } from "./OwnerOnboarding";
import { People } from "./People";
import { Search } from "./Search";
import { Usage } from "./Usage";
import { SettingsView } from "./Settings";
import {
  pageOf as tabPage,
  SETTINGS,
  pageSection,
  pageSectionAt,
  movedAt,
  settingsAt,
} from "./routes";
import { Hire } from "./Team";
import { Deck, waitingFor } from "./Deck";
import { NewWork } from "./Home";
import { Flow } from "./Flow";
import { SessionOutput, useWorkspaceChat } from "./session-output";
import { List, column as listColumn } from "./List";
import { NarrowPage, PageHead } from "./panes";
import { BarHead } from "./Bar";
import { Rail } from "./Rail";
import { BottomBar } from "./BottomBar";
import { HomeBoard, writeOnHome } from "./HomeBoard";
import { add, addressOf, frontOf, keyOf, pathOf, visit } from "./browse";
import { tabLabels } from "./labels";
import {
  TabPanes,
  beside,
  useBrowse,
  useLinksInTabs,
  tabCommand,
} from "./strip";
import { Guard } from "./guard";
import { Foot, MakeMenu, Side, usePlaces } from "./Side";
import { ExtensionPage, PageBody, PageGo } from "./extension-view";
import { ExtensionPlace, PageHost } from "./page-host";
import { UiActors } from "./native-ui";
import { UiChats } from "./chat-chooser";
import { Page } from "@/components/page";
import { useColumn } from "@/components/side-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

// What a kernel did not take before this page last closed shows again where it was.
void keepUnsent();

type Health = { version: string; capabilities: string[] };

/** Each workspace has a tone of its own: the window's frame wears it, so one knows where one is. */
const workspaceTone = (name = "") =>
  `var(--color-${authorColor(name).slice("text-".length)})`;

/** A page for what its address names. */
function At({ children }: { children: (id: string) => ReactNode }) {
  return children(useParams().id!);
}

/**
 * The workspace's chat as the window holds it. What changes with each word a session writes
 * is not in it: those words go to whoever shows them (`SessionOutput`), and the window is
 * drawn again only when something of its own changed.
 */
const WindowChat = createContext<{
  chat: Chat;
  /** What the lists are made from. */
  index: Chat;
} | null>(null);

function ChatHost({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const live = useChat(enabled);
  const { workspace: chat, index, output } = useWorkspaceChat(live);
  const held = useMemo(() => ({ chat, index }), [chat, index]);
  return (
    <SessionOutput.Provider value={output}>
      <WindowChat.Provider value={held}>{children}</WindowChat.Provider>
    </SessionOutput.Provider>
  );
}

type AppProps = {
  initialWorkspace?: Workspace | null;
  initialHealth?: Health;
};

export function App(props: AppProps = {}) {
  // Whether the chat is read at all is the window's to say, once it knows its workspace.
  const [reads, setReads] = useState(false);
  return (
    <ChatHost enabled={reads}>
      <TalksProvider>
        <Window {...props} read={setReads} />
      </TalksProvider>
    </ChatHost>
  );
}

function Window({
  initialWorkspace = null,
  initialHealth,
  read,
}: AppProps & { read: (enabled: boolean) => void }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(
    initialWorkspace,
  );
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [reach, setReach] = useState<Reachability>(
    initialWorkspace || initialHealth ? "reachable" : "unknown",
  );
  const [busy, setBusy] = useState(false);
  const operations = useRef(0);
  useNavigationGuard(() =>
    operations.current ? "Wait for the current action to finish." : undefined,
  );
  const [health, setHealth] = useState(initialHealth);
  const [menu, setMenu] = useState(false);
  const wide = useMedia(MD);
  // The open section's panel: ⌘B and the section's icon open and close it.
  const [collapsed, setCollapsed] = useState(false);
  const toggle = useCallback(() => {
    setCollapsed((was) => !was);
    return true;
  }, []);
  const navigate = useNavigate();
  const here = useHere();
  // The window's tabs and the list its first column holds.
  const tabs = useBrowse(here?.workspace.id ?? "");
  const openBeside = useCallback(
    (path: string) => tabs.go((b) => beside(b, path)),
    [tabs.go],
  );
  const column = useColumn("list", 292, 240, 420);
  // A page the desktop sends this window to: another workspace's, or the list, are the root's.
  useDesktopEvent("zerolux-open", (path) => {
    if (!path.startsWith("/w/") && !path.startsWith(WORKSPACES_PAGE))
      return void navigate(path);
    const base = here && pageOf(here.workspace);
    if (base && path.startsWith(`${base}/`))
      void navigate(path.slice(base.length));
  });
  const [shortcuts, setShortcuts] = useState(false);
  // The box where work begins, over whatever page is shown.
  const [composing, setComposing] = useState(false);
  const begin = () => {
    if (!wide) return setComposing(true);
    // The page where a session begins: the one open already, with what was written in it.
    tabs.go((b) =>
      b.groups.flat().some((tab) => pathOf(tab) === "/new")
        ? visit(b, "/new")
        : add(b, "/new"),
    );
    setTimeout(
      () =>
        document
          .querySelector<HTMLElement>(
            "[role=tabpanel]:not([inert]) textarea[aria-label='What to do']",
          )
          ?.focus(),
      60,
    );
  };
  // One more of what the list holds.
  const listing = listColumn.use();
  // Where the voice line goes: a line of its own, over the window's foot or, narrow, its list.
  const [voiceSlot, setVoiceSlot] = useState<HTMLDivElement | null>(null);
  const { pathname } = useLocation();
  // The settings take the window: its pages stay as they are under them, none in view.
  const settings = settingsAt(pathname);
  // A page of theirs, at the address it had before, leads to where it is.
  const moved = settings !== undefined && settings !== pathname;
  useEffect(() => {
    if (settings && moved) void navigate(settings, { replace: true });
    // navigate changes with the address it leaves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, moved]);
  // People and agents were in two places, and the extensions being made on a page of their
  // own: an older address leads to where that is now, whatever the window shows meanwhile.
  const elsewhere = movedAt(pathname);
  useEffect(() => {
    if (elsewhere) void navigate(elsewhere, { replace: true });
    // navigate changes with the address it leaves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elsewhere]);
  // The pages in front: each group's on a wide window, the address itself on a narrow one.
  const fronts = wide
    ? tabs.browse.groups.map((_, i) => pathOf(frontOf(tabs.browse, i)!))
    : [pathname];
  const front = wide ? addressOf(tabs.browse) : pathname;
  const idAt = (pattern: string, path?: string) =>
    path ? matchPath(pattern, tabPage(path))?.params.id : undefined;
  // One chat is open at a time: the focused group's, else the one beside it.
  const chatId = [front, ...fronts]
    .map((path) => idAt("/chats/:id", path))
    .find(Boolean);
  // The session in view: a session's own page, or the chapter an agent's page shows.
  const threadAt = idAt("/agents/:id", front);
  const { thread: threadInView } = useAgentThread(threadAt);
  const consoleId =
    idAt("/console/:id", front) ??
    (threadAt &&
      chapterShown(
        threadInView,
        new URLSearchParams(front?.split("?")[1]).get("session") ?? undefined,
      ));
  // The session in front: its panel's keys, and what ⌘K offers first.
  useSessionKeys(consoleId);
  const inFront = useSessionControls(consoleId);
  const requestId = useRef(0);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const id = ++requestId.current;
    let data: Workspace;
    try {
      data = await api<Workspace>("/workspace", undefined, signal);
    } catch (error) {
      if (signal?.aborted || id !== requestId.current) return;
      const status = await reachabilityAfter(error, kernelUrl(), signal);
      if (!signal?.aborted && id === requestId.current) {
        setReach(status);
        setConnectionError(errorMessage(error));
      }
      return;
    }
    if (!signal?.aborted && id === requestId.current) {
      // Polled every two seconds: the page redraws only when something changed.
      setWorkspace((shown) =>
        shown && JSON.stringify(shown) === JSON.stringify(data) ? shown : data,
      );
      setReach("reachable");
      setConnectionError("");
    }
  }, []);

  useEffect(() => {
    // The kernel says what it can do and which version it is; the UI follows.
    api<Health>("/health").then(setHealth, () => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      await refresh(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh]);

  // The same list until the workspace's changes: what is made from it is not made again.
  const actors = useMemo(
    () => activeActors(workspace?.actors ?? []),
    [workspace?.actors],
  );
  const needsOnboarding = workspace?.onboarding_required === true;
  // The person signed in, and whether they own the workspace: invitations and this
  // computer's sessions and agents are the owner's.
  const { me, owner: owns } = useMe(actors);
  // Sessions start on this computer for its person, or for anyone once it is open to them; a
  // kernel without hosts has only its owner. One's own joined computer is a place to start
  // on too; a new agent is made on the kernel's.
  const computers = useHosts();
  const { hosts } = computers;
  const hires = startsHere(hosts, me?.id, owns);
  const starts = startsAnywhere(hosts, me?.id, owns);
  const beginning =
    listing === "chats"
      ? {
          label: "New chat",
          icon: MessageSquarePlusIcon,
          keys: keyLabel(appKeys("Shift+N")),
          run: () => void navigate("/chats/new"),
        }
      : listing === "meetings"
        ? {
            label: "New meeting",
            icon: PhoneIcon,
            run: () => void navigate("/meetings"),
          }
        : starts
          ? {
              label: "New session",
              icon: SquarePenIcon,
              keys: keyLabel(appKeys("I")),
              run: begin,
            }
          : undefined;
  // The kernel's own computer, and whether other devices reach it: in the status bar.
  const own = hosts?.find((host) => host.here);
  const { network } = useHostNetwork(own?.id);
  // Hide chat only when the kernel answers without it (an older kernel).
  const chatReady = health?.capabilities.includes("chat-v1") ?? true;
  const capabilities = health?.capabilities ?? [];
  const reads = !!workspace && !needsOnboarding && chatReady;
  useLayoutEffect(() => read(reads), [read, reads]);
  const { chat, index } = useContext(WindowChat)!;
  const output = useContext(SessionOutput);
  const waits = useMemo(
    () => (me ? waitingFor(index, me.id) : []),
    [index, me],
  );
  // Before the first work there is no line to draw: the box stands in the middle.
  const blank =
    chat.known &&
    !chat.sessions.length &&
    !chat.conversations.some((c) => c.last_message);
  const authentication = useAuthentication();
  useEffect(
    () => authentication?.guard(() => navigationBlock() ?? chat.leaveReason()),
    [authentication?.guard, chat.leaveReason],
  );
  useEffect(
    () => workspaceNavigationGuard(chat.canLeave, chat.leaveReason),
    [chat.canLeave, chat.leaveReason],
  );
  // Files shared in chats are kept by the Storage extension, where it is enabled.
  const storage = useStorage();
  const conversation = chat.conversations.find((c) => c.id === chatId);
  useEffect(() => {
    // The open chat follows the address, also once the chat list has loaded.
    if (conversation?.id !== chat.openId) chat.select(conversation);
    // chat.select only uses refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation, chat.openId]);
  useSessionNotices(index, actors, consoleId, (id) =>
    navigate(`/console/${id}`),
  );
  useProposalNotices(owns, actors, index.sessions, () =>
    navigate("/extensions"),
  );
  const hire = () => navigate("/org/hire");
  const showChat = (c: Conversation) => navigate(`/chats/${c.id}`);
  const kernel: Kernel = {
    ...connectionStatus(
      reach,
      chatReady && workspace && !needsOnboarding
        ? chat.realtime === "live"
        : undefined,
    ),
    host: globalThis.location?.host ?? "",
    version: health?.version,
  };

  const perform = useCallback(
    async (operation: () => Promise<void>): Promise<boolean> => {
      operations.current++;
      setBusy(true);
      setError("");
      try {
        await operation();
        // Done is done: a refresh that fails (kernel restarting) is not a failed action.
        await refresh().catch(() => {});
        return true;
      } catch (error) {
        setError(errorMessage(error));
        return false;
      } finally {
        operations.current--;
        setBusy(operations.current > 0);
      }
    },
    [refresh],
  );

  const nothingWaits = (
    <p className="pt-[24vh] text-center text-[15px] text-muted-foreground">
      Nothing waits for you.
    </p>
  );
  // The harnesses' own sessions in the project's folders, read again when the workspace gains
  // or loses a session (one taken in leaves them), not as each one works.
  const natives = useNativeSessions(
    !!workspace && !needsOnboarding && chatReady,
    useMemo(
      () =>
        index.sessions
          .map((s) => s.id)
          .sort()
          .join(" "),
      [index.sessions],
    ),
  );
  const ready = !!workspace && !!me && !needsOnboarding && chatReady;
  const discovered = natives.loading ? undefined : natives.sessions;
  const meetings = capabilities.includes("meetings-v1");
  const list = useMemo(
    () =>
      workspace && (
        <List
          chat={chat}
          actors={actors}
          natives={discovered}
          hosts={hosts}
          perform={perform}
          beside={openBeside}
          rooms={tabs.browse.groups
            .flat()
            .flatMap((tab) => keyOf(pathOf(tab)).split("#")[1] ?? [])}
        />
      ),
    [
      index,
      actors,
      discovered,
      hosts,
      perform,
      openBeside,
      tabs.browse,
      workspace,
    ],
  );
  const places = usePlaces(ready);
  const live = useMeetings(ready && meetings).meetings;
  const talking = useTalk()?.session;
  const label = useMemo(
    () =>
      tabLabels({
        chat: index,
        actors,
        me: me?.id,
        natives: natives.sessions,
        places,
        meetings: live,
        talking,
        perform,
      }),
    [index, actors, me, natives.sessions, places, live, talking, perform],
  );
  useEffect(() => {
    reportSections(places.map(({ to, label }) => ({ path: to, label })));
  }, [places]);
  // The menu's commands that are this window's own.
  const runCommand = (id: string) => {
    if (id.startsWith("go:")) return void navigate(id.slice(3));
    const change = ready && wide && tabCommand(id);
    if (change) return tabs.go(change);
    const run: Record<string, () => unknown> = {
      "new-chat": () => navigate("/chats/new"),
      "new-session": begin,
      settings: () => navigate(SETTINGS),
      sidebar: toggle,
      "command-menu": () => setMenu((open) => !open),
      back: () => navigate(-1),
      forward: () => navigate(1),
      shortcuts: () => setShortcuts(true),
      panel: () => togglePanelOf(consoleId),
    };
    run[id]?.();
  };
  const commands = useAppMenu(runCommand, ready && wide);
  const ran = useRef(runCommand);
  ran.current = runCommand;
  const [run] = useState(() => (id: string) => ran.current(id));
  const inTabs = useLinksInTabs(tabs, useHref("/").replace(/\/$/, ""));
  const [headHeight, setHeadHeight] = useState(92);
  const measureHead = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const seen = new ResizeObserver(() => setHeadHeight(el.offsetHeight));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  /** What one already has by a name written in the box. */
  const find = (words: string) => {
    const typed = words.trim().toLowerCase();
    if (typed.length < 2) return [];
    const has = (title: string) =>
      title
        .toLowerCase()
        .split(/\s+/)
        .some((_, i, all) => all.slice(i).join(" ").startsWith(typed));
    return [
      ...chat.sessions
        .filter((s) => !s.archived_at && has(s.title))
        .map((s) => ({
          path: `/console/${s.id}`,
          about: folderName(s.workspace),
          at: output?.read(s.id)?.output_at ?? s.output_at ?? 0,
        })),
      ...chat.conversations
        .filter((c) => c.kind !== "thread" && has(c.title))
        .map((c) => ({
          path: `/chats/${c.id}`,
          about: c.kind === "meeting" ? "Meeting" : "Chat",
          at: c.last_message?.created_at ?? 0,
        })),
      ...places
        .filter(({ to, label }) => to !== "/" && has(label))
        .map(({ to }) => ({ path: to, about: "", at: 0 })),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, 5)
      .map(({ path, about }) => {
        const { title, mark } = label(path);
        return { key: path, to: path, mark, title, about };
      });
  };
  const box = workspace && me && (
    <div className="mx-auto w-full max-w-3xl">
      <NewWork
        chat={chat}
        actors={actors}
        hosts={hosts}
        owner={me}
        owns={owns}
        busy={busy}
        perform={perform}
        find={find}
        up={!blank}
        autoFocus
      />
    </div>
  );
  const homeBoard = useMemo(
    () =>
      me && (
        <HomeBoard
          home={{
            chat: index,
            actors,
            me,
            busy,
            perform,
            say: (words) => {
              saveDraft("new-work", words);
              setTimeout(
                () =>
                  document
                    .querySelector<HTMLElement>(
                      "[role=tabpanel]:not([inert]) textarea[aria-label='What to do']",
                    )
                    ?.focus(),
                40,
              );
            },
            write: writeOnHome,
          }}
          box={starts && box}
        />
      ),
    [
      index,
      actors,
      me,
      busy,
      perform,
      starts,
      hosts,
      owns,
      blank,
      label,
      places,
    ],
  );
  const pieces = useUiPieces("page", undefined, ready);
  const reading = <Coming rows={4} className="mx-auto w-full max-w-3xl p-6" />;
  const noSession = !chat.known ? (
    reading
  ) : (
    <Page>
      <NoSession />
    </Page>
  );
  const chatHome = !chat.known ? (
    reading
  ) : (
    <Page>
      <ChatHome
        chat={chat}
        hire={hire}
        newChat={() => navigate("/chats/new")}
      />
    </Page>
  );
  /**
   * The pages, each at its address: the window's own on a phone, a tab's on a wide window,
   * where each group draws its tab in front.
   */
  const pages = (location?: string) =>
    workspace &&
    me && (
      <Routes location={location}>
        <Route
          path="/"
          element={
            !wide ? null : blank ? (
              <div className="relative flex min-h-0 flex-1 flex-col px-6 pt-[17vh]">
                <div className="absolute inset-x-0 bottom-0 h-[48%]">
                  <Flow />
                </div>
                <h1 className="relative mb-5 text-center text-[26px] font-medium tracking-[-0.01em]">
                  Start with one thing
                </h1>
                <div className="relative">{starts && box}</div>
                <p className="relative mt-4 flex justify-center gap-1">
                  <Button variant="ghost" onClick={() => navigate("/org/hire")}>
                    <BotIcon />
                    New agent
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => navigate("/org?invite")}
                  >
                    <UsersIcon />
                    Invite someone
                  </Button>
                </p>
              </div>
            ) : (
              homeBoard
            )
          }
        />
        <Route
          path="/new"
          element={
            starts ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-[11vh] pb-10">
                <div className="mx-auto w-full max-w-170">
                  <h1 className="mb-4 text-[22px] font-medium tracking-[-0.01em]">
                    New session
                  </h1>
                  <NewWork
                    page
                    chat={chat}
                    actors={actors}
                    hosts={hosts}
                    owner={me}
                    owns={owns}
                    busy={busy}
                    perform={perform}
                    autoFocus
                  />
                </div>
              </div>
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/chats"
          element={wide ? <Navigate to="/" replace /> : list}
        />
        <Route
          path="/chats/new"
          element={
            !chat.known ? (
              reading
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                {!wide && <PageHead title="New chat" />}
                <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-[11vh] pb-10 max-md:pt-4">
                  {wide && (
                    <h1 className="mx-auto mb-7 w-full max-w-170 text-[22px] font-medium tracking-[-0.01em]">
                      New chat
                    </h1>
                  )}
                  <NewConversation
                    chat={chat}
                    actors={actors}
                    ownerId={me.id}
                    busy={busy}
                    perform={perform}
                    open={showChat}
                    hire={hire}
                  />
                </div>
              </div>
            )
          }
        />
        <Route
          path="/chats/:id"
          element={
            <At>
              {(id) => {
                const one = chat.conversations.find((c) => c.id === id);
                if (!one) return chatHome;
                return (
                  <ChatView
                    key={one.id}
                    chat={chat}
                    conversation={one}
                    actors={workspace.actors}
                    ownerId={me.id}
                    busy={busy}
                    perform={perform}
                    hire={hire}
                    storage={storage}
                  />
                );
              }}
            </At>
          }
        />
        <Route
          path="/x/:extension/:name"
          element={wide ? <ExtensionPlace /> : <ExtensionPage />}
        />
        <Route
          path="/extensions/*"
          element={
            <div className="flex min-h-0 flex-1 flex-col">
              <PageHead title="Extensions" />
              <ExtensionsPage
                chat={chat}
                sessions={chat.sessions}
                owns={owns}
                busy={busy}
                perform={perform}
              />
            </div>
          }
        />
        <Route
          path="/org"
          element={
            <People
              workspace={workspace}
              chat={chat}
              busy={busy}
              perform={perform}
            />
          }
        />
        <Route
          path="/meetings"
          element={
            <div className="flex min-h-0 flex-1 flex-col">
              <Meetings
                workspace={workspace}
                chat={chat}
                owner={me}
                owns={owns}
                capabilities={capabilities}
                busy={busy}
                perform={perform}
                hire={hire}
                storage={storage}
                hosts={hosts}
              />
            </div>
          }
        />
        <Route
          path="/approvals"
          element={
            <div className="flex min-h-0 flex-1 flex-col">
              <PageHead title="Waiting for you" />
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto max-w-3xl px-4 pt-3 pb-12">
                  <Deck
                    chat={chat}
                    actors={workspace.actors}
                    me={me.id}
                    busy={busy}
                    perform={perform}
                  />
                  {!chat.known ? reading : !waits.length && nothingWaits}
                </div>
              </div>
            </div>
          }
        />
        <Route
          path="/agents"
          element={wide ? <Navigate to="/" replace /> : list}
        />
        <Route
          path="/agents/:id"
          element={
            <At>
              {(id) => {
                // An agent that is not (or no longer) on the team shows the console;
                // another person's, its own page: its thread is its person's.
                const agent = actors.find(
                  (a) => a.id === id && a.kind === "agent",
                );
                if (agent && agent.owner_id !== me.id)
                  return <Navigate to={`/org?actor=${agent.id}`} replace />;
                return agent ? (
                  <AgentThread
                    key={agent.id}
                    agent={agent}
                    chat={chat}
                    actors={workspace.actors}
                    hosts={hosts}
                    busy={busy}
                    perform={perform}
                  />
                ) : (
                  noSession
                );
              }}
            </At>
          }
        />
        <Route
          path="/org/hire"
          element={
            <div className="flex min-h-0 flex-1 flex-col">
              <PageHead title="New agent" />
              <Page>
                {hires ? (
                  <Hire
                    chat={chat}
                    actors={workspace.actors}
                    busy={busy}
                    perform={perform}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    This computer is not open to you.
                  </p>
                )}
              </Page>
            </div>
          }
        />
        <Route
          path="/console"
          element={wide ? <Navigate to="/" replace /> : list}
        />
        <Route
          path="/console/native/:id"
          element={
            <At>
              {(id) => {
                if (!discovered) return reading;
                const native = discovered.find((s) => s.id === id);
                return native ? (
                  <NativeSessionView
                    key={native.id}
                    native={native}
                    chat={chat}
                    busy={busy}
                    perform={perform}
                  />
                ) : (
                  noSession
                );
              }}
            </At>
          }
        />
        <Route
          path="/console/:id"
          element={
            <At>
              {(id) => {
                // A session that is not (or no longer) listed shows the whole console.
                const session = chat.sessions.find((s) => s.id === id);
                if (!session) return noSession;
                // One's own agent's session is a chapter of its thread.
                const agent = actors.find(
                  (a) =>
                    a.id === session.actor_id &&
                    a.kind === "agent" &&
                    a.owner_id === me.id,
                );
                return agent ? (
                  <AgentThread
                    key={agent.id}
                    agent={agent}
                    session={session.id}
                    chat={chat}
                    actors={workspace.actors}
                    hosts={hosts}
                    busy={busy}
                    perform={perform}
                  />
                ) : (
                  <SessionView
                    key={session.id}
                    session={session}
                    chat={chat}
                    actors={workspace.actors}
                    hosts={hosts}
                    busy={busy}
                    perform={perform}
                  />
                );
              }}
            </At>
          }
        />
        <Route
          path={`${SETTINGS}/*`}
          element={
            <SettingsView
              workspace={workspace}
              me={me}
              owns={owns}
              actors={workspace.actors}
              computers={computers}
              back="/"
              wide={wide}
              busy={busy}
              perform={perform}
            />
          }
        />
        <Route path="/usage" element={<Usage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  const titleBar = useTrafficLightsInset();
  const hosted = pieces.flatMap((piece) => {
    const section = pageSection(piece.extension, piece.name);
    const at = fronts.find(
      (path) => pageSectionAt(tabPage(path ?? "")) === section,
    );
    return wide && at
      ? [
          {
            section,
            title: piece.title,
            view: <PageBody piece={piece} search={at.match(/\?[^#]*/)?.[0]} />,
          },
        ]
      : [];
  });
  const foot = ready && (
    <Foot
      rail={wide}
      me={me}
      owns={owns}
      computer={
        own && network
          ? { id: own.id, name: own.name, access: network.access }
          : undefined
      }
      shortcuts={() => setShortcuts(true)}
      voice={
        <VoiceControls
          chat={chat}
          actors={workspace.actors}
          busy={busy}
          perform={perform}
          slot={voiceSlot}
        />
      }
    />
  );
  const side = ready && (
    <Side
      workspace={workspace}
      places={places}
      waiting={waits.length}
      inset={false}
      search={() => setMenu(true)}
      make={<MakeMenu starts={starts} hires={hires} begin={begin} />}
      dock={
        wide || !starts ? undefined : (
          <NewWork
            chat={chat}
            actors={actors}
            hosts={hosts}
            owner={me}
            owns={owns}
            busy={busy}
            perform={perform}
          />
        )
      }
      footer={foot}
    >
      <div
        ref={setVoiceSlot}
        data-voice-slot
        className="shrink-0 has-[[data-voice-strip]]:border-b"
      />
      <Guard of={pathname}>{list}</Guard>
    </Side>
  );
  // Out of reach is said once, for the whole window: what is written meanwhile is kept.
  const lost = kernel.tone === "attention";
  // What waits besides the page in front: the next one is a click away from anywhere.
  const { extensions: installed } = useExtensions(undefined, ready);
  const proposals = (installed ?? []).filter((one) => one.proposed_by).length;
  const failed = lost
    ? `${own?.name ?? "The computer"} does not answer. Trying again; what you write is kept.`
    : error || connectionError || chat.error;
  const view = (
    <div
      data-frame
      style={
        { "--tone": workspaceTone(workspace?.workspace.name) } as CSSProperties
      }
      className="flex h-dvh flex-col"
    >
      {desktopConnection() && (!ready || !wide) && (
        <div
          {...windowDragProps()}
          className="flex h-11 shrink-0 items-center justify-between px-2"
        >
          <MenuButton />
          <WindowControls />
        </div>
      )}
      <FailedLine said={failed} lasting={lost} />
      <main className="relative flex min-h-0 flex-1 flex-col">
        {!workspace ? (
          <Page>
            <h1 className="text-[26px] font-medium tracking-[-0.01em]">
              Connecting to your kernel
            </h1>
          </Page>
        ) : needsOnboarding ? (
          <Page>
            <OwnerOnboarding
              busy={busy}
              save={(name) =>
                perform(async () => {
                  await api<Actor>("/onboarding/owner", { name });
                })
              }
            />
          </Page>
        ) : !me ? null : !chatReady ? (
          <Page>Update the kernel to use chats.</Page>
        ) : (
          <UiActors.Provider value={actors}>
            <UiChats.Provider value={chat.conversations}>
              <PageGo.Provider value={navigate}>
                <RunCommand.Provider value={run}>
                  <PageHost pages={hosted} columned={() => false}>
                    {moved ? null : !wide ? (
                      ["/", "/console", "/chats", "/agents"].includes(
                        pathname,
                      ) ? (
                        side
                      ) : (
                        <NarrowPage
                          own={/^\/(console|chats|agents)\/./.test(pathname)}
                        >
                          <Guard of={pathname}>{pages()}</Guard>
                        </NarrowPage>
                      )
                    ) : (
                      <div className="flex min-h-0 flex-1 flex-col">
                        <div
                          onClickCapture={inTabs}
                          onAuxClickCapture={inTabs}
                          style={{ "--rail": "64px" } as CSSProperties}
                          className="flex min-h-0 flex-1"
                        >
                          <Rail
                            places={places}
                            waiting={waits.length}
                            unread={
                              index.conversations.filter(
                                (c) =>
                                  c.kind !== "thread" &&
                                  c.kind !== "meeting" &&
                                  unreadIn(c) > 0,
                              ).length
                            }
                            live={live.length}
                            open={!collapsed}
                            showList={(shown) =>
                              shown === collapsed && toggle()
                            }
                            proposals={proposals}
                            inset={titleBar}
                            foot={foot}
                          />
                          <div
                            style={
                              {
                                "--list": `${column.drawn}px`,
                              } as CSSProperties
                            }
                            className="relative min-h-0 flex-1 overflow-hidden"
                          >
                            {/* The side: who one is, where one can go, and all one has. */}
                            <aside
                              inert={collapsed}
                              className={cn(
                                "absolute inset-y-0 left-0 w-(--list) bg-sidebar",
                                collapsed && "hidden",
                              )}
                            >
                              <BarHead
                                ref={measureHead}
                                workspace={workspace}
                                inset={titleBar}
                                close={toggle}
                                begin={beginning}
                                search={() => setMenu(true)}
                              />
                            </aside>
                            {!collapsed && (
                              <div
                                style={{ top: headHeight }}
                                className="absolute bottom-0 left-0 w-(--list) overflow-hidden"
                              >
                                {list}
                              </div>
                            )}
                            {/* The pages, in their tabs. */}
                            <div
                              style={{ left: collapsed ? 0 : "var(--list)" }}
                              className={cn(
                                "absolute inset-y-0 right-0 flex bg-background",
                                !collapsed && "border-l",
                              )}
                            >
                              <TabPanes
                                tabs={tabs}
                                label={label}
                                page={(path) => (
                                  <Guard of={path}>{pages(path)}</Guard>
                                )}
                                lead={
                                  collapsed && (
                                    <span
                                      className={cn(
                                        "flex shrink-0 items-center pl-1.5",
                                        titleBar &&
                                          "pl-[calc(92px-var(--rail))]",
                                      )}
                                    >
                                      <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label="Show the sidebar"
                                        title="Show the sidebar"
                                        onClick={toggle}
                                      >
                                        <PanelLeftIcon />
                                      </Button>
                                      {starts && (
                                        <Button
                                          variant="ghost"
                                          size="icon-sm"
                                          aria-label="New session"
                                          title={`New session  ${keyLabel(appKeys("I"))}`}
                                          onClick={begin}
                                        >
                                          <SquarePenIcon />
                                        </Button>
                                      )}
                                    </span>
                                  )
                                }
                              />
                            </div>
                            {!collapsed && (
                              <>
                                <div
                                  {...column.handle}
                                  aria-label="Sidebar width"
                                  style={{ left: "calc(var(--list) - 4px)" }}
                                  className="absolute inset-y-0 z-20 w-2 cursor-col-resize touch-none focus-visible:bg-ring/60"
                                />
                              </>
                            )}
                          </div>
                        </div>
                        <div
                          ref={setVoiceSlot}
                          data-voice-slot
                          className="shrink-0 bg-sidebar has-[[data-voice-strip]]:border-t"
                        />
                        <TalkOver
                          chat={chat}
                          actors={actors}
                          shown={[
                            consoleId,
                            ...fronts.map((path) => idAt("/console/:id", path)),
                          ]}
                        />
                        <TalkAway
                          chat={chat}
                          actors={actors}
                          shown={[
                            consoleId,
                            ...fronts.map((path) => idAt("/console/:id", path)),
                          ]}
                          slot={voiceSlot}
                        />
                        <BottomBar kernel={kernel} />
                      </div>
                    )}
                  </PageHost>
                </RunCommand.Provider>
              </PageGo.Provider>
            </UiChats.Provider>
          </UiActors.Provider>
        )}
      </main>
      {ready && (
        <Search
          open={menu}
          setOpen={setMenu}
          chat={chat}
          actors={actors}
          natives={discovered}
          places={places}
          session={inFront}
        />
      )}
      {ready && (
        <Dialog open={composing} onOpenChange={setComposing}>
          <DialogContent
            showCloseButton={false}
            initialFocus={false}
            className="top-[18vh] translate-y-0 gap-0 border-0 bg-transparent p-0 shadow-none ring-0 sm:max-w-170"
          >
            <DialogTitle className="sr-only">New work</DialogTitle>
            <NewWork
              chat={chat}
              actors={actors}
              hosts={hosts}
              owner={me}
              owns={owns}
              busy={busy}
              perform={perform}
              autoFocus
              sent={() => setComposing(false)}
            />
          </DialogContent>
        </Dialog>
      )}
      <KeyboardShortcuts
        commands={commands}
        open={shortcuts}
        onOpenChange={setShortcuts}
      />
      {/* What extensions' views say just happened. */}
      <Toaster />
    </div>
  );
  // One voice line for every view of the workspace, for the person signed in; the session in
  // front is the one it speaks to.
  const nativeAt = idAt("/console/native/:id", front);
  const screen = consoleId
    ? {
        sessionId: consoleId,
        // An agent's page writes in the agent's box; a session's own, in the session's.
        box: threadAt ? agentBox(threadAt) : undefined,
      }
    : nativeAt
      ? { sessionId: nativeAt, native: true }
      : undefined;
  return (
    <VoiceLineProvider
      chat={chat}
      workspace={ready ? workspace.workspace.id : undefined}
      person={ready ? me.id : undefined}
      actors={actors}
      natives={natives.sessions}
      screen={screen}
    >
      {view}
    </VoiceLineProvider>
  );
}
