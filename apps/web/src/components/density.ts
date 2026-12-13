import { useState } from "react";
import { densityLabels } from "@zerolux/chat";
import type { Density } from "@zerolux/chat";
import { stored } from "@/stored";

const density = stored<Density>(
  "zerolux-density",
  "normal",
  (value): value is Density =>
    typeof value === "string" && value in densityLabels,
);

/** How much of a session's work is drawn, in the Console and in chats; this browser keeps it. */
export const useDensity = density.use;
export const setDensity = density.set;

/**
 * A step open as the density says, or while `running` shows what it does now, until you
 * open or close it yourself.
 */
export function useOpen(running = false) {
  const [chosen, choose] = useState<boolean>();
  const detailed = useDensity() === "detailed";
  return [chosen ?? (detailed || running), choose] as const;
}
