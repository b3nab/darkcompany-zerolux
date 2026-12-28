import { useEffect, useState } from "react";
import { kernelUrl, request } from "./client";
import type { Chat } from "./useChat";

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

export type Stroke = {
  kind: "working" | "asks" | "failed" | "meeting";
  from: number;
  /** Null while it still holds. */
  to: number | null;
};
export interface DayLines {
  sessions: Record<string, Stroke[]>;
  /** When something was said in a chat. */
  chats: Record<string, number[]>;
}

/** What each session and chat did since `days` ago, as the kernel saw it; read again as they change. */
export function useDayLines(chat: Chat, enabled = true, back = LINE_DAY) {
  const [lines, setLines] = useState<DayLines>({ sessions: {}, chats: {} });
  const [now, setNow] = useState(Date.now);
  const changed = [
    ...chat.sessions.map((s) => `${s.id}${s.activity}${s.output_at}`),
    ...chat.approvals.map((a) => a.id + a.status),
    ...chat.conversations.map((c) => c.id + c.last_seq),
  ].join();
  useEffect(() => {
    if (!enabled) return;
    let shown = true;
    const at = Date.now();
    request<{ lines?: DayLines }>(
      kernelUrl(),
      `/shift?from=${at - back}&to=${at}`,
    )
      .then((said) => {
        if (!shown || !said.lines) return;
        setLines(said.lines);
        setNow(Date.now());
      })
      .catch(() => {});
    return () => {
      shown = false;
    };
  }, [changed, enabled, back]);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [enabled]);
  return { lines, now };
}
