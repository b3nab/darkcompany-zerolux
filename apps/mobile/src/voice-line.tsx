import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AppState } from "react-native";
import { usePathname } from "expo-router";
import * as Speech from "expo-speech";
import {
  createVoiceLine,
  createVoiceReader,
  useNativeSessions,
  useVoice,
  VoiceLineContext,
  voiceLineSessions,
} from "@zerolux/chat";
import type { Actor, Chat, VoiceLine } from "@zerolux/chat";
import { readSaved, writeSaved } from "./saved";
import { phoneSpeech, savedStorage } from "./speech";
import { playSpeech, useRecorder } from "./voice";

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
      device: phoneSpeech(Speech),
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
    });
    setLine(made);
    // In front only: the line goes off when the app leaves the screen.
    const away = AppState.addEventListener("change", (now) => {
      if (now !== "active") made.setOn(false);
    });
    return () => {
      away.remove();
      made.close();
      setLine(undefined);
    };
  }, [reader, url, workspace, person]);
  // The session on the screen, and the harnesses' own sessions to speak to by name.
  const pathname = usePathname();
  const shown = /^\/(session|native)\/([^/]+)$/.exec(pathname);
  const natives = useNativeSessions(!!person, undefined, url);
  const world = JSON.stringify({
    sessions: voiceLineSessions({
      sessions: chat.sessions,
      outputs: chat.outputs,
      actors,
      me: person,
      natives: natives.sessions,
    }),
    approvals: chat.approvals,
    screen: shown
      ? {
          sessionId: decodeURIComponent(shown[2]!),
          native: shown[1] === "native" || undefined,
        }
      : undefined,
  });
  useEffect(() => line?.update(JSON.parse(world)), [line, world]);
  return <VoiceLineContext value={line}>{children}</VoiceLineContext>;
}
