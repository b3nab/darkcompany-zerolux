// livekit-client for the design: a room that is live at once and says what the design's kernel says.
export * from "../../../packages/chat/node_modules/livekit-client/dist/livekit-client.esm.mjs";
export { RoomEvent } from "../../../packages/chat/node_modules/livekit-client/dist/livekit-client.esm.mjs";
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
/** An agent brought into the meeting comes a little later. */
export const coming = (name: string, after = 5000) =>
  setTimeout(
    () => rooms.forEach((room) => room.met && room.comes(name)),
    after,
  );
/** How many rooms this window is in: none, once one has left. */
(globalThis as any).inRooms = () =>
  [...rooms].filter((room) => room.met).length;
/** The line to the kernel goes, or comes back. */
export function line(up: boolean) {
  reachable = up;
  if (!up) for (const room of [...rooms]) room.say("disconnected");
}
let reachable = true;
/** A camera or a screen, played where it is attached. */
class Shown {
  constructor(public stream: MediaStream) {}
  attach(element: HTMLVideoElement) {
    element.srcObject = this.stream;
  }
  detach(element: HTMLVideoElement) {
    element.srcObject = null;
  }
}
/** A picture as somebody's screen. */
const pictured = (address: string) => {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 800;
  const image = new Image();
  const draw = () => canvas.getContext("2d")!.drawImage(image, 0, 0, 1280, 800);
  image.onload = () => {
    draw();
    setInterval(draw, 1000);
  };
  // The page takes images only from itself, and the kernel's `fetch` is the design's own.
  void fetch(address)
    .then((answer) => answer.blob())
    .then((blob) => (image.src = URL.createObjectURL(blob)));
  return canvas.captureStream(2);
};
/** What the design's address asks of the meeting: how many are in it, what they do. */
const asked = () => new URLSearchParams(location.search);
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
    shows: new Map<string, Shown>(),
    getTrackPublication(source: string) {
      const track = this.shows.get(source);
      return track && { isMuted: false, videoTrack: track };
    },
    setMicrophoneEnabled: async (on: boolean) => {
      this.localParticipant.isMicrophoneEnabled = on;
      this.say("trackMuted");
    },
    // The person's own camera and screen: nothing leaves the page.
    setCameraEnabled: async (on: boolean) => this.show("camera", on),
    setScreenShareEnabled: async (on: boolean) => this.show("screen_share", on),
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
  async show(source: "camera" | "screen_share", on: boolean) {
    const me = this.localParticipant;
    const now = me.shows.get(source)?.stream;
    for (const one of now?.getTracks() ?? []) one.stop();
    me.shows.delete(source);
    if (on) {
      const stream =
        source === "camera"
          ? await navigator.mediaDevices.getUserMedia({ video: true })
          : await navigator.mediaDevices.getDisplayMedia({ video: true });
      me.shows.set(source, new Shown(stream));
      // Stopped from the browser's own bar.
      stream.getVideoTracks()[0]!.onended = () => void this.show(source, false);
    }
    if (source === "camera") me.isCameraEnabled = on;
    else me.isScreenShareEnabled = on;
    this.say("localTrackPublished");
  }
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
  met = false;
  async connect(url?: string) {
    if (!reachable) throw new Error("offline");
    this.state = "connected";
    rooms.add(this);
    if (url === "ws://meeting") this.meet();
    // One called again: whoever it has comes back to it.
    if (url === "ws://again") this.met = true;
  }
  comes(name: string) {
    if (this.remoteParticipants.has(name)) return;
    this.remoteParticipants.set(name, {
      ...this.localParticipant,
      identity: `${name}:1`,
      attributes: {},
      isSpeaking: false,
      isMicrophoneEnabled: true,
      trackPublications: new Map(),
      shows: new Map(),
    });
    this.say("participantConnected");
  }
  /** What is said in the design's meeting, over and over. */
  meet() {
    this.met = true;
    (window as any).met = ((window as any).met ?? 0) + 1;
    const want = asked();
    const here = [
      "marta",
      "zero",
      "nabu",
      "flux",
      "luca",
      "vega",
      "sara",
      "leo",
    ];
    for (const name of here.slice(0, Number(want.get("people") ?? 4) - 1))
      this.comes(name);
    if (want.has("screen"))
      this.remoteParticipants
        .get("marta")
        ?.shows.set("screen_share", new Shown(pictured("/design-screen.png")));
    if (want.has("hand"))
      this.remoteParticipants.get("marta")!.attributes.hand = "raised";
    if (want.has("quiet"))
      this.remoteParticipants.get("nabu")!.isMicrophoneEnabled = false;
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
        const p = this.remoteParticipants.get(who);
        if (!p) continue;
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
