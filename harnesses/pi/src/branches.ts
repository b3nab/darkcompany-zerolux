import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

/** An entry of pi's session tree, as far as the ways taken in it go. */
export interface TreeEntry {
  id: string;
  parentId: string | null;
  type: string;
  message?: { role: string };
  customType?: string;
}

/** What its record shows as an input: its person's words, or a message given to it. */
const isInput = (entry: TreeEntry) =>
  (entry.type === "message" && entry.message?.role === "user") ||
  (entry.type === "custom_message" &&
    entry.customType !== "zerolux-carried-on");

/**
 * Neither an input nor an answer: pi's and ZeroLux's own notes on the way to one, as the
 * instructions pi writes anew where a way begins.
 */
const passes = (entry: TreeEntry) =>
  (entry.type !== "message" || entry.message?.role === "system") &&
  !isInput(entry);

/**
 * Whether pi can stand on an entry. Asked to go to a message written to it, pi goes before
 * it instead, to have it written again.
 */
const stands = (entry: TreeEntry) =>
  entry.type !== "custom_message" &&
  !(entry.type === "message" && entry.message?.role === "user");

/**
 * The ways taken from the inputs pi stands after, read from pi's own tree: its entries in
 * the order written, each naming its parent, and the one pi stands on.
 */
export class Ways {
  private readonly order = new Map<string, number>();
  private readonly byId = new Map<string, TreeEntry>();
  private readonly children = new Map<string | null, TreeEntry[]>();
  /** From the first entry to the one pi stands on. */
  private readonly path: TreeEntry[] = [];

  constructor(entries: TreeEntry[], leaf: string | null) {
    entries.forEach((entry, index) => {
      this.order.set(entry.id, index);
      this.byId.set(entry.id, entry);
    });
    for (const entry of entries) {
      const above = this.above(entry)?.id ?? null;
      const beside = this.children.get(above);
      if (beside) beside.push(entry);
      else this.children.set(above, [entry]);
    }
    for (
      let at = leaf === null ? undefined : this.byId.get(leaf);
      at;
      at = this.above(at)
    )
      this.path.push(at);
    this.path.reverse();
  }

  /** Its parent: none for one that begins a tree, or whose parent is not there. */
  private above(entry: TreeEntry) {
    return entry.parentId === null ? undefined : this.byId.get(entry.parentId);
  }

  /**
   * The inputs that stand where `input` does, the oldest first: the first input of each way
   * taken from what was said before it. A way that begins with an answer is none of them.
   */
  private ways(input: TreeEntry): TreeEntry[] {
    let before = this.above(input);
    while (before && passes(before)) before = this.above(before);
    const first = (entry: TreeEntry): TreeEntry[] =>
      isInput(entry)
        ? [entry]
        : passes(entry)
          ? (this.children.get(entry.id) ?? []).flatMap(first)
          : [];
    return (this.children.get(before?.id ?? null) ?? [])
      .flatMap(first)
      .sort((a, b) => this.order.get(a.id)! - this.order.get(b.id)!);
  }

  /** The last entry written after `entry`, or itself: where pi last stood on that way. */
  private last(entry: TreeEntry) {
    let last = entry;
    const below = [entry];
    for (let next = below.pop(); next; next = below.pop()) {
      if (this.order.get(next.id)! > this.order.get(last.id)!) last = next;
      below.push(...(this.children.get(next.id) ?? []));
    }
    return last;
  }

  /** Of those, the ones pi can be on: the one it is on, and each it can stand at the end of. */
  private open(input: TreeEntry) {
    return this.ways(input).filter(
      (way) => way === input || stands(this.last(way)),
    );
  }

  /** The inputs pi stands after from which other ways were taken: which one is taken, of how many. */
  branches(): { input: string; now: number; of: number }[] {
    return this.path.filter(isInput).flatMap((input) => {
      const ways = this.open(input);
      return ways.length > 1
        ? [{ input: input.id, now: ways.indexOf(input) + 1, of: ways.length }]
        : [];
    });
  }

  /** Where pi stands to be on way `to`, counted from 1, of those taken from `input`. */
  target(input: string, to: number): string | undefined {
    const at = this.path.find((entry) => entry.id === input);
    const way = at && this.open(at)[to - 1];
    return way && this.last(way).id;
  }
}

/**
 * Where each entry's line starts in pi's session file: its place in the session's record, as
 * its readers name it. Read as the file grows; a file that is another one is read again.
 */
export class Places {
  private file?: string;
  private read = 0;
  private readonly at = new Map<string, number>();

  async of(file: string): Promise<ReadonlyMap<string, number>> {
    const { size } = await stat(file);
    if (file !== this.file || size < this.read) {
      this.file = file;
      this.read = 0;
      this.at.clear();
    }
    if (size === this.read) return this.at;
    // Whole lines only: one still being written is read once it is whole.
    let line: Buffer[] = [];
    let start = this.read;
    for await (const chunk of createReadStream(file, {
      start: this.read,
      end: size - 1,
    }) as AsyncIterable<Buffer>) {
      let from = 0;
      for (
        let end = chunk.indexOf(10);
        end >= 0;
        end = chunk.indexOf(10, from)
      ) {
        line.push(chunk.subarray(from, end));
        const text = Buffer.concat(line);
        line = [];
        try {
          const entry = JSON.parse(text.toString("utf8")) as {
            type?: unknown;
            id?: unknown;
          };
          // The header names the session, and is no entry of its tree.
          if (typeof entry.id === "string" && entry.type !== "session")
            this.at.set(entry.id, start);
        } catch {
          /* Not an entry. */
        }
        start += text.length + 1;
        from = end + 1;
      }
      line.push(chunk.subarray(from));
    }
    this.read = start;
    return this.at;
  }
}
