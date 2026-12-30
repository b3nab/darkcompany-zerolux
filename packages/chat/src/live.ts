import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import type { SessionGoal } from "./goal";
import {
  currentStep,
  ownCommand,
  type SessionEvent,
  type ToolBlock,
} from "./session-events";
import { StreamHandoff } from "./stream-handoff";

/** What a session is producing right now, before its harness writes it to the native record. */
type LiveKind = "text" | "thinking" | "output";

/** The tool whose output it is, as its harness names it, with what the tool was given. */
interface LiveTool {
  name: string;
  input: unknown;
}

/** An item of the step in progress: the agent's words, its reasoning or a tool's output. */
export interface LiveItem {
  id: string;
  kind: LiveKind;
  text: string;
  /** Complete: the native record has it, and it goes once the record shown has it too. */
  done?: boolean;
  /** A tool's output: the tool, as its harness said when the tool started. */
  tool?: LiveTool;
  /**
   * The recorded tool whose block a tool's output is drawn in: its own call, or the tool
   * that runs it. None while the record shown has neither.
   */
  within?: string;
}

/** A tool's output not yet in the record, drawn as the tool's own block will be. */
export const liveToolBlock = (item: LiveItem): ToolBlock => ({
  key: `live:${item.id}`,
  time: null,
  kind: "tool",
  id: item.id,
  name: item.tool?.name ?? "Tool",
  input: item.tool?.input ?? null,
});

/**
 * What a run of recorded tools shows of what is printing now: each tool's own output in its
 * row (`own`), and, in rows of their own after it (`rows`), with the tool each is, the output
 * of a tool the record does not name that one of them runs, or of one drawn in a group of
 * reads (`grouped`).
 */
export function liveInTools(
  tools: ToolBlock[],
  live: LiveItem[],
  grouped: ReadonlySet<string> = new Set(),
) {
  const recorded = new Map(tools.map((tool) => [tool.id, tool]));
  const printing = live.filter(
    (item) => item.within !== undefined && recorded.has(item.within),
  );
  const own = new Map(
    printing
      .filter((item) => item.id === item.within && !grouped.has(item.id))
      .map((item) => [item.id, item]),
  );
  const rows = printing
    .filter((item) => !own.has(item.id))
    .map((item) => ({
      item,
      tool: recorded.get(item.id) ?? liveToolBlock(item),
    }));
  return { own, rows };
}

/**
 * What is printing now that no run of recorded tools shows, as one drawn on its own (a
 * subagent's) holds no rows: drawn at the end of the stream, each as its tool.
 */
export function liveLeft(
  runs: { kind: string; tools?: ToolBlock[]; active?: boolean }[],
  live: LiveItem[],
) {
  const shown = new Set(
    runs.flatMap((run) => (run.tools ?? []).map((tool) => tool.id)),
  );
  // Work that goes on has the tools that are not recorded yet too.
  const goesOn = runs.some((run) => run.active);
  return live.filter((item) =>
    item.within === undefined
      ? item.kind !== "output" || !goesOn
      : !shown.has(item.within),
  );
}

/** An input of the owner's, waiting in the harness's queue for the turn to end. */
export interface QueuedInput {
  id: string;
  text: string;
  /** Whether it can still be rewritten or taken back: only where its harness allows it. */
  changeable: boolean;
}

/** How full a session's context is and what it has used, as its harness counts them; null when it does not say. */
export interface SessionUsage {
  context_tokens: number | null;
  context_window: number | null;
  total_tokens: number | null;
  cost_usd: number | null;
}

export type LiveChange =
  | {
      type: "append" | "set";
      item: string;
      kind: LiveKind;
      text: string;
      /** The tool whose output it is, when the item opens or the harness says it again. */
      tool?: LiveTool;
    }
  | { type: "done"; item: string }
  | { type: "clear" }
  /** The whole queue as it is now. */
  | { type: "queue"; items: QueuedInput[] }
  /** The latest usage, in place of the one before. */
  | ({ type: "usage" } & Partial<SessionUsage>)
  /** The goal as it is now; null once cleared. */
  | { type: "goal"; goal: SessionGoal | null }
  /** Its context began or stopped being summarized. */
  | { type: "compacting"; active: boolean };

/** What is in progress and what waits, and the number of the last change it includes. */
export interface LiveState {
  seq: number;
  items: LiveItem[];
  queue: QueuedInput[];
  usage: SessionUsage | null;
  /** What it works toward on its own: its harness's goal. */
  goal: SessionGoal | null;
  /** Its context is being summarized, from the start until the summary or its failure. */
  compacting: boolean;
}

/** The kernel's notice of a session's changes, numbered from `first`. */
export interface LiveNotice {
  type: "session.live";
  session_id: string;
  first: number;
  changes: LiveChange[];
}

export const noLive: LiveState = {
  seq: 0,
  items: [],
  queue: [],
  usage: null,
  goal: null,
  compacting: false,
};

