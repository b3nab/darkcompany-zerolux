import { useEffect, useRef, useState } from "react";
import { errorMessage, kernelUrl } from "./client";
import {
  extensionsNotice,
  runAction,
  useActions,
  useKernelList,
} from "./extensions";
import { listenUi } from "./extension-ui";

/** The official extension that turns speech into text and gives agents their voices. */
export const VOICE = "zerolux.voice";

/** An agent's voice, as it was described. */
export interface Voice {
  actor_id: string;
  /** How it sounds, in English. */
  description: string;
  /** The language it speaks best. */
  language: string;
  created_at: number;
}

/** A piece of speech, its audio in base64. */
export interface Speech {
  audio: string;
  type: string;
  language: string;
  seconds: number;
}

/** One of the voices proposed for an agent, saying a greeting. */
export interface VoiceProposal {
  id: string;
  audio: string;
  type: string;
}

const voice = <T>(
  name: string,
  input: Record<string, unknown>,
  kernel: string,
  signal?: AbortSignal,
) => runAction(VOICE, name, input, kernel, signal) as Promise<T>;

/** A recording's bytes in base64: React Native's Blob gives them only to a FileReader. */
export async function blobBase64(audio: Blob) {
  if (typeof audio.arrayBuffer !== "function")
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result);
        resolve(url.slice(url.indexOf(",") + 1));
      };
      reader.onerror = () => reject(new Error("The recording can't be read"));
      reader.readAsDataURL(audio);
    });
  const bytes = new Uint8Array(await audio.arrayBuffer());
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/**
 * How far a standard voice is prepared on the kernel's computer, in bytes; once its
 * preparation stopped, why, in a sentence.
 */
export interface VoicePreparation {
  done: number;
  total: number;
  error?: string | null;
}

/**
 * A language's standard voice: true once ready, how far while it is prepared (or why it
 * stopped), false before. A language without one is not there.
 */
export type StandardVoice = boolean | VoicePreparation;

export interface VoiceInventory {
  voices: Voice[];
  /** The standard voice of each language that has one. Older extensions have no presets. */
  defaults?: Record<string, StandardVoice>;
}

/** What Voice has: read by every view that shows it, and by a reading that waits for a voice. */
export const readVoices = (kernel: string) =>
  voice<VoiceInventory>("voices", {}, kernel);

/** A standard voice being prepared now, and how far: not ready, and not stopped. */
export const preparing = (state?: StandardVoice) =>
  typeof state === "object" && !state.error ? state : undefined;

/** How much of a voice being prepared is there, in whole percent. */
export const prepared = ({ done, total }: VoicePreparation) =>
  total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0;

/** What a reading waits for while it is prepared, as every app names it. */
export const standardVoiceLabel = "Standard voice";

/** A voice the line waits for, as every app shows it: what it is, and how far. */
export const preparingText = (preparation: VoicePreparation) =>
  `${standardVoiceLabel} · ${prepared(preparation)}%`;

/**
 * Whether the workspace has the voice, the agents that have one and its standard voices: read
 * again when extensions change, when a voice is chosen or forgotten, and as a standard voice is
 * prepared.
 */
export function useVoice(kernel = kernelUrl(), enabled = true) {
  const { actions } = useActions(kernel, enabled);
  const available = Boolean(
    actions?.some((a) => a.extension === VOICE && a.name === "transcribe"),
  );
  const listed = Boolean(
    actions?.some((a) => a.extension === VOICE && a.name === "voices"),
  );
  const { items, error, reload } = useKernelList(readVoices, kernel, listed);
  useEffect(() => {
    if (!listed) return;
    return listenUi((notice) => {
      if (
        notice.type === "extension.event" &&
        (notice.event === `${VOICE}/voices_changed` ||
          notice.event === `${VOICE}/changed`)
      )
        void reload();
    });
  }, [listed, reload]);
  return {
    available,
    voices: items?.voices,
    defaults: items?.defaults,
    error,
    reload,
  };
}

/** What was said in a recording, as text, with the workspace's names written right. */
export const transcribe = async (
  audio: Blob,
  kernel = kernelUrl(),
  signal?: AbortSignal,
) =>
  (
    await voice<{ text: string }>(
      "transcribe",
      { audio: await blobBase64(audio) },
      kernel,
      signal,
    )
  ).text;

/**
 * The workspace's transcription model, loaded while someone speaks: asked as a microphone
 * opens, and nothing waits on it or fails with it.
 */
export const prepareVoice = (kernel = kernelUrl()) =>
  voice("prepare", {}, kernel).then(
    () => undefined,
    () => undefined,
  );

/** A microphone as a client records with it: one recording at a time. */
export interface Recorder {
  start(): Promise<void>;
  /** Ends the recording and gives its audio. */
  stop(): Promise<Blob | undefined>;
  /** Drops the recording. */
  cancel(): unknown;
}

