import { folderName } from "./chat";
import type { LiveItem } from "./live";
import { liveToolBlock } from "./live";
import { blockRuns } from "./session-events";
import type {
  ApprovalItem,
  BlockRun,
  Density,
  SessionBlock,
  ToolBlock,
} from "./session-events";
import {
  changeCount,
  isSubagent,
  patchCount,
  toolOutcome,
  toolPhrase,
  toolState,
  toolsPhrase,
  toolView,
} from "./tool-view";
import type { ToolOutcome, ToolView } from "./tool-view";

type Item = SessionBlock | ApprovalItem;
type TurnBlock = Extract<SessionBlock, { kind: "turn" }>;

/**
 * Work as one line that opens on its steps: a whole turn that ended, or, in compact density,
 * all that was done between two of the agent's messages.
 */
export interface WorkRow<T extends Item = SessionBlock> {
  kind: "work";
  key: string;
  /** What it opens on, in order: in a turn, its words and the work between them. */
  steps: (BlockRun<T> | WorkRow<T>)[];
  /** Every tool in it, however deep. */
  tools: ToolBlock[];
  /** The turn it is the work of, once ended. */
  turn?: TurnBlock;
  /** It goes on: its line says what is done now, and says it until the next is. */
  active: boolean;
}
/** The files a turn changed, after its last words. */
export interface ChangesRow {
  kind: "changes";
  key: string;
  files: ChangedFile[];
}
export interface ChangedFile {
  path: string;
  added: number;
  removed: number;
}
/** A session's work as it is listed, in the density its reader chose. */
export type SessionRow<T extends Item = SessionBlock> =
  | BlockRun<T>
  | WorkRow<T>
  | ChangesRow;

// A tool's call and its answer never change once recorded: what they say is read once.
const views = new WeakMap<object, ToolView>();
function viewOf(tool: ToolBlock) {
  const { input } = tool;
  if (typeof input !== "object" || !input) return toolView(tool.name, input);
  let view = views.get(input);
  if (!view) views.set(input, (view = toolView(tool.name, input)));
  return view;
}
const outcomes = new WeakMap<object, ToolOutcome>();
function stateOf(tool: ToolBlock) {
  const { result } = tool;
  let outcome = result && outcomes.get(result);
  if (result && !outcome)
    outcomes.set(result, (outcome = toolOutcome(result.output)));
  return toolState(tool, viewOf(tool), outcome);
}

const runs = (tool: ToolBlock) => !tool.result && !tool.stopped;
/** Where the last one is that passes, or -1; not every engine here has `findLastIndex`. */
function lastAt<V>(list: V[], passes: (one: V) => boolean) {
  let at = list.length - 1;
  while (at >= 0 && !passes(list[at]!)) at--;
  return at;
}

/** A step that is no one's words and asks nothing: it goes in the line of the work around it. */
function isStep<T extends Item>(run: BlockRun<T>) {
  return (
    run.kind === "tools" ||
    run.kind === "tool" ||
    run.kind === "thinking" ||
    run.kind === "agent_message" ||
    (run.kind === "approval" &&
      run.approval.status !== "pending" &&
      run.approval.status !== "uncertain")
  );
}

const toolsOf = <T extends Item>(steps: (BlockRun<T> | WorkRow<T>)[]) =>
  steps.flatMap((step): ToolBlock[] =>
    step.kind === "tools" || step.kind === "work"
      ? step.tools
      : step.kind === "tool"
        ? [step]
        : [],
  );

/**
 * The steps between words, each stretch of them one line. A subagent that still works stands
 * after it, on its own: its work is followed there. Thoughts alone are no work to show.
 */
function gathered<T extends Item>(
  list: BlockRun<T>[],
  working: boolean,
): (BlockRun<T> | WorkRow<T>)[] {
  const rows: (BlockRun<T> | WorkRow<T>)[] = [];
  let steps: BlockRun<T>[] = [];
  const close = (last: boolean, asks = false) => {
    const beside = steps.filter((step) => step.kind === "tool" && runs(step));
    const within = steps.filter((step) => !beside.includes(step));
    const tools = toolsOf(within);
    // What waits for an answer is said where it is asked, right after: it is not done yet.
    if (tools.length && !(asks && tools.every(runs)))
      rows.push({
        kind: "work",
        key: `work:${within[0]!.key}`,
        steps: within,
        tools,
        active: !asks && (tools.some(runs) || (last && working)),
      });
    else if (!tools.length)
      rows.push(...within.filter((step) => step.kind !== "thinking"));
    rows.push(...beside);
    steps = [];
  };
  for (const run of list)
    if (isStep(run)) steps.push(run);
    else {
      close(false, run.kind === "approval");
      rows.push(run);
    }
  close(true);
  return rows;
}

/** The files these tools changed, each with its lines; what failed changed none. */
export function changedFiles(tools: ToolBlock[]): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const tool of tools) {
    if (!tool.result || tool.result.error) continue;
    const view = viewOf(tool);
    const [paths, count] =
      view.kind === "edit"
        ? [[view.path], changeCount(view.changes)]
        : view.kind === "write"
          ? [[view.path], changeCount([{ before: "", after: view.text }])]
          : view.kind === "patch"
            ? [view.files, patchCount(view.patch)]
            : [[], { added: 0, removed: 0 }];
    for (const path of paths) {
      const was = files.get(path) ?? { path, added: 0, removed: 0 };
      files.set(path, {
        path,
        added: was.added + count.added,
        removed: was.removed + count.removed,
      });
    }
  }
  return [...files.values()];
}

