import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  audioLevel,
  browserSpeech,
  createVoiceLine,
  createVoiceReader,
  kernelUrl,
  useVoice,
  VoiceLineContext,
  voiceLineSessions,
} from "@zerolux/chat";
import type {
  Chat,
  DiscoveredSession,
  RecordOf,
  VoiceLine,
} from "@zerolux/chat";
import type { Actor } from "./api";
import { playSpeech } from "./read-aloud";
import { useRecorder } from "./recorder";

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
  screen?: RecordOf;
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
      readFor,
    });
    setLine(made);
    shown = made;
    return () => {
      if (shown === made) shown = undefined;
      made.close();
      setLine(undefined);
    };
  }, [reader, level, workspace, person]);
  // The workspace as the line knows it: its sessions, the requests still waiting, the only
  // ones it reads of all that were ever asked, and the session on the screen. Made again only
  // when one of those changes, and told again only when what it makes is different.
  const sessions = useMemo(
    () =>
      voiceLineSessions({
        sessions: chat.sessions,
        outputs: chat.outputs,
        actors,
        me: person,
        natives,
      }),
    [chat.sessions, chat.outputs, actors, person, natives],
  );
  const waiting = useMemo(
    () => chat.approvals.filter((approval) => approval.status === "pending"),
    [chat.approvals],
  );
  const { sessionId, native } = screen ?? {};
  const world = useMemo(
    () =>
      JSON.stringify({
        sessions,
        approvals: waiting,
        screen: sessionId === undefined ? undefined : { sessionId, native },
      }),
    [sessions, waiting, sessionId, native],
  );
  useEffect(() => line?.update(JSON.parse(world)), [line, world]);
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
