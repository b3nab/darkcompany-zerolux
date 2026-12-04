import type { ChatSession } from "./chat";
import type { Actor } from "./client";
import { agentPresence } from "./presence";
import type { Tone } from "./presence";
import { requestLine } from "./requests";
import { needsYou } from "./tonight";
import type { Need } from "./tonight";
import type { Chat } from "./useChat";
import { activeActors } from "./workspace";

/** An agent as the Agents list shows it. */
export interface AgentRow {
  actor: Actor;
  /** What it asks of you, what it works on now, or what it did last; empty before any work. */
  line: string;
  /** What of its sessions waits for you, oldest first: a request among them is decided in place. */
  needs: Need[];
  /** Its sessions at work now. */
  sessions: ChatSession[];
  /**
   * The session its row opens: the one of the oldest request, else one at work, else its
   * last. None before any work: its row opens the agent's own page.
   */
  opens?: string;
  /** Its light. */
  tone: Tone;
}

/** When a session last did something the kernel recorded. */
const lastAt = (session: ChatSession) =>
  session.output_at ?? session.created_at;

/**
 * The workspace's agents as the Agents list groups them: those with something waiting for you,
 * the longest waiting first; those at work; and the rest, the latest to work first. `others`
 * is what waits for you from sessions that work for none of them, as your own.
 */
export function agentRows(
  chat: Pick<Chat, "approvals" | "sessions" | "conversations">,
  actors: Actor[],
  me: string | undefined,
) {
  const waiting = needsYou(chat, me);
  const rows = activeActors(actors)
    .filter((actor) => actor.kind === "agent")
    .map((actor) => {
      const needs = waiting
        .filter((need) => need.actorId === actor.id)
        .sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
      const sessions = chat.sessions.filter((s) => s.actor_id === actor.id);
      const working = sessions.filter(
        (s) => s.status === "connected" && s.activity === "working",
      );
      const last = sessions.reduce<ChatSession | undefined>(
        (latest, s) => (!latest || lastAt(s) > lastAt(latest) ? s : latest),
        undefined,
      );
      const asked = chat.approvals.find((a) => a.id === needs[0]?.approvalId);
      const row: AgentRow = {
        actor,
        line: needs[0]
          ? asked
            ? requestLine(asked)
            : needs[0].title
          : working[0]
            ? [
                working[0].title,
                working.length > 1 && `${working.length} sessions`,
              ]
                .filter(Boolean)
                .join(" · ")
            : last?.title
              ? `Last: ${last.title}`
              : "",
        needs,
        sessions: working,
        opens: needs[0]?.sessionId ?? working[0]?.id ?? last?.id,
        tone: agentPresence(actor.id, chat.sessions).tone,
      };
      return { row, at: last ? lastAt(last) : 0 };
    });
  const since = (row: AgentRow) => row.needs[0]?.since ?? 0;
  return {
    needs: rows
      .map(({ row }) => row)
      .filter((row) => row.needs.length)
      .sort((a, b) => since(a) - since(b)),
    working: rows
      .map(({ row }) => row)
      .filter((row) => !row.needs.length && row.sessions.length),
    idle: rows
      .filter(({ row }) => !row.needs.length && !row.sessions.length)
      .sort((a, b) => b.at - a.at)
      .map(({ row }) => row),
    others: waiting.filter(
      (need) => !rows.some(({ row }) => row.actor.id === need.actorId),
    ),
  };
}