/** What the kernel sends of a usage: what is missing is unknown. */
const usageOf = (usage: Partial<SessionUsage>): SessionUsage => ({
  context_tokens: usage.context_tokens ?? null,
  context_window: usage.context_window ?? null,
  total_tokens: usage.total_tokens ?? null,
  cost_usd: usage.cost_usd ?? null,
});

/** How full the context is, from 0 to 1, when the harness says both how much and of what. */
export function contextShare(usage: SessionUsage | null): number | undefined {
  if (
    usage?.context_tokens == null ||
    !Number.isFinite(usage.context_tokens) ||
    usage.context_tokens < 0 ||
    !usage.context_window ||
    !Number.isFinite(usage.context_window) ||
    usage.context_window <= 0
  )
    return undefined;
  return usage.context_tokens / usage.context_window;
}

/** Never round an almost-full window up to full. Above capacity show the actual count. */
export const contextPercent = (share: number) =>
  Math.floor(share * 100 + Number.EPSILON * 100);

/**
 * The state after a notice, its changes applied in order after `seq`; those already in it are
 * skipped. Undefined when a change before them is missing: the state is read again.
 */
export function applyLive(
  state: LiveState,
  notice: Pick<LiveNotice, "first" | "changes">,
): LiveState | undefined {
  if (notice.first > state.seq + 1) return undefined;
  let items = state.items;
  let queue = state.queue;
  let usage = state.usage;
  let goal = state.goal;
  let compacting = state.compacting;
  notice.changes.forEach((change, n) => {
    if (notice.first + n <= state.seq) return;
    // The turn's end leaves the queue, and a compaction, which runs outside turns too.
    if (change.type === "clear") items = [];
    else if (change.type === "compacting") compacting = change.active;
    else if (change.type === "queue") queue = change.items;
    else if (change.type === "usage") usage = usageOf(change);
    else if (change.type === "goal") goal = change.goal;
    else if (change.type === "done")
      items = items.map((open) =>
        open.id === change.item ? { ...open, done: true } : open,
      );
    else if (items.some((open) => open.id === change.item))
      items = items.map((open) =>
        open.id === change.item
          ? {
              ...open,
              text:
                change.type === "set" ? change.text : open.text + change.text,
              ...(change.tool ? { tool: change.tool } : {}),
            }
          : open,
      );
    else
      items = [
        ...items,
        {
          id: change.item,
          kind: change.kind,
          text: change.text,
          ...(change.tool ? { tool: change.tool } : {}),
        },
      ];
  });
  return {
    seq: Math.max(state.seq, notice.first + notice.changes.length - 1),
    items,
    queue,
    usage,
    goal,
    compacting,
  };
}

/** The kernel's `/sessions/{id}/live`: a kernel without a queue leaves it out. */
export type LiveRead = Pick<LiveState, "seq" | "items"> & Partial<LiveState>;
type Read = (sessionId: string) => Promise<LiveRead>;
interface Watched {
  state: LiveState;
  read: Read;
  /** Notices that came while the state was being read again; applied after it. */
  waiting?: LiveNotice[];
  listeners: Set<() => void>;
  /** Only record views wait for their own copy of an item before retiring it. */
  records: number;
  handoff?: StreamHandoff;
}
const watched = new Map<string, Watched>();

function publish(entry: Watched, state: LiveState) {
  entry.state = state;
  entry.listeners.forEach((listener) => listener());
}

function reread(sessionId: string) {
  const entry = watched.get(sessionId);
  if (!entry || entry.waiting) return;
  entry.waiting = [];
  entry.read(sessionId).then(
    (read) => {
      const waiting = entry.waiting ?? [];
      entry.waiting = undefined;
      let state: LiveState | undefined = {
        seq: read.seq,
        items: read.items.map(({ id, kind, text, tool }) => ({
          id,
          kind,
          text,
          ...(tool ? { tool } : {}),
        })),
        queue: read.queue ?? [],
        usage: read.usage ? usageOf(read.usage) : null,
        goal: read.goal ?? null,
        compacting: read.compacting ?? false,
      };
      entry.handoff?.snapshot(state.items);
      for (const notice of waiting) {
        if (!state) break;
        const previous = state.seq;
        state = applyLive(state, notice);
        if (state)
          notice.changes.forEach((c, i) => {
            if (notice.first + i > previous) entry.handoff?.change(c);
          });
      }
      if (state) publish(entry, state);
      else reread(sessionId);
    },
    () => {
      // Kept as it was; the next notice or reconnection reads it again.
      entry.waiting = undefined;
    },
  );
}

/** A deliberate history edit invalidates the old branch's live projection. */
export function resetStream(sessionId: string) {
  const entry = watched.get(sessionId);
  if (!entry) return;
  if (entry.handoff) entry.handoff = new StreamHandoff();
  publish(entry, { ...entry.state, items: [] });
}

