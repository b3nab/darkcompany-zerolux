import { sessionBlocks, subagentName, useSessionEvents } from "@zerolux/chat";
import type { ChatSession, Subagent } from "@zerolux/chat";
import type { ChatTitle } from "@/components/tool-call";
import { SessionBlocks } from "@/components/session-blocks";
import { Button } from "@/components/ui/button";
import { Pane } from "./SessionCode";

/**
 * A subagent's work, read like a session's: its own record, all of it as the session's grows,
 * with earlier work on request.
 */
export function SubagentPanel({
  session,
  subagent,
  grown,
  chatTitle,
}: {
  session: ChatSession;
  subagent: Subagent;
  /** Where the session's record ends: the subagent's is read again as it grows. */
  grown: number | undefined;
  chatTitle?: ChatTitle;
}) {
  const { events, error, more, earlier } = useSessionEvents(
    session.id,
    grown,
    subagent.id,
  );
  const blocks = sessionBlocks(events);
  return (
    <Pane
      title={
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate">{subagentName(subagent)}</span>
          {subagent.kind && subagent.kind !== subagentName(subagent) && (
            <span className="shrink-0 font-mono text-[11px] font-normal text-faint">
              {subagent.kind}
            </span>
          )}
        </span>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {subagent.description && (
          <p className="text-sm text-muted-foreground">
            {subagent.description}
          </p>
        )}
        {more && (
          <Button
            variant="outline"
            size="sm"
            className="self-center"
            onClick={earlier}
          >
            Show earlier work
          </Button>
        )}
        <SessionBlocks blocks={blocks} chatTitle={chatTitle} />
        {!blocks.length && !error && (
          <p className="text-sm text-faint">Nothing recorded yet.</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </Pane>
  );
}
