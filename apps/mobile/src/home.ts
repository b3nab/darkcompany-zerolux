import {
  activeActors,
  openingChapter,
  requestsFor,
  runningNow,
} from "@zerolux/chat";
import type {
  Actor,
  AgentThread,
  Approval,
  Chat,
  InputImage,
  Meeting,
  Running,
} from "@zerolux/chat";
import { preference } from "./saved";

/** A part of the home, there only while it has something. */
export type HomeSection =
  | { kind: "requests"; requests: Approval[] }
  | { kind: "meetings"; meetings: Meeting[] }
  | { kind: "running"; running: Running[] }
  /** With no agent of yours, the one thing missing: your first, made as on Agents. */
  | { kind: "first-agent" };

/**
 * What the home shows, only what there is now: the requests your agents wait on, the oldest
 * first, the meetings live, then the agents at work. An agent that waits on your answer shows
 * once, by its request. Without an agent of yours to write to, the way to your first.
 */
export function homeSections(
  chat: Pick<Chat, "approvals" | "sessions" | "conversations">,
  meetings: Meeting[],
  me: string | undefined,
  /** Your own agents, as `ownAgents` gives them. */
  agents: Actor[],
): HomeSection[] {
  const requests = requestsFor(chat, me).sort(
    (a, b) => a.created_at - b.created_at,
  );
  const asking = new Set(requests.map((request) => request.session_id));
  const running = runningNow(chat).filter((run) => !asking.has(run.sessionId));
  return [
    ...(requests.length ? [{ kind: "requests" as const, requests }] : []),
    ...(meetings.length ? [{ kind: "meetings" as const, meetings }] : []),
    ...(running.length ? [{ kind: "running" as const, running }] : []),
    ...(agents.length ? [] : [{ kind: "first-agent" as const }]),
  ];
}

/** The agents the home's box writes to: your own, as only its person writes to an agent. */
export const ownAgents = (actors: Actor[], me: string | undefined) =>
  activeActors(actors).filter(
    (actor) => actor.kind === "agent" && actor.owner_id === me,
  );

/** The agent chosen in the home's box, by workspace; this phone keeps them. */
const chosen = preference<Record<string, string>>(
  "home-agent",
  {},
  (value): value is Record<string, string> =>
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every((id) => typeof id === "string"),
);
export const homeChoices = chosen.current;
export const useHomeChoices = chosen.use;
export const restoreHomeAgent = chosen.restore;
export const chooseHomeAgent = (workspace: string, agent: string) =>
  chosen.set({ ...chosen.current(), [workspace]: agent });

/** Whom the box writes to: the agent last chosen in the workspace while it is yours, else your first. */
export const homeAgent = (
  choices: Record<string, string>,
  workspace: string,
  agents: Actor[],
) => agents.find((agent) => agent.id === choices[workspace]) ?? agents[0];

/**
 * Writes to the agent in the session its page opens at, where the words show at once and stay,
 * failed too, to be sent again; the kernel says which session took them.
 */
export const writeToAgent = (
  chat: Pick<Chat, "inputAgent">,
  agent: Actor,
  thread: AgentThread | undefined,
  text: string,
  images: InputImage[],
) => chat.inputAgent(agent.id, text, { images, shown: openingChapter(thread) });
