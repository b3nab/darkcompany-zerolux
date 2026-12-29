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
import { isWorking } from "./presence";
import type { Chat } from "./useChat";
import type { ChatSession } from "./chat";

// A running session's words go only to its own previews. The index needs to
// change when it starts, stops or changes state, not for each word.
function outputOf() {
  const latest = new Map<string, ChatSession>();
  let latestChat: Chat | undefined;
  const listeners = new Set<() => void>();
  return {
    snapshot: () => latestChat,
    tail: (id: string) => latestChat?.outputs?.[id],
    read: (id: string) => latest.get(id),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish(chat: Chat) {
      latestChat = chat;
      latest.clear();
      for (const session of chat.sessions) latest.set(session.id, session);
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
    output.publish(chat);
  }, [entries, chat.sessions, chat.outputs]);
  // The home also follows messages in the chats the person put there.
  const index = useMemo(
    () => chat,
    [entries, chat.approvals, chat.known, chat.conversations, chat.messagesOf],
  );
  return { index, output, entries };
}

// A phone keeps every tab mounted. Only readers of a record follow where it ends.
const idle = () => () => {};

/** The sessions by when each last spoke; of two at once the later made is first, as in the lists. */
const speakingOrder = (sessions: readonly ChatSession[]) =>
  sessions
    .slice()
    .sort(
      (a, b) =>
        (b.output_at ?? b.created_at) - (a.output_at ?? a.created_at) ||
        b.created_at - a.created_at,
    )
    .map((s) => s.id)
    .join(" ");

/**
 * The sessions with when each last spoke, for what puts them in order: made again only when
 * one speaks after another that was last, not for each word.
 */
export function useSpokenSessions(sessions: ChatSession[]) {
  const output = useContext(SessionOutput);
  const read = () => speakingOrder(output?.snapshot()?.sessions ?? sessions);
  const order = useSyncExternalStore(output?.subscribe ?? idle, read, read);
  return useMemo(
    () =>
      sessions.map((session) => {
        const at = output?.read(session.id)?.output_at ?? 0;
        return at > (session.output_at ?? 0)
          ? { ...session, output_at: at }
          : session;
      }),
    // The order is what the store is read for.
    [sessions, output, order],
  );
}

/** Every session as it is at each word, while `on`: for what looks among all their words. */
export function useLiveSessions(sessions: ChatSession[], on: boolean) {
  const output = useContext(SessionOutput);
  const read = () => (on && output?.snapshot()?.sessions) || sessions;
  return useSyncExternalStore((on && output?.subscribe) || idle, read, read);
}

/** Text previews stay still when only the record position moves. */
export function useSessionSummary(session?: ChatSession) {
  const output = useContext(SessionOutput);
  const read = () => session && (output?.read(session.id) ?? session).summary;
  return useSyncExternalStore(output?.subscribe ?? idle, read, read);
}

export function useSessionEnd(id: string) {
  const output = useContext(SessionOutput);
  const read = () => output?.tail(id)?.end;
  return useSyncExternalStore(output?.subscribe ?? idle, read, read);
}

export function useSessionOutputs(ids: string[]) {
  const output = useContext(SessionOutput);
  const read = useMemo(() => {
    let current: Chat["outputs"] = {};
    return () => {
      if (ids.some((id) => current[id]?.end !== output?.tail(id)?.end)) {
        current = {};
        for (const id of ids) {
          const value = output?.tail(id);
          if (value) current[id] = value;
        }
      }
      return current;
    };
  }, [ids, output]);
  return useSyncExternalStore(output?.subscribe ?? idle, read, read);
}

/** All chat state except a working session's stream, which has its own readers. */
export function useWorkspaceChat(chat: Chat) {
  const { entries, output, index } = useSessionIndex(chat);
  const workspace = useMemo(
    () => ({ ...chat, sessions: entries }),
    [
      entries,
      chat.approvals,
      chat.known,
      chat.conversations,
      chat.messagesOf,
      chat.openId,
      chat.realtime,
      chat.error,
      chat.unsent,
      chat.sentInputs,
    ],
  );
  return { workspace, output, index };
}

// The voice queue needs all records while listening, including where each one ends.
export function useVoiceStreams(chat: Chat, on: boolean) {
  const output = useContext(SessionOutput);
  const read = () => (on ? output?.snapshot() : undefined);
  const live = useSyncExternalStore(
    on && output ? output.subscribe : idle,
    read,
    read,
  );
  return live
    ? { ...chat, sessions: live.sessions, outputs: live.outputs }
    : chat;
}