/** A session's live notice, for whoever is following that session. */
export function liveNotice(notice: LiveNotice) {
  const entry = watched.get(notice.session_id);
  if (!entry) return;
  if (entry.waiting) return void entry.waiting.push(notice);
  const state = applyLive(entry.state, notice);
  if (!state) return reread(notice.session_id);
  notice.changes.forEach((c, i) => {
    if (notice.first + i > entry.state.seq) entry.handoff?.change(c);
  });
  publish(entry, state);
}

/** After a reconnection, every followed session is read again: notices may have been missed. */
export function liveResync() {
  watched.forEach((_, sessionId) => reread(sessionId));
}

/** Follows a session's live state from the kernel; the last one to stop forgets it. */
export function watchLive(sessionId: string, read: Read, listener: () => void) {
  let entry = watched.get(sessionId);
  if (!entry) {
    entry = {
      state: noLive,
      read,
      listeners: new Set(),
      records: 0,
    };
    watched.set(sessionId, entry);
  }
  const followed = entry;
  followed.listeners.add(listener);
  if (followed.listeners.size === 1) reread(sessionId);
  return () => {
    followed.listeners.delete(listener);
    if (!followed.listeners.size && watched.get(sessionId) === followed)
      watched.delete(sessionId);
  };
}

export const liveState = (sessionId: string) =>
  watched.get(sessionId)?.state ?? noLive;

/**
 * A part of a session's live state, followed while shown: a view draws again only when that
 * part changes, not at every word the session streams.
 */
function useLiveState<Part>(
  sessionId: string,
  read: Read,
  pick: (state: LiveState) => Part,
) {
  const subscribe = useCallback(
    (listener: () => void) => watchLive(sessionId, read, listener),
    // The reader stays the same for a session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionId],
  );
  const snapshot = () => pick(liveState(sessionId));
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
const whole = (state: LiveState) => state;

/** A preview follows only the latest open item. Completed items give way to the session summary. */
export function useSessionPreview(sessionId: string, read: Read) {
  const live = useLiveState(sessionId, read, ({ items }) => {
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if (!item.done) return item;
    }
    return undefined;
  });
  const step =
    live &&
    (live.kind === "output"
      ? live.tool && currentStep([liveToolBlock(live)])
      : currentStep([
          { key: live.id, time: null, kind: live.kind, text: live.text },
        ]));
  return { live, step };
}

// A preview may already be following this session. Start the handoff with only what is still live.
function fromOpen(items: LiveItem[]) {
  const handoff = new StreamHandoff();
  handoff.snapshot(items.filter((item) => !item.done));
  return handoff;
}

/**
 * What the session is producing right now, after the record's events: a tool's output goes
 * in the block of the recorded tool it is `within`, the rest at the end of its stream.
 * `read` gets `/sessions/{id}/live`; `record` changes whenever the record shown grows, and
 * then complete items give way to their events.
 */
export function useSessionLive(
  sessionId: string,
  read: Read,
  record: SessionEvent[],
): LiveItem[] {
  const state = useLiveState(sessionId, read, whole);
  const handoff = watched.get(sessionId)?.handoff;
  useEffect(() => {
    const entry = watched.get(sessionId);
    if (!entry) return;
    entry.handoff ??= fromOpen(entry.state.items);
    entry.records++;
    return () => {
      if (--entry.records === 0) entry.handoff = undefined;
    };
  }, [sessionId]);
  useEffect(() => {
    const shown = watched.get(sessionId)?.handoff;
    if (shown) shown.observe(record, shown.project(record).accepted);
  }, [sessionId, record, state, handoff]);
  if (!handoff && !state.items.length) return [];
  return (handoff ?? fromOpen(state.items)).project(record).rows;
}

/** The commands of its person's own the session shows as they run: no change as they print. */
export function useOwnRunning(sessionId: string, read: Read) {
  const commands = useLiveState(sessionId, read, (state) =>
    state.items
      .flatMap(
        (item) =>
          ownCommand({ id: item.id, input: item.tool?.input ?? null }) ?? [],
      )
      .join("\n"),
  );
  return useMemo(() => (commands ? commands.split("\n") : []), [commands]);
}

/** The owner's inputs waiting in the session's queue, in order, to show above the box. */
export const useSessionQueue = (sessionId: string, read: Read) =>
  useLiveState(sessionId, read, (state) => state.queue);

/** How full the session's context is and what it has used, as its harness last reported. */
export const useSessionUsage = (sessionId: string, read: Read) =>
  useLiveState(sessionId, read, (state) => state.usage);

/** The goal the session works toward on its own, as its harness last reported. */
export const useSessionGoal = (sessionId: string, read: Read) =>
  useLiveState(sessionId, read, (state) => state.goal);

/** Whether the session's context is being summarized now, whoever started it. */
export const useSessionCompacting = (sessionId: string, read: Read) =>
  useLiveState(sessionId, read, (state) => state.compacting);
