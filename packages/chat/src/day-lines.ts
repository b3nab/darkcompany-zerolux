import { useEffect, useRef, useState } from "react";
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
/** The time at a place of the line. */
export const timeOnLine = (x: number, now: number) =>
  now - NEAR * Math.expm1((1 - x) * Math.log1p(LINE_DAY / NEAR));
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

// One read for every screen that goes as far back.
type Read = (kernel: string) => Promise<DayLines>;
const reads = new Map<number, Read>();
const readOf = (back: number) => {
  let read = reads.get(back);
  if (!read)
    reads.set(
      back,
      (read = async (kernel) => {
        const now = Date.now();
        const shift = await request<{ lines?: DayLines }>(
          kernel,
          `/shift?from=${now - back}&to=${now}`,
        );
        // A kernel from before the lines says nothing of them.
        return shift.lines ?? none;
      }),
    );
  return read;
};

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
  const [held, hold] = useState(none);
  if (shown?.items && shown.items !== held) hold(shown.items);
  const said = chat.conversations.map((c) => c.id + c.last_seq).join();
  const first = useRef(true);
  useEffect(() => {
    if (!enabled) return;
    let due: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      due ??= setTimeout(() => {
        due = undefined;
        void sharedRead(load, kernel);
      }, TOGETHER);
    };
    const stop = onShift(kernel, again);
    return () => {
      stop();
      clearTimeout(due);
    };
  }, [load, kernel, enabled]);
  useEffect(() => {
    if (!enabled) return;
    // A screen that opens waits for the read under way; something new asks for one after it.
    void sharedRead(load, kernel, first.current);
    first.current = false;
  }, [load, kernel, enabled, said]);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [enabled]);
  return {
    lines: shown?.items ?? held,
    known: shown?.items !== undefined,
    // What is read later than the last tick is not ahead of now.
    now: Math.max(now, latest(shown?.items)),
  };
}

/** The last moment the lines speak of. */
const latest = (lines?: DayLines) =>
  Math.max(
    0,
    ...Object.values(lines?.sessions ?? {}).map(
      (line) => line.at(-1)?.to ?? line.at(-1)?.from ?? 0,
    ),
  );
