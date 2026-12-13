import { folderName, sessionStateLabels } from "@zerolux/chat";
import type { Approval, ChatSession, RowState } from "@zerolux/chat";

/**
 * What a session's Console row says under its title: its open request, why it failed, its
 * latest line, that it works, or else its folder. How its process runs stays inside.
 */
export const rowLine = (
  session: ChatSession,
  state: RowState,
  asks?: Approval,
) =>
  asks
    ? `Asks: ${asks.summary}`
    : (state === "failed" &&
        session.status === "attention" &&
        session.attention_reason) ||
      session.summary ||
      (state === "running"
        ? sessionStateLabels.working
        : folderName(session.workspace));
