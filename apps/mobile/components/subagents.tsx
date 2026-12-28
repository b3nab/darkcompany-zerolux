import { useRouter } from "expo-router";
import { ChevronRightIcon } from "lucide-react-native";
import { createContext, use } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { ago, subagentAt, subagentName, subagentStarted } from "@zerolux/chat";
import type { Subagent, ToolBlock } from "@zerolux/chat";
import { Text } from "@/components/ui/text";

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

/** In About: the subagents the session started, the latest first; a tap opens one's work. */
export function SubagentList({
  sessionId,
  subagents,
  close,
}: {
  sessionId: string;
  subagents?: Subagent[];
  close: () => void;
}) {
  const router = useRouter();
  const faint = String(useCSSVariable("--color-faint"));
  if (!subagents?.length) return null;
  return (
    <View className="gap-1">
      <Text className="text-[15px] text-faint">
        Subagents · {subagents.length}
      </Text>
      {subagents.map((subagent) => (
        <Pressable
          key={subagent.id}
          accessibilityRole="button"
          onPress={() => {
            close();
            router.push({
              pathname: "/subagent/[id]",
              params: { id: sessionId, agent: subagent.id },
            });
          }}
          className="flex-row items-center gap-2.5 py-2 active:opacity-70"
        >
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="text-[15.5px]">
              {subagentName(subagent)}
            </Text>
            <Text numberOfLines={1} className="text-[13.5px] text-faint">
              {[
                subagent.kind !== subagent.name ? subagent.kind : null,
                subagent.description,
                subagent.updated_at ? ago(subagent.updated_at) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          <ChevronRightIcon color={faint} size={16} strokeWidth={1.5} />
        </Pressable>
      ))}
    </View>
  );
}
