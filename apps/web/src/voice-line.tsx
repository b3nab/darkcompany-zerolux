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
  createVoiceLine,
  createVoiceReader,
  kernelUrl,
  useVoice,
  VoiceLineContext,
  useVoiceLineWorld,
  useVoiceStreams,
} from "@zerolux/chat";
import type {
  Chat,
  DiscoveredSession,
  ScreenRecord,
  VoiceLine,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { pillMic } from "./desktop-voice";
import { playSpeech } from "./read-aloud";
import { useRecorder } from "./recorder";
import { heldRecordings } from "./draft-files";

// How loud the line's microphone hears, from 0 to 1.
const LevelContext = createContext<() => number>(() => 0);
const idle = () => () => {};

/** The language the line reads in: this browser's. */
const lineLocale = () => globalThis.navigator?.language || "en";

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
  readFor,
  children,
}: {
  chat: Chat;
  workspace?: string;
  person?: string;
  actors?: Actor[];
  /** The harnesses' own sessions in the project's folders. */
  natives?: DiscoveredSession[];
  /** The session on the screen. */
  screen?: ScreenRecord;
  /** How long words heard stay on screen before they go; the line's own by default. */
  readFor?: (text: string) => number;
  children: ReactNode;
}) {
  // The agents' voices and the standard ones, read at the start of each reading.
  const voice = useVoice(kernelUrl(), !!person);
  const inventory = useRef(voice);
  inventory.current = voice;
  const [reader] = useState(() =>
    createVoiceReader({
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
  // In the desktop, with this window behind other apps, the pill over them records instead.
  const [recording] = useState(() => {
    let pill: ReturnType<typeof pillMic>;
    return {
      choose: () => (pill = document.hasFocus() ? undefined : pillMic()),
      now: () => pill ?? microphone.current,
    };
  });
  const [level] = useState(() => () => audioLevel(recording.now().level()));
  useEffect(() => {
    if (!workspace || !person) return;
    const made = createVoiceLine({
      reader,
      recorder: {
        start: () => {
          recording.choose();
          return recording.now().start();
        },
        stop: () => recording.now().stop(),
        cancel: () => recording.now().cancel(),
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
      readFor,
      hold: heldRecordings,
    });
    setLine(made);
    return () => {
      made.close();
      setLine(undefined);
    };
  }, [reader, level, workspace, person]);
  // While it listens it needs every session's words as they come; else what the window holds.
  const on = () => !!line?.getSnapshot().on;
  const listening = useSyncExternalStore(line?.subscribe ?? idle, on, on);
  useVoiceLineWorld(line, {
    chat: useVoiceStreams(chat, listening),
    actors,
    person,
    natives,
    screen,
  });
  return (
    <VoiceLineContext value={line}>
      <LevelContext value={level}>{children}</LevelContext>
    </VoiceLineContext>
  );
}

export {
  useListen,
  useReadAloud,
  useVoiceLine as useLine,
  useVoiceLineState as useLineState,
} from "@zerolux/chat";
export const useLineLevel = () => useContext(LevelContext);
