import type { ChatSession } from "./chat";
import { kernelUrl, request } from "./client";

/**
 * A session's goal: the objective it works toward on its own, and what it has spent where its
 * harness counts it (Codex does; Claude Code says neither tokens nor time). Its person, or who
 * works in it, sets it; the harness sets the rest.
 */
export interface SessionGoal {
  objective: string;
  status: GoalStatus;
  token_budget: number | null;
  tokens_used: number | null;
  time_used_seconds: number | null;
}

/**
 * What a harness's goal takes besides its objective, and none for a harness without goals:
 * Codex's is paused, resumed, finished and given tokens to spend; Claude Code's has its
 * objective alone, set, changed and cleared.
 */
export const goalWays = (harness: ChatSession["harness"]) =>
  harness === "codex"
    ? { states: true, budget: true }
    : harness === "claude-code"
      ? { states: false, budget: false }
      : undefined;
type GoalStatus =
  | "active"
  | "paused"
  | "complete"
  | "blocked"
  | "usage_limited"
  | "budget_limited";

export const goalStatusLabels: Record<GoalStatus, string> = {
  active: "Working toward it",
  paused: "Paused",
  complete: "Done",
  blocked: "Blocked",
  usage_limited: "Stopped at a usage limit",
  budget_limited: "Stopped at its token budget",
};

/** What the owner changes of a goal: what is left out stays. */
export type GoalChange = {
  objective?: string;
  status?: "active" | "paused" | "complete";
  token_budget?: number | null;
};

const path = (sessionId: string) =>
  `/sessions/${encodeURIComponent(sessionId)}/goal`;

/** Sets the goal, or changes it, where the session's harness has one. */
export const setSessionGoal = (
  sessionId: string,
  change: GoalChange,
  kernel = kernelUrl(),
) =>
  request<{ goal: SessionGoal }>(
    kernel,
    path(sessionId),
    change,
    undefined,
    "PUT",
  ).then(({ goal }) => goal);

export const clearSessionGoal = (sessionId: string, kernel = kernelUrl()) =>
  request<unknown>(kernel, path(sessionId), undefined, undefined, "DELETE");
