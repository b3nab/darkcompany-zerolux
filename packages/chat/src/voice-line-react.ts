import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import type { DiscoveredSession } from "./chat";
import type { RecordOf } from "./session-events";
import type { Chat } from "./useChat";
import { voiceLineSessions } from "./voice-line";
import type { ScreenRecord } from "./voice-line";
import type { VoiceLine, VoiceLineState } from "./voice-line";
import type { VoiceMode } from "./voice-queue";

/** The voice line of the workspace open, given by each app once for all its views. */
export const VoiceLineContext = createContext<VoiceLine | undefined>(undefined);
export const useVoiceLine = () => useContext(VoiceLineContext);

/**
 * Tells the line of the workspace as it is: its sessions, the requests still waiting, the only
 * ones it reads of all that were ever asked, and the session on the screen. Made again only
 * when one of those changes, and told again only when what it makes is different.
 */
export function useVoiceLineWorld(
  line: VoiceLine | undefined,
  {
    chat,
    actors,
    person,
    natives,
    screen,
  }: {
    chat: Pick<Chat, "sessions" | "outputs" | "approvals">;
    actors: Parameters<typeof voiceLineSessions>[0]["actors"];
    person?: string;
    /** The harnesses' own sessions in the project's folders. */
    natives?: readonly DiscoveredSession[];
    /** The session on the screen. */
    screen?: ScreenRecord;
  },
) {
  const { sessionId, native, box } = screen ?? {};
  const sessions = useMemo(
    () =>
      voiceLineSessions({
        sessions: chat.sessions,
        outputs: chat.outputs,
        actors,
        me: person,
        natives,
        screen:
          sessionId === undefined ? undefined : { sessionId, native, box },
      }),
    [
      chat.sessions,
      chat.outputs,
      actors,
      person,
      natives,
      sessionId,
      native,
      box,
    ],
  );
  const waiting = useMemo(
    () => chat.approvals.filter((approval) => approval.status === "pending"),
    [chat.approvals],
  );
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
}

const never = () => () => {};
/** A part of the line's state: a view draws again only when that part changes. */
export function useVoiceLineState<T>(pick: (state: VoiceLineState) => T) {
  const line = useVoiceLine();
  const read = () => (line ? pick(line.getSnapshot()) : undefined);
  return useSyncExternalStore(line?.subscribe ?? never, read, read);
}

/**
 * Listen for the texts of one place (a session's key, or a chat's): whether each reads now,
 * how far the voice it waits for is prepared, what failed reading it, and how to read or stop
 * it. None without the line.
 */
export function useListen(place: string) {
  const line = useVoiceLine();
  const reading = useVoiceLineState((state) => state.reading);
  const failed = useVoiceLineState((state) => state.failed);
  if (!line) return undefined;
  return (key: string, text: string, actorId?: string | null) => ({
    reading: reading?.session === place && reading.key === key,
    preparing:
      reading?.session === place && reading.key === key
        ? reading.preparing
        : undefined,
    error:
      failed?.session === place && failed.key === key
        ? failed.error
        : undefined,
    toggle: () =>
      line.listen({
        session: place,
        key,
        text,
        locale: line.locale,
        actorId: actorId ?? undefined,
      }),
  });
}

/** A session's Read aloud on this device: its mode, and how to change it. */
export function useReadAloud(session: RecordOf & { own?: boolean }) {
  const line = useVoiceLine();
  // A choice read or made draws it again.
  useVoiceLineState((state) => state.choices);
  return (
    line && {
      mode: line.mode(session),
      set: (mode: VoiceMode) => void line.setMode(session, mode),
    }
  );
}
