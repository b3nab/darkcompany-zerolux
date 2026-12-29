import {
  useSyncExternalStore,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { AppState } from "react-native";
import { usePathname } from "expo-router";
import {
  createVoiceLine,
  createVoiceReader,
  useNativeSessions,
  useVoice,
  VoiceLineContext,
  useVoiceLineWorld,
  useVoiceStreams,
} from "@zerolux/chat";
import type { Actor, Chat, ScreenRecord, VoiceLine } from "@zerolux/chat";
import { readSaved, writeSaved } from "./saved";
import { savedStorage } from "./saved-storage";
import { playSpeech, useRecorder } from "./voice";
import { pathUnder, screenAt } from "./voice-screen";
import { heldRecordings } from "./held";
import type { ShownSession } from "./voice-screen";

const idle = () => () => {};

// Read aloud choices, in the phone's saved files.
const choices = savedStorage(
  () => readSaved("voice"),
  (all) => writeSaved("voice", all),
);

/** The language the line reads in: the phone's. */
const phoneLocale = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || "en";
  } catch {
    return "en";
  }
};

// How a screen says which session it shows, for as long as it is open.
const Screens = createContext<(shown: ShownSession) => () => void>(
  () => () => {},
);

/**
 * Tells the voice line the session the screen at an address shows, while the screen is open:
 * words without a name go to the one in front, also under the Voice sheet.
 */
export function useVoiceScreen(at: string, record?: ScreenRecord) {
  const show = useContext(Screens);
  const { sessionId, native, box } = record ?? {};
  useEffect(
    () =>
      sessionId === undefined
        ? undefined
        : show({ at, record: { sessionId, native, box } }),
    [show, at, sessionId, native, box],
  );
}

/**
 * The voice line of the open workspace, for the person signed in: one reader, queue and
 * microphone for every screen, while the app is in front.
 */
export function VoiceLineProvider({
  url,
  chat,
  actors,
  workspace,
  person,
  children,
}: {
  url: string;
  chat: Chat;
  actors: Actor[];
  workspace?: string;
  person?: string;
  children: ReactNode;
}) {
  const voice = useVoice(url, !!person);
  const inventory = useRef(voice);
  inventory.current = voice;
  const [reader] = useState(() =>
    createVoiceReader({
      play: playSpeech,
      capabilities: () => inventory.current,
      kernel: url,
    }),
  );
  const latest = useRef(chat);
  latest.current = chat;
  const mic = useRecorder();
  const microphone = useRef(mic);
  microphone.current = mic;
  const [line, setLine] = useState<VoiceLine>();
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
      storage: choices,
      workspace: `${url} ${workspace}`,
      person,
      locale: phoneLocale(),
      level: () => microphone.current.level(),
      kernel: url,
      hold: heldRecordings,
    });
    setLine(made);
    // In front only: the line goes off when the app leaves the screen. Not when something
    // of the phone's covers it for a moment, as the question about the microphone does.
    const away = AppState.addEventListener("change", (now) => {
      if (now === "background") made.setOn(false);
    });
    return () => {
      away.remove();
      made.close();
      setLine(undefined);
    };
  }, [reader, url, workspace, person]);
  // The session on the screen: the one the screen in front says it shows.
  const pathname = usePathname();
  const under = useRef(pathname);
  under.current = pathUnder(pathname, under.current);
  const [screens, setScreens] = useState<ShownSession[]>([]);
  const [show] = useState(() => (shown: ShownSession) => {
    setScreens((all) => [...all, shown]);
    return () => setScreens((all) => all.filter((one) => one !== shown));
  });
  // The harnesses' own sessions, to speak to by name.
  const natives = useNativeSessions(!!person, undefined, url);
  const listening = useSyncExternalStore(
    line?.subscribe ?? idle,
    () => !!line?.getSnapshot().on,
  );
  useVoiceLineWorld(line, {
    chat: useVoiceStreams(chat, listening),
    actors,
    person,
    natives: natives.sessions,
    screen: screenAt(under.current, screens),
  });
  return (
    <VoiceLineContext value={line}>
      <Screens value={show}>{children}</Screens>
    </VoiceLineContext>
  );
}
