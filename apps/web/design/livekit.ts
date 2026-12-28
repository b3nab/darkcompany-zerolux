// livekit-client for the design: a room that is live at once and says what the design's kernel says.
export * from "/private/tmp/zl-design-5/node_modules/.bun/livekit-client@2.22.3+27b84c9f76f9ec0d/node_modules/livekit-client/dist/livekit-client.esm.mjs";
export { RoomEvent } from "/private/tmp/zl-design-5/node_modules/.bun/livekit-client@2.22.3+27b84c9f76f9ec0d/node_modules/livekit-client/dist/livekit-client.esm.mjs";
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
    identity: "ben:1",
    isSpeaking: false,
    attributes: {} as Record<string, string>,
    isMicrophoneEnabled: true,
    isCameraEnabled: false,
    isScreenShareEnabled: false,
    trackPublications: new Map(),
    getTrackPublication: () => undefined,
    setMicrophoneEnabled: async (on: boolean) => {
      this.localParticipant.isMicrophoneEnabled = on;
      this.say("trackMuted");
    },
    setCameraEnabled: async () => {},
    setScreenShareEnabled: async () => {},
    setAttributes: async (set: Record<string, string>) => {
      Object.assign(this.localParticipant.attributes, set);
      this.say("participantAttributesChanged");
    },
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
  talk: ReturnType<typeof setTimeout>[] = [];
  async connect(url?: string) {
    if (!reachable) throw new Error("offline");
    this.state = "connected";
    rooms.add(this);
    if (url === "ws://meeting") this.meet();
  }
  /** What is said in the design's meeting, over and over. */
  meet() {
    (window as any).met = ((window as any).met ?? 0) + 1;
    for (const name of ["marta", "zero", "nabu"])
      this.remoteParticipants.set(name, {
        ...this.localParticipant,
        identity: `${name}:1`,
        attributes: {},
        isSpeaking: false,
        isMicrophoneEnabled: true,
        trackPublications: new Map(),
        getTrackPublication: () => undefined,
      });
    const said: [string, number, string][] = [
      ["marta", 3400, "So the page is ready, apart from the date."],
      [
        "zero",
        3800,
        "The build is ready too. It passed on both computers this morning.",
      ],
      ["marta", 1500, "Good."],
      [
        "nabu",
        4200,
        "With January 15 there are two weeks to try it with customers.",
      ],
      ["marta", 2600, "And with February 2 the phone app comes with it."],
      ["zero", 2900, "The phone is nine days behind the desktop."],
      ["marta", 3100, "Then I would wait for it. Ben, what do you think?"],
    ];
    let at = 900;
    const later = (ms: number, run: () => void) =>
      this.talk.push(setTimeout(run, ms));
    for (let round = 0; round < 12; round++)
      for (const [who, long, text] of said) {
        const p = this.remoteParticipants.get(who)!;
        later(at, () => {
          p.isSpeaking = true;
          this.say("activeSpeakersChanged");
        });
        later(at + long, () => {
          p.isSpeaking = false;
          this.say("activeSpeakersChanged");
        });
        later(at + 600, () =>
          this.streams.get("lk.transcription")?.(
            {
              info: { id: crypto.randomUUID(), attributes: {} },
              readAll: async () => text,
            },
            { identity: p.identity },
          ),
        );
        at += long + 500 + ((at * 7) % 900);
      }
    this.say("participantConnected");
  }
  async disconnect() {
    this.talk.forEach(clearTimeout);
    rooms.delete(this);
    this.state = "disconnected";
  }
  async startAudio() {}
  streams = new Map<string, Listener>();
  registerTextStreamHandler(name: string, take: Listener) {
    this.streams.set(name, take);
  }
  unregisterTextStreamHandler(name: string) {
    this.streams.delete(name);
  }
}
