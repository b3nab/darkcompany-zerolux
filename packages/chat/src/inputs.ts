import { useEffect, useRef } from "react";
import type { DiscoveredSession, InputImage, InputMode } from "./chat";
import type { QueuedInput } from "./live";
import { ownCommand, type SessionBlock } from "./session-events";
import type { QueueItem } from "./queue";

export type NativeIdentity = Pick<
  DiscoveredSession,
  "harness" | "native_session_id"
>;

/** One local row through sending, queuing and recording; its id doesn't change. */
export interface SentInput {
  id: string;
  /** The session it goes to; for one written to an agent, the one shown until the kernel says. */
  session_id: string;
  /** Still addressed to a discovered record, until the kernel attaches it. */
  native?: boolean;
  /** Reconcile an attach the kernel completed before the client could save its receipt. */
  nativeIdentity?: NativeIdentity;
  /** Written to an agent, not to a session: the kernel chooses the session, or starts one. */
  agent?: { id: string; folder?: string };
  text: string;
  images: InputImage[];
  mode: InputMode;
  after: number;
  status: "sending" | "queued" | "sent" | "failed";
  queueId?: string;
  error?: string;
  /** Where its session's record ended when it was written was not known: `after` is a guess. */
  unplaced?: boolean;
  /** Failed with no answer: its kernel may have it after all. A refused one it has not. */
  lost?: boolean;
}
const words = (text: string) => text.replace(/\s+/g, " ").trim();
export function unseenInputs(
  sent: SentInput[],
  sessionId: string,
  blocks: SessionBlock[],
  queue: QueuedInput[],
  from?: number,
  waiting: QueueItem[] = [],
  /** The queued inputs being handed to the harness, once the kernel said which. */
  handing?: string[],
  /**
   * The inputs this view saw in a queue since it opened: kept by the view, changed here. One
   * of them that left every queue is shown until its record is read.
   */
  queuedHere?: Set<string>,
  /** The commands of its person's own that show as they run (`useOwnRunning`). */
  running: string[] = [],
) {
  const mine = sent.filter((i) => i.session_id === sessionId);
  const recorded = new Set<string>();
  // A command of theirs is no message: it shows as it runs, then as its record has it.
  const ran = [
    ...blocks.flatMap((block) =>
      block.kind === "tool"
        ? [{ command: ownCommand(block), at: block.result?.at ?? Infinity }]
        : [],
    ),
    ...running.map((command) => ({ command, at: Infinity })),
  ].filter((one) => one.command !== undefined);
  for (const input of mine) {
    if (!input.text.startsWith("!")) continue;
    const command = words(input.text.slice(1));
    const at = ran.findIndex(
      (one) => one.command === command && one.at >= input.after,
    );
    if (at < 0) continue;
    ran.splice(at, 1);
    recorded.add(input.id);
  }
  const taken = new Set<string>();
  // A record that says which of the kernel's inputs an input is names them, whatever its
  // words became there, as a prompt template's or several inputs joined. One that names
  // none of the inputs written here is matched by its words, as any other.
  const named = new Set<SessionBlock>();
  for (const block of blocks) {
    if (block.kind !== "input" || !block.kept) continue;
    for (const input of mine)
      if (input.queueId && block.kept.includes(input.queueId)) {
        recorded.add(input.id);
        named.add(block);
      }
  }
  // In order, an exact native input accounts for one submission. A batch of queued
  // inputs is one native message, joined with blank lines by the kernel.
  for (const block of blocks) {
    if (block.kind !== "input" || block.chat || named.has(block)) continue;
    const candidates = mine.filter(
      (i) => !recorded.has(i.id) && i.after <= block.at,
    );
    const text = words(block.text);
    const possible = (i: SentInput) =>
      words(i.text) === text &&
      (block.images === undefined || i.images.length === block.images);
    const single = candidates.find((i) => i.status !== "failed" && possible(i));
    if (single) {
      recorded.add(single.id);
      continue;
    }
    const batch = candidates.filter(
      (i) => i.queueId && i.status !== "failed" && i.text,
    );
    let found = false;
    for (let a = 0; a < batch.length && !found; a++) {
      let joined = "",
        imageCount = 0;
      for (let b = a; b < batch.length; b++) {
        joined += (b > a ? " " : "") + words(batch[b]!.text);
        if (!text.startsWith(joined)) break;
        imageCount += batch[b]!.images.length;
        if (
          joined === text &&
          (block.images === undefined || imageCount === block.images)
        ) {
          for (const i of batch.slice(a, b + 1)) recorded.add(i.id);
          found = true;
          break;
        }
      }
    }
    // A failed one is matched only where its kernel may have it, after where it was written:
    // a refused one, or one placed by a guess, is never taken for an older input it repeats.
    if (!found) {
      const failed = candidates.find(
        (i) => i.status === "failed" && i.lost && !i.unplaced && possible(i),
      );
      if (failed) recorded.add(failed.id);
    }
  }
  return mine.flatMap((input) => {
    if (recorded.has(input.id)) {
      queuedHere?.delete(input.id);
      return [];
    }
    if (input.status === "failed") return [input];
    // Seen on its way from here: shown until its record is read, wherever it goes.
    if (input.status === "sending") queuedHere?.add(input.id);
    const held = input.queueId
      ? waiting.find((q) => q.id === input.queueId)
      : undefined;
    if (held) {
      queuedHere?.add(input.id);
      return [{ ...input, text: held.text, status: "queued" as const }];
    }
    // Out of ZeroLux's queue it may wait in the harness's own, for the next step of the
    // turn it was sent into: alone, or joined with the others that left with it.
    const text = words(input.text);
    const queued = queue.find(
      (q) =>
        !taken.has(q.id) &&
        (words(q.text) === text ||
          (!!input.queueId && !!text && words(q.text).includes(text))),
    );
    if (queued) {
      const alone = words(queued.text) === text;
      if (alone) taken.add(queued.id);
      queuedHere?.add(input.id);
      return [
        {
          ...input,
          text: alone ? queued.text : input.text,
          status: "queued" as const,
        },
      ];
    }
    if (input.queueId) {
      // Only the kernel says where it is: until the queue is read, it is on its way.
      if (input.status !== "sent" || !handing) return [input];
      if (handing.includes(input.queueId)) {
        queuedHere?.add(input.id);
        return [input];
      }
      // Out of every queue, its session has it. Seen leaving a queue here, its record is
      // about to be read at the end of what is shown; otherwise it is in the record
      // already, shown or further up, and never again at the end.
      return queuedHere?.has(input.id) ? [input] : [];
    }
    if (from !== undefined && input.after < from && input.status === "sent")
      return [];
    return [input];
  });
}

