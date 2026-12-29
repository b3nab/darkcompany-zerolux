import { afterAll, afterEach, expect, jest, mock, test } from "bun:test";
import { testWindow } from "./test-window";
import type { ChatEvent, Conversation, Meeting } from "@zerolux/chat";
import type { Actor, Workspace } from "./api";

// Bun 1.5 implements this method ahead of the installed bun-types.
declare module "bun:test" {
  namespace jest {
    function resetModules(): void;
  }
}

// Load the room hook against this file's fake LiveKit even after another file imported it.
jest.resetModules();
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
  trackPublications: new Map(tracks.map((sid) => [sid, {}])),
  getTrackPublication: () => undefined,
  setMicrophoneEnabled: async () => {},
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
  jest.resetModules();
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

test("the speaker's last words remain in their row after the live caption ends", async () => {
  kernel({ live: [meeting()] });
  await open("/meetings?room=m-1");
  jest.useFakeTimers();
  const room = rooms.at(-1)!;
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
  const caption = document.querySelector('li span[aria-live="polite"]')!;
  expect(caption.closest("li")?.textContent).toContain("maple");
  expect(caption.textContent).toBe("Ship it on Friday");
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(caption.getAttribute("aria-live")).toBe("off");
  expect(caption.isConnected).toBe(true);
});

test("only whoever started the meeting, or the workspace's owner, ends it", async () => {
  kernel({ live: [meeting()] });
  await open("/meetings?room=m-1", OWNER, false);
  expect(document.querySelector("[data-end]")).toBeNull();
  await act(async () => root!.unmount());
  await open("/meetings?room=m-1", OWNER, true);
  expect(document.querySelector("[data-end]")).not.toBeNull();
  await act(async () => root!.unmount());
  const calls = kernel({ live: [meeting()] });
  await open("/meetings?room=m-1", MAPLE, false);
  const end = document.querySelector<HTMLButtonElement>("[data-end]")!;
  await act(async () => end.click());
  await settle();
  expect(calls).toContain("POST /meetings/m-1/end");
  // Ended, the room closes and its conversation is what stays.
  expect(rooms.at(-1)!.left).toBe(true);
  expect(at).toBe("/chats/c-meeting");
});

test("on a narrow screen the end is behind the room's more menu, for the same people", async () => {
  // What the "…" menu holds once opened.
  const more = async () => {
    const trigger = document.querySelector<HTMLButtonElement>("[data-more]")!;
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      trigger.click();
    });
    await settle();
    return document.querySelector<HTMLElement>('[role="menu"] [data-end]');
  };
  kernel({ live: [meeting()] });
  await open("/meetings?room=m-1", OWNER, false);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(await more()).toBeNull();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  await act(async () => root!.unmount());
  const calls = kernel({ live: [meeting()] });
  await open("/meetings?room=m-1", MAPLE, false);
  const end = (await more())!;
  await act(async () => end.click());
  await settle();
  expect(calls).toContain("POST /meetings/m-1/end");
  expect(at).toBe("/chats/c-meeting");
});

test("choosing an agent to invite invites it and puts the choice away", async () => {
  const calls = kernel({
    live: [meeting()],
    sessions: [{ id: "s-aspen", actor_id: ASPEN, status: "idle" }],
  });
  await open("/meetings?room=m-1");
  const offered = () =>
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[data-slot="popover-content"] button',
      ),
    ].find((b) => b.textContent?.includes("aspen"));
  const trigger = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-slot="popover-trigger"]',
    ),
  ].find((b) => b.querySelector("svg.lucide-audio-lines"))!;
  await act(async () => trigger.click());
  await settle();
  const choice = offered();
  expect(choice).toBeDefined();
  await act(async () => choice!.click());
  await settle();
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
