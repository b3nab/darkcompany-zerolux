import { stored } from "./stored";

/** Whom the last work was given to, and where: the next one begins there. */
type Last = { with: string; folder: string };
export const last = stored<Last>(
  "zerolux-new-work",
  { with: "claude-code", folder: "" },
  (kept): kept is Last =>
    typeof (kept as Last | null)?.with === "string" &&
    typeof (kept as Last).folder === "string",
);

/** The next work begins in this folder. */
export const workIn = (folder: string) =>
  last.set({ ...last.current(), folder });
