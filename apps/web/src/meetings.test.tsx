import { afterAll, afterEach, expect, jest, mock, test } from "bun:test";
import { testWindow } from "./test-window";
import type { ChatEvent, Conversation, Meeting } from "@zerolux/chat";
import type { Actor, Workspace } from "./api";

// `bun run test` uses --parallel: every file has its own modules, so the room hook loads
// against this file's fake LiveKit.
const { act } = await import("react");
testWindow();

// The chat's connection joins and stays live; the test speaks for the kernel through it.
type Heard = { event: (event: ChatEvent) => void; sync: () => void };
let heard: Heard | undefined;
mock.module("../../../packages/chat/src/realtime", () => ({
  connectRealtime: (handlers: Heard & { status: (status: "live") => void }) => {
    heard = handlers;
    handlers.status("live");
    handlers.sync();
    return () => {};
  },
}));

const OWNER = "0b7c2f1e-0000-4000-8000-000000000001";
const MAPLE = "0b7c2f1e-0000-4000-8000-000000000002";
const ASPEN = "0b7c2f1e-0000-4000-8000-000000000003";

// A meeting's room: the person here, and maple with a microphone track.
type Listener = (...args: unknown[]) => void;
type TextHandler = (
  reader: {
    info: { id: string; attributes: Record<string, string> };
    readAll: () => Promise<string>;
  },
  sender: { identity: string },
) => void;
const participant = (identity: string, tracks: string[] = []) => ({
  identity,
  isSpeaking: false,
  isMicrophoneEnabled: false,
  isCameraEnabled: false,
  isScreenShareEnabled: false,
  attributes: {},
  // What was asked of the microphone and the camera, in order.
  asked: [] as [string, boolean][],
  trackPublications: new Map(tracks.map((sid) => [sid, {}])),
  getTrackPublication: () => undefined,
  async setMicrophoneEnabled(on: boolean) {
    this.asked.push(["microphone", on]);
    this.isMicrophoneEnabled = on;
  },
  async setCameraEnabled(on: boolean) {
    this.asked.push(["camera", on]);
    this.isCameraEnabled = on;
  },
});
class FakeRoom {
  listeners = new Map<string, Listener[]>();
  streams = new Map<string, TextHandler>();
  localParticipant = participant(`${OWNER}:here`);
  remoteParticipants = new Map([
    [`${MAPLE}:a`, participant(`${MAPLE}:a`, ["TR_maple"])],
  ]);
  canPlaybackAudio = true;
  left = false;
  constructor() {
    rooms.push(this);
  }
  on(event: string, listener: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    this.listeners.get(event)?.forEach((listener) => listener(...args));
  }
  registerTextStreamHandler(topic: string, handler: TextHandler) {
    this.streams.set(topic, handler);
  }
  unregisterTextStreamHandler(topic: string) {
    this.streams.delete(topic);
  }
  async connect() {}
  async disconnect() {
    this.left = true;
  }
}
const rooms: FakeRoom[] = [];
mock.module("livekit-client", () => ({
  Room: FakeRoom,
  RoomEvent: new Proxy({}, { get: (_, name) => String(name) }),
  Track: {
    Source: {
      Camera: "camera",
      Microphone: "microphone",
      ScreenShare: "screen_share",
    },
  },
  DisconnectReason: { ROOM_DELETED: 5 },
}));

const { createRoot } = await import("react-dom/client");
const { MemoryRouter, Route, Routes, useLocation } =
  await import("react-router");
const { setKernelFetch, setKernelUrl, useChat, useMeetings } =
  await import("@zerolux/chat");
const { Meetings } = await import("./Meetings");

const KERNEL = "https://fixture.example.test";
setKernelUrl(KERNEL);
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  rooms.length = 0;
  jest.useRealTimers();
  document.body.replaceChildren();
});
afterAll(async () => {
  setKernelFetch();
  setKernelUrl("");
});

