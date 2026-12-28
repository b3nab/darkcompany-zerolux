// livekit-client for the design: a room that is live at once and says what the design's kernel says.
export * from "/private/tmp/zl-design/node_modules/.bun/livekit-client@2.22.3+27b84c9f76f9ec0d/node_modules/livekit-client/dist/livekit-client.esm.mjs";
export { RoomEvent } from "/private/tmp/zl-design/node_modules/.bun/livekit-client@2.22.3+27b84c9f76f9ec0d/node_modules/livekit-client/dist/livekit-client.esm.mjs";
type Listener = (...args: any[]) => void;
const rooms = new Set<Room>();
/** What the kernel announces, to every room that listens. */
export function announce(event: Record<string, unknown>) {
  const payload = new TextEncoder().encode(
    JSON.stringify({ event_id: crypto.randomUUID(), ...event }),
  );
  for (const room of rooms)
    room.say("dataReceived", payload, undefined, undefined, "chat");
}
/** The line to the kernel goes, or comes back. */
export function line(up: boolean) {
  reachable = up;
  if (!up) for (const room of [...rooms]) room.say("disconnected");
}
let reachable = true;
export class Room {
  listeners = new Map<string, Set<Listener>>();
  remoteParticipants = new Map();
  localParticipant = {
    identity: "me",
    isMicrophoneEnabled: true,
    isCameraEnabled: false,
    isScreenShareEnabled: false,
    trackPublications: new Map(),
    getTrackPublication: () => undefined,
    setMicrophoneEnabled: async () => {},
    setCameraEnabled: async () => {},
    setScreenShareEnabled: async () => {},
    setAttributes: async () => {},
    on() {
      return this;
    },
    off() {
      return this;
    },
  };
  activeSpeakers: unknown[] = [];
  canPlaybackAudio = true;
  state = "disconnected";
  constructor(_?: unknown) {}
  on(name: string, listener: Listener) {
    (
      this.listeners.get(name) ?? this.listeners.set(name, new Set()).get(name)!
    ).add(listener);
    return this;
  }
  off(name: string, listener: Listener) {
    this.listeners.get(name)?.delete(listener);
    return this;
  }
  say(name: string, ...args: unknown[]) {
    for (const listener of [...(this.listeners.get(name) ?? [])])
      listener(...args);
  }
  async connect() {
    if (!reachable) throw new Error("offline");
    this.state = "connected";
    rooms.add(this);
  }
  async disconnect() {
    rooms.delete(this);
    this.state = "disconnected";
  }
  async startAudio() {}
  registerTextStreamHandler() {}
  unregisterTextStreamHandler() {}
}
