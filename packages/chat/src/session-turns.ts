import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "./client";
import { deliveredMessages, sessionBlocks } from "./session-events";
import type { SessionBlock, SessionEvent } from "./session-events";
import { latestPlan } from "./tool-view";
import type { PlanStep } from "./tool-view";

/** One thing asked of a session, and how long it was worked on. */
export interface Turn {
  /** Where its input is in the record. */
  at: number;
  words: string;
  /** When it was asked, in ms; none when the record does not say. */
  from: number | null;
  /** When its latest work was written; null while it runs. */
  to: number | null;
  failed: boolean;
}

/** A turn as the kernel read it, times as the harness wrote them. */
export interface RecordedTurn {
  at: number;
  words: string;
  from: string | null;
  to: string | null;
  failed: boolean;
}

const ms = (time: string | null | undefined) => {
  const at = Date.parse(time ?? "");
  return Number.isFinite(at) ? at : null;
};

const firstLine = (text: string) =>
  (deliveredMessages(text)?.[0]?.text ?? text).trim().split("\n")[0]!;

/**
 * Everything asked of a session: `recorded` before what is read of its record, then what is
 * read, which may begin inside a turn asked before it.
 */
export function sessionTurns(
  recorded: RecordedTurn[],
  events: SessionEvent[],
  blocks: SessionBlock[],
  working: boolean,
): Turn[] {
  // A corrected input takes the place of the one it corrects, and of all after it.
  let before = events[0]?.at ?? Infinity;
  for (const event of events)
    if (event.type === "input_edited") before = Math.min(before, event.before);
  const turns: Turn[] = recorded
    .filter((turn) => turn.at < before)
    .map((turn) => ({ ...turn, from: ms(turn.from), to: ms(turn.to) }));
  for (const block of blocks) {
    const time = ms(block.time);
    if (block.kind === "input")
      turns.push({
        at: Number(block.key.split(".")[0]),
        words: firstLine(block.text),
        from: time,
        to: null,
        failed: false,
      });
    else {
      const last = turns.at(-1);
      if (!last) continue;
      if (time !== null) last.to = Math.max(time, last.from ?? time);
      if (block.kind === "turn") last.failed = block.status === "error";
    }
  }
  const last = turns.at(-1);
  if (last && working) last.to = null;
  return turns;
}

/**
 * The plan a session has now: `recorded`, the calls it stands by that come before what is read
 * of its record, then what is read.
 */
export function sessionPlan(
  recorded: SessionEvent[],
  events: SessionEvent[],
  blocks: SessionBlock[],
): PlanStep[] | undefined {
  const from = events[0]?.at ?? Infinity;
  return latestPlan([
    ...sessionBlocks(recorded).filter(
      (block) => Number(block.key.split(".")[0]) < from,
    ),
    ...blocks,
  ]);
}

/**
 * Everything asked of a session and its plan, from its beginning, whatever part of its record is read
 * (`useSessionEvents`): the kernel reads the rest. A kernel that cannot leaves what is read.
 */
export function useSessionTurns(
  sessionId: string,
  {
    events,
    more,
    anew,
  }: {
    events: SessionEvent[];
    /** There is earlier work, not read. */
    more: boolean;
    /** Changes when what was read no longer holds. */
    anew: number;
  },
  blocks: SessionBlock[],
  working: boolean,
): { turns: Turn[]; plan: PlanStep[] | undefined } {
  const [recorded, setRecorded] = useState<{
    of: string;
    turns: RecordedTurn[];
    plan: SessionEvent[];
  }>();
  const of = `${sessionId}:${anew}`;
  useEffect(() => {
    if (!more) return;
    let retry: ReturnType<typeof setTimeout>;
    let closed = false;
    const read = () =>
      api<{ turns: RecordedTurn[]; plan?: SessionEvent[] }>(
        `/sessions/${encodeURIComponent(sessionId)}/turns`,
      ).then(
        ({ turns, plan = [] }) => {
          if (!closed) setRecorded({ of, turns, plan });
        },
        (error: unknown) => {
          // One it did not answer is asked again; one it does not know is not.
          if (!closed && !(error instanceof ApiError))
            retry = setTimeout(read, 3000);
        },
      );
    void read();
    return () => {
      closed = true;
      clearTimeout(retry);
    };
  }, [sessionId, of, more]);
  const known = recorded?.of === of ? recorded : undefined;
  return useMemo(
    () => ({
      turns: sessionTurns(known?.turns ?? [], events, blocks, working),
      plan: sessionPlan(known?.plan ?? [], events, blocks),
    }),
    // The blocks are the events'.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [known, blocks, working],
  );
}

/** How much of the line a turn takes, by how long it was worked on. */
export const turnWeight = (turn: Turn, now: number) =>
  turn.from === null
    ? 1
    : Math.sqrt(Math.max(1, ((turn.to ?? now) - turn.from) / 60_000));

/** The least a turn takes of the line, in points: more than fit go on past its edge. */
export const turnLeast = (weight: number) => Math.max(6, weight * 3);

/** The turns' widths on a line `room` wide with no gaps: all of it, or the least of each. */
export function turnWidths(weights: number[], room: number): number[] {
  const least = weights.map(turnLeast);
  // The ones a share of the room leaves too small take their least, and the others the rest.
  let free = weights.map((_, i) => i);
  let left = room;
  while (free.length) {
    const unit = left / free.reduce((sum, i) => sum + weights[i]!, 0);
    const small = free.filter((i) => weights[i]! * unit < least[i]!);
    if (!small.length)
      return weights.map((weight, i) =>
        free.includes(i) ? weight * unit : least[i]!,
      );
    for (const i of small) left -= least[i]!;
    free = free.filter((i) => !small.includes(i));
  }
  return least;
}
