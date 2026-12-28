import { activeActors, openingChapter } from "@zerolux/chat";
import type {
  Harness,
  Actor,
  AgentThread,
  Chat,
  InputImage,
} from "@zerolux/chat";
import { preference } from "./saved";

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

/** The harnesses a session of one's own begins with, in the order they are offered. */
export const homeHarnesses = [
  "claude-code",
  "codex",
  "pi",
] as const satisfies Harness[];

/**
 * Who does what the box says: the agent last chosen in the workspace while it is yours, or a
 * session of the harness last chosen. Who cannot start sessions writes to their first agent.
 */
export function homeWorker(
  choices: Record<string, string>,
  workspace: string,
  agents: Actor[],
  starts: boolean,
): { agent?: Actor; harness: Harness } {
  const chosen = choices[workspace];
  return {
    agent:
      agents.find((agent) => agent.id === chosen) ??
      (starts ? undefined : agents[0]),
    harness: homeHarnesses.find((one) => one === chosen) ?? homeHarnesses[0],
  };
}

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
