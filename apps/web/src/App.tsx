import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  Link,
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
  BellIcon,
  BlocksIcon,
  BotIcon,
  LayoutDashboardIcon,
  MenuIcon,
  MessagesSquareIcon,
  NetworkIcon,
  PanelLeftIcon,
  PhoneIcon,
  SearchIcon,
  SquareTerminalIcon,
  StampIcon,
  UsersIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  authorColor,
  agentBox,
  agentRows,
  consoleRows,
  folderName,
  homeLabel,
  requestsFor,
  kernelUrl,
  sessionName,
  startsHere,
  useAgentThread,
  useChat,
  useHostNetwork,
  useHosts,
  useMeetings,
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
import { People } from "./People";
import { Search } from "./Search";
import { Usage } from "./Usage";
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
import { Deck, waitingFor } from "./Deck";
import { HomeHead, NewWork } from "./Home";
import { Flow } from "./Flow";
import { List } from "./List";
import { NarrowPage, PageHead } from "./panes";
import { BarFoot, BarHead, Plans } from "./Bar";
import { Rail, barLook } from "./Rail";
import { add, addressOf, frontOf, keyOf, pathOf } from "./browse";
import { tabLabels } from "./labels";
import {
  TabPanes,
  beside,
  useBrowse,
  useLinksInTabs,
  useTabKeys,
} from "./strip";
import { Foot, MakeMenu, Side, usePlaces } from "./Side";
import { ExtensionPage, PageBody, PageGo, pieceIcon } from "./extension-view";
import { ExtensionPlace, PageColumn, PageHost } from "./page-host";
import { UiActors } from "./native-ui";
import { UiChats } from "./chat-chooser";
import { Page } from "@/components/page";
import { useWidth } from "@/components/side-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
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

/** Each workspace has a tone of its own: the window's frame wears it, so one knows where one is. */
const workspaceTone = (name = "") =>
  `var(--color-${authorColor(name).slice("text-".length)})`;

