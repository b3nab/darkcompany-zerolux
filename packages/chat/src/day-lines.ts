import { useEffect, useMemo, useRef, useState } from "react";
import type { Chat } from "./useChat";
import { kernelUrl, request } from "./client";
import { sharedRead, useSharedRead } from "./shared-read";
import { onShift } from "./shift";

/**
 * Time as a line: each session, agent, person and room runs along it, left to right, up to now.
 * The last hour takes the most room and the morning the least, as rails seen from a train.
 */
const MIN = 60_000;
export const LINE_DAY = 14 * 60 * MIN;
const NEAR = 40 * MIN;
/** Where a time falls, from 0 (the start of the day shown) to 1 (now). */
export const placeOnLine = (at: number, now: number) => {
  const ago = Math.max(0, Math.min(LINE_DAY, now - at));
  return 1 - Math.log1p(ago / NEAR) / Math.log1p(LINE_DAY / NEAR);
};
/** A state that changes brings others with it: they are read together. */
const TOGETHER = 1_500;

/** A stretch of a session's or a room's day. */
export type Stroke = {
  kind: "working" | "asks" | "failed" | "meeting";
  from: number;
  /** Null while it still holds. */
  to: number | null;
};
export interface DayLines {
  sessions: Record<string, Stroke[]>;
  /** When something was said in a chat, by the minute. */
  chats: Record<string, number[]>;
}
const none: DayLines = { sessions: {}, chats: {} };

// One read and one notice timer for every screen that goes as far back.
type Snapshot = { now: number; lines: DayLines };
type Read = (kernel: string) => Promise<Snapshot>;
const reads = new Map<number, Read>();
const readOf = (back: number) => {
  let read = reads.get(back);
  if (!read)
    reads.set(
      back,
      (read = async (kernel) => {
        const now = Date.now();
        // The kernel clips at its own now. Ending at the time we sent the request
        // would close every live stroke while the request was in transit.
        const shift = await request<Partial<Snapshot>>(
          kernel,
          `/shift?from=${now - back}&to=${Number.MAX_SAFE_INTEGER}`,
        );
        // A kernel from before the lines says nothing of them.
        return { now: shift.now ?? Date.now(), lines: shift.lines ?? none };
      }),
    );
  return read;
};

function watch(load: Read, kernel: string) {
  let due: ReturnType<typeof setTimeout> | undefined;
  const stop = onShift(kernel, () => {
    due ??= setTimeout(() => {
      due = undefined;
      void sharedRead(load, kernel);
    }, TOGETHER);
  });
  let previous: string | undefined;
  return {
    screens: 0,
    said(next: string) {
      if (previous !== undefined && next !== previous)
        void sharedRead(load, kernel);
      previous = next;
    },
    close() {
      stop();
      clearTimeout(due);
    },
  };
}
const active = new Map<string, ReturnType<typeof watch>>();

/**
 * What each session and chat did since `back` ago, as the kernel saw it; read again as a
 * session's state changes and as something is said. `known` once it was read.
 */
export function useDayLines(
  chat: Chat,
  enabled = true,
  back = LINE_DAY,
  kernel = kernelUrl(),
) {
  const load = readOf(back);
  const { read: shown } = useSharedRead(load, kernel, enabled);
  const [now, setNow] = useState(Date.now);
  // Going further back, what was read stays until the rest is.
  const held = useRef<{ kernel: string; items: Snapshot }>(undefined);
  useEffect(() => {
    if (shown?.items) held.current = { kernel, items: shown.items };
    else if (!enabled || held.current?.kernel !== kernel)
      held.current = undefined;
  }, [enabled, kernel, shown?.items]);
  const current =
    shown?.items ??
    (enabled && held.current?.kernel === kernel
      ? held.current.items
      : undefined);
  const said = useMemo(
    () =>
      enabled
        ? chat.conversations.map((c) => `${c.id}:${c.last_seq}`).join()
        : "",
    [enabled, chat.conversations],
  );
  const key = `${back}:${kernel}`;
  useEffect(() => {
    if (!enabled) return;
    const here = active.get(key) ?? watch(load, kernel);
    active.set(key, here);
    here.screens++;
    void sharedRead(load, kernel, true);
    return () => {
      if (--here.screens) return;
      here.close();
      active.delete(key);
    };
  }, [load, kernel, enabled, key]);
  useEffect(() => {
    if (enabled) active.get(key)?.said(said);
  }, [key, enabled, said]);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      // The state change we missed may have been the last of the day.
      if (shown?.error !== undefined) void sharedRead(load, kernel, true);
    }, 15_000);
    return () => clearInterval(timer);
  }, [enabled, kernel, load, shown?.error]);
  return {
    lines: current?.lines ?? none,
    known: shown?.items !== undefined,
    // What is read later than the last tick is not ahead of now.
    now: Math.max(now, current?.now ?? 0),
  };
}
