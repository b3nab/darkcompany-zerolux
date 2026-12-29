import { stored } from "./stored";

/**
 * Whom the last work was given to, and where: the next one begins there. The folder is of
 * one computer, `host`: none for the kernel's own.
 */
type Last = { with: string; folder: string; host?: string };
export const last = stored<Last>(
  "zerolux-new-work",
  { with: "claude-code", folder: "" },
  (kept): kept is Last =>
    typeof (kept as Last | null)?.with === "string" &&
    typeof (kept as Last).folder === "string",
);

/** The next work begins in this folder, on the computer it is on. */
export const workIn = (folder: string, host?: string | null) =>
  last.set({ ...last.current(), folder, host: host ?? undefined });
