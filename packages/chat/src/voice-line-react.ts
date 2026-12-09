import { createContext, useContext, useSyncExternalStore } from "react";
import type { RecordOf } from "./session-events";
import type { VoiceLine, VoiceLineState } from "./voice-line";
import type { VoiceMode } from "./voice-queue";

/** The voice line of the workspace open, given by each app once for all its views. */
export const VoiceLineContext = createContext<VoiceLine | undefined>(undefined);
export const useVoiceLine = () => useContext(VoiceLineContext);

const never = () => () => {};
/** A part of the line's state: a view draws again only when that part changes. */
export function useVoiceLineState<T>(pick: (state: VoiceLineState) => T) {
  const line = useVoiceLine();
  const read = () => (line ? pick(line.getSnapshot()) : undefined);
  return useSyncExternalStore(line?.subscribe ?? never, read, read);
}

/**
 * Listen for the texts of one place (a session's key, or a chat's): whether each reads now,
 * what failed reading it, and how to read or stop it. None without the line.
 */
export function useListen(place: string) {
  const line = useVoiceLine();
  const reading = useVoiceLineState((state) => state.reading);
  const failed = useVoiceLineState((state) => state.failed);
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
