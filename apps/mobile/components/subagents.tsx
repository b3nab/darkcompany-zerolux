import { useRouter } from "expo-router";
import { createContext, use } from "react";
import { subagentAt, subagentName, subagentStarted } from "@zerolux/chat";
import type { Subagent, ToolBlock } from "@zerolux/chat";

/** A subagent a call names: how it goes by, where it is among the agents, and its work. */
interface Named {
  name: string;
  path?: string | null;
  open: () => void;
}

/**
 * A session's subagents for its work: from a tool call that started one, the way to open its
 * work; from whom a call names (a path or a name), that subagent. None when unknown.
 */
export const SubagentLinks = createContext<{
  started: (tool: ToolBlock) => (() => void) | undefined;
  named: (target: string) => Named | undefined;
}>({ started: () => undefined, named: () => undefined });
export const useSubagentLink = (tool: ToolBlock) =>
  use(SubagentLinks).started(tool);
export const useNamedAgent = () => use(SubagentLinks).named;

/** The links of a session's subagents to their own screens. */
export function useSubagentLinks(sessionId: string, subagents?: Subagent[]) {
  const router = useRouter();
  const open = (subagent: Subagent) => () =>
    router.push({
      pathname: "/subagent/[id]",
      params: { id: sessionId, agent: subagent.id },
    });
  return {
    started: (tool: ToolBlock) => {
      const subagent = subagents && subagentStarted(subagents, tool);
      return subagent && open(subagent);
    },
    named: (target: string) => {
      const subagent = subagents && subagentAt(subagents, target);
      return (
        subagent && {
          name: subagentName(subagent),
          path: subagent.path,
          open: open(subagent),
        }
      );
    },
  };
}
