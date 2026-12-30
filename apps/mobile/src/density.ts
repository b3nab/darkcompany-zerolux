import { createContext, useContext, useState } from "react";
import { densityLabels } from "@zerolux/chat";
import type { Density } from "@zerolux/chat";
import { preference } from "./saved";

const density = preference<Density>(
  "density",
  "compact",
  (value): value is Density =>
    typeof value === "string" && value in densityLabels,
);

/** How much of a session's work is drawn, in the Console and in chats; this phone keeps it. */
export const useDensity = density.use;
export const setDensity = density.set;
export const restoreDensity = density.restore;

/** What a reader opened or closed, kept while its screen stands: a row the list drew anew stays so. */
export type Opened = Map<string, boolean>;
export const Opened = createContext<Opened | undefined>(undefined);

/**
 * A step open as the density says, or while it is `shown` for what it does now or for a link
 * to it, until you open or close it yourself. By its `id`, it stays as you left it; one that
 * comes to hold others (`holds`) is open where one of those was.
 */
export function useOpen(shown = false, id?: string, holds?: string[]) {
  const opened = useContext(Opened);
  const [chosen, choose] = useState(() =>
    id === undefined || !opened
      ? undefined
      : (opened.get(id) ??
        (holds?.some((one) => opened.get(one)) ? true : undefined)),
  );
  const detailed = useDensity() === "detailed";
  const set = (open: boolean) => {
    if (id !== undefined) opened?.set(id, open);
    choose(open);
  };
  return [chosen ?? (detailed || shown), set] as const;
}
