import { permissionShown } from "@zerolux/chat";
import type { Approval, PermissionShown } from "@zerolux/chat";

/**
 * A request as it shows under its agent's name, on the home and on Agents: a permission as
 * what it would do, the command, the files or what it says; a question by its form alone,
 * which asks it; a form by what it asks.
 */
export function askShown(approval: Approval): {
  heading?: string;
  shown?: PermissionShown;
} {
  if (approval.kind === "question") return {};
  if (approval.kind !== "permission") return { heading: approval.summary };
  const shown = permissionShown(approval);
  return {
    heading: shown.wants[0]!.toUpperCase() + shown.wants.slice(1),
    shown,
  };
}
