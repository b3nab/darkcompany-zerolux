import { liveLeft } from "@zerolux/chat";
import type {
  ApprovalItem,
  BlockRun,
  LiveItem,
  SessionBlock,
  ToolsRun,
} from "@zerolux/chat";

type Run = BlockRun<SessionBlock | ApprovalItem>;

/** A run of tools with what they print now. */
export type PrintingRun = ToolsRun & { live: LiveItem[] };

/**
 * A session's runs with what is printing now: a run of tools takes what prints within its
 * tools, as a new row only while something does (the list draws a row again only when its
 * item changes); what no run shows goes at the end.
 */
export function withLive(runs: Run[], live: LiveItem[]) {
  return {
    runs: runs.map((run): Run | PrintingRun => {
      if (run.kind !== "tools") return run;
      const tools = new Set(run.tools.map((tool) => tool.id));
      const printing = live.filter(
        (item) => item.within !== undefined && tools.has(item.within),
      );
      return printing.length ? { ...run, live: printing } : run;
    }),
    left: liveLeft(runs, live),
  };
}
