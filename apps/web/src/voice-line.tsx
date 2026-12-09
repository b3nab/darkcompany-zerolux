import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";
import {
  audioLevel,
  browserSpeech,
  createVoiceLine,
  createVoiceReader,
  kernelUrl,
  useVoice,
  voiceLineSessions,
} from "@zerolux/chat";
import type {
  Chat,
  DiscoveredSession,
  RecordOf,
  VoiceLine,
  VoiceLineState,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { playSpeech } from "./read-aloud";
import { useRecorder } from "./recorder";

const LineContext = createContext<VoiceLine | undefined>(undefined);
// How loud the line's microphone hears, from 0 to 1.
const LevelContext = createContext<() => number>(() => 0);

/** The language the line reads in: this browser's. */
export const lineLocale = () => globalThis.navigator?.language || "en";

// The line of the workspace this window shows, for whoever turns it on from outside a view.
let shown: VoiceLine | undefined;

/**
 * Turns the voice line on or off, or the other way round without a value: one function for
 * the desktop app, with no view to know.
 */
export function voiceLine(on?: boolean) {
  if (!shown) return;
  if (on === undefined) shown.toggle();
  else shown.setOn(on);
}

/**
 * The voice line of a workspace for the person signed in: one reader, queue and microphone
 * for every view, made again when either changes.
 */
export function VoiceLineProvider({
  chat,
  workspace,
  person,
  actors = [],
  natives,
  screen,
  children,
}: {
  chat: Chat;
  workspace?: string;
  person?: string;
  actors?: Actor[];
  /** The harnesses' own sessions in the project's folders. */
  natives?: DiscoveredSession[];
  /** The session on the screen. */
  screen?: RecordOf;
  children: ReactNode;
}) {
  // The agents' voices and the standard ones, read at the start of each reading.
  const voice = useVoice(kernelUrl(), !!person);
  const inventory = useRef(voice);
  inventory.current = voice;
  const [reader] = useState(() =>
    createVoiceReader({
      device: browserSpeech(),
      play: playSpeech,
      capabilities: () => inventory.current,
    }),
  );
  // The chat and the microphone as they are now, not as they were when the line was made.
  const latest = useRef(chat);
  latest.current = chat;
  const mic = useRecorder();
  const microphone = useRef(mic);
  microphone.current = mic;
  const [line, setLine] = useState<VoiceLine>();
  const [level] = useState(() => () => audioLevel(microphone.current.level()));
  useEffect(() => {
    if (!workspace || !person) return;
    const made = createVoiceLine({
      reader,
      recorder: {
        start: () => microphone.current.start(),
        stop: () => microphone.current.stop(),
        cancel: () => microphone.current.cancel(),
      },
      chat: {
        input: (...args) => latest.current.input(...args),
        decide: (...args) => latest.current.decide(...args),
        answer: (...args) => latest.current.answer(...args),
      },
      storage: localStorage,
      workspace: `${kernelUrl()} ${workspace}`,
      person,
      locale: lineLocale(),
      level,
    });
    setLine(made);
    shown = made;
    return () => {
      if (shown === made) shown = undefined;
      made.close();
      setLine(undefined);
    };
  }, [reader, level, workspace, person]);
  // The workspace as the line knows it, told again when anything of it changes.
  const world = JSON.stringify({
    sessions: voiceLineSessions({
      sessions: chat.sessions,
      outputs: chat.outputs,
      actors,
      me: person,
      natives,
    }),
    approvals: chat.approvals,
    screen,
  });
  useEffect(() => line?.update(JSON.parse(world)), [line, world]);
  return (
    <LineContext.Provider value={line}>
      <LevelContext.Provider value={level}>{children}</LevelContext.Provider>
    </LineContext.Provider>
  );
}

export const useLine = () => useContext(LineContext);
export const useLineLevel = () => useContext(LevelContext);

/**
 * A session's Read aloud on this device: its mode, and how to change it; none without the
 * line.
 */
export function useReadAloud(session: RecordOf & { own?: boolean }) {
  const line = useLine();
  // A choice read or made draws it again.
  useLineState((state) => state.choices);
  return (
    line && {
      mode: line.mode(session),
      set: (mode: Parameters<VoiceLine["setMode"]>[1]) =>
        void line.setMode(session, mode),
    }
  );
}

const never = () => () => {};
/** A part of the line's state: a view redraws only when that part changes. */
export function useLineState<T>(pick: (state: VoiceLineState) => T) {
  const line = useLine();
  const read = () => (line ? pick(line.getSnapshot()) : undefined);
  return useSyncExternalStore(line?.subscribe ?? never, read, read);
}

/**
 * Listen for the texts of one place (a session's key, or a chat's): whether each reads now,
 * what failed reading it, and how to read or stop it.
 */
export function useListen(place: string) {
  const line = useLine();
  const reading = useLineState((state) => state.reading);
  const failed = useLineState((state) => state.failed);
  if (!line) return undefined;
  return (key: string, text: string, actorId?: string | null) => ({
    reading: reading?.session === place && reading.key === key,
    error:
      failed?.session === place && failed.key === key
        ? failed.error
        : undefined,
    toggle: () =>
      line.listen({
        session: place,
        key,
        text,
        locale: lineLocale(),
        actorId: actorId ?? undefined,
      }),
  });
}