export class MicrophoneAccessBlocked extends Error {
  constructor(cause?: unknown) {
    super("Microphone access is blocked for ZeroLux.", { cause });
  }
}

/** Only a failure before recording can be retried without replaying work. */
export interface VoiceIssue {
  message: string;
  microphoneBlocked?: boolean;
  retry?: () => void;
  dismiss: () => void;
}

export interface VoiceTargets {
  /** What was dictated, for the box. */
  write: (said: string) => void;
  /** Whether the workspace transcribes. */
  transcription: boolean;
  /**
   * Where the box's recordings wait until they are in words: kept by the client, so a
   * failure, or the app closed meanwhile, loses none of them. The same for the same box.
   */
  hold?: HeldRecordings;
}

/** A recording not in words yet. */
export interface HeldRecording {
  id: string;
  audio: Blob;
}

/** A box's recordings not in words yet, oldest first, kept until each goes. */
export interface HeldRecordings {
  all(): Promise<HeldRecording[]>;
  keep(audio: Blob): Promise<void>;
  drop(id: string): Promise<void>;
}

/** Recordings held as long as the view lasts: where a client keeps none, or cannot now. */
export function heldInMemory(): HeldRecordings & { size(): number } {
  const held: HeldRecording[] = [];
  let made = 0;
  return {
    size: () => held.length,
    all: async () => [...held],
    keep: async (audio) => void held.push({ id: `${++made}`, audio }),
    async drop(id) {
      const at = held.findIndex((one) => one.id === id);
      if (at >= 0) held.splice(at, 1);
    },
  };
}

/** Dictated words after what the box holds. */
export const dictated = (text: string, said: string) =>
  text.trim() ? `${text.trimEnd()} ${said}` : said;

/**
 * A recording's words, written in the box. A failure throws and leaves the box as it was.
 */
export async function spoken(
  audio: Blob,
  { write, transcription }: VoiceTargets,
  kernel = kernelUrl(),
) {
  if (!transcription) return;
  const said = (await transcribe(audio, kernel)).trim();
  if (said) write(said);
}

// Each held recording is taken once at a time, wherever its box shows.
const taking = new Set<string>();

/**
 * A box's held recordings, oldest first, each written in the box as `spoken` says, let go
 * once in words. A failure throws and keeps it, and those after it, to go later; so does a
 * workspace that does not transcribe, or not yet as far as the box knows.
 */
export async function spokenHeld(
  hold: HeldRecordings,
  targets: VoiceTargets,
  kernel = kernelUrl(),
) {
  if (!targets.transcription) return;
  for (const one of await hold.all()) {
    if (taking.has(one.id)) continue;
    taking.add(one.id);
    try {
      await spoken(one.audio, targets, kernel);
    } finally {
      taking.delete(one.id);
    }
    // One written and still held would be written twice: as good as gone if it cannot be
    // dropped.
    await hold.drop(one.id).catch(() => undefined);
  }
}

/** The quietest and the loudest the microphone's level is drawn between, in dBFS. */
const QUIET = -55;
const LOUD = -10;

/**
 * How loud the microphone hears now, from its level in dBFS (-160 to 0, as iOS, Android and a
 * browser's analyser give it), as a bar's height from 0 to 1: speech fills it, silence keeps it
 * at the floor.
 */
export const audioLevel = (db: number) =>
  Math.min(1, Math.max(0, (db - QUIET) / (LOUD - QUIET)));

/** How long a press on Dictate lasts before its release ends the recording. */
export const HOLD_MS = 300;

/**
 * Whether releasing Dictate ends the recording: after a hold, as a walkie-talkie; after any
 * press that came while it was recording. A tap that started it keeps it going.
 */
export const endsOnRelease = (
  press: { at: number; recording: boolean },
  now = Date.now(),
) => press.recording || now - press.at >= HOLD_MS;

let processingVoiceInputs = 0;
/** Processing may outlive its composer when the person opens another chat. */
export const voiceInputProcessing = () => processingVoiceInputs > 0;

/**
 * Dictating into a composer: whether it records, `transcribing` until the text comes
 * (seconds the first time), and what went wrong, in a sentence. A tap starts recording until
 * a press ends it; a hold records until it is released.
 */
