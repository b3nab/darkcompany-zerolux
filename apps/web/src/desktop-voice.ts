import { useEffect, useSyncExternalStore } from "react";
import { errorMessage, MicrophoneAccessBlocked } from "@zerolux/chat";
import type { Harness, Recorder, VoiceLine } from "@zerolux/chat";
import { desktopConnection } from "./desktop";

/**
 * The voice line in the desktop app, from any app: the app holds its key for every app and
 * shows it in a pill over the other apps while no window of it is in front; the pill records
 * for the line then, because a window out of sight may not hear the microphone.
 */

/** Which key the desktop holds for every app, and which it could not hold, and why. */
interface HostKeys {
  held?: string | null;
  failed?: { keys: string; error: string } | null;
}

/** The line as the pill shows it: what its row shows, and what can be done there. */
export interface PillView {
  /** What it does, in one sign. */
  sign: "ready" | "hears" | "works" | "speaks" | "quiet" | "failed" | "done";
  /** Whom it speaks for or to. */
  who?: { agent?: string; harness?: Harness; title: string };
  label: string;
  live?: boolean;
  text?: string;
  failed: boolean;
  /** How far the voice it waits for is prepared, in percent: its words say it too. */
  preparing?: number;
  count: number;
  keys: string;
  quiet: boolean;
  handsFree: boolean;
  canSkip: boolean;
  canQuiet: boolean;
}

/** What the pill asks of the line. */
export type PillAction =
  | "press"
  | "release"
  | "skip"
  | "silence"
  | "resume"
  | "handsFree"
  | "off";

/** What the pill tells the line: an action, a recording, how loud it hears. */
type FromPill =
  | { kind: "act"; action: PillAction }
  | {
      kind: "mic";
      id: number;
      ok: boolean;
      audio?: string;
      type?: string;
      error?: string;
      blocked?: boolean;
    }
  | { kind: "level"; level: number };

/** What the line's window hears from the host: the key it holds, the key, and the pill. */
type FromHost = ({ kind: "keys" } & HostKeys) | FromPill;

type MicAsk = { kind: "mic"; id: number; action: "start" | "stop" | "cancel" };

/** What the pill hears: the line to show, and what is asked of its microphone. */
export type ToPill = { kind: "state"; state: PillView } | MicAsk;

type ToHost =
  | { kind: "state"; on: boolean; state: PillView | null }
  | { kind: "keys"; keys: string }
  | MicAsk;

const toHost = (message: ToHost) =>
  import("@tauri-apps/api/core").then(({ invoke }) =>
    invoke<HostKeys>("voice_line", { message }),
  );

/** From the pill to the line's window, through the host. */
export const toLine = (message: FromPill) =>
  import("@tauri-apps/api/core").then(({ invoke }) =>
    invoke("voice_pill", { message }),
  );

let keys: HostKeys = {};
const keysHeard = new Set<() => void>();
function setKeys(next: HostKeys) {
  keys = { held: next.held, failed: next.failed };
  keysHeard.forEach((listen) => listen());
}

/** The key the desktop holds for every app, as it last said. */
export const useHostKeys = () =>
  useSyncExternalStore(
    (listen) => {
      keysHeard.add(listen);
      return () => void keysHeard.delete(listen);
    },
    () => keys,
    () => keys,
  );

/** Bytes as text, and back: a recording crosses the desktop as base64. */
export async function toBase64(audio: Blob) {
  const bytes = new Uint8Array(await audio.arrayBuffer());
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
export const fromBase64 = (text: string, type?: string) =>
  new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], { type });

/**
 * A microphone in the desktop's pill, for the line while its window is out of sight. Opening
 * it is given `wait` milliseconds: a pill that never hears says so instead of listening forever.
 */
export function pillMicrophone(
  send: (message: ToHost) => Promise<unknown> = toHost,
  wait = 8000,
) {
  let next = 0;
  let loud = -160;
  const asked = new Map<
    number,
    {
      resolve: (reply: Extract<FromHost, { kind: "mic" }>) => void;
      reject: (error: unknown) => void;
    }
  >();
  function ask(action: "start" | "stop") {
    const id = ++next;
    return new Promise<Extract<FromHost, { kind: "mic" }>>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          asked.delete(id);
          void send({ kind: "mic", id, action: "cancel" }).catch(() => {});
          reject(
            new Error(
              "The microphone is not available while ZeroLux is behind.",
            ),
          );
        }, wait);
        asked.set(id, {
          resolve: (reply) => {
            clearTimeout(timer);
            resolve(reply);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        send({ kind: "mic", id, action }).catch((error: unknown) => {
          asked.delete(id);
          clearTimeout(timer);
          reject(error);
        });
      },
    ).then((reply) => {
      if (reply.ok) return reply;
      throw reply.blocked
        ? new MicrophoneAccessBlocked(reply.error)
        : new Error(reply.error ?? "The microphone could not be opened.");
    });
  }
  const recorder: Recorder & {
    level(): number;
    hear(message: FromHost): void;
  } = {
    async start() {
      loud = -160;
      await ask("start");
    },
    async stop() {
      const reply = await ask("stop");
      loud = -160;
      return reply.audio === undefined
        ? undefined
        : fromBase64(reply.audio, reply.type);
    },
    cancel() {
      loud = -160;
      void send({ kind: "mic", id: ++next, action: "cancel" }).catch(() => {});
    },
    /** How loud the pill hears, in dBFS. */
    level: () => loud,
    hear(message) {
      if (message.kind === "level") loud = message.level;
      else if (message.kind === "mic") {
        const waiting = asked.get(message.id);
        asked.delete(message.id);
        waiting?.resolve(message);
      }
    },
  };
  return recorder;
}

