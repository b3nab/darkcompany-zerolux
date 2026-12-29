import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { isWorking } from "@zerolux/chat";
import type { Chat, ChatSession } from "@zerolux/chat";

// A running session's words go only to its own previews. The index needs to
// change when it starts, stops or changes state, not for each word.
function outputOf() {
  const latest = new Map<string, ChatSession>();
  const listeners = new Set<() => void>();
  return {
    read: (id: string) => latest.get(id),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish(sessions: ChatSession[]) {
      latest.clear();
      for (const session of sessions) latest.set(session.id, session);
      listeners.forEach((listener) => listener());
    },
  };
}

export const SessionOutput = createContext<ReturnType<typeof outputOf> | null>(
  null,
);

export function useLatestSession<T extends ChatSession | undefined>(
  session: T,
): T {
  const output = useContext(SessionOutput);
  const subscribe = useCallback(
    (listener: () => void) => output?.subscribe(listener) ?? (() => {}),
    [output],
  );
  const read = () => (session && output?.read(session.id)) ?? session;
  return useSyncExternalStore(subscribe, read, read) as T;
}

function sameEntry(a: ChatSession, b: ChatSession | undefined) {
  if (a === b) return true;
  if (!b || !isWorking(a) || a.id !== b.id) return false;
  const keys = new Set([
    ...Object.keys(a),
    ...Object.keys(b),
  ] as (keyof ChatSession)[]);
  keys.delete("summary");
  keys.delete("output_at");
  keys.delete("seen_at");
  for (const key of keys)
    if ((a[key] ?? null) !== (b[key] ?? null)) return false;
  return true;
}

export function useSessionIndex(chat: Chat) {
  const [output] = useState(outputOf);
  const previous = useRef(chat.sessions);
  const entries = useMemo(() => {
    const before = previous.current;
    return before.length === chat.sessions.length &&
      chat.sessions.every((s, i) => sameEntry(s, before[i]))
      ? before
      : chat.sessions;
  }, [chat.sessions]);
  useLayoutEffect(() => {
    previous.current = entries;
    output.publish(chat.sessions);
  }, [entries, chat.sessions]);
  // The home also follows messages in the chats the person put there.
  const index = useMemo(
    () => chat,
    [entries, chat.approvals, chat.known, chat.conversations, chat.messagesOf],
  );
  return { index, output };
}