export function useVoiceInput(
  recorder: Recorder,
  targets: VoiceTargets,
  kernel = kernelUrl(),
) {
  const [dictating, setDictating] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [failure, setFailure] = useState<{
    message: string;
    blocked?: boolean;
    /** Recordings wait to go: trying again takes them. */
    held?: boolean;
  }>();
  // Where a recording waits when the client keeps none, or cannot keep it now.
  const [memory] = useState(heldInMemory);
  const dismiss = () => setFailure(undefined);
  // Whether it records now, for a release that comes before the next render.
  const recording = useRef<"starting" | "on">(undefined);
  const processing = useRef(0);
  const pressed = useRef({ at: 0, recording: false });
  // Ended while the microphone was still starting: it ends as soon as it records.
  const ending = useRef(false);
  const start = async () => {
    if (recording.current || processing.current) return;
    dismiss();
    recording.current = "starting";
    ending.current = false;
    try {
      await recorder.start();
    } catch (e) {
      if (recording.current === "starting") {
        recording.current = undefined;
        setFailure({
          message: errorMessage(e),
          blocked: e instanceof MicrophoneAccessBlocked,
        });
      }
      return;
    }
    // Dropped while starting: nothing is kept.
    if (recording.current !== "starting") return void recorder.cancel();
    recording.current = "on";
    // Warm the model while recording, never for a microphone that could not open.
    if (targets.transcription) void prepareVoice(kernel);
    setDictating(true);
    if (ending.current) void finish();
  };
  // What is recorded is held before it is turned into words, then goes with those held
  // before it, in order; one that fails waits, held, to go later.
  const take = async (recorded?: () => Promise<void>) => {
    processing.current++;
    processingVoiceInputs++;
    setTranscribing(targets.transcription);
    try {
      await recorded?.();
      if (targets.hold) await spokenHeld(targets.hold, targets, kernel);
      await spokenHeld(memory, targets, kernel);
    } catch (e) {
      setFailure({ message: errorMessage(e), held: true });
    } finally {
      processing.current--;
      processingVoiceInputs--;
      setTranscribing(false);
    }
  };
  // What the box held when it last closed goes as soon as it opens again, and the workspace
  // is known to transcribe.
  const hold = targets.hold;
  const transcription = targets.transcription;
  useEffect(() => {
    if (hold && transcription) void take();
    // `take` reads the targets as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold, transcription]);
  const finish = async () => {
    const now = recording.current;
    if (now === "starting") ending.current = true;
    if (now !== "on") return;
    recording.current = undefined;
    setDictating(false);
    await take(async () => {
      const audio = await recorder.stop();
      if (!audio) return;
      const kept = await targets.hold?.keep(audio).then(
        () => true,
        () => false,
      );
      if (!kept) await memory.keep(audio);
    });
  };
  const issue: VoiceIssue | undefined = failure && {
    message: failure.message,
    microphoneBlocked: failure.blocked,
    dismiss,
    retry: failure.held
      ? () => {
          dismiss();
          void take();
        }
      : () => void start(),
  };
  return {
    dictating,
    transcribing,
    issue,
    /**
     * Includes opening the microphone, saving audio and transcribing, and a recording held
     * only by this view.
     */
    pending: () =>
      !!recording.current || processing.current > 0 || memory.size() > 0,
    start,
    finish,
    discard() {
      recording.current = undefined;
      setDictating(false);
      void recorder.cancel();
    },
    /** Dictate pressed: it records at once, or ends what records. */
    press() {
      pressed.current = { at: Date.now(), recording: !!recording.current };
      if (!recording.current) void start();
    },
    release() {
      if (endsOnRelease(pressed.current)) void finish();
    },
  };
}

/**
 * A text said by an agent's own voice, a sentence or a few at a time: each piece is made
 * while the one before it plays. Playing is the client's.
 */
export async function* readAloud(
  actorId: string,
  text: string,
  signal?: AbortSignal,
  kernel = kernelUrl(),
) {
  const { sentences } = await voice<{ sentences: string[] }>(
    "sentences",
    { text },
    kernel,
    signal,
  );
  const say = (sentence?: string) => {
    if (!sentence) return undefined;
    const speech = voice<Speech>(
      "speak",
      { actor_id: actorId, text: sentence },
      kernel,
      signal,
    );
    // Stopped before it plays, it fails unheard.
    speech.catch(() => undefined);
    return speech;
  };
  let next = say(sentences[0]);
  for (let at = 1; next; at++) {
    const piece = await next;
    next = say(sentences[at]);
    yield piece;
  }
}

/** What an agent says to be heard: a greeting in the language its voice speaks best. */
export const voiceGreeting = (name: string, language: string) =>
  language === "it" ? `Ciao, sono ${name}.` : `Hi, I'm ${name}.`;

/** Three voices for an agent from a description of it in English, each saying a greeting. */
export const designVoice = (
  actorId: string,
  description: string,
  language?: string,
  kernel = kernelUrl(),
) =>
  voice<{ proposals: VoiceProposal[] }>(
    "design",
    { actor_id: actorId, description, ...(language ? { language } : {}) },
    kernel,
  ).then((r) => r.proposals);

/** One of the proposals becomes the agent's voice. */
export const chooseVoice = async (
  actorId: string,
  proposal: string,
  kernel = kernelUrl(),
) => {
  const { voice: chosen } = await voice<{ voice: Voice }>(
    "choose",
    { actor_id: actorId, proposal },
    kernel,
  );
  extensionsNotice();
  return chosen;
};

/** The agent goes back to having no voice. */
export const forgetVoice = async (actorId: string, kernel = kernelUrl()) => {
  await voice("forget", { actor_id: actorId }, kernel);
  extensionsNotice();
};
