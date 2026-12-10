import { createContext, useContext, useEffect, useRef } from "react";
import {
  useActors,
  useEvent,
  useRevision,
  useSpace,
  useToast,
  useWrite,
} from "@zerolux/ui";

/** What a discard put aside, by its id, and how the view says it. */
export interface Put {
  id: string;
  said: string;
}

/** What a discard put aside, as the view keeps it in a draft; none for anything else. */
export function readPut(kept: string): Put | undefined {
  try {
    const put = JSON.parse(kept) as Partial<Put> | null;
    return typeof put?.id === "string" && typeof put.said === "string"
      ? { id: put.id, said: put.said }
      : undefined;
  } catch {
    return undefined;
  }
}

/** What the view's parts share: running what the person asked, and reading again after. */
export interface Work {
  /** Runs it; a failure says so over the view. True once it is done. */
  run: (work: () => Promise<unknown>) => Promise<boolean>;
  busy: boolean;
  /** Whether the person may change the session's repository. */
  can: boolean;
  /** Notes what was last discarded, to offer it back in the view; nothing lets it go. */
  discarded: (put?: Put) => void;
}

export const Work = createContext<Work>({
  run: async () => false,
  busy: false,
  can: false,
  discarded: () => {},
});

export const useWork = () => useContext(Work);

/** Runs `work`, saying what went wrong over the view: a part's own failures. */
export function useRun(setBusy: (busy: boolean) => void, after: () => void) {
  const toast = useToast();
  return async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      return true;
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : String(error),
        tone: "danger",
      });
      return false;
    } finally {
      setBusy(false);
      after();
    }
  };
}

/**
 * Reads again when the session beside the view has worked, and when the repository changed
 * from another window or device; not as the view first shows.
 */
export function useAgain(reload: () => unknown) {
  const revision = useRevision();
  const read = useRef(reload);
  read.current = reload;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else void read.current();
  }, [revision]);
  useEvent("changed", () => void read.current());
}

/**
 * The agent of the session beside the view, by name, and how to ask it something as the
 * person's words: none for someone who only follows the session.
 */
export function useAgent() {
  const write = useWrite();
  const { context } = useSpace();
  const name = useActors().find((actor) => actor.id === context.actor_id)?.name;
  return { name: name ?? "the agent", ask: write };
}