/** The meetings' head, until one is in a room, which has its own. */
function MeetingsHead() {
  return new URLSearchParams(useLocation().search).has("room") ? null : (
    <PageHead title="Meetings" />
  );
}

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
  const openBeside = (path: string) => tabs.go((b) => beside(b, path));
  // The board, unrolled over the whole window, and rolled up beside what is opened from it.
  const split = tabs.browse.groups.length > 1;
  const atHome = wide && tabPage(addressOf(tabs.browse)) === "/";
  const board = atHome && !split && !collapsed;
  const rail = barLook.use() === "icons" && wide;
  const [drawn, setDrawn] = useState(board);
  useEffect(() => {
    const timer = setTimeout(() => setDrawn(board), board ? 0 : 380);
    return () => clearTimeout(timer);
  }, [board]);
  const column = useWidth("list", 292);
  const [dragged, setDragged] = useState<number>();
  const listWidth = dragged ?? column.kept;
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
  const begin = () => (wide ? tabs.go((b) => add(b, "/")) : setComposing(true));
  // Where the voice line goes in a narrow window: a line of its own under the bar.
  const [voiceSlot, setVoiceSlot] = useState<HTMLDivElement | null>(null);
  // The menu's commands that are this window's own.
  const commands = useAppMenu((id) => {
    if (id.startsWith("go:")) return goTo(id.slice(3));
    const run: Record<string, () => unknown> = {
      "new-chat": () => navigate("/chats/new"),
      "new-session": () => begin(),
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
      } else if (key === "i" && !e.altKey) {
        e.preventDefault();
        begin();
      } else if (key === "b" && toggle()) e.preventDefault();
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
    // navigate changes with the address it leaves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toggle]);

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
  // Before the first work there is no line to draw: the box stands in the middle.
  const blank =
    !chat.sessions.length && !chat.conversations.some((c) => c.last_message);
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
    <p className="pt-[24vh] text-center text-[15px] text-muted-foreground">
      Nothing waits for you.
    </p>
  );
  // The harnesses' own sessions in the project's folders, read again when the workspace gains
  // or loses a session (one taken in leaves them), not as each one works.
  const natives = useNativeSessions(
    !!workspace && !needsOnboarding && chatReady,
    chat.sessions
      .map((s) => s.id)
      .sort()
      .join(" "),
  );
  const ready = !!workspace && !!me && !needsOnboarding && chatReady;
  const meetings = capabilities.includes("meetings-v1");
  const list = workspace && (
    <List
      chat={chat}
      actors={actors}
      natives={natives.sessions}
      hosts={hosts}
      perform={perform}
      busy={busy}
      beside={openBeside}
      wide={board}
      rooms={tabs.browse.groups
        .flat()
        .flatMap((tab) => keyOf(pathOf(tab)).split("#")[1] ?? [])}
      drawn={board || drawn}
    />
  );
  const places = usePlaces(ready);
  const live = useMeetings(ready && meetings).meetings;
  const label = tabLabels({
    chat,
    actors,
    me: me?.id,
    natives: natives.sessions,
    places,
    meetings: live,
    perform,
  });
  useTabKeys(tabs, ready && wide);
  const inTabs = useLinksInTabs(tabs, useHref("/").replace(/\/$/, ""));
  const [headHeight, setHeadHeight] = useState(232);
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
        .some((word, i, all) => all.slice(i).join(" ").startsWith(typed));
    return [
      ...chat.sessions
        .filter((s) => !s.archived_at && has(s.title))
        .map((s) => ({
          path: `/console/${s.id}`,
          about: folderName(s.workspace),
          at: s.output_at ?? 0,
        })),
      ...chat.conversations
        .filter(
          (c) => c.kind !== "thread" && c.kind !== "meeting" && has(c.title),
        )
        .map((c) => ({
          path: `/chats/${c.id}`,
          about: "Chat",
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
        up={rail && board}
        autoFocus
      />
    </div>
  );
  /** A place gone to by the menu's ⌘1…9. */
  const goTo = (path: string) => void navigate(path);
  const pieces = useUiPieces("page", undefined, ready);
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
            board || !wide ? (
              <HomeHead chat={chat} actors={actors} me={me.id} />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col [container-type:inline-size]">
                {!split && <HomeHead chat={chat} actors={actors} me={me.id} />}
                {starts && <div className="px-6 pt-8 pb-6">{box}</div>}
                <div
                  style={
                    {
                      "--list": "clamp(210px, 26cqw, 280px)",
                      "--board": "100cqw",
                      // Too narrow to look along: only names and words.
                      "--lane":
                        "clamp(0px, (100cqw - 640px) * 1000, (100cqw - var(--list)) * 0.42)",
                    } as CSSProperties
                  }
                  className="relative min-h-0 flex-1"
                >
                  <List
                    chat={chat}
                    actors={actors}
                    natives={natives.sessions}
                    hosts={hosts}
                    perform={perform}
                    busy={busy}
                    beside={openBeside}
                    wide
                    drawn
                    alone
                    brief={!collapsed}
                  />
                </div>
              </div>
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
            <div className="flex min-h-0 flex-1 flex-col">
              <PageHead title="New chat" />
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
            </div>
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
              <Page>
                <ExtensionsPage
                  sessions={chat.sessions}
                  owns={owns}
                  busy={busy}
                  perform={perform}
                />
              </Page>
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
              <MeetingsHead />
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
                  {!waitingFor(chat, me.id).length && nothingWaits}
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
                  consoleHome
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
      me={me}
      owns={owns}
      kernel={kernel}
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
      waiting={me ? waitingFor(chat, me.id).length : 0}
      inset={titleBar}
      close={toggle}
      search={() => setMenu(true)}
      make={<MakeMenu starts={starts} begin={begin} />}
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
      <div ref={setVoiceSlot} data-voice-slot className="shrink-0" />
      {list}
    </Side>
  );
  // Out of reach is said once, for the whole window: what is written meanwhile is kept.
  const lost = kernel.tone === "attention";
  // What waits besides the page in front: the next one is a click away from anywhere.
  const waits = me ? waitingFor(chat, me.id) : [];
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
      {failed && (
        <div
          role="alert"
          className="flex min-h-8 shrink-0 items-center justify-center px-4 pt-1.5 text-[13px] text-destructive"
        >
          {failed}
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
                <PageHost pages={hosted} columned={() => false}>
                  {moved ? null : !wide ? (
                    LISTS[pathname] || pathname === "/" ? (
                      side
                    ) : (
                      <NarrowPage
                        own={/^\/(console|chats|agents)\/./.test(pathname)}
                      >
                        {pages()}
                      </NarrowPage>
                    )
                  ) : (
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div
                        onClickCapture={inTabs}
                        style={{ "--rail": "64px" } as CSSProperties}
                        className="flex min-h-0 flex-1"
                      >
                      {rail && (
                        <Rail
                          places={places}
                          waiting={waits.length}
                          inset={titleBar}
                          foot={
                            <>
                              <Plans ring />
                              {foot}
                            </>
                          }
                        />
                      )}
                      <div
                        style={
                          {
                            "--list": `${listWidth}px`,
                            "--rail": rail ? "64px" : "0px",
                            "--board": "calc(100vw - var(--rail))",
                            "--tail": rail && board ? "11.5rem" : "4rem",
                            "--lane":
                              "calc((var(--board) - var(--list)) * 0.44)",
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
                            bare={rail}
                            workspace={workspace}
                            places={places}
                            waiting={waits.length}
                            inset={titleBar}
                            close={toggle}
                            search={() => setMenu(true)}
                          />
                        </aside>
                        {!collapsed && (
                          <div
                            style={{
                              top: headHeight,
                              width: board ? "var(--board)" : "var(--list)",
                            }}
                            className={cn(
                              rail ? "bottom-0" : "bottom-12",
                              "absolute left-0 overflow-hidden duration-[320ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none",
                              dragged === undefined && "transition-[width]",
                              blank && board && "w-(--list)!",
                            )}
                          >
                            {list}
                          </div>
                        )}
                        {/* The pages, in their tabs. At home the page is what goes on with the
                            side's own rows, so nothing is said twice. */}
                        <div
                          style={{ left: collapsed ? 0 : "var(--list)" }}
                          className={cn(
                            "pointer-events-none absolute inset-y-0 right-0 flex [&_[role=tabpanel]]:pointer-events-auto",
                            !collapsed && "border-l",
                            board
                              ? "[&_[role=tabpanel]]:pointer-events-none!"
                              : "bg-background",
                          )}
                        >
                          <TabPanes
                            tabs={tabs}
                            label={label}
                            page={(path) => pages(path)}
                            lead={
                              collapsed && (
                                <span
                                  className={cn(
                                    "flex h-full items-center",
                                    titleBar && (rail ? "pl-4" : "pl-18"),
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
                                </span>
                              )
                            }
                          />
                        </div>
                        {/* The rows end where the side's do: none goes on without its name. */}
                        {board && !blank && !rail && (
                          <span className="pointer-events-none absolute right-0 bottom-12 left-[calc(var(--list)+1px)] z-10 h-6 bg-linear-to-t from-background to-transparent" />
                        )}
                        {board && (
                          <div
                            style={
                              blank || rail
                                ? undefined
                                : { height: headHeight - 44 }
                            }
                            className={cn(
                              "absolute right-0 left-(--list) z-10 border-l px-6",
                              blank
                                ? "top-11 bottom-0 pt-[17vh]"
                                : rail
                                  ? // Where every page has its box: at the foot.
                                    "bottom-0 bg-linear-to-t from-background from-65% to-transparent pt-10 pb-5"
                                  : "top-11 flex items-center",
                            )}
                          >
                            {blank && (
                              <>
                                <div className="absolute inset-x-0 bottom-0 h-[48%]">
                                  <Flow />
                                </div>
                                <h1 className="relative mb-5 text-center text-[26px] font-medium tracking-[-0.01em]">
                                  Start with one thing
                                </h1>
                              </>
                            )}
                            {starts && box}
                            {blank && (
                              <p className="relative mt-4 flex justify-center gap-1">
                                <Button
                                  variant="ghost"
                                  onClick={() => navigate("/org/hire")}
                                >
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
                            )}
                          </div>
                        )}
                        {!collapsed && (
                          <>
                            <div className="absolute bottom-0 left-0 z-20 w-(--list) bg-sidebar">
                              <div ref={setVoiceSlot} data-voice-slot />
                              {!rail && <BarFoot person={foot} />}
                            </div>
                            <div
                              role="separator"
                              aria-orientation="vertical"
                              aria-label="Sidebar width"
                              style={{ left: "calc(var(--list) - 4px)" }}
                              onPointerDown={(e) => {
                                e.currentTarget.setPointerCapture(e.pointerId);
                                setDragged(listWidth);
                              }}
                              onPointerMove={(e) => {
                                if (dragged === undefined) return;
                                const to = Math.max(
                                  240,
                                  Math.min(420, e.clientX),
                                );
                                column.resized(to);
                                setDragged(to);
                              }}
                              onPointerUp={() => {
                                column.keep();
                                setDragged(undefined);
                              }}
                              className="absolute inset-y-0 z-20 w-2 cursor-col-resize"
                            />
                          </>
                        )}
                      </div>
                      </div>
                    </div>
                  )}
                </PageHost>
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
          natives={natives.sessions}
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
