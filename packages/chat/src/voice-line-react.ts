import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import type { DiscoveredSession } from "./chat";
import type { RecordOf } from "./session-events";
import { SessionOutput } from "./session-output";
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
  const output = useContext(SessionOutput);
  const worldOf = useCallback(
    ({ sessions, outputs, approvals }: typeof chat) => ({
      sessions: voiceLineSessions({
        sessions,
        outputs,
        actors,
        me: person,
        natives,
        screen:
          sessionId === undefined ? undefined : { sessionId, native, box },
      }),
      approvals: approvals.filter((approval) => approval.status === "pending"),
      screen: sessionId === undefined ? undefined : { sessionId, native },
    }),
    [actors, person, natives, sessionId, native, box],
  );
  const { sessions, outputs, approvals } = chat;
  const world = useMemo(
    () => JSON.stringify(worldOf({ sessions, outputs, approvals })),
    [worldOf, sessions, outputs, approvals],
  );
  useEffect(() => line?.update(JSON.parse(world)), [line, world]);
  // Off, it hears of no session's words: it reads them where they are when one speaks.
  useEffect(() => {
    line?.follow(() => {
      const now = output?.snapshot();
      return now && worldOf(now);
    });
    return () => line?.follow(undefined);
  }, [line, output, worldOf]);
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