/**
 * The pill's side: answers what the line asks of its microphone with a recording opened, ended
 * with its audio, or dropped; how loud it hears every `every` milliseconds while it records.
 */
export function answerMicrophone(
  recorder: {
    start(): Promise<void>;
    stop(): Promise<Blob | undefined>;
    cancel(): unknown;
    /** In dBFS. */
    level(): number;
  },
  send: (message: FromPill) => Promise<unknown> = toLine,
  every = 50,
) {
  let ticking: ReturnType<typeof setInterval> | undefined;
  const still = () => {
    clearInterval(ticking);
    ticking = undefined;
  };
  const failed = (id: number, error: unknown) =>
    send({
      kind: "mic",
      id,
      ok: false,
      error: errorMessage(error),
      blocked: error instanceof MicrophoneAccessBlocked || undefined,
    });
  return async ({ id, action }: MicAsk) => {
    if (action === "cancel") {
      still();
      recorder.cancel();
      return;
    }
    if (action === "start") {
      try {
        await recorder.start();
      } catch (error) {
        await failed(id, error);
        return;
      }
      still();
      ticking = setInterval(
        () =>
          void send({ kind: "level", level: recorder.level() }).catch(() => {}),
        every,
      );
      await send({ kind: "mic", id, ok: true });
      return;
    }
    still();
    try {
      const audio = await recorder.stop();
      await send({
        kind: "mic",
        id,
        ok: true,
        ...(audio && { audio: await toBase64(audio), type: audio.type }),
      });
    } catch (error) {
      await failed(id, error);
    }
  };
}

let made: ReturnType<typeof pillMicrophone> | undefined;
/** The pill's microphone, for this window's line: in the desktop app only. */
export const pillMic = () =>
  desktopConnection() ? (made ??= pillMicrophone()) : undefined;

// The line this window owns, for what the host asks of it.
let owned: VoiceLine | undefined;
let listening = false;

/** What the host tells this window: its key, the pill's actions and recordings. */
export function hearHost(message: FromHost, line = owned) {
  if (message.kind === "keys") return setKeys(message);
  if (message.kind === "mic" || message.kind === "level")
    return pillMic()?.hear(message);
  if (!line) return;
  switch (message.action) {
    case "press":
      return line.press();
    case "release":
      return line.release();
    case "skip":
      return line.skip();
    case "silence":
      return void line.silence();
    case "resume":
      return line.resume();
    case "handsFree":
      return line.setHandsFree(!line.getSnapshot().handsFree);
    case "off":
      return line.setOn(false);
  }
}

function listen() {
  if (listening) return;
  listening = true;
  void import("@tauri-apps/api/webviewWindow")
    .then(({ getCurrentWebviewWindow }) =>
      getCurrentWebviewWindow().listen<FromHost>("zerolux-voice", (event) =>
        hearHost(event.payload),
      ),
    )
    .catch(() => {
      listening = false;
    });
}

/**
 * This window's line in the desktop: it answers the key held in any app, tells the host its
 * key, and, while on, what the pill shows; on, it is the one line of the app.
 */
export function useDesktopVoice(
  line: VoiceLine | undefined,
  hold: string,
  view: PillView | undefined,
) {
  const desktop = !!desktopConnection();
  useEffect(() => {
    if (!desktop || !line) return;
    listen();
    owned = line;
    return () => {
      if (owned === line) owned = undefined;
    };
  }, [desktop, line]);
  useEffect(() => {
    if (desktop)
      void toHost({ kind: "keys", keys: hold }).then(setKeys, () => {});
  }, [desktop, hold]);
  const shown = view ? JSON.stringify(view) : "";
  useEffect(() => {
    if (!desktop || !line) return;
    void toHost({
      kind: "state",
      on: !!shown,
      state: shown ? (JSON.parse(shown) as PillView) : null,
    }).catch(() => {});
  }, [desktop, line, shown]);
  // A window that goes takes its line out of the pill.
  useEffect(
    () => () => {
      if (desktop && line)
        void toHost({ kind: "state", on: false, state: null }).catch(() => {});
    },
    [desktop, line],
  );
}
