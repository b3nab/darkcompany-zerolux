import { useCallback, useEffect, useRef } from "react";
import { ApiError, kernelUrl, request } from "./client";
import {
  rereadShown,
  sharedAnswer,
  sharedLatest,
  sharedRead,
  useSharedRead,
} from "./shared-read";

/**
 * What a session's harness holds besides its words: what fills its context, the servers, skills
 * and agents it can call, what it was told by its files, and the ways it works that it lets one
 * change. Each harness says only what it has.
 */
export interface HarnessState {
  version: string;
  /** What its context is made of, in tokens, as its harness counts it. */
  context: { name: string; tokens: number; kind: "used" | "free" | "kept" }[];
  servers: HarnessServer[];
  skills: { name: string; about: string; on: boolean; fixed?: boolean }[];
  agents: { name: string; about: string }[];
  /** The files it reads its instructions from; how large each is, where its harness says. */
  memory: { path: string; tokens?: number }[];
  hooks: { when: string; command: string }[];
  /** The ways it works, each with its choices; on or off where it has none. */
  ways: HarnessWay[];
  /** What it thinks comes next: offered in the box, while it is empty. */
  next: string | null;
  /** The folders it works in besides its own; none where it takes no other. */
  folders?: string[];
  /** The ways taken from one of its inputs, at its place in the record: one is shown. */
  branches?: { at: number; now: number; of: number }[];
  /** What it runs can go on beside it, while it does something else. */
  aside?: boolean;
  /**
   * What goes on beside its work: what its harness lists, and the commands of its person's
   * own that run. Each can be stopped.
   */
  beside?: {
    id: string;
    name: string;
    /** A command of its person's own: in no turn, it is stopped with none at work. */
    own?: boolean;
  }[];
  /** Its harness makes a page of it, to read or to give to someone. */
  exports?: boolean;
  /** It runs a command of its person's own in its folder: a line that begins with `!`. */
  shell?: boolean;
  /** What was chosen that its harness only takes as it starts: it holds from its next start. */
  later?: HarnessChange[];
}
export interface HarnessServer {
  name: string;
  status: "connected" | "needs-auth" | "failed" | "off" | "starting";
  tools: number;
  error?: string;
  /** What its harness lets one do with it: turn it on and off, sign in, connect again. */
  can: ("switch" | "sign-in" | "again")[];
  /** The page its sign-in goes on in, once asked for. */
  url?: string;
}
export interface HarnessWay {
  key: string;
  label: string;
  about: string;
  value: string | boolean;
  options?: Record<string, string>;
  /** Beside the model, as it is changed as often. */
  near?: boolean;
}
export type HarnessChange =
  | { server: string; to: "on" | "off" | "sign-in" | "again" }
  | { skill: string; on: boolean }
  | { way: string; value: string | boolean }
  | { folder: string }
  | { branch: { at: number; to: number } }
  | { aside: true }
  /** One of what goes on beside its work. */
  | { stop: string };

const path = (session: string) =>
  `/sessions/${encodeURIComponent(session)}/harness`;

async function read(key: string): Promise<HarnessState | undefined> {
  const at = key.indexOf("\n");
  const before = sharedLatest(read, key);
  let state: HarnessState | undefined;
  try {
    state = await request<HarnessState>(key.slice(0, at), key.slice(at + 1));
  } catch (error) {
    // Keep a reading through a lost connection, never through losing access.
    if (!(error instanceof ApiError && [401, 403, 404].includes(error.status)))
      throw error;
  }
  // A change confirmed while this read ran is newer than its answer.
  const current = sharedLatest(read, key);
  return current === before ? state : current;
}

// Several views can see the same revision in one render.
const changed = new Set<string>();

/** A session changed: what shows its harness reads it again. */
export function harnessNotice(session: string) {
  const key = `${kernelUrl()}\n${path(session)}`;
  if (changed.has(key)) return;
  changed.add(key);
  queueMicrotask(() => {
    changed.delete(key);
    rereadShown(read, key);
  });
}

/** After a reconnection, every harness shown is read again: notices may have been missed. */
export function harnessResync() {
  rereadShown(read);
}

/**
 * A session's harness as it is now, and changing it; one read for all that shows it. A change
 * it did not take goes to `failed`, and answers nothing.
 */
export function useHarness(
  session: string,
  revision?: unknown,
  failed?: (error: unknown) => void,
) {
  const say = useRef(failed);
  say.current = failed;
  const kernel = kernelUrl();
  const key = `${kernel}\n${path(session)}`;
  const { read: latest } = useSharedRead(read, key, true);
  const previous = useRef({ key, revision });
  useEffect(() => {
    // Opening a second view joins a pending read. New activity needs a fresh one.
    const join =
      previous.current.key !== key ||
      Object.is(previous.current.revision, revision);
    previous.current = { key, revision };
    if (join) void sharedRead(read, key, true);
    else harnessNotice(session);
  }, [key, revision, session]);
  const change = useCallback(
    async (to: HarnessChange) => {
      try {
        const next = await request<HarnessState>(kernel, path(session), to);
        sharedAnswer(read, key, next);
        return next;
      } catch (error) {
        if (!say.current) throw error;
        say.current(error);
      }
    },
    [kernel, session, key],
  );
  /** The session as a page of its harness's own making, where it says it makes one. */
  const page = useCallback(
    async () =>
      (await request<{ text: string }>(kernel, `${path(session)}/page`, {}))
        .text,
    [kernel, session],
  );
  return { state: latest?.items, change, page };
}
export type HarnessNow = ReturnType<typeof useHarness>;

/** Whether a session's harness was given anything to use or to follow: a new one may hold none. */
export const holdsAny = (state: HarnessState) =>
  [state.servers, state.skills, state.agents, state.memory, state.hooks].some(
    (kind) => kind.length > 0,
  );
