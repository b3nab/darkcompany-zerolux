import type { LiveItem, LiveChange } from "./live";
import { ownCommand, type SessionEvent } from "./session-events";

/**
 * A tool's id and those of the tools that called it, nearest first. A harness names a call
 * one tool makes of another after its caller, `<caller>/<n>`, and records only the caller.
 */
function lineage(id: string) {
  const ids = [id];
  for (
    let cut = id.lastIndexOf("/");
    cut > 0;
    cut = id.lastIndexOf("/", cut - 1)
  )
    ids.push(id.slice(0, cut));
  return ids;
}

/** What this view has actually seen. End-of-stream is not acknowledgement by the record. */
export class StreamHandoff {
  private items = new Map<
    string,
    { item: LiveItem; after: number; done?: boolean }
  >();
  private matched = new Set<string>();
  private consumed = new Map<number, Set<number>>();
  // Tool ids belong to this native session/branch. Remember results across page changes:
  // reconnects can replay progress even after the result has scrolled out of the window.
  private finishedTools = new Set<string>();
  /** The recorded tool that was running each call the record never names, as one was seen. */
  private runners = new Map<string, string>();
  /** The recorded commands of its person's own that what ran here became. */
  private claimed = new Set<string>();
  private next = 0;
  change(c: LiveChange) {
    if (c.type === "clear") {
      // The turn is over: no tool runs any more, so none has output so far to show.
      this.dropOutput(() => true);
      this.matched.clear();
      return;
    }
    if (c.type === "done") {
      const row = this.items.get(c.item);
      if (row) row.done = true;
      this.matched.delete(c.item);
      return;
    }
    if ((c.type !== "append" && c.type !== "set") || this.matched.has(c.item))
      return;
    if (c.kind === "output" && this.recorded(c.item, this.finishedTools))
      return;
    const old = this.items.get(c.item);
    const tool = c.tool ?? old?.item.tool;
    this.items.set(c.item, {
      after: old?.after ?? this.next,
      done: old?.done,
      item: {
        id: c.item,
        kind: c.kind,
        text: c.type === "append" ? (old?.item.text ?? "") + c.text : c.text,
        ...(tool ? { tool } : {}),
      },
    });
  }
  snapshot(items: LiveItem[]) {
    for (const item of items) {
      this.change({
        type: "set",
        item: item.id,
        kind: item.kind,
        text: item.text,
        ...(item.tool ? { tool: item.tool } : {}),
      });
      if (item.done) this.change({ type: "done", item: item.id });
    }
    const active = new Set(items.map((i) => i.id));
    // What the kernel no longer holds of a tool's output has ended with its turn.
    this.dropOutput((id) => !active.has(id));
    for (const id of this.matched) if (!active.has(id)) this.matched.delete(id);
  }
  private dropOutput(which: (id: string) => boolean) {
    for (const [id, row] of this.items)
      if (row.item.kind === "output" && which(id)) this.items.delete(id);
  }
  /**
   * Whether the result of the tool, or of a tool that ran it, is among `results`: the one
   * that called it by name, or the one the record had running when it was seen.
   */
  private recorded(id: string, results: Set<string>) {
    const runner = this.runners.get(id);
    return (
      lineage(id).some((tool) => results.has(tool)) ||
      (runner !== undefined && results.has(runner))
    );
  }
  /**
   * The recorded tool a tool's output belongs to: its own call; the tool that called it by
   * name; the one seen running it; or else the one the record shows running now, as a
   * harness records a call before it runs it, and a script's commands not at all.
   */
  private within(id: string, record: Tools) {
    if (record.calls.has(id)) return id;
    const caller = lineage(id)
      .slice(1)
      .find((tool) => record.calls.has(tool));
    const runner = this.runners.get(id);
    return (
      caller ??
      (runner !== undefined && record.calls.has(runner) ? runner : undefined) ??
      record.running
    );
  }
  /**
   * Whether a tool's output so far has nothing left to show for: its result, or that of the
   * tool that ran it, is recorded; or it ended and was a call the record never names, run by
   * a tool the record has, whose block shows what follows.
   */
  private over(
    id: string,
    done: boolean | undefined,
    record: Tools,
    within: string | undefined,
  ) {
    if (
      this.recorded(id, record.results) ||
      this.recorded(id, this.finishedTools)
    )
      return true;
    return done === true && within !== undefined && within !== id;
  }
  /**
   * A command of its person's own that ended, as the record has it: under a name of the
   * record's, where its harness names it only as it writes it.
   */
  private ownRecorded(
    { item, after, done }: { item: LiveItem; after: number; done?: boolean },
    record: Tools,
    used: Set<string>,
  ) {
    const command = ownCommand({
      id: item.id,
      input: item.tool?.input ?? null,
    });
    if (!done || command === undefined) return;
    const found = record.own.find(
      (one) =>
        one.command === command &&
        one.at >= after &&
        !this.claimed.has(one.id) &&
        !used.has(one.id),
    );
    if (found) used.add(found.id);
    return found?.id;
  }
  /** Pure projection: the native row and its provisional copy never draw together. */
  project(events: SessionEvent[]) {
    const rows: LiveItem[] = [];
    const accepted: [string, number, number][] = [];
    const used = new Set<string>();
    const record = tools(events);
    const own = new Set<string>();
    for (const row of this.items.values()) {
      const { item, after, done } = row;
      if (item.kind === "output") {
        if (this.ownRecorded(row, record, own)) continue;
        // A tool has a native identity: its result can be read before its last line comes.
        const within = this.within(item.id, record);
        if (!this.over(item.id, done, record, within))
          rows.push(within === undefined ? item : { ...item, within });
        continue;
      }
      let match = false;
      let place = 0,
        prev = -1;
      for (const e of events) {
        place = e.at === prev ? place + 1 : 0;
        prev = e.at;
        // The byte cursor guards matching anonymous text by content.
        if (
          e.at < after ||
          this.consumed.get(e.at)?.has(place) ||
          used.has(`${e.at}:${place}`)
        )
          continue;
        const same =
          (e.type === "text" || e.type === "thinking") &&
          e.type === item.kind &&
          item.text.trim().length > 0 &&
          e.text.trim().startsWith(item.text.trim());
        if (same) {
          accepted.push([item.id, e.at, place]);
          used.add(`${e.at}:${place}`);
          match = true;
          break;
        }
      }
      if (!match) rows.push(item);
    }
    return { rows, accepted };
  }
  observe(events: SessionEvent[], accepted: [string, number, number][]) {
    const record = tools(events);
    for (const id of record.results) this.finishedTools.add(id);
    const own = new Set<string>();
    for (const [id, row] of this.items) {
      if (row.item.kind !== "output") continue;
      if (this.ownRecorded(row, record, own)) {
        this.items.delete(id);
        continue;
      }
      const within = this.within(id, record);
      // A call the record never names goes with the tool seen running it, wherever it shows.
      if (
        within !== undefined &&
        within !== id &&
        !lineage(id).includes(within)
      )
        this.runners.set(id, within);
      if (this.over(id, row.done, record, within)) this.items.delete(id);
    }
    for (const id of own) this.claimed.add(id);
    this.next = Math.max(this.next, (events.at(-1)?.at ?? -1) + 1);
    for (const [id, at, index] of accepted) {
      this.items.delete(id);
      this.matched.add(id);
      const used = this.consumed.get(at) ?? new Set();
      used.add(index);
      this.consumed.set(at, used);
    }
    let floor = this.next;
    for (const item of this.items.values()) floor = Math.min(floor, item.after);
    for (const at of this.consumed.keys())
      if (at < floor) this.consumed.delete(at);
  }
}

interface Tools {
  /** The tools the record shown has called. */
  calls: Set<string>;
  /** Those whose results it has. */
  results: Set<string>;
  /** The commands of its person's own it has the result of. */
  own: { id: string; command: string; at: number }[];
  /** The last one called that has neither a result nor a turn's end after it. */
  running?: string;
}

function tools(events: SessionEvent[]): Tools {
  const results = new Set<string>();
  const calls = new Set<string>();
  const open = new Set<string>();
  const own: Tools["own"] = [];
  for (const event of events) {
    if (event.type === "tool_result") {
      results.add(event.id);
      open.delete(event.id);
    } else if (event.type === "tool_call") {
      calls.add(event.id);
      const command = ownCommand(event);
      if (command !== undefined)
        own.push({ id: event.id, command, at: event.at });
      if (!results.has(event.id)) open.add(event.id);
    } else if (event.type === "turn_ended") open.clear();
  }
  return {
    results,
    calls,
    own: own.filter((one) => results.has(one.id)),
    running: [...open].at(-1),
  };
}
