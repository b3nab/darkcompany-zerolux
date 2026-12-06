import type { MemberTone } from "./presence";
import type { Chat } from "./useChat";
/** Where a client opens an item: a chat, or the session itself in the Console. */
export type Place = { chat: string } | { session: string };

/** The requests waiting for a person: those of their own sessions, which only they decide. */
export function requestsFor(
  chat: Pick<Chat, "approvals" | "sessions">,
  me: string | undefined,
) {
  const mine = new Set(
    chat.sessions.filter((s) => s.owner_id === me).map((s) => s.id),
  );
  return chat.approvals.filter(
    (a) => a.status === "pending" && mine.has(a.session_id),
  );
}

/** Something an agent is doing now. */
export interface Running {
  key: string;
  /** The agent whose session it is; null for a session of the owner's own. */
  actorId: string | null;
  sessionId: string;
  what: string;
  place: Place;
  /** When it started, if the kernel knows. */
  since?: number;
}

/** Agents working in their native sessions. */
export function runningNow(
  chat: Pick<Chat, "sessions" | "conversations">,
): Running[] {
  return [
    ...chat.sessions
      .filter((s) => s.status === "connected" && s.activity === "working")
      .map((s) => {
        const id = s.activity_conversation_id;
        const title = chat.conversations.find((c) => c.id === id)?.title;
        return {
          key: s.id,
          actorId: s.actor_id,
          sessionId: s.id,
          what: title ? `Answering in ${title}` : s.title,
          place: id && title ? { chat: id } : { session: s.id },
        };
      }),
  ];
}

/** Evening and night: from 18:00 to 05:00. */
const evening = (hour: number) => hour >= 18 || hour < 5;

/** A greeting for the hour. */
export function greeting(hour = new Date().getHours()) {
  if (evening(hour)) return "Good evening";
  return hour < 12 ? "Good morning" : "Good afternoon";
}

/** The home's name for the hour: "Today" by day, "Tonight" in the evening and at night. */
export const homeLabel = (hour = new Date().getHours()) =>
  evening(hour) ? "Tonight" : "Today";

/**
 * The company as a building at night: one window per seat, lit for each person in or agent at
 * work. Lit windows are scattered, as in a real building, and stay put between renders.
 */
export function facade(
  tones: MemberTone[],
  columns = 8,
  rows = 3,
): MemberTone[] {
  const seats = Math.max(
    columns * rows,
    Math.ceil(tones.length / columns) * columns,
  );
  const order = Array.from({ length: seats }, (_, i) => i);
  let seed = 7;
  for (let i = seats - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const cells: MemberTone[] = Array.from({ length: seats }, () => "stopped");
  tones.forEach((tone, i) => (cells[order[i]!] = tone));
  return cells;
}
