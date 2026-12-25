import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Link,
  Navigate,
  Route,
  Routes,
  matchPath,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import {
  BellIcon,
  BlocksIcon,
  BotIcon,
  LayoutDashboardIcon,
  MenuIcon,
  MessagesSquareIcon,
  NetworkIcon,
  PhoneIcon,
  SearchIcon,
  SquareTerminalIcon,
  StampIcon,
  UsersIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { usePanelRef } from "react-resizable-panels";
import {
  agentBox,
  agentRows,
  consoleRows,
  homeLabel,
  requestsFor,
  kernelUrl,
  sessionName,
  startsHere,
  useAgentThread,
  useChat,
  useHostNetwork,
  useHosts,
  useNativeSessions,
  useStorage,
  useUiPieces,
} from "@zerolux/chat";
import type { Conversation } from "@zerolux/chat";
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
import { KeyboardShortcuts, MenuButton, useAppMenu } from "./app-menu";
import { pageOf, useHere, WORKSPACES_PAGE } from "./instance";
import { ExtensionsPage } from "./Extensions";
import { AgentThread, chapterShown } from "./AgentThread";
import { Approvals, openApprovals } from "./Approvals";
import { useAuthentication, useMe } from "./AuthGate";
import { ChatHome, ChatList, ChatView, NewConversation } from "./ChatView";
import { CommandMenu } from "./CommandMenu";
import {
  togglePanelOf,
  useSessionControls,
  useSessionKeys,
} from "./session-panel";
import { Toaster } from "./native-toast";
import {
  ConsoleHome,
  ConsoleList,
  NativeSessionView,
  RowMark,
  SessionView,
} from "./Console";
import { MD, useMedia } from "./media";
import {
  connectionStatus,
  reachabilityAfter,
  type Reachability,
} from "./connection-status";
import { Meetings } from "./Meetings";
import { UpdateButton } from "./Updates";
import { VoiceLineProvider } from "./voice-line";
import { VoiceControls } from "./voice-pill";
import { navigationBlock, useNavigationGuard } from "./navigation-guard";
import { useProposalNotices, useSessionNotices } from "./notices";
import { keepUnsent } from "./unsent-store";
import { OwnerOnboarding } from "./OwnerOnboarding";
import { Organization } from "./Org";
import {
  Sidebar,
  StatusBar,
  UserMenu,
  WorkspaceMenu,
  useSections,
} from "./Sidebar";
import type { Kernel } from "./Sidebar";
import { AgentsList, MeetingsList, OrgList, TonightList } from "./SectionLists";
import { SettingsView } from "./Settings";
import {
  LISTS,
  SETTINGS,
  TabGroups,
  isPageSection,
  pagePath,
  pageSection,
  pageSectionAt,
  settingsAt,
  teamAt,
  useShell,
} from "./shell";
import type { TabLabel } from "./shell";
import { address, pageOf as tabPage, shown } from "./tabs";
import type { Tab } from "./tabs";
import { Hire } from "./Team";
import { Tonight } from "./Tonight";
import { ExtensionPage, PageBody, PageGo, pieceIcon } from "./extension-view";
import { ExtensionPlace, PageColumn, PageHost } from "./page-host";
import { UiActors } from "./native-ui";
import { UiChats } from "./chat-chooser";
import { Page } from "@/components/page";
import { FacesProvider } from "@/components/character";
import { SidePanel } from "@/components/side-panel";
import { Button } from "@/components/ui/button";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

// What a kernel did not take before this page last closed shows again where it was.
void keepUnsent();

type Health = { version: string; capabilities: string[] };

/** The pages whose tab is named by what they are, each with its icon. */
const PAGES: [pattern: string, title: () => string, icon: LucideIcon][] = [
  ["/", homeLabel, LayoutDashboardIcon],
  ["/console", () => "Console", SquareTerminalIcon],
  ["/agents", () => "Agents", BotIcon],
  ["/chats", () => "Chat", MessagesSquareIcon],
  ["/chats/new", () => "New chat", MessagesSquareIcon],
  ["/meetings", () => "Meetings", PhoneIcon],
  ["/org", () => "Org", NetworkIcon],
  ["/org/hire", () => "Hire an agent", UsersIcon],
  ["/approvals", () => "Approvals", StampIcon],
  ["/extensions/*", () => "Extensions", BlocksIcon],
];

/** A page for what its address names. */
function At({ children }: { children: (id: string) => ReactNode }) {
  return children(useParams().id!);
}

export function App({
  initialWorkspace = null,
  initialHealth,
}: {
  initialWorkspace?: Workspace | null;
  initialHealth?: Health;
} = {}) {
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
  const [rail, setRail] = useState(false);
  const wide = useMedia(MD);
  // The open section's panel: ⌘B and the section's icon open and close it.
  const side = usePanelRef();
  const toggle = useCallback(() => {
    const panel = side.current;
    if (!panel) return false;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
    return true;
  }, [side]);
  const navigate = useNavigate();
  const here = useHere();
  // The window's tabs and the list its first column holds.
  const shell = useShell(here?.workspace.id ?? "", wide);
  const [collapsed, setCollapsed] = useState(false);
  // A page the desktop sends this window to: another workspace's, or the list, are the root's.
  useDesktopEvent("zerolux-open", (path) => {
    if (!path.startsWith("/w/") && !path.startsWith(WORKSPACES_PAGE))
      return void navigate(path);
    const base = here && pageOf(here.workspace);
    if (base && path.startsWith(`${base}/`))
      void navigate(path.slice(base.length));
  });
  const [shortcuts, setShortcuts] = useState(false);
  // Where the voice line goes in a narrow window: a line of its own under the bar.
  const [voiceSlot, setVoiceSlot] = useState<HTMLDivElement | null>(null);
  // The menu's commands that are this window's own.
  const commands = useAppMenu((id) => {
    if (id.startsWith("go:")) return goTo(id.slice(3));
    const run: Record<string, () => unknown> = {
      "new-chat": () => navigate("/chats/new"),
      "new-session": () => navigate("/console?start"),
      settings: () => navigate(SETTINGS),
      sidebar: toggle,
      "command-menu": () => setMenu((open) => !open),
      back: () => navigate(-1),
      forward: () => navigate(1),
      shortcuts: () => setShortcuts(true),
      panel: () => togglePanelOf(frontSession.current),
    };
    run[id]?.();
  });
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
  // People and agents were in two places: an address of the team's leads to the
  // organization, whatever the window shows meanwhile.
  const team = teamAt(pathname);
  useEffect(() => {
    if (team) void navigate(team, { replace: true });
    // navigate changes with the address it leaves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team]);
  // The pages in front: each group's on a wide window, the address itself on a narrow one.
  const fronts = settings
    ? []
    : wide && shell.tabs
      ? shown(shell.tabs).map((tab) => tab?.path)
      : [pathname];
  const front =
    wide && shell.tabs && !settings ? fronts[shell.tabs.focus] : pathname;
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
  const frontSession = useRef(consoleId);
  frontSession.current = consoleId;
  useSessionKeys(consoleId, !!desktopConnection());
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

  useEffect(() => {
    // In the desktop app these keys are its menu's.
    if (desktopConnection()) return;
    const keys = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setMenu((open) => !open);
      } else if (key === ",") {
        e.preventDefault();
        void navigate(SETTINGS);
      } else if (key === "b" && toggle()) e.preventDefault();
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
    // navigate changes with the address it leaves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toggle]);
  // A page opened from the rail on a phone closes it.
  useEffect(() => setRail(false), [pathname]);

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
  // kernel without hosts has only its owner.
  const computers = useHosts();
  const { hosts } = computers;
  const starts = startsHere(hosts, me?.id, owns);
  // The kernel's own computer, and whether other devices reach it: in the status bar.
  const own = hosts?.find((host) => host.here);
  const { network } = useHostNetwork(own?.id);
  // A computer open to me that is someone else's: my sessions there need my own accounts.
  const guestOn = hosts?.find(
    (host) => host.here && host.open && host.person_id !== me?.id,
  )?.id;
  // Hide chat only when the kernel answers without it (an older kernel).
  const chatReady = health?.capabilities.includes("chat-v1") ?? true;
  const capabilities = health?.capabilities ?? [];
  const chat = useChat(!!workspace && !needsOnboarding && chatReady);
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
  useSessionNotices(chat, actors, consoleId, (id) =>
    navigate(`/console/${id}`),
  );
  useProposalNotices(owns, actors, chat.sessions, () =>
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

  async function perform(operation: () => Promise<void>): Promise<boolean> {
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
  }

  // The requests waiting for me: those of my sessions.
  const pending = requestsFor(chat, me?.id).length;
  const approvals = workspace && (
    <Approvals
      chat={chat}
      actors={workspace.actors}
      busy={busy}
      perform={perform}
      show={showChat}
    />
  );
  const nothingWaits = (
    <p className="text-sm text-muted-foreground">Nothing waits for you.</p>
  );
  const chatList = <ChatList chat={chat} actors={actors} perform={perform} />;
  // The harnesses' own sessions in the project's folders, read again when the workspace gains
  // or loses a session (one taken in leaves them), not as each one works.
  const natives = useNativeSessions(
    !!workspace && !needsOnboarding && chatReady,
    chat.sessions
      .map((s) => s.id)
      .sort()
      .join(" "),
  );
  const consoleList = (
    <ConsoleList
      chat={chat}
      actors={actors}
      natives={natives.sessions}
      starts={starts}
      guestOn={guestOn}
      hosts={hosts}
      busy={busy}
      perform={perform}
    />
  );
  const ready = !!workspace && !!me && !needsOnboarding && chatReady;
  const meetings = capabilities.includes("meetings-v1");
  // Each section's list, for the first column; on a phone, a section that is its list alone
  // shows it as its page.
  const lists: Record<string, ReactNode> =
    workspace && me
      ? {
          tonight: (
            <TonightList
              title={homeLabel()}
              chat={chat}
              actors={workspace.actors}
              meetings={meetings}
            />
          ),
          console: consoleList,
          agents: (
            <AgentsList
              chat={chat}
              actors={workspace.actors}
              me={me}
              busy={busy}
              perform={perform}
            />
          ),
          chat: chatList,
          meetings: <MeetingsList meetings={meetings} />,
          org: <OrgList workspace={workspace} chat={chat} />,
        }
      : {};
  const sections = useSections(chat, ready);
  /** A section gone to by its place, as the menu's ⌘1…9: its list held, its page opened. */
  const goTo = (path: string) => {
    const section = sections.find((one) => one.to === path);
    if (wide && section?.list) shell.pin(section.list);
    if (!wide || !LISTS[path]) void navigate(path);
  };
  const pieces = useUiPieces("page", undefined, ready);
  const icon = (Icon: LucideIcon) => (
    <Icon aria-hidden className="size-3.5 shrink-0 text-faint" />
  );
  // The agents as their list shows them: an agent's tab has its light.
  const rows = agentRows(chat, workspace?.actors ?? [], me?.id);
  const agents = [...rows.working, ...rows.idle];
  /** How a tab names its page. */
  const label = (path: string): TabLabel => {
    const page = tabPage(path);
    const at = (pattern: string) => matchPath(pattern, page)?.params;
    const native = natives.sessions.find(
      (one) => one.id === at("/console/native/:id")?.id,
    );
    if (native)
      return {
        title: native.title || "Untitled session",
        mark: icon(SquareTerminalIcon),
      };
    const session = chat.sessions.find(
      (one) => one.id === at("/console/:id")?.id,
    );
    if (session) {
      const [row] = consoleRows({
        sessions: [session],
        approvals: chat.approvals,
        chat,
        natives: [],
        live: session.status !== "stopped",
      });
      // An agent's session by whose it is and what it is about, as its row in the Console.
      const agent = actors.find((one) => one.id === session.actor_id)?.name;
      return {
        title:
          [agent, session.title !== agent && session.title]
            .filter(Boolean)
            .join(" · ") || sessionName(session, actors),
        mark: row && <RowMark state={row.state} />,
      };
    }
    const thread = agents.find((row) => row.actor.id === at("/agents/:id")?.id);
    if (thread)
      return {
        title: thread.actor.name,
        mark: (
          <RowMark
            state={
              thread.asks.length
                ? "asks"
                : thread.tone === "working"
                  ? "running"
                  : "idle"
            }
          />
        ),
      };
    const piece = pieces.find(
      (one) =>
        one.extension === at("/x/:extension/:name")?.extension &&
        one.name === at("/x/:extension/:name")?.name,
    );
    if (piece) return { title: piece.title, mark: icon(pieceIcon(piece)) };
    const named = PAGES.find(([pattern]) => matchPath(pattern, page));
    if (named) return { title: named[1](), mark: icon(named[2]) };
    const conversation = chat.conversations.find(
      (one) => one.id === at("/chats/:id")?.id,
    );
    if (conversation)
      return { title: conversation.title, mark: icon(MessagesSquareIcon) };
    return { title: page };
  };
  const consoleHome = (
    <Page>
      <ConsoleHome chat={chat} />
    </Page>
  );
  const chatHome = (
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
            <Tonight
              workspace={workspace}
              chat={chat}
              owner={me}
              capabilities={capabilities}
            />
          }
        />
        <Route path="/chats" element={wide ? chatHome : chatList} />
        <Route
          path="/chats/new"
          element={
            <Page>
              <NewConversation
                chat={chat}
                actors={actors}
                ownerId={me.id}
                busy={busy}
                perform={perform}
                open={showChat}
                hire={hire}
              />
            </Page>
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
            <Page>
              <ExtensionsPage
                sessions={chat.sessions}
                owns={owns}
                busy={busy}
                perform={perform}
              />
            </Page>
          }
        />
        <Route
          path="/org"
          element={
            <Organization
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
            />
          }
        />
        <Route
          path="/approvals"
          element={
            <Page>
              {openApprovals(chat.approvals).length ? approvals : nothingWaits}
            </Page>
          }
        />
        <Route path="/agents" element={wide ? consoleHome : lists.agents} />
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
                  consoleHome
                );
              }}
            </At>
          }
        />
        <Route
          path="/org/hire"
          element={
            <Page>
              {starts ? (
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
          }
        />
        <Route path="/console" element={wide ? consoleHome : consoleList} />
        <Route
          path="/console/native/:id"
          element={
            <At>
              {(id) => {
                const native = natives.sessions.find((s) => s.id === id);
                return native ? (
                  <NativeSessionView
                    key={native.id}
                    native={native}
                    chat={chat}
                    busy={busy}
                    perform={perform}
                  />
                ) : (
                  consoleHome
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
                if (!session) return consoleHome;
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
              back={(shell.tabs && address(shell.tabs)) ?? "/"}
              wide={wide}
              busy={busy}
              perform={perform}
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  // The list the first column shows: the one the pointer is on, else the one held.
  const listed = shell.peek ?? shell.pinned;
  // Extensions' pages drawn once each, for their tab and their list in the first column: those
  // a tab is open on, and the one the column shows or holds.
  const inUse = new Set(
    wide && shell.tabs
      ? [
          ...shell.tabs.groups
            .flat()
            .map((tab) => pageSectionAt(tabPage(tab.path))),
          shell.pinned,
          shell.peek,
        ].filter(isPageSection)
      : [],
  );
  // What each page's tab says besides the page: what the page was opened on.
  const tabs = shell.tabs?.groups.flat() ?? [];
  const searchOf = (section: string) =>
    tabs
      .find((tab) => pageSectionAt(tabPage(tab.path)) === section)
      ?.path.match(/\?[^#]*/)?.[0];
  const hosted = pieces.flatMap((piece) => {
    const section = pageSection(piece.extension, piece.name);
    return inUse.has(section)
      ? [
          {
            section,
            title: piece.title,
            view: <PageBody piece={piece} search={searchOf(section)} />,
          },
        ]
      : [];
  });
  /**
   * Whether a page's list is in the first column: the one it shows, or the one it holds while
   * the pointer shows another in passing. Any other page draws its list in itself.
   */
  const inColumn = (section: string) =>
    !collapsed &&
    (listed === section || (!!shell.peek && shell.pinned === section));
  /** A page's list touched in the column: held there, and its page in front. */
  const openPage = (section: string) => {
    shell.pin(section);
    if (pageSectionAt(tabPage(front ?? "")) !== section)
      void navigate(pagePath(section));
  };
  const column = (floating?: boolean) => (
    <div
      data-peek={(listed !== shell.pinned && !floating) || undefined}
      className={cn(
        "flex min-h-0 flex-1 flex-col bg-card data-peek:shadow-[inset_2px_0_0_var(--color-faint)]",
        floating &&
          "absolute inset-y-0 left-0 z-20 w-72 flex-none border-r shadow-xl",
      )}
      // A click in a list shown in passing holds it.
      onClickCapture={() => shell.peek && shell.pin(shell.peek)}
      // A row opened with a double click keeps its tab.
      onDoubleClick={(event) => {
        const href = (event.target as Element)
          .closest("a[href]")
          ?.getAttribute("href");
        if (href) shell.keepLink(href);
      }}
    >
      {isPageSection(listed) ? (
        <PageColumn section={listed} open={() => openPage(listed)} />
      ) : (
        lists[listed]
      )}
    </div>
  );
  const sidebar = (inWindow: boolean) =>
    ready && (
      <Sidebar
        sections={sections}
        lists={inWindow && wide ? shell : undefined}
        mark={!inWindow || !titleBar}
      />
    );
  // In the macOS desktop app the header is the window's title bar: it spans the window,
  // with the native traffic lights in its first 92px, and the rail starts below it.
  const titleBar = useTrafficLightsInset();
  // The pointer gone from the bar and its list, they show again the one held.
  const leave = () => shell.peek && shell.setPeek(undefined);
  useEffect(() => {
    const out = () => shell.setPeek(undefined);
    document.documentElement.addEventListener("mouseleave", out);
    return () =>
      document.documentElement.removeEventListener("mouseleave", out);
    // setPeek is a state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The bar of sections leaves the window to the settings.
  const railed = ready && settings === undefined;
  const view = (
    <div
      data-rail={railed || undefined}
      className="grid h-dvh grid-rows-[auto_minmax(0,1fr)_auto] md:data-rail:grid-cols-[3.25rem_minmax(0,1fr)]"
    >
      {railed && (
        <aside
          className={cn(
            "flex min-h-0 flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar max-md:hidden",
            titleBar ? "row-start-2" : "row-span-2",
          )}
        >
          {sidebar(true)}
        </aside>
      )}
      {/* Three columns, so the search sits in the middle whatever the sides hold; a phone has no middle. */}
      <header
        {...windowDragProps()}
        onPointerEnter={leave}
        className={cn(
          // With the voice line on, the bar makes room for it beside Voice: the search narrows.
          "group/bar grid h-12 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b pr-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:pr-4 lg:has-[[data-voice-row]]:grid-cols-[auto_auto_minmax(0,1fr)]",
          titleBar
            ? "col-span-full pl-23"
            : cn("pl-3 md:pl-4", railed && "md:col-start-2"),
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <MenuButton />
          {ready && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Open the menu"
              className="md:hidden"
              onClick={() => setRail(true)}
            >
              <MenuIcon />
            </Button>
          )}
          {ready ? (
            <WorkspaceMenu workspace={workspace} />
          ) : (
            <h1 className="truncate text-sm font-semibold">ZeroLux</h1>
          )}
        </div>
        {ready ? (
          <button
            type="button"
            onClick={() => setMenu(true)}
            className="flex h-8 w-[min(30rem,40vw)] items-center gap-2 rounded-md border border-input bg-card px-2.5 text-[13px] text-faint transition-colors hover:border-faint/60 hover:text-muted-foreground max-md:hidden lg:group-has-[[data-voice-row]]/bar:w-[min(18rem,22vw)]"
          >
            <SearchIcon aria-hidden className="size-3.5" />
            Search or run
            <KbdGroup className="ml-auto">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </KbdGroup>
          </button>
        ) : (
          <span className="max-md:hidden" />
        )}
        <div className="flex min-w-0 items-center justify-end gap-1">
          {ready && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Search or run"
              className="md:hidden"
              onClick={() => setMenu(true)}
            >
              <SearchIcon />
            </Button>
          )}
          {ready && (
            <VoiceControls
              chat={chat}
              actors={workspace.actors}
              busy={busy}
              perform={perform}
              slot={voiceSlot}
            />
          )}
          <UpdateButton />
          {ready ? (
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={pending ? `Requests: ${pending}` : "Requests"}
                    className="relative"
                  />
                }
              >
                <BellIcon />
                {pending > 0 && (
                  <span
                    aria-hidden
                    className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 font-mono text-[10px] font-medium text-primary-foreground tabular-nums shadow-[0_0_10px_-2px_var(--color-human)]"
                  >
                    {pending > 99 ? "99+" : pending}
                  </span>
                )}
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="flex max-h-[70vh] w-96 flex-col gap-3 overflow-y-auto"
              >
                {pending ? approvals : nothingWaits}
                <Link
                  to="/approvals"
                  className="self-start text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  Approvals
                </Link>
              </PopoverContent>
            </Popover>
          ) : null}
          {ready && <UserMenu owner={me} owns={owns} />}
          <WindowControls />
        </div>
      </header>
      <div className="flex min-h-0 min-w-0 flex-col">
        {/* In a narrow window the voice line has its own line here, under the bar. */}
        <div ref={setVoiceSlot} data-voice-slot className="shrink-0" />
        {(error || connectionError || chat.error) && (
          <div
            role="alert"
            className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive md:px-6"
          >
            {error || connectionError || chat.error}
          </div>
        )}
        <main className="relative flex min-h-0 flex-1 flex-col">
          {!workspace ? (
            <Page>
              <h1 className="text-3xl font-light tracking-tight">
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
                  <PageHost pages={hosted} columned={inColumn}>
                    {moved
                      ? null
                      : !wide
                        ? pages()
                        : shell.tabs && (
                            <div
                              inert={settings !== undefined}
                              className="flex min-h-0 flex-1 flex-col"
                            >
                              <SidePanel
                                id="section"
                                wide
                                side="start"
                                panel={column()}
                                size={288}
                                min={208}
                                max={480}
                                collapsible
                                panelRef={side}
                                onCollapsed={setCollapsed}
                              >
                                <div
                                  className="flex min-h-0 flex-1 flex-col"
                                  onPointerEnter={leave}
                                >
                                  <TabGroups
                                    shell={shell}
                                    tabs={shell.tabs}
                                    label={label}
                                    page={(tab: Tab) => pages(tab.path)}
                                    start={
                                      starts
                                        ? () => navigate("/console?start")
                                        : undefined
                                    }
                                  />
                                </div>
                              </SidePanel>
                            </div>
                          )}
                    {/* With the first column closed, the list under the pointer lies over the page; a
                    page's own list is then beside it in the page. */}
                    {wide &&
                      collapsed &&
                      shell.peek &&
                      !isPageSection(shell.peek) &&
                      column(true)}
                    {/* Over the pages, which stay as they were left. */}
                    {wide && settings !== undefined && !moved && (
                      <div className="absolute inset-0 z-30 flex bg-background">
                        {pages()}
                      </div>
                    )}
                  </PageHost>
                </PageGo.Provider>
              </UiChats.Provider>
            </UiActors.Provider>
          )}
        </main>
      </div>
      <StatusBar
        kernel={kernel}
        computer={
          own && network
            ? { id: own.id, name: own.name, access: network.access }
            : undefined
        }
      />
      {ready && (
        <>
          <Sheet open={rail} onOpenChange={setRail}>
            <SheetContent
              side="left"
              showCloseButton={false}
              className="w-13 gap-0 overflow-y-auto bg-sidebar"
            >
              <SheetTitle className="sr-only">Menu</SheetTitle>
              {sidebar(false)}
            </SheetContent>
          </Sheet>
          <CommandMenu
            open={menu}
            setOpen={setMenu}
            chat={chat}
            perform={perform}
            session={inFront}
          />
        </>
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
      {/* Agents' faces, read once for every mark the workspace shows. */}
      <FacesProvider enabled={ready}>{view}</FacesProvider>
    </VoiceLineProvider>
  );
}