/**
 * A session's blocks as its reader sees them. A turn that ended is one line that opens, then
 * its last words and the files it changed; in compact density, what is done between two
 * messages is one line too, also while the session is `working`. Detailed, every step stays
 * as it was.
 */
export function sessionRows<T extends Item>(
  blocks: T[],
  density: Density,
  working = false,
): SessionRow<T>[] {
  const listed = blockRuns(blocks);
  const rows: SessionRow<T>[] = [];
  const shown = (list: BlockRun<T>[], goesOn = false) =>
    density === "compact" ? gathered(list, goesOn) : list;
  let from = 0;
  listed.forEach((run, at) => {
    if (run.kind === "input" || run.kind === "command") {
      rows.push(...shown(listed.slice(from, at)), run);
      from = at + 1;
      return;
    }
    if (run.kind !== "turn") return;
    const turn = listed.slice(from, at);
    from = at + 1;
    const answer = lastAt(turn, (one) => one.kind === "text");
    const work = turn.slice(0, answer < 0 ? turn.length : answer);
    const after = turn.slice(work.length);
    const tools = toolsOf(turn);
    const asks = work.some((one) => one.kind === "approval" && !isStep(one));
    if (
      density === "detailed" ||
      !toolsOf(work).length ||
      toolsOf(after).length ||
      asks
    ) {
      rows.push(...shown(turn));
      // A plain answer says by itself that it ended.
      if (
        tools.length ||
        run.status === "interrupted" ||
        run.status === "error"
      )
        rows.push(run);
      return;
    }
    rows.push(
      {
        kind: "work",
        key: `turn:${run.key}`,
        steps: shown(work),
        tools,
        turn: run,
        active: false,
      },
      ...shown(after),
    );
    const files = changedFiles(tools);
    if (files.length)
      rows.push({ kind: "changes", key: `changes:${run.key}`, files });
  });
  rows.push(...shown(listed.slice(from), working));
  return rows;
}

/** What is printing now that a line of work has in it, and what its tools do not name yet. */
export function liveInWork(work: WorkRow<Item>, live: LiveItem[]) {
  const recorded = new Set(work.tools.map((tool) => tool.id));
  return live.filter(
    (item) =>
      item.kind === "output" &&
      (item.within === undefined ? work.active : recorded.has(item.within)),
  );
}

/** A line of work in words: what it does now, or all that was done. */
export interface WorkPhrase {
  verb: string;
  subject?: string;
  /** The verb is of one thing done now, or the last one done while the work goes on. */
  running: boolean;
  /** How many of its tools did not do what they were asked. */
  failed: number;
  added: number;
  removed: number;
  /** The tool the line is about, when it is one. */
  tool?: ToolBlock;
}

/** The file a tool is about, by its name alone: a line has no room for where it is. */
function fileOf(view: ToolView) {
  const path =
    view.kind === "read" || view.kind === "edit" || view.kind === "write"
      ? view.path
      : view.kind === "patch"
        ? view.files[0]
        : undefined;
  return path && folderName(path);
}

export function workPhrase(
  work: WorkRow<Item>,
  live: LiveItem[] = [],
  chatTitle?: (id: string) => string | undefined,
  agentName?: (target: string) => string | undefined,
): WorkPhrase {
  const { tools } = work;
  const states = tools.map(stateOf);
  const counts = {
    failed: states.filter((state) => state === "error").length,
    ...changedFiles(tools).reduce(
      (sum, file) => ({
        added: sum.added + file.added,
        removed: sum.removed + file.removed,
      }),
      { added: 0, removed: 0 },
    ),
  };
  // Over, all that was done; what waits for an answer yet is not.
  const done = work.active ? [] : tools.filter((tool) => !runs(tool));
  if (done.length > 1)
    return { verb: toolsPhrase(done), running: false, ...counts };
  // Named by what prints and is not recorded yet, else the latest that runs, else the last.
  const recorded = new Set(tools.map((tool) => tool.id));
  const printing = work.active ? liveInWork(work, live) : [];
  const unrecorded = printing[lastAt(printing, ({ id }) => !recorded.has(id))];
  const tool = unrecorded
    ? liveToolBlock(unrecorded)
    : (done[0] ?? tools[lastAt(tools, runs)] ?? tools.at(-1)!);
  const state = unrecorded ? "running" : states[tools.indexOf(tool)]!;
  const phrase = toolPhrase(
    viewOf(tool),
    state === "running",
    chatTitle,
    agentName,
  );
  return {
    verb:
      state === "denied"
        ? "Declined"
        : state === "stopped"
          ? "Stopped"
          : phrase.verb,
    subject: fileOf(viewOf(tool)) ?? phrase.subject,
    running: work.active,
    tool,
    ...counts,
  };
}

/** Whether this work has the record's `at` in it, for a link to that point to open it. */
export const holdsPlace = (work: WorkRow<Item>, at: number): boolean =>
  work.steps.some((step) =>
    step.kind === "work"
      ? holdsPlace(step, at)
      : (step.kind === "tools" ? step.tools : [step]).some(
          (block) => Number(block.key.split(".")[0]) === at,
        ),
  );