const actor = (id: string, name: string, kind: Actor["kind"]): Actor => ({
  id,
  name,
  kind,
  owner_id: kind === "agent" ? OWNER : null,
  invited_by: null,
  harness: null,
  model: null,
  effort: null,
  permission_mode: null,
  approval_policy: null,
  sandbox: null,
  created_at: 0,
  archived: false,
});
const workspace = {
  actors: [
    actor(OWNER, "Owner", "human"),
    actor(MAPLE, "maple", "human"),
    actor(ASPEN, "aspen", "agent"),
  ],
} as unknown as Workspace;
const meeting = (patch: Partial<Meeting> = {}): Meeting => ({
  id: "m-1",
  title: "Planning",
  conversation_id: null,
  chat_id: "c-meeting",
  started_by: MAPLE,
  started_at: 1,
  ended_at: null,
  participants: [MAPLE],
  invited: [],
  ...patch,
});
const conversation = (id: string, at: number | null): Conversation => ({
  id,
  kind: "meeting",
  title: id,
  paused: false,
  members: [{ actor_id: OWNER, session_id: null }],
  last_seq: at ? 1 : 0,
  last_message: at ? { author_id: OWNER, text: "Notes", created_at: at } : null,
});

/** A kernel with `live` meetings and `chats`, noting each call. */
function kernel(state: {
  live: Meeting[];
  chats?: Conversation[];
  sessions?: unknown[];
}) {
  const calls: string[] = [];
  setKernelFetch(async (url, init) => {
    const method = init?.method ?? "GET";
    const path = new URL(url).pathname.slice("/api".length);
    calls.push(`${method} ${path}`);
    if (path === "/meetings" && method === "POST") {
      // Called from a chat, its meeting goes on.
      const { conversation_id } = JSON.parse(String(init?.body)) as {
        conversation_id: string;
      };
      calls.push(`called ${conversation_id}`);
      state.live = [meeting({ id: "m-again", chat_id: "c-meeting" })];
      return Response.json({ meeting: state.live[0] });
    }
    if (path === "/meetings") return Response.json({ meetings: state.live });
    if (path.endsWith("/join"))
      return Response.json({ url: "ws://192.0.2.10:7880", token: "t" });
    if (path.endsWith("/invite")) {
      const { actor_id } = JSON.parse(String(init?.body)) as {
        actor_id: string;
      };
      state.live = [{ ...state.live[0]!, invited: [actor_id] }];
      return Response.json({ meeting: state.live[0] });
    }
    if (path.endsWith("/end")) {
      const ended = { ...state.live[0]!, ended_at: 2 };
      state.live = [];
      return Response.json({ meeting: ended });
    }
    return Response.json({
      conversations: state.chats ?? [],
      sessions: state.sessions ?? [],
      approvals: [],
    });
  });
  return calls;
}

/** Where the app is now. */
let at = "";
function Where() {
  const location = useLocation();
  at = location.pathname + location.search;
  return null;
}
/** The meetings page at `entry`, for `me`, with a chat page to land on. */
async function open(entry: string, me = OWNER, owns = false) {
  function Page() {
    const chat = useChat(true, KERNEL);
    return (
      <Meetings
        workspace={workspace}
        chat={chat}
        owner={workspace.actors.find((a) => a.id === me)!}
        owns={owns}
        capabilities={["meetings-v1"]}
        busy={false}
        perform={async () => true}
        hire={() => {}}
        storage={{ available: false, error: "", upload: async () => [] }}
      />
    );
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[entry]}>
        <Where />
        <Routes>
          <Route path="/meetings" element={<Page />} />
          <Route path="/chats/:id" element={<p data-chat />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const settle = () => act(async () => await new Promise((r) => setTimeout(r)));
const notice = () =>
  act(async () =>
    heard!.event({
      event_id: crypto.randomUUID(),
      type: "meeting.changed",
      meeting_id: "m-1",
    }),
  );

test("the kernel's notice that a meeting changed reads the list again, and so does a reconnection", async () => {
  const state = { live: [meeting()] };
  const calls = kernel(state);
  let shown: Meeting[] = [];
  function Probe() {
    useChat(true, KERNEL);
    shown = useMeetings(true).meetings;
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(<Probe />));
  await settle();
  const reads = () => calls.filter((c) => c === "GET /meetings").length;
  expect(shown.map((m) => m.id)).toEqual(["m-1"]);
  const before = reads();
  state.live = [meeting({ id: "m-2" }), meeting()];
  await notice();
  await settle();
  expect(reads()).toBe(before + 1);
  expect(shown.map((m) => m.id)).toEqual(["m-2", "m-1"]);
  // Notices may have been missed while the connection was down.
  state.live = [];
  await act(async () => heard!.sync());
  await settle();
  expect(reads()).toBe(before + 2);
  expect(shown).toEqual([]);
});

test("words said in the room show with who said them, then go", async () => {
  kernel({ live: [meeting()] });
  await open("/meetings?room=m-1");
  jest.useFakeTimers();
  const room = rooms.at(-1)!;
  const said = () => document.querySelector('[aria-live="polite"]')!;
  expect(said().textContent).toBe("");
  // maple's words, sent by the kernel's own connection, tied to maple's microphone.
  await act(async () => {
    room.streams.get("lk.transcription")!(
      {
        info: {
          id: "s-1",
          attributes: { "lk.transcribed_track_id": "TR_maple" },
        },
        readAll: async () => "Ship it on Friday",
      },
      { identity: "zerolux:listener" },
    );
  });
  expect(said().textContent).toContain("maple");
  expect(said().textContent).toContain("Ship it on Friday");
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(said().textContent).toBe("");
});

/** Opens one of the room's menus or lists, as a pointer does. */
async function press(selector: string) {
  const trigger = document.querySelector<HTMLButtonElement>(selector)!;
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    trigger.click();
  });
  await settle();
}

