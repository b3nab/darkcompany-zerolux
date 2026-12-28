import { useCallback, useEffect, useState } from "react";
import { kernelUrl, request } from "@zerolux/chat";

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
  /** The files it reads its instructions from. */
  memory: { path: string; tokens: number }[];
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
  /** It can be saved as a page to read or to give to someone. */
  exports?: boolean;
}
export interface HarnessServer {
  name: string;
  status: "connected" | "needs-auth" | "failed" | "off";
  tools: number;
  error?: string;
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
  | { aside: true };

const heard = new Map<string, Set<(state: HarnessState) => void>>();

/** A session's harness as it is now, and changing it; one read for all that shows it. */
export function useHarness(session: string, revision?: unknown) {
  const [state, setState] = useState<HarnessState>();
  const path = `/sessions/${encodeURIComponent(session)}/harness`;
  useEffect(() => {
    const all = heard.get(session) ?? new Set();
    heard.set(session, all.add(setState));
    return () => void all.delete(setState);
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
  }, [path, revision]);
  const change = useCallback(
    async (to: HarnessChange) => {
      const next = await request<HarnessState>(kernelUrl(), path, to);
      heard.get(session)?.forEach((tell) => tell(next));
    },
    [path, session],
  );
  return { state, change };
}
export type HarnessNow = ReturnType<typeof useHarness>;
