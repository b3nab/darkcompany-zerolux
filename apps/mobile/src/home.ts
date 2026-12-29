import {
  activeActors,
  joinedHarnesses,
  openingChapter,
  ownComputers,
  startsHere,
} from "@zerolux/chat";
import type {
  Harness,
  Actor,
  AgentThread,
  Chat,
  Host,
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
  chosen.set({ ...homeChoices(), [workspace]: agent });

/** The harnesses a session of one's own begins with, in the order they are offered. */
export const homeHarnesses = [
  "claude-code",
  "codex",
  "pi",
] as const satisfies Harness[];

/**
 * The computer a session of one's own begins on from the home's box: none for the kernel's,
 * where it is theirs to start on; else the first of their own joined ones.
 */
export const homeComputer = (
  hosts: Host[] | undefined,
  me: string | undefined,
  owner = false,
) => (startsHere(hosts, me, owner) ? undefined : ownComputers(hosts, me)[0]);

/** The harnesses the box begins a session with: on a joined computer, those it runs. */
export const homeHarnessesOn = (joined: boolean) =>
  joined
    ? homeHarnesses.filter((one) => joinedHarnesses.includes(one))
    : homeHarnesses;

/** Where the folder chosen in a workspace is kept: for the computer it is on. */
export const homeFolderKey = (workspace: string, computer?: string) =>
  computer ? `${workspace}:folder:${computer}` : `${workspace}:folder`;

/**
 * Who does what the box says: the agent last chosen in the workspace while it is yours, or a
 * session of the harness last chosen, among those its computer runs. Who cannot start
 * sessions writes to their first agent.
 */
export function homeWorker(
  choices: Record<string, string>,
  workspace: string,
  agents: Actor[],
  starts: boolean,
  joined = false,
): { agent?: Actor; harness: Harness } {
  const chosen = choices[workspace];
  const offered = homeHarnessesOn(joined);
  return {
    agent:
      agents.find((agent) => agent.id === chosen) ??
      (starts ? undefined : agents[0]),
    harness: offered.find((one) => one === chosen) ?? offered[0]!,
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
