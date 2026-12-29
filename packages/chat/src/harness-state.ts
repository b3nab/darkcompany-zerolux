import { useCallback, useEffect, useState } from "react";
import { kernelUrl, request } from "./client";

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

const heard = new Map<string, Set<(state: HarnessState) => void>>();
const shown = new Map<string, Set<() => void>>();

/** A session changed: what shows its harness reads it again. */
export function harnessNotice(session: string) {
  shown.get(session)?.forEach((read) => read());
}

/** After a reconnection, every harness shown is read again: notices may have been missed. */
export function harnessResync() {
  shown.forEach((all) => all.forEach((read) => read()));
}

/** A session's harness as it is now, and changing it; one read for all that shows it. */
export function useHarness(session: string, revision?: unknown) {
  const [state, setState] = useState<HarnessState>();
  const [told, setTold] = useState(0);
  const path = `/sessions/${encodeURIComponent(session)}/harness`;
  useEffect(() => {
    const all = heard.get(session) ?? new Set();
    heard.set(session, all.add(setState));
    const read = () => setTold((n) => n + 1);
    const reads = shown.get(session) ?? new Set();
    shown.set(session, reads.add(read));
    return () => {
      all.delete(setState);
      reads.delete(read);
    };
  }, [session]);
  useEffect(() => {
    let live = true;
    request<HarnessState>(kernelUrl(), path).then(
      (next) => live && setState(next),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [path, revision, told]);
  const change = useCallback(
    async (to: HarnessChange) => {
      const next = await request<HarnessState>(kernelUrl(), path, to);
      heard.get(session)?.forEach((tell) => tell(next));
      return next;
    },
    [path, session],
  );
  /** The session as a page of its harness's own making, where it says it makes one. */
  const page = useCallback(
    async () =>
      (await request<{ text: string }>(kernelUrl(), `${path}/page`, {})).text,
    [path],
  );
  return { state, change, page };
}
export type HarnessNow = ReturnType<typeof useHarness>;
