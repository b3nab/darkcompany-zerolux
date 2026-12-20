import type { Approval, ChatSession } from "./chat";
import type { Actor } from "./client";
import { agentPresence, agentSession, failureOf } from "./presence";
import type { Tone } from "./presence";
import { requestLine } from "./requests";
import { requestsFor } from "./tonight";
import type { Chat } from "./useChat";
import { activeActors } from "./workspace";

/** An agent as the Agents list shows it. */
export interface AgentRow {
  actor: Actor;
  /**
   * What it asks of you, what it works on now, why it failed, or what it did last; empty
   * before any work.
   */
  line: string;
  /** Its sessions' open requests, oldest first. */
  asks: Approval[];
  /** Its sessions at work now. */
  sessions: ChatSession[];
  /**
   * The session its row opens: the one of the oldest request, else one at work, else the
   * one that failed, else its last. None before any work: its row opens the agent's own page.
   */
  opens?: string;
  /** Its light. */
  tone: Tone;
}

/** When a session last did something the kernel recorded. */
const lastAt = (session: ChatSession) =>
  session.output_at ?? session.created_at;

/**
 * The working agents start with those asking, oldest request first.
 * The idle agents are ordered by their last work.
 */
export function agentRows(
  chat: Pick<Chat, "approvals" | "sessions">,
  actors: Actor[],
  me: string | undefined,
) {
  const pending = requestsFor(chat, me);
  const rows = activeActors(actors)
    .filter((actor) => actor.kind === "agent")
    .map((actor) => {
      const asks = pending
        .filter((ask) => ask.actor_id === actor.id)
        .sort((a, b) => a.created_at - b.created_at);
      const sessions = chat.sessions.filter((s) => s.actor_id === actor.id);
      const working = sessions.filter(
        (s) => s.status === "connected" && s.activity === "working",
      );
      const last = sessions.reduce<ChatSession | undefined>(
        (latest, s) => (!latest || lastAt(s) > lastAt(latest) ? s : latest),
        undefined,
      );
      const { tone } = agentPresence(actor.id, chat);
      // Failed: its row says why, and opens the session that did.
      const failed =
        tone === "failed" ? agentSession(actor.id, chat) : undefined;
      const why = failed && failureOf(failed);
      const row: AgentRow = {
        actor,
        line: asks[0]
          ? requestLine(asks[0])
          : working[0]
            ? [
                working[0].title,
                working.length > 1 && `${working.length} sessions`,
              ]
                .filter(Boolean)
                .join(" · ")
            : why
              ? why
              : last?.title
                ? `Last: ${last.title}`
                : "",
        asks,
        sessions: working,
        opens: asks[0]?.session_id ?? working[0]?.id ?? failed?.id ?? last?.id,
        tone,
      };
      return { row, at: last ? lastAt(last) : 0 };
    });
  const firstAsk = (row: AgentRow) =>
    row.asks[0]?.created_at ?? Number.MAX_SAFE_INTEGER;
  return {
    working: rows
      .map(({ row }) => row)
      .filter((row) => row.asks.length || row.sessions.length)
      .sort((a, b) => firstAsk(a) - firstAsk(b)),
    idle: rows
      .filter(({ row }) => !row.asks.length && !row.sessions.length)
      .sort((a, b) => b.at - a.at)
      .map(({ row }) => row),
  };
}
