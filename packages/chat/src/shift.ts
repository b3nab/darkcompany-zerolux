import { useEffect, useState } from "react";
import { kernelUrl, request } from "./client";
import { rereadShown, sharedRead, useSharedRead } from "./shared-read";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * What a person's or an agent's sessions were for that person over a stretch, as the kernel
 * saw them and as a session's state says it: asking a person, working, failed, idle; or not
 * observed, where no kernel saw them or a session did not say what it did.
 */
export interface ShiftSegment {
  kind: "asks" | "working" | "failed" | "idle" | "unobserved";
  from: number;
  /** Null while it still holds. */
  to: number | null;
  /** Why it failed, when it says. */
  reason?: string;
}
/** Each person's and agent's lane over a time, by actor, from the sessions one may read. */
export interface Shift {
  from: number;
  to: number;
  /** When the kernel read it: nothing is said of later. */
  now: number;
  lanes: Record<string, ShiftSegment[]>;
}
export const shiftLabels: Record<ShiftSegment["kind"], string> = {
  working: "Working",
  asks: "Waiting for a person",
  idle: "Idle",
  failed: "Failed",
  unobserved: "Not observed",
};

/**
 * The last 16 hours, ending at the next even hour so the ticks fall on round times. `at`
 * places a time in it, from 0 to 1.
 */
export function shiftWindow(now = Date.now()) {
  const end = Math.ceil(now / (2 * HOUR)) * 2 * HOUR;
  const start = end - 16 * HOUR;
  return {
    start,
    end,
    now,
    /** One tick every two hours, from the start. */
    ticks: Array.from({ length: 8 }, (_, i) => start + i * 2 * HOUR),
    at: (time: number) =>
      Math.max(0, Math.min(1, (time - start) / (end - start))),
  };
}

// One read of a kernel's shift for every screen that shows it: the window of now.
const read = (kernel: string) => {
  const { start, end } = shiftWindow();
  return request<Shift>(kernel, `/shift?from=${start}&to=${end}`);
};

const listeners = new Map<string, Set<() => void>>();
/** Hears each time a kernel's sessions change state. */
export function onShift(kernel: string, listener: () => void) {
  const all = listeners.get(kernel) ?? new Set();
  listeners.set(kernel, all.add(listener));
  return () => void all.delete(listener);
}

/** A session's state changed, or notices may have been missed: the shift shown is read again. */
export const shiftNotice = (kernel: string) => {
  rereadShown(read, kernel);
  listeners.get(kernel)?.forEach((listener) => listener());
};

/** An actor's lane as drawn at `now`: what still holds reaches it. */
export const shiftSegments = (
  shift: Shift | undefined,
  actorId: string,
  now: number,
) =>
  (shift?.lanes[actorId] ?? []).map((segment) => ({
    ...segment,
    to: segment.to ?? now,
  }));

/**
 * The shift of the last 16 hours, read again when the kernel says it changed and when the
 * window moves on. While the kernel answers, what still holds grows with the time.
 */
export function useShift(enabled: boolean, kernel = kernelUrl()) {
  const [server] = useState(kernel);
  const { read: shown } = useSharedRead(read, server, enabled);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    void sharedRead(read, server, true);
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, [enabled, server]);
  const window = shiftWindow(now);
  const shift = shown?.items;
  const moved = shift !== undefined && shift.from !== window.start;
  useEffect(() => {
    if (enabled && moved) void sharedRead(read, server);
  }, [enabled, server, moved]);
  return {
    shift,
    window,
    error: shown?.error ?? "",
    /** Where what still holds reaches: now, or what the kernel last said when it fails. */
    until: shown?.error && shift ? shift.now : now,
  };
}
