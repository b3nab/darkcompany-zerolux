import { liveInWork, liveLeft } from "@zerolux/chat";
import type {
  ApprovalItem,
  LiveItem,
  SessionBlock,
  SessionRow,
  ToolsRun,
  WorkRow,
} from "@zerolux/chat";

type Run = SessionRow<SessionBlock | ApprovalItem>;

/** A run of tools, or a line of work, with what its tools print now. */
export type PrintingRun = (ToolsRun | WorkRow<SessionBlock | ApprovalItem>) & {
  live: LiveItem[];
};

/**
 * A session's rows with what is printing now: one takes what prints within its tools, as a
 * new row only while something does (the list draws a row again only when its item changes);
 * what no row shows goes at the end.
 */
export function withLive(runs: Run[], live: LiveItem[]) {
  return {
    runs: runs.map((run): Run | PrintingRun => {
      if (run.kind === "work") {
        const printing = liveInWork(run, live);
        return printing.length ? { ...run, live: printing } : run;
      }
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