/** How long an input may stay handed over and out of the record of a session at rest. */
export const UNRECORDED_AFTER = 20_000;

/**
 * Keeps since when each input shown has been handed over, in no queue and out of its
 * session's record while the session rests: `shown` is what `unseenInputs` says now.
 */
export function noteUnrecorded(
  since: Map<string, number>,
  shown: SentInput[],
  resting: boolean,
  now: number,
  /** The inputs the kernel is handing over or its harness holds, once it said which. */
  handing?: string[],
) {
  const waiting = new Set(
    resting ? shown.filter((i) => unkept(i, handing)).map((i) => i.id) : [],
  );
  for (const id of [...since.keys()]) if (!waiting.has(id)) since.delete(id);
  for (const id of waiting) if (!since.has(id)) since.set(id, now);
}

/**
 * Handed over and kept by no one: the kernel keeps an input until its session has it, so
 * one it knows is waited on only once it keeps it no longer.
 */
const unkept = (input: SentInput, handing?: string[]) =>
  input.status === "sent" &&
  (!input.queueId || (!!handing && !handing.includes(input.queueId)));

/** The inputs that waited so for too long, taken out: they show as not recorded. */
export function dueUnrecorded(since: Map<string, number>, now: number) {
  const due = [...since]
    .filter(([, at]) => now - at >= UNRECORDED_AFTER)
    .map(([id]) => id);
  for (const id of due) since.delete(id);
  return due;
}

/**
 * No input waits in silence: one the session shown took, that is in no queue and not in
 * its record while the session rests, is reported after a while, to show as not recorded.
 * `shown` is what `unseenInputs` says of the session, `working` whether it is at work.
 */
export function useUnrecordedInputs(
  shown: SentInput[],
  working: boolean,
  report: (input: SentInput) => void,
  /** The inputs the kernel is handing over or its harness holds, once it said which. */
  handing?: string[],
) {
  const since = useRef(new Map<string, number>());
  const now = useRef({ shown, report });
  now.current = { shown, report };
  const waiting = working
    ? ""
    : shown
        .filter((i) => unkept(i, handing))
        .map((i) => i.id)
        .join(" ");
  useEffect(() => {
    noteUnrecorded(since.current, shown, !working, Date.now(), handing);
    if (!waiting) return;
    const timer = setInterval(() => {
      for (const id of dueUnrecorded(since.current, Date.now())) {
        const input = now.current.shown.find((i) => i.id === id);
        if (input) now.current.report(input);
      }
    }, 1000);
    return () => clearInterval(timer);
    // The inputs waiting and the session's rest decide; `shown` is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);
}
