import { claudeModes, codexApprovalPolicies, codexSandboxes } from "./client";

/** What each way of asking means, in the words of what happens. */
export const modeWords: Record<keyof typeof claudeModes, string> = {
  default: "Asks before it edits or runs",
  acceptEdits: "Edits by itself, asks before it runs",
  plan: "Reads and thinks, then shows its plan",
  auto: "Asks only for what looks risky",
  dontAsk: "Never asks: what is not allowed is refused",
  bypassPermissions: "Never asks: does everything",
};
export const approvalWords: Record<keyof typeof codexApprovalPolicies, string> =
  {
    untrusted: "Asks for all but known safe commands",
    "on-request": "Asks when it needs to leave its sandbox",
    never: "Never asks",
  };
export const sandboxWords: Record<keyof typeof codexSandboxes, string> = {
  "read-only": "Changes nothing",
  "workspace-write": "Changes its folder only",
  "danger-full-access": "The whole computer, and the network",
};