test("one leaves at once, and only whoever started the meeting, or the workspace's owner, also ends it", async () => {
  const calls = kernel({ live: [meeting()] });
  await open("/meetings?room=m-1", OWNER, false);
  expect(document.querySelector("[data-more]")).toBeNull();
  await act(async () => root!.unmount());
  await open("/meetings?room=m-1", OWNER, true);
  expect(document.querySelector("[data-more]")).not.toBeNull();
  await act(async () => root!.unmount());
  await open("/meetings?room=m-1", MAPLE, false);
  expect(document.querySelector("[data-end]")).toBeNull();
  await press("[data-more]");
  const end = document.querySelector<HTMLElement>('[role="menu"] [data-end]')!;
  await act(async () => end.click());
  await settle();
  expect(calls).toContain("POST /meetings/m-1/end");
  // Ended, the room closes and its conversation is what stays.
  expect(rooms.at(-1)!.left).toBe(true);
  expect(at).toBe("/chats/c-meeting");
});

test("choosing whom to invite, a person or an agent, invites them and puts the choice away", async () => {
  const calls = kernel({
    live: [meeting()],
    sessions: [{ id: "s-aspen", actor_id: ASPEN, status: "idle" }],
  });
  await open("/meetings?room=m-1");
  const offered = () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-slot="popover-content"] [data-invite]',
      ),
    ].map((one) => one.dataset.invite);
  await press('[data-slot="popover-trigger"]:has(svg.lucide-user-plus)');
  // Those in the room already are not among them.
  expect(offered()).toContain(ASPEN);
  expect(offered()).not.toContain(OWNER);
  await press(`[data-slot="popover-content"] [data-invite="${ASPEN}"]`);
  expect(calls).toContain("POST /meetings/m-1/invite");
  // Nothing of the choice stays over the room, not even what is left to choose.
  expect(document.querySelector('[data-slot="popover-content"]')).toBeNull();
});

test("a meeting that ends while you are in it closes the room and leaves its conversation", async () => {
  const state = { live: [meeting()] };
  kernel(state);
  await open("/meetings?room=m-1");
  const room = rooms.at(-1)!;
  expect(room.left).toBe(false);
  expect(at).toBe("/meetings?room=m-1");
  state.live = [];
  await notice();
  await settle();
  expect(room.left).toBe(true);
  expect(at).toBe("/chats/c-meeting");
  expect(document.querySelector("[data-chat]")).not.toBeNull();

  // The kernel deleting the room says it too, before any notice.
  await act(async () => root!.unmount());
  kernel({ live: [meeting()] });
  await open("/meetings?room=m-1");
  await act(async () => rooms.at(-1)!.emit("Disconnected", 5));
  await settle();
  expect(at).toBe("/chats/c-meeting");
});

test("the lobby opens ended meetings as conversations, latest first, without listing live rooms twice", async () => {
  const state = {
    live: [meeting({ chat_id: "c-live" })],
    chats: [
      conversation("c-empty", null),
      conversation("c-live", 90),
      { ...conversation("c-group", 100), kind: "group" as const },
      conversation("c-ended", 50),
    ],
  };
  kernel(state);
  await open("/meetings");
  const chats = () => [
    ...document.querySelectorAll<HTMLAnchorElement>('a[href^="/chats/"]'),
  ];
  expect(chats().map((a) => a.pathname)).toEqual([
    "/chats/c-ended",
    "/chats/c-empty",
  ]);
  state.live = [];
  await notice();
  await settle();
  expect(chats().map((a) => a.pathname)).toEqual([
    "/chats/c-live",
    "/chats/c-ended",
    "/chats/c-empty",
  ]);
  await act(async () => chats()[0]!.click());
  expect(at).toBe("/chats/c-live");
  expect(rooms).toHaveLength(0);
});

