import type { LiveItem, LiveChange } from "./live";
import type { SessionEvent } from "./session-events";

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
    this.items.set(c.item, {
      after: old?.after ?? this.next,
      item: {
        id: c.item,
        kind: c.kind,
        text: c.type === "append" ? (old?.item.text ?? "") + c.text : c.text,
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
  /** Whether the result of the tool, or of a tool that called it, is among `results`. */
  private recorded(id: string, results: Set<string>) {
    return lineage(id).some((tool) => results.has(tool));
  }
  /**
   * Whether a tool's output so far has nothing left to show for: its result, or that of the
   * tool that called it, is recorded; or it ended and was a call the record never names,
   * made by a tool the record has.
   */
  private over(
    id: string,
    done: boolean | undefined,
    results: Set<string>,
    calls: Set<string>,
  ) {
    if (this.recorded(id, results) || this.recorded(id, this.finishedTools))
      return true;
    return (
      done === true &&
      lineage(id)
        .slice(1)
        .some((tool) => calls.has(tool))
    );
  }
  /** Pure projection: the native row and its provisional copy never draw together. */
  project(events: SessionEvent[]) {
    const rows: LiveItem[] = [];
    const accepted: [string, number, number][] = [];
    const used = new Set<string>();
    const { results, calls } = tools(events);
    for (const { item, after, done } of this.items.values()) {
      if (item.kind === "output") {
        // A tool has a native identity: its result can be read before its last line comes.
        if (!this.over(item.id, done, results, calls)) rows.push(item);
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
    const { results, calls } = tools(events);
    for (const id of results) this.finishedTools.add(id);
    for (const [id, row] of this.items)
      if (row.item.kind === "output" && this.over(id, row.done, results, calls))
        this.items.delete(id);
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

/** The tools the record shown has called, and those whose results it has. */
function tools(events: SessionEvent[]) {
  const results = new Set<string>();
  const calls = new Set<string>();
  for (const event of events) {
    if (event.type === "tool_result") results.add(event.id);
    else if (event.type === "tool_call") calls.add(event.id);
  }
  return { results, calls };
}