test("in a call the keys turn the microphone and the camera, and Space held lets one talk while muted", async () => {
  kernel({ live: [meeting()] });
  await open("/meetings?room=m-1");
  const room = rooms.at(-1)!;
  const { asked } = room.localParticipant;
  const key = async (
    type: "keydown" | "keyup",
    init: KeyboardEventInit,
    on: EventTarget = document.body,
  ) => {
    const event = new KeyboardEvent(type, {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => on.dispatchEvent(event));
    // What the room says of itself, as LiveKit does after each.
    await act(async () => room.emit("LocalTrackPublished"));
    await settle();
    return event.defaultPrevented;
  };
  const space = { key: " ", code: "Space" };
  expect(asked.splice(0)).toEqual([["microphone", true]]);
  // Talking already, Space is nobody's.
  expect(await key("keydown", space)).toBe(false);
  expect(await key("keydown", { key: "d", ctrlKey: true })).toBe(true);
  expect(await key("keydown", { key: "e", ctrlKey: true })).toBe(true);
  expect(asked.splice(0)).toEqual([
    ["microphone", false],
    ["camera", true],
  ]);
  await key("keydown", space);
  await key("keydown", { ...space, repeat: true });
  await key("keyup", space);
  expect(asked.splice(0)).toEqual([
    ["microphone", true],
    ["microphone", false],
  ]);
  // Away from the window in the middle, one is muted again.
  await key("keydown", space);
  await act(async () => window.dispatchEvent(new Event("blur")));
  expect(asked.splice(0)).toEqual([
    ["microphone", true],
    ["microphone", false],
  ]);
  // Writing, it writes; on a button the keyboard reached, it presses it.
  const field = document.body.appendChild(document.createElement("textarea"));
  expect(await key("keydown", space, field)).toBe(false);
  const button = document.body.appendChild(document.createElement("button"));
  await key("keydown", { key: "Tab" }, button);
  expect(await key("keydown", space, button)).toBe(false);
  expect(asked).toEqual([]);
  // In a shell, Ctrl+D is the shell's.
  const shell = document.body.appendChild(document.createElement("div"));
  shell.className = "xterm";
  expect(await key("keydown", { key: "d", ctrlKey: true }, shell)).toBe(false);
  expect(asked).toEqual([]);
});

test("an agent in the room that does not answer says so on its tile, with what one does about it", async () => {
  const fixture = (patch: object) => ({
    id: "s-aspen",
    actor_id: ASPEN,
    owner_id: OWNER,
    host_id: null,
    harness: "pi",
    status: "connected",
    activity: "idle",
    title: "Fixture",
    archived_at: null,
    ...patch,
  });
  const state = {
    live: [meeting({ participants: [MAPLE, ASPEN] })],
    chats: [
      {
        ...conversation("c-meeting", null),
        members: [{ actor_id: ASPEN, session_id: "s-aspen" }],
      },
    ],
    sessions: [fixture({})] as unknown[],
  };
  kernel(state);
  const measured = globalThis.ResizeObserver;
  // A room with a size, which the tiles are made for.
  globalThis.ResizeObserver = class {
    constructor(private told: ResizeObserverCallback) {}
    observe() {
      this.told(
        [{ contentRect: { width: 900, height: 700 } }] as never,
        this as never,
      );
    }
    disconnect() {}
    unobserve() {}
  } as never;
  const shown = async (session: object) => {
    await act(async () => root?.unmount());
    document.body.replaceChildren();
    state.sessions = [fixture(session)];
    await open("/meetings?room=m-1");
    const room = rooms.at(-1)!;
    room.remoteParticipants.set(`${ASPEN}:a`, participant(`${ASPEN}:a`));
    await act(async () => room.emit("ParticipantConnected"));
    await settle();
    return document.querySelector('[aria-label="In the room"] [role="alert"]');
  };
  try {
    expect(await shown({})).toBeNull();
    const failed = await shown({
      last_turn: "error",
      last_failure: "Fixture limit",
    });
    expect(failed?.querySelector("p")?.title).toBe("Fixture limit");
    expect(await shown({ activity: "working" })).toBeNull();
  } finally {
    globalThis.ResizeObserver = measured;
  }
});

test("called from a chat one is in its meeting at once; left, it is called again from the list", async () => {
  const calls = kernel({
    live: [],
    chats: [conversation("c-meeting", 10), conversation("c-other", 5)],
  });
  await open("/meetings?chat=c-meeting");
  await settle();
  const called = () => calls.filter((call) => call.startsWith("called"));
  expect(called()).toEqual(["called c-meeting"]);
  expect(at).toBe("/meetings?room=m-again");
  expect(rooms.at(-1)!.left).toBe(false);
  await press("[data-leave]");
  expect(rooms.at(-1)!.left).toBe(true);
  expect(at).toBe("/meetings");
  const places = () =>
    [...document.querySelectorAll<HTMLElement>("[data-meeting]")].map(
      (row) => row.dataset.meeting,
    );
  expect(places()).toEqual(["c-meeting", "c-other"]);
  // Live still, it is entered, and one that ended is called again.
  await press('[data-meeting="c-meeting"] button');
  expect(called()).toHaveLength(1);
  expect(at).toBe("/meetings?room=m-again");
  await press("[data-leave]");
  await press('[data-meeting="c-other"] button');
  expect(called()).toEqual(["called c-meeting", "called c-other"]);
  expect(rooms.at(-1)!.left).toBe(false);
});

test("leaving a call leaves its room, and its tab, whatever other tabs are open", async () => {
  const { MotionGlobalConfig } = await import("motion/react");
  const skip = MotionGlobalConfig.skipAnimations;
  MotionGlobalConfig.skipAnimations = true;
  const { TabPanes, useBrowse } = await import("./strip");
  const { across, add, pathOf, startWith } = await import("./browse");
  kernel({ live: [meeting()] });
  let tabs!: ReturnType<typeof useBrowse>;
  function App() {
    const chat = useChat(true, KERNEL);
    tabs = useBrowse("leaving");
    return (
      <TabPanes
        tabs={tabs}
        label={(path) => ({ title: path, mark: null })}
        page={(path) =>
          path.startsWith("/meetings") ? (
            <Routes location={path}>
              <Route
                path="/meetings"
                element={
                  <Meetings
                    workspace={workspace}
                    chat={chat}
                    owner={workspace.actors[0]!}
                    owns={false}
                    capabilities={["meetings-v1"]}
                    busy={false}
                    perform={async () => true}
                    hire={() => {}}
                    storage={{
                      available: false,
                      error: "",
                      upload: async () => [],
                    }}
                  />
                }
              />
            </Routes>
          ) : null
        }
      />
    );
  }
  const paths = () => tabs.browse.groups.flat().map(pathOf);
  try {
    for (const before of [
      startWith("/org"),
      add(startWith("/meetings"), "/org"),
    ]) {
      localStorage.clear();
      sessionStorage.clear();
      sessionStorage.setItem("zerolux-browse:leaving", JSON.stringify(before));
      root = createRoot(
        document.body.appendChild(document.createElement("div")),
      );
      await act(async () =>
        root!.render(
          <MemoryRouter initialEntries={["/meetings?room=m-1"]}>
            <Where />
            <App />
          </MemoryRouter>,
        ),
      );
      await settle();
      const room = rooms.at(-1)!;
      expect(room.left).toBe(false);
      // Taken to the other side, and back, one is in the same call.
      const many = rooms.length;
      for (const side of [0, 1]) {
        await act(async () => tabs.go((b) => across(b, side, b.front[side]!)));
        await settle();
        expect(rooms.length).toBe(many);
        expect(room.left).toBe(false);
      }
      await act(async () =>
        document
          .querySelector<HTMLElement>('[role="tabpanel"] [data-leave]')!
          .click(),
      );
      await settle();
      expect(room.left).toBe(true);
      expect(at).toBe("/meetings");
      expect(paths().filter((path) => path.startsWith("/meetings"))).toEqual([
        "/meetings",
      ]);
      await act(async () => root!.unmount());
      root = undefined;
      document.body.replaceChildren();
    }
  } finally {
    MotionGlobalConfig.skipAnimations = skip;
  }
});
